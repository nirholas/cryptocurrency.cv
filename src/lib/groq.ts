/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

/**
 * Groq AI Client
 *
 * Shared client for all AI-powered features using Groq's free API.
 * Uses Llama 3.3 70B for high-quality, fast inference.
 * Includes response caching for efficiency.
 *
 * Get your free API key at: https://console.groq.com/keys
 */

import { aiCache, generateCacheKey, withCache } from './cache';
import { GROQ_MODEL } from './ai-models';
import {
  aiComplete,
  aiCompleteStream,
  aiStream,
  coolDownRung,
  getGroqKeys,
  isAnyAIProviderConfigured,
  rungCooldown,
  requestTimeoutMs,
} from './ai-provider';
import { withSpan, metrics } from '@/lib/telemetry';

const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';

/**
 * Model chain.
 *
 * Groq retires models without notice: `llama-3.3-70b-versatile` was hardcoded
 * here and silently stopped existing for our account, which turned every
 * AI-backed endpoint on the site into a 500 (`/api/signals` among them). The
 * model is now configurable, and a `model_not_found` / `model_decommissioned`
 * response falls through to the next entry instead of failing the request.
 *
 * Set GROQ_MODEL to pin a specific model; it is tried first.
 */
const MODEL_CHAIN: readonly string[] = [
  GROQ_MODEL,
  'qwen/qwen3.8-27b',
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
  'groq/compound-mini',
];


/** Upper bound on a single Groq request. Without it a slow model hangs the route. */
const GROQ_TIMEOUT_MS = Number(process.env.GROQ_TIMEOUT_MS) || 6_000;

/** Models this process has already seen rejected, so we skip them next time. */
const retiredModels = new Set<string>();

/** True when Groq is telling us the model itself is gone, not that the request was bad. */
function isModelGoneError(status: number, body: string): boolean {
  if (status !== 404 && status !== 400) return false;
  return /model_not_found|model_decommissioned|does not exist|has been decommissioned/i.test(body);
}

/**
 * The models to try for a request, most preferred first: the caller's choice,
 * then the rest of the chain, minus anything already known to be retired.
 */
function modelsToTry(requested?: string): string[] {
  const ordered = requested ? [requested, ...MODEL_CHAIN] : [...MODEL_CHAIN];
  const seen = new Set<string>();
  const usable = ordered.filter((m) => {
    if (!m || seen.has(m)) return false;
    seen.add(m);
    return !retiredModels.has(m);
  });
  // Everything is marked retired (a bad key looks like this): try the chain
  // anyway rather than failing without contacting the API.
  return usable.length > 0 ? usable : [...new Set(ordered)];
}

// Cache TTLs (in seconds). The free tiers allow about 100 requests a day per
// model, so an answer is kept for 5 to 10 minutes rather than asked for again.
const CACHE_TTL = {
  summarize: 300, // 5 minutes
  sentiment: 300, // 5 minutes
  entities: 600, // 10 minutes
  digest: 600, // 10 minutes
  narratives: 600, // 10 minutes
  default: 300, // 5 minutes
};

export interface GroqMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface GroqOptions {
  model?: string;
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
  /** Longest one provider may take; long outputs get more time by default. */
  timeoutMs?: number;
}

export interface GroqResponse {
  content: string;
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
}

/**
 * Typed error for Groq authentication failures (401).
 * Callers can catch this to distinguish auth errors from other failures
 * and fall back to alternative AI providers.
 */
export class GroqAuthError extends Error {
  public readonly statusCode = 401;
  constructor(message: string) {
    super(message);
    this.name = 'GroqAuthError';
  }
}

/**
 * Typed error for Groq quota and rate-limit responses (402 / 429).
 *
 * The free tier caps requests per day, and once it is spent Groq answers 429 to
 * everything. Untyped, that reached callers as a generic `Error` and every route
 * built on this client answered 500 — a server fault, for an upstream that is
 * simply out of quota. `aiComplete` already keys its provider failover off this
 * error name, so typing it also lets the chain move on to the next provider.
 */
export class GroqRateLimitError extends Error {
  public readonly statusCode: number;
  constructor(message: string, statusCode = 429) {
    super(message);
    this.name = 'GroqRateLimitError';
    this.statusCode = statusCode;
  }
}

/**
 * True when AI completions can be served: a Groq key is set, or any other
 * rung of the free provider chain is available (the keyless rungs count, so
 * this is true unless AI_DISABLE_KEYLESS=1 and no key is set). Routes use it
 * to decide whether to offer AI features at all; callGroq falls back to the
 * chain, so a missing or exhausted Groq key no longer turns them off.
 */
export function isGroqConfigured(): boolean {
  return getGroqKeys().length > 0 || isAnyAIProviderConfigured();
}

/** Usage figures are unknown when the answer came from another provider. */
const NO_USAGE = Object.freeze({ promptTokens: 0, completionTokens: 0, totalTokens: 0 });

/**
 * Split a chat transcript into the (system, user) pair the provider chain
 * takes: every system message joined, then the rest as one user turn. A
 * single user message passes through unchanged; a longer conversation is
 * written out with speaker labels so no turn is lost.
 */
export function flattenMessages(messages: GroqMessage[]): { system: string; user: string } {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const turns = messages.filter((m) => m.role !== 'system');
  const user =
    turns.length === 1 && turns[0].role === 'user'
      ? turns[0].content
      : turns.map((m) => `${m.role === 'assistant' ? 'Assistant' : 'User'}: ${m.content}`).join('\n\n');
  return { system, user };
}

/**
 * Call Groq with messages, then the rest of the free provider chain.
 *
 * Groq first, on every key (GROQ_API_KEY, then GROQ_FALLBACK_KEYS) and every
 * model in MODEL_CHAIN: Groq meters tokens per model, so a 429 on one model
 * moves to the next model before the next key. When Groq cannot answer (no
 * key, quota spent, auth refused, outage) the request goes to the shared free
 * chain (aiComplete) without Groq, instead of failing the route.
 */
export async function callGroq(
  messages: GroqMessage[],
  options: GroqOptions = {},
): Promise<GroqResponse> {
  const keys = getGroqKeys();
  if (keys.length > 0) {
    try {
      return await callGroqDirect(keys, messages, options);
    } catch (err) {
      console.warn(`[groq] ${(err as Error).message}; falling back to the free provider chain`);
    }
  }
  const { temperature = 0.3, maxTokens = 2048, jsonMode = false, timeoutMs } = options;
  const { system, user } = flattenMessages(messages);
  const content = await aiComplete(system, user, { temperature, maxTokens, jsonMode, timeoutMs, excludeProviders: ['groq'] }, true);
  return { content, usage: { ...NO_USAGE } };
}

/** Groq only, every key and model. Throws a typed error when none answers. */
async function callGroqDirect(
  keys: string[],
  messages: GroqMessage[],
  options: GroqOptions,
): Promise<GroqResponse> {
  const { model: requestedModel, temperature = 0.3, maxTokens = 2048, jsonMode = false } = options;
  const candidates = modelsToTry(requestedModel);

  return withSpan(
    'ai.inference.groq',
    {
      'ai.model': candidates[0],
      'ai.provider': 'groq',
      'ai.temperature': temperature,
    },
    async (span) => {
      const start = Date.now();
      const refusals: string[] = [];
      let rateLimited = false;

      keyLoop: for (const apiKey of keys) {
        for (const model of candidates) {
          const rung = { provider: 'groq' as const, model, apiKey };
          const cooldown = rungCooldown(rung);
          if (cooldown === 'auth') {
            refusals.push(`key ...${apiKey.slice(-4)} refused within the last 10 minutes`);
            break;
          }
          if (cooldown === 'quota') {
            rateLimited = true;
            refusals.push(`${model}: out of quota within the last 5 minutes`);
            continue;
          }
          if (cooldown === 'outage') {
            refusals.push(`${model}: no answer within the last minute`);
            continue;
          }

          const body: Record<string, unknown> = {
            model,
            messages,
            temperature,
            max_tokens: maxTokens,
            // gpt-oss reasons first; low effort keeps short budgets for the answer.
            ...(model.startsWith('openai/gpt-oss') && { reasoning_effort: 'low' }),
          };
          if (jsonMode) {
            body.response_format = { type: 'json_object' };
          }

          let attempt: Response;
          try {
            attempt = await fetch(GROQ_API_URL, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${apiKey}`,
              },
              body: JSON.stringify(body),
              signal: AbortSignal.timeout(options.timeoutMs ?? requestTimeoutMs(maxTokens, GROQ_TIMEOUT_MS)),
            });
          } catch (err) {
            metrics.aiErrors.add(1, { model, provider: 'groq' });
            refusals.push(`${model}: ${(err as Error).message}`);
            coolDownRung(rung, 'outage');
            // Every key and model shares this host: when it stalls, the other
            // providers will answer sooner than the rest of this loop.
            break keyLoop;
          }

          if (attempt.ok) {
            const data = await attempt.json();
            const content: string = data.choices?.[0]?.message?.content || '';
            if (!content.trim()) {
              refusals.push(`${model}: empty answer`);
              continue;
            }
            const usage = data.usage || {};
            const latencyMs = Date.now() - start;
            const promptTokens = usage.prompt_tokens || 0;
            const completionTokens = usage.completion_tokens || 0;
            const totalTokens = usage.total_tokens || 0;

            span.setAttribute('ai.model', model);
            span.setAttribute('ai.prompt_tokens', promptTokens);
            span.setAttribute('ai.completion_tokens', completionTokens);
            span.setAttribute('ai.total_tokens', totalTokens);
            span.setAttribute('ai.latency_ms', latencyMs);
            metrics.aiInferences.add(1, { model, provider: 'groq' });
            metrics.aiLatency.record(latencyMs, { model });
            metrics.aiTokens.add(totalTokens, { model });

            return { content, usage: { promptTokens, completionTokens, totalTokens } };
          }

          const error = await attempt.text();
          metrics.aiErrors.add(1, { model, provider: 'groq' });

          if (attempt.status === 401 || attempt.status === 403) {
            refusals.push(`key ...${apiKey.slice(-4)} refused (${attempt.status})`);
            coolDownRung(rung, 'auth');
            break; // this key fails on every model: next key
          }
          if (attempt.status === 429 || attempt.status === 402) {
            rateLimited = true;
            refusals.push(`${model}: rate-limited (${attempt.status})`);
            coolDownRung(rung, 'quota');
            continue; // per-model quota: the next model may still have room
          }
          if (isModelGoneError(attempt.status, error)) {
            retiredModels.add(model);
            console.warn(`[groq] model ${model} is unavailable, falling back to the next model`);
            continue;
          }
          if (attempt.status >= 500) {
            refusals.push(`${model}: ${attempt.status}`);
            coolDownRung(rung, 'outage');
            continue;
          }
          throw new Error(`Groq API error: ${attempt.status} - ${error}`);
        }
      }

      const summary = `no Groq key or model answered (${refusals.join('; ') || `tried ${candidates.join(', ')}`})`;
      if (rateLimited) throw new GroqRateLimitError(`Groq rate-limited / out of quota: ${summary}`);
      throw new GroqAuthError(`Groq unavailable: ${summary}`);
    },
  );
}

/**
 * Stream a completion as an OpenAI-compatible SSE ReadableStream, over the
 * free provider chain (Groq first). Each chunk emitted is a raw
 * server-sent-events string ready to pipe.
 *
 * Format per chunk:  `data: {"token":"..."}\n\n`
 * Terminal chunk:   `data: [DONE]\n\n`
 */
export function callGroqStream(
  messages: GroqMessage[],
  options: GroqOptions = {},
): ReadableStream<string> {
  const { temperature = 0.3, maxTokens = 2048 } = options;
  const { system, user } = flattenMessages(messages);
  return aiCompleteStream(system, user, { temperature, maxTokens }, true);
}

/**
 * Parse JSON from Groq response (handles markdown code blocks)
 */
export function parseGroqJson<T>(content: string): T {
  // Remove markdown code blocks if present
  let cleaned = content.trim();
  if (cleaned.startsWith('```json')) {
    cleaned = cleaned.slice(7);
  } else if (cleaned.startsWith('```')) {
    cleaned = cleaned.slice(3);
  }
  if (cleaned.endsWith('```')) {
    cleaned = cleaned.slice(0, -3);
  }
  return JSON.parse(cleaned.trim());
}

/**
 * Simple prompt helper for one-shot completions
 */
export async function promptGroq(
  systemPrompt: string,
  userPrompt: string,
  options: GroqOptions = {},
): Promise<string> {
  const response = await callGroq(
    [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    options,
  );
  return response.content;
}

/**
 * JSON prompt helper - returns parsed JSON
 */
export async function promptGroqJson<T>(
  systemPrompt: string,
  userPrompt: string,
  options: GroqOptions = {},
): Promise<T> {
  const response = await callGroq(
    [
      {
        role: 'system',
        content: systemPrompt + '\n\nAlways respond with valid JSON only, no markdown.',
      },
      { role: 'user', content: userPrompt },
    ],
    { ...options, jsonMode: true },
  );
  return parseGroqJson<T>(response.content);
}

/**
 * Cached JSON prompt helper - caches responses for efficiency
 */
export async function promptGroqJsonCached<T>(
  cachePrefix: string,
  systemPrompt: string,
  userPrompt: string,
  options: GroqOptions = {},
): Promise<T> {
  // Create a hash of the prompts for cache key
  const promptHash = simpleHash(systemPrompt + userPrompt);
  const cacheKey = generateCacheKey(cachePrefix, { hash: promptHash });
  const ttl = CACHE_TTL[cachePrefix as keyof typeof CACHE_TTL] || CACHE_TTL.default;

  return withCache(aiCache, cacheKey, ttl, async () => {
    return promptGroqJson<T>(systemPrompt, userPrompt, options);
  });
}

/**
 * Simple string hash for cache keys
 */
export function simpleHash(str: string): string {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash = hash & hash;
  }
  return Math.abs(hash).toString(36);
}

/**
 * Stream a completion over the free provider chain (Groq first).
 * Returns an async generator that yields content chunks.
 */
export async function* streamGroq(
  messages: GroqMessage[],
  options: GroqOptions = {},
): AsyncGenerator<string, void, unknown> {
  const { temperature = 0.3, maxTokens = 2048 } = options;
  const { system, user } = flattenMessages(messages);
  const stream = await aiStream(system, user, { temperature, maxTokens }, true);
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const text = decoder.decode(value, { stream: true });
      if (text) yield text;
    }
  } finally {
    reader.releaseLock();
  }
}

export { CACHE_TTL };
