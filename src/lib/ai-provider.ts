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
 * Shared AI Provider Utilities
 * Centralises provider config and completion logic to avoid duplication
 * across ai-brief, ai-counter, ai-debate, ai-enhanced, claim-extractor, event-classifier.
 */

import { parseGroqJson, simpleHash, CACHE_TTL as AI_CACHE_TTL } from './groq';
import { aiCache, generateCacheKey, withCache } from './cache';
// Shared defaults. Read the env var here rather than trusting the module-level
// constant alone: a constant is resolved once at import, so a process that sets
// (or a test that overrides) MODEL after this module loads would otherwise be
// silently ignored. The constant stays the single place a default lives.
import { ANTHROPIC_MODEL, GEMINI_MODEL, GROQ_MODEL, OPENAI_MODEL } from './ai-models';

/**
 * Every provider the completion chain knows. The free ones (all but openai and
 * anthropic) are what the chain runs on; see buildProviderChain() for the
 * order, the models and each free tier's limits.
 */
export type AIProvider =
  | 'openai'
  | 'anthropic'
  | 'groq'
  | 'openrouter'
  | 'gemini'
  | 'cerebras'
  | 'nvidia'
  | 'sambanova'
  | 'mistral'
  | 'zai'
  | 'cloudflare'
  | 'huggingface'
  | 'kilo'
  | 'ovh'
  | 'pollinations'
  | 'llm7'
  | 'siliconflow';

/** Providers that bill per token. They never lead the chain and run only when their key is set. */
export const PAID_PROVIDERS: ReadonlySet<AIProvider> = new Set(['openai', 'anthropic']);

/**
 * Typed error for AI provider authentication failures (401).
 * Thrown when a provider rejects the API key so callers can
 * distinguish auth errors from transient / other failures.
 */
export class AIAuthError extends Error {
  public readonly statusCode: number;
  public readonly provider: AIProvider;
  constructor(provider: AIProvider, statusCode: number, message: string) {
    super(message);
    this.name = 'AIAuthError';
    this.provider = provider;
    this.statusCode = statusCode;
  }
}

/**
 * Thrown when a provider is out of quota / rate-limited (HTTP 429 or 402).
 * Treated like an auth error by aiComplete: skip this provider and try the
 * next one, so an exhausted free tier (e.g. Groq's daily token cap) fails over
 * instead of surfacing an error.
 */
export class AIRateLimitError extends Error {
  public readonly statusCode: number;
  public readonly provider: AIProvider;
  constructor(provider: AIProvider, statusCode: number, message: string) {
    super(message);
    this.name = 'AIRateLimitError';
    this.provider = provider;
    this.statusCode = statusCode;
  }
}

/**
 * Thrown when a provider cannot serve THIS request but its credentials are
 * fine: the payload exceeds the model's per-request or per-minute token
 * budget (413), the upstream timed out (408/504), or the provider is having
 * an outage (5xx).
 *
 * Treated like a rate-limit error by aiComplete: skip this provider and try
 * the next one. Without this, a single small-context provider at the head of
 * the chain (Groq caps free-tier requests at 8k tokens/minute) took down
 * every large-prompt endpoint even though a 1M-context provider was
 * configured right behind it.
 */
export class AIProviderUnavailableError extends Error {
  public readonly statusCode: number;
  public readonly provider: AIProvider;
  constructor(provider: AIProvider, statusCode: number, message: string) {
    super(message);
    this.name = 'AIProviderUnavailableError';
    this.provider = provider;
    this.statusCode = statusCode;
  }
}

/** HTTP statuses that mean "this provider can't serve this request, try another". */
export function isProviderUnavailableStatus(status: number): boolean {
  return status === 408 || status === 413 || status === 422 || status >= 500;
}

/**
 * Map a Google SDK error onto the provider error classes the fallback chain
 * skips over. The SDK throws its own error type; left unclassified it escapes
 * the provider loop and takes the whole chain down with it, which is how a
 * billing hold on the Google project ("Lightning dunning decision is deny")
 * turned every brief into a 500 while Groq sat idle. Unrecognised errors are
 * returned unchanged.
 */
export function classifyGeminiError(err: unknown): unknown {
  const message = err instanceof Error ? err.message : String(err);
  if (/\[40[13] |permission|denied|dunning|API key|unauthenticated/i.test(message)) {
    return new AIAuthError('gemini', 403, `Gemini unavailable: ${message}`);
  }
  if (/\[429 |quota|rate limit|resource_exhausted/i.test(message)) {
    return new AIRateLimitError('gemini', 429, `Gemini rate-limited: ${message}`);
  }
  if (/\[(408|413|422|5\d\d) |too large|payload size|deadline|unavailable|internal error/i.test(message)) {
    return new AIProviderUnavailableError('gemini', 503, `Gemini cannot serve this request: ${message}`);
  }
  return err;
}

/**
 * Error for a non-OK HTTP response from a provider called over fetch: auth
 * (401/403), quota (429/402) and can't-serve statuses get the typed classes
 * the fallback chain skips over; anything else is a plain Error.
 */
export function providerHttpError(provider: AIProvider, status: number, label: string): Error {
  if (status === 401 || status === 403) {
    return new AIAuthError(provider, status, `${label} authentication failed: ${status}`);
  }
  if (status === 429 || status === 402) {
    return new AIRateLimitError(provider, status, `${label} rate-limited / out of quota: ${status}`);
  }
  if (isProviderUnavailableStatus(status)) {
    return new AIProviderUnavailableError(provider, status, `${label} cannot serve this request: ${status}`);
  }
  return new Error(`${label} error: ${status}`);
}

export interface AIConfig {
  provider: AIProvider;
  model: string;
  /** Empty for keyless providers: no Authorization header is sent then. */
  apiKey: string;
  baseUrl?: string;
  /** Provider-specific request fields, e.g. switching a reasoning model's thinking off. */
  extraBody?: Record<string, unknown>;
  /** Per-request timeout; a provider that stalls costs the chain at most this long. */
  timeoutMs?: number;
}

export interface AICompleteOptions {
  maxTokens?: number;
  temperature?: number;
  /** When true, requests json_object response format (OpenAI-compatible providers only) */
  jsonMode?: boolean;
  /** X-Title header for OpenRouter attribution */
  title?: string;
  /** Signal to abort the request */
  signal?: AbortSignal;
  /**
   * Providers to leave out of the chain for this call, e.g. a caller that
   * already tried Groq directly and is falling back to everything else.
   */
  excludeProviders?: AIProvider[];
}

// =============================================================================
// FREE PROVIDER CHAIN
// =============================================================================
//
// Every completion walks one chain of free providers, in order, and moves to
// the next on a refusal (auth, quota, outage, timeout, empty answer). Each
// keyed rung joins only when its env var is set; the keyless rungs (Kilo, OVH,
// Pollinations, LLM7) are always present, so the chain is never empty and the
// AI features never depend on a single vendor's free tier.
//
// Order: 70B-class and larger first, then smaller step-down models. Paid
// providers (OpenAI, Anthropic) come last and only when their key is set.
// Model pins follow the three.ws free chain, where each was measured live;
// free tiers retire models without notice, so the pins are constants here and
// overridable by env where a deployment needs to move faster than a release.

/** Groq's fast default plus a second model with its own per-model token bucket. */
const GROQ_LARGE_MODEL = 'openai/gpt-oss-120b';
/** Small Groq model, a separate quota bucket again: a step-down near the end of the chain. */
const GROQ_INSTANT_MODEL = 'openai/gpt-oss-20b';
/** gpt-oss is a reasoning family: low effort keeps a short answer from spending its budget on reasoning. */
const GROQ_REASONING_LOW = Object.freeze({ reasoning_effort: 'low' });

const CEREBRAS_MODEL = 'llama-3.3-70b';

/**
 * OpenRouter models, every one with the ':free' suffix so the key can never be
 * billed. A saturated free model throttles every key at once, so more models,
 * not more keys, keep this rung serving.
 */
export const OPENROUTER_FREE_MODELS: readonly string[] = Object.freeze([
  'google/gemma-4-31b-it:free',
  'nvidia/nemotron-3.5-super-vl:free',
  'nvidia/nemotron-3-ultra-550b-a55b:free',
]);

const NVIDIA_URL = 'https://integrate.api.nvidia.com/v1';
const NVIDIA_ULTRA_MODEL = 'nvidia/nemotron-3-ultra-550b-a55b';
const NVIDIA_LIGHTNING_MODEL = 'nvidia/nemotron-3.5-lightning-30b-a3b';
/** Nemotron 3 reasons by default; with thinking off the answer lands in `content`. */
const NVIDIA_NO_THINK = Object.freeze({ chat_template_kwargs: { enable_thinking: false } });
/** NIM's free tier can queue under load; give it longer than the default. */
const NVIDIA_TIMEOUT_MS = 30_000;

const SAMBANOVA_MODEL = 'Meta-Llama-3.3-70B-Instruct';
const MISTRAL_MODEL = 'mistral-small-latest';
const ZAI_MODEL = 'glm-4.7-flash';
const CLOUDFLARE_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
const HUGGINGFACE_MODEL = 'meta-llama/Llama-3.3-70B-Instruct';

/** Kilo Code's keyless free pool, on Kilo's own NVIDIA capacity (about 200 requests/hour per IP). */
const KILO_URL = 'https://api.kilo.ai/api/gateway';
const KILO_FREE_MODELS: readonly string[] = Object.freeze([
  'nvidia/nemotron-3-ultra-550b-a55b:free',
  'nvidia/nemotron-3.5-super-vl:free',
]);
const KILO_NO_REASONING = Object.freeze({ reasoning: { enabled: false } });

/** OVHcloud AI Endpoints anonymous lane: keyless, about 2 requests/minute per IP. */
const OVH_URL = 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1';
const OVH_MODEL = 'Meta-Llama-3_3-70B-Instruct';

const POLLINATIONS_URL = 'https://text.pollinations.ai/openai';
const POLLINATIONS_MODEL = 'openai-fast';
const LLM7_URL = 'https://api.llm7.io/v1';
const LLM7_MODEL = 'gemma4:31b';
const SILICONFLOW_MODEL = 'Qwen/Qwen3-8B';

/** Default per-request timeout for a rung that sets none. */
const DEFAULT_TIMEOUT_MS = 25_000;

/**
 * Values of one or more env vars, each a single value or a comma-separated
 * list, trimmed and de-duplicated in order. `envList('GROQ_API_KEY',
 * 'GROQ_FALLBACK_KEYS')` is the primary key followed by its fallbacks.
 */
function envList(...names: string[]): string[] {
  const values = names
    .flatMap((name) => (process.env[name] ?? '').split(','))
    .map((v) => v.trim())
    .filter(Boolean);
  return [...new Set(values)];
}

/**
 * OpenRouter keys in the order to try them: OPENROUTER_API_KEY, then each key
 * in the comma-separated OPENROUTER_FALLBACK_KEYS. Deployments that only set
 * the fallback list used to get no OpenRouter provider at all.
 */
function openRouterKeys(): string[] {
  return envList('OPENROUTER_API_KEY', 'OPENROUTER_FALLBACK_KEYS');
}

/** First OpenRouter key to try, for callers that talk to OpenRouter directly. */
export function getOpenRouterKey(): string | undefined {
  return openRouterKeys()[0];
}

/** Groq keys in order: GROQ_API_KEY, then GROQ_FALLBACK_KEYS. Separate accounts have separate quotas. */
export function getGroqKeys(): string[] {
  return envList('GROQ_API_KEY', 'GROQ_FALLBACK_KEYS');
}

/**
 * OpenRouter models to request: OPENROUTER_MODEL first when it is a ':free'
 * model, then the pinned free list. A model without the suffix is billed per
 * token, so it is ignored here: the old default, a paid Llama route, drained
 * the account's credits one call at a time.
 */
export function getOpenRouterFreeModels(): string[] {
  const configured = process.env.OPENROUTER_MODEL?.trim();
  const models = configured?.endsWith(':free') ? [configured, ...OPENROUTER_FREE_MODELS] : [...OPENROUTER_FREE_MODELS];
  return [...new Set(models)];
}

/** Gemini API key under either of its supported names. */
export function getGeminiKey(): string | undefined {
  return process.env.GEMINI_API_KEY || process.env.GOOGLE_AI_API_KEY || undefined;
}

/**
 * Keyless rungs send prompts to anonymous public endpoints. On by default;
 * AI_DISABLE_KEYLESS=1 leaves them out (for example where prompts may carry
 * data that should only reach providers with an account agreement).
 */
function keylessEnabled(): boolean {
  return !/^(1|true|yes)$/i.test(process.env.AI_DISABLE_KEYLESS ?? '');
}

/**
 * The whole chain, in the order aiComplete tries it.
 *
 * @param preferGroq - Kept for API compatibility. Groq leads the chain either
 *   way: it is the fastest free rung, and paid providers never lead.
 */
export function buildProviderChain(_preferGroq = false): AIConfig[] {
  const chain: AIConfig[] = [];
  const groqKeys = getGroqKeys();
  const nvidiaKeys = envList('NVIDIA_API_KEY', 'NVIDIA_FALLBACK_KEYS');
  const keyless = keylessEnabled();

  // 1-2. Groq: two models, two independent per-model token buckets per key.
  for (const apiKey of groqKeys) {
    chain.push({ provider: 'groq', model: process.env.GROQ_MODEL || GROQ_MODEL, apiKey, baseUrl: 'https://api.groq.com/openai/v1' });
  }
  for (const apiKey of groqKeys) {
    chain.push({ provider: 'groq', model: GROQ_LARGE_MODEL, apiKey, baseUrl: 'https://api.groq.com/openai/v1', extraBody: GROQ_REASONING_LOW });
  }
  // 3. Cerebras: about 1M tokens/day on the free tier.
  for (const apiKey of envList('CEREBRAS_API_KEY')) {
    chain.push({ provider: 'cerebras', model: CEREBRAS_MODEL, apiKey, baseUrl: 'https://api.cerebras.ai/v1' });
  }
  // 4. OpenRouter ':free' models only. Models outer, keys inner: a throttled
  //    model throttles every key, while a key's daily free cap is per account.
  for (const model of getOpenRouterFreeModels()) {
    for (const apiKey of openRouterKeys()) {
      chain.push({ provider: 'openrouter', model, apiKey, baseUrl: 'https://openrouter.ai/api/v1' });
    }
  }
  // 5. NVIDIA NIM developer tier: the largest free model in the chain.
  for (const apiKey of nvidiaKeys) {
    chain.push({ provider: 'nvidia', model: NVIDIA_ULTRA_MODEL, apiKey, baseUrl: NVIDIA_URL, extraBody: NVIDIA_NO_THINK, timeoutMs: NVIDIA_TIMEOUT_MS });
  }
  // 6-8. Keyed 70B-class and Flash free tiers.
  for (const apiKey of envList('SAMBANOVA_API_KEY')) {
    chain.push({ provider: 'sambanova', model: SAMBANOVA_MODEL, apiKey, baseUrl: 'https://api.sambanova.ai/v1' });
  }
  for (const apiKey of envList('MISTRAL_API_KEY')) {
    chain.push({ provider: 'mistral', model: MISTRAL_MODEL, apiKey, baseUrl: 'https://api.mistral.ai/v1' });
  }
  for (const apiKey of envList('ZAI_API_KEY')) {
    chain.push({ provider: 'zai', model: ZAI_MODEL, apiKey, baseUrl: 'https://api.z.ai/api/paas/v4' });
  }
  // 9. Cloudflare Workers AI: 10,000 neurons/day per account.
  const cfAccount = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const cfToken = process.env.CLOUDFLARE_AI_API_TOKEN?.trim();
  if (cfAccount && cfToken) {
    chain.push({ provider: 'cloudflare', model: CLOUDFLARE_MODEL, apiKey: cfToken, baseUrl: `https://api.cloudflare.com/client/v4/accounts/${cfAccount}/ai/v1` });
  }
  // 10. Hugging Face Inference Providers: the token's small monthly included credit.
  for (const apiKey of envList('HF_TOKEN', 'HF_FALLBACK_TOKENS')) {
    chain.push({ provider: 'huggingface', model: HUGGINGFACE_MODEL, apiKey, baseUrl: 'https://router.huggingface.co/v1' });
  }
  // 11-12. Keyless 70B-class rungs. A Kilo key is optional and only raises the limit.
  if (keyless) {
    for (const model of KILO_FREE_MODELS) {
      chain.push({ provider: 'kilo', model, apiKey: process.env.KILO_API_KEY?.trim() ?? '', baseUrl: KILO_URL, extraBody: KILO_NO_REASONING });
    }
    chain.push({ provider: 'ovh', model: OVH_MODEL, apiKey: '', baseUrl: OVH_URL });
  }
  // 13. Gemini on the AI Studio free tier.
  const geminiKey = getGeminiKey();
  if (geminiKey) chain.push({ provider: 'gemini', model: process.env.GEMINI_MODEL || GEMINI_MODEL, apiKey: geminiKey });
  // 14-15. Keyless step-down rungs. An LLM7 key is optional and only raises the limit.
  if (keyless) {
    chain.push({ provider: 'pollinations', model: POLLINATIONS_MODEL, apiKey: '', baseUrl: POLLINATIONS_URL });
    chain.push({ provider: 'llm7', model: LLM7_MODEL, apiKey: process.env.LLM7_API_KEY?.trim() ?? '', baseUrl: LLM7_URL });
  }
  // 16-18. Smaller keyed models, each on its own quota pool.
  for (const apiKey of envList('SILICONFLOW_API_KEY')) {
    chain.push({ provider: 'siliconflow', model: SILICONFLOW_MODEL, apiKey, baseUrl: 'https://api.siliconflow.com/v1', extraBody: { enable_thinking: false } });
  }
  for (const apiKey of nvidiaKeys) {
    chain.push({ provider: 'nvidia', model: NVIDIA_LIGHTNING_MODEL, apiKey, baseUrl: NVIDIA_URL, extraBody: NVIDIA_NO_THINK, timeoutMs: NVIDIA_TIMEOUT_MS });
  }
  for (const apiKey of groqKeys) {
    chain.push({ provider: 'groq', model: GROQ_INSTANT_MODEL, apiKey, baseUrl: 'https://api.groq.com/openai/v1', extraBody: GROQ_REASONING_LOW });
  }
  // Paid backstops: only when a deployment sets their key on purpose.
  if (process.env.OPENAI_API_KEY) {
    chain.push({ provider: 'openai', model: process.env.OPENAI_MODEL || OPENAI_MODEL, apiKey: process.env.OPENAI_API_KEY });
  }
  if (process.env.ANTHROPIC_API_KEY) {
    chain.push({ provider: 'anthropic', model: process.env.ANTHROPIC_MODEL || ANTHROPIC_MODEL, apiKey: process.env.ANTHROPIC_API_KEY });
  }
  return chain;
}

/** True when at least one AI provider is available (keyless ones count). */
export function isAnyAIProviderConfigured(): boolean {
  return getAllAIConfigs().length > 0;
}

/** First provider in the chain, or null when there is none (keyless disabled and no keys set). */
export function getAIConfigOrNull(preferGroq = false): AIConfig | null {
  return buildProviderChain(preferGroq)[0] ?? null;
}

/**
 * Returns ALL available AI providers in priority order.
 * Used by aiComplete to fall back through providers.
 */
export function getAllAIConfigs(preferGroq = false): AIConfig[] {
  return buildProviderChain(preferGroq);
}

/**
 * Returns AI config or throws when no provider is available.
 */
export function getAIConfigOrThrow(preferGroq = false): AIConfig {
  const cfg = getAIConfigOrNull(preferGroq);
  if (!cfg) throw new Error(NO_PROVIDER_MESSAGE);
  return cfg;
}

const NO_PROVIDER_MESSAGE =
  'No AI provider available: keyless providers are disabled (AI_DISABLE_KEYLESS) and no free-tier key is set. ' +
  'Set GROQ_API_KEY, NVIDIA_API_KEY, OPENROUTER_API_KEY (":free" models only) or another key listed in .env.example';

// =============================================================================
// REQUEST PLUMBING (OpenAI-compatible providers)
// =============================================================================

/** The chat completions endpoint of an OpenAI-compatible config. */
function chatCompletionsUrl(config: AIConfig): string {
  const base = config.baseUrl || 'https://api.openai.com/v1';
  // Pollinations serves the OpenAI-compatible route at its base URL itself.
  return config.provider === 'pollinations' ? base : `${base}/chat/completions`;
}

/** Request headers. Keyless providers get no Authorization header: some reject a bogus one. */
function requestHeaders(config: AIConfig, title: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    ...(config.apiKey && { Authorization: `Bearer ${config.apiKey}` }),
    ...(config.provider === 'openrouter' && {
      'HTTP-Referer': process.env.VERCEL_URL || 'https://cryptocurrency.cv',
      'X-Title': title,
    }),
  };
}

/** One part of a multimodal user message (OpenAI chat format). */
export type ChatContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

function chatBody(
  config: AIConfig,
  systemPrompt: string,
  userPrompt: string | ChatContentPart[],
  maxTokens: number,
  temperature: number,
  extra: Record<string, unknown> = {},
): string {
  return JSON.stringify({
    model: config.model,
    messages: [
      // An empty system message is rejected outright by some providers.
      ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
      { role: 'user', content: userPrompt },
    ],
    max_tokens: maxTokens,
    temperature,
    ...extra,
    ...config.extraBody,
  });
}

/**
 * POST to a provider with a timeout. A timeout or network failure becomes an
 * AIProviderUnavailableError, so the chain moves on; an abort the caller asked
 * for is rethrown as is.
 *
 * `untilHeaders` limits the timeout to the wait for the response headers, so a
 * long stream is not cut off once it has started.
 */
async function postWithTimeout(
  config: AIConfig,
  init: { headers: Record<string, string>; body: string },
  callerSignal: AbortSignal | undefined,
  untilHeaders = false,
): Promise<Response> {
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const signal = callerSignal ? AbortSignal.any([callerSignal, controller.signal]) : controller.signal;
  try {
    return await fetch(chatCompletionsUrl(config), { method: 'POST', ...init, signal });
  } catch (err) {
    if (callerSignal?.aborted) throw err;
    const reason = controller.signal.aborted ? `timed out after ${timeoutMs} ms` : (err as Error).message;
    throw new AIProviderUnavailableError(config.provider, 504, `${config.provider} (${config.model}) unreachable: ${reason}`);
  } finally {
    if (untilHeaders) clearTimeout(timer);
    else timer.unref?.();
  }
}

/** Typed error for a non-OK response from an OpenAI-compatible provider. */
function responseError(config: AIConfig, status: number, detail: string): Error {
  const label = `${config.provider} (${config.model})`;
  if (status === 401 || status === 403) {
    return new AIAuthError(config.provider, status, `${label} authentication failed (${status}): ${detail}`);
  }
  if (status === 429 || status === 402) {
    return new AIRateLimitError(config.provider, status, `${label} rate-limited / out of quota (${status}): ${detail}`);
  }
  // 404 and 410: free tiers retire model ids without notice; the next rung still works.
  if (isProviderUnavailableStatus(status) || status === 404 || status === 410) {
    return new AIProviderUnavailableError(config.provider, status, `${label} cannot serve this request (${status}): ${detail}`);
  }
  return new Error(`AI API error: ${status} - ${detail}`);
}

/** Providers that speak the OpenAI chat completions format (all but anthropic and gemini). */
function isOpenAICompatible(config: AIConfig): boolean {
  return config.provider !== 'anthropic' && config.provider !== 'gemini';
}

// =============================================================================
// PROVIDER COOLDOWN
// =============================================================================

/**
 * A provider that answered with a billing refusal or bad credentials (the
 * Google project's "dunning decision is deny", a revoked or unfunded key) will
 * answer the same way for a while. Without a cooldown every request re-walked
 * the chain and paid that provider's round trip before failing over.
 */
const AUTH_COOLDOWN_MS = 10 * 60_000;

/**
 * A rung that answered 429/402 goes to the back of the chain for a minute. It
 * is still tried, last, so a request is never refused while some rung might
 * answer, and aiCompleteWithRetry's back-off still works when every rung is
 * throttled; but the requests in between don't each pay its round trip first.
 */
const RATE_LIMIT_BACKOFF_MS = 60_000;

const cooldownUntil = new Map<string, number>();
const rateLimitedUntil = new Map<string, number>();

/** Auth state belongs to a key: one revoked key fails on every model. */
function credentialKey(config: AIConfig): string {
  return `${config.provider}:${config.apiKey.slice(-6)}`;
}

/** Quota belongs to a key and model: Groq and OpenRouter meter each model separately. */
function quotaKey(config: AIConfig): string {
  return `${config.provider}:${config.model}:${config.apiKey.slice(-6)}`;
}

function isCoolingDown(config: AIConfig): boolean {
  const until = cooldownUntil.get(credentialKey(config));
  if (!until) return false;
  if (Date.now() < until) return true;
  cooldownUntil.delete(credentialKey(config));
  return false;
}

function coolDownAfterAuthFailure(config: AIConfig): void {
  cooldownUntil.set(credentialKey(config), Date.now() + AUTH_COOLDOWN_MS);
}

function isRateLimited(config: AIConfig): boolean {
  const until = rateLimitedUntil.get(quotaKey(config));
  if (!until) return false;
  if (Date.now() < until) return true;
  rateLimitedUntil.delete(quotaKey(config));
  return false;
}

function backOffAfterRateLimit(config: AIConfig): void {
  rateLimitedUntil.set(quotaKey(config), Date.now() + RATE_LIMIT_BACKOFF_MS);
}

/** Test hook: forget every cooldown and back-off. */
export function resetAIProviderCooldowns(): void {
  cooldownUntil.clear();
  rateLimitedUntil.clear();
}

/**
 * The chain for one call: excluded providers removed, rungs that refused on
 * auth within the cooldown removed, recently rate-limited rungs moved last.
 */
function chainForCall(
  preferGroq: boolean,
  exclude: AIProvider[] = [],
  chain: AIConfig[] = getAllAIConfigs(preferGroq),
): { configs: AIConfig[]; skipped: Error[] } {
  const skipped: Error[] = [];
  const ready: AIConfig[] = [];
  const throttled: AIConfig[] = [];
  for (const config of chain) {
    if (exclude.includes(config.provider)) continue;
    if (isCoolingDown(config)) {
      skipped.push(new Error(`${config.provider} skipped: refused by billing or auth within the last 10 minutes`));
      continue;
    }
    (isRateLimited(config) ? throttled : ready).push(config);
  }
  return { configs: [...ready, ...throttled], skipped };
}

/** Record what a refusal says about a rung, for the next calls. */
function noteRefusal(config: AIConfig, err: Error): void {
  if (err instanceof AIAuthError || err.name === 'GroqAuthError') coolDownAfterAuthFailure(config);
  else if (err instanceof AIRateLimitError || err.name === 'GroqRateLimitError') backOffAfterRateLimit(config);
}

/** True for the refusals that move the chain on to the next rung. */
function isSkippable(err: unknown): err is Error {
  return (
    err instanceof AIAuthError ||
    err instanceof AIRateLimitError ||
    err instanceof AIProviderUnavailableError ||
    (err instanceof Error && (err.name === 'GroqAuthError' || err.name === 'GroqRateLimitError'))
  );
}

/**
 * Thrown when every configured provider was skipped. Extends AIAuthError so
 * existing `instanceof AIAuthError` handlers still map it to a 503, but its
 * message says what actually happened (usually quota or billing, rarely keys).
 */
export class AIAllProvidersUnavailableError extends AIAuthError {
  constructor(reasons: string[]) {
    super(
      'groq',
      503,
      `AI service temporarily unavailable: every configured provider is out of quota, refused by billing or unreachable (${reasons.join('; ')})`,
    );
    this.name = 'AIAuthError';
  }
}

/** Error names that mean an upstream AI provider refused or could not serve the request. */
const AI_UNAVAILABLE_ERROR_NAMES: ReadonlySet<string> = new Set([
  'AIAuthError',
  'AIRateLimitError',
  'AIProviderUnavailableError',
  'GroqAuthError',
  'GroqRateLimitError',
]);

/**
 * True when `error` is a provider-side refusal (quota, billing, auth, request
 * too large, outage) rather than a fault in the calling code. Routes answer
 * these with a retryable 503 instead of a 500. Matched by name so Groq's error
 * classes need no import here (groq.ts is imported by this module).
 */
export function isAIUnavailableError(error: unknown): boolean {
  return error instanceof Error && AI_UNAVAILABLE_ERROR_NAMES.has(error.name);
}

/** Public copy for a 503 caused by AIAllProvidersUnavailableError. */
export const AI_UNAVAILABLE_MESSAGE =
  'AI service temporarily unavailable: every AI provider is out of quota or unreachable. Please try again later.';

// =============================================================================
// COMPLETION
// =============================================================================

/**
 * Generic AI completion over the free provider chain. Tries each rung in
 * order and moves on when one refuses (auth, quota, outage, timeout, empty
 * answer). Other errors (a 400 for a malformed request) propagate at once.
 */
export async function aiComplete(
  systemPrompt: string,
  userPrompt: string,
  options: AICompleteOptions = {},
  preferGroq = false
): Promise<string> {
  const { configs, skipped } = chainForCall(preferGroq, options.excludeProviders);
  if (configs.length === 0 && skipped.length === 0) throw new Error(NO_PROVIDER_MESSAGE);

  const skipErrors: Error[] = [...skipped];
  for (const config of configs) {
    try {
      return await aiCompleteWithConfig(config, systemPrompt, userPrompt, options);
    } catch (err) {
      if (!isSkippable(err)) throw err;
      console.warn(`AI provider ${config.provider} (${config.model}) unavailable (${err.name}), trying next provider...`, err.message);
      noteRefusal(config, err);
      skipErrors.push(err);
    }
  }

  // Every provider was skipped (quota, billing, auth, or can't serve this request)
  throw new AIAllProvidersUnavailableError(skipErrors.map((e) => e.message));
}

// =============================================================================
// VISION
// =============================================================================

/**
 * Free rungs that read images, each checked live with a chart image
 * (2026-12-17): Nemotron Super VL on OpenRouter ':free' and on Kilo's keyless
 * pool, then Gemma 4 on OpenRouter ':free'. NVIDIA NIM does not serve Super VL
 * (404); Cloudflare's vision model needs a license acceptance per account.
 */
const VISION_SUPER_VL_MODEL = 'nvidia/nemotron-3.5-super-vl:free';
const VISION_GEMMA_MODEL = 'google/gemma-4-31b-it:free';

/** The free vision chain, in order. Gemini and the paid providers are tried by callers that need them. */
export function buildVisionChain(): AIConfig[] {
  const chain: AIConfig[] = [];
  const keys = openRouterKeys();
  const openrouter = (model: string) =>
    keys.map((apiKey): AIConfig => ({ provider: 'openrouter', model, apiKey, baseUrl: 'https://openrouter.ai/api/v1', timeoutMs: 60_000 }));
  chain.push(...openrouter(VISION_SUPER_VL_MODEL));
  if (keylessEnabled()) {
    chain.push({
      provider: 'kilo',
      model: VISION_SUPER_VL_MODEL,
      apiKey: process.env.KILO_API_KEY?.trim() ?? '',
      baseUrl: KILO_URL,
      extraBody: KILO_NO_REASONING,
      timeoutMs: 60_000,
    });
  }
  chain.push(...openrouter(VISION_GEMMA_MODEL));
  return chain;
}

/**
 * Ask a question about an image over the free vision chain, with the same
 * fallback rules as aiComplete. Throws AIAllProvidersUnavailableError when no
 * rung can answer (or there is none: keyless off and no OpenRouter key).
 */
export async function aiVisionComplete(
  prompt: string,
  image: { mimeType: string; base64: string },
  options: AICompleteOptions = {},
): Promise<string> {
  const { maxTokens = 4000, temperature = 0.2, title = 'Crypto News AI' } = options;
  const { configs, skipped } = chainForCall(false, options.excludeProviders, buildVisionChain());
  const content: ChatContentPart[] = [
    { type: 'image_url', image_url: { url: `data:${image.mimeType};base64,${image.base64}` } },
    { type: 'text', text: prompt },
  ];
  const skipErrors: Error[] = [...skipped];
  for (const config of configs) {
    try {
      // No response_format: not every free vision rung accepts it; the prompt asks for JSON.
      return await openAICompatComplete(config, '', content, { ...options, maxTokens, temperature, title, jsonMode: false });
    } catch (err) {
      if (!isSkippable(err)) throw err;
      console.warn(`AI vision ${config.provider} (${config.model}) unavailable (${err.name}), trying next provider...`, err.message);
      noteRefusal(config, err);
      skipErrors.push(err);
    }
  }
  throw new AIAllProvidersUnavailableError(skipErrors.length ? skipErrors.map((e) => e.message) : ['no free vision provider available']);
}

/**
 * Internal: execute a completion against a specific provider config.
 */
async function aiCompleteWithConfig(
  config: AIConfig,
  systemPrompt: string,
  userPrompt: string,
  options: AICompleteOptions = {}
): Promise<string> {
  const { maxTokens = 1000, temperature = 0.3, jsonMode = false, title = 'Crypto News AI' } = options;

  if (config.provider === 'anthropic') {
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': config.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: config.model,
        max_tokens: maxTokens,
        system: systemPrompt,
        messages: [{ role: 'user', content: userPrompt }],
      }),
      signal: options.signal,
    });

    if (!response.ok) {
      if (response.status === 401) {
        throw new AIAuthError('anthropic', 401, `Anthropic API authentication failed: ${response.status}`);
      }
      if (response.status === 429 || response.status === 402) {
        throw new AIRateLimitError('anthropic', response.status, `Anthropic rate-limited / out of quota: ${response.status}`);
      }
      if (isProviderUnavailableStatus(response.status)) {
        throw new AIProviderUnavailableError(
          'anthropic',
          response.status,
          `Anthropic cannot serve this request (${response.status})`,
        );
      }
      throw new Error(`Anthropic API error: ${response.status}`);
    }

    const data = await response.json();
    return data.content[0].text;
  }

  // Google Gemini API
  if (config.provider === 'gemini') {
    const { GoogleGenerativeAI } = await import('@google/generative-ai');
    const genAI = new GoogleGenerativeAI(config.apiKey);
    const model = genAI.getGenerativeModel({
      model: config.model,
      generationConfig: {
        maxOutputTokens: maxTokens,
        temperature,
        ...(jsonMode && { responseMimeType: 'application/json' }),
      },
      systemInstruction: systemPrompt,
    });
    try {
      const result = await model.generateContent(userPrompt);
      return result.response.text();
    } catch (err) {
      throw classifyGeminiError(err);
    }
  }

  // Every other provider speaks the OpenAI chat completions format.
  return openAICompatComplete(config, systemPrompt, userPrompt, { ...options, maxTokens, temperature, jsonMode, title });
}

/** One completion against an OpenAI-compatible rung; typed errors for every refusal. */
async function openAICompatComplete(
  config: AIConfig,
  systemPrompt: string,
  userContent: string | ChatContentPart[],
  options: AICompleteOptions & { maxTokens: number; temperature: number; title: string },
): Promise<string> {
  const { maxTokens, temperature, jsonMode = false, title } = options;
  const response = await postWithTimeout(
    config,
    {
      headers: requestHeaders(config, title),
      body: chatBody(config, systemPrompt, userContent, maxTokens, temperature, jsonMode ? { response_format: { type: 'json_object' } } : {}),
    },
    options.signal,
  );

  if (!response.ok) {
    throw responseError(config, response.status, await response.text().catch(() => ''));
  }

  const data = await response.json();
  const content: unknown = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || content.trim() === '') {
    // Reasoning models can spend the whole budget thinking and answer nothing;
    // an empty answer is useless to every caller, so let the next rung try.
    throw new AIProviderUnavailableError(config.provider, 502, `${config.provider} (${config.model}) returned an empty answer`);
  }
  return content;
}

// =============================================================================
// STREAMING
// =============================================================================

/**
 * Open a streaming completion on the first rung that answers OK, walking the
 * same chain as aiComplete. Returns null when no OpenAI-compatible rung
 * answered; callers then fall back to a buffered completion, which also
 * covers Gemini and Anthropic.
 */
async function openCompletionStream(
  systemPrompt: string,
  userPrompt: string,
  maxTokens: number,
  temperature: number,
  title: string,
  preferGroq: boolean,
  callerSignal?: AbortSignal,
): Promise<Response | null> {
  for (const config of chainForCall(preferGroq).configs) {
    if (!isOpenAICompatible(config)) continue;
    let response: Response;
    try {
      response = await postWithTimeout(
        config,
        {
          headers: requestHeaders(config, title),
          body: chatBody(config, systemPrompt, userPrompt, maxTokens, temperature, { stream: true }),
        },
        callerSignal,
        true,
      );
    } catch (err) {
      if (!isSkippable(err)) throw err;
      continue;
    }
    if (response.ok && response.body) return response;
    const err = responseError(config, response.status, await response.text().catch(() => ''));
    if (!isSkippable(err)) throw err;
    console.warn(`AI stream: ${err.message}, trying next provider...`);
    noteRefusal(config, err);
  }
  return null;
}

/** Yield the `delta.content` tokens of an OpenAI-compatible SSE response. */
async function* streamTokens(response: Response): AsyncGenerator<string> {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const text = line.trim();
        if (!text.startsWith('data: ')) continue;
        const data = text.slice(6).trim();
        if (data === '[DONE]') return;
        try {
          const token = JSON.parse(data).choices?.[0]?.delta?.content;
          if (token) yield token;
        } catch {
          // malformed chunk — skip
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

/**
 * Streaming AI completion — returns a ReadableStream<string> where each
 * chunk is a ready-to-send SSE string (`data: {"token":"..."}\n\n`).
 * The terminal frame is `data: [DONE]\n\n`.
 *
 * Streams from the first OpenAI-compatible rung that answers; when none does,
 * falls back to one buffered chunk from aiComplete (which also tries Gemini).
 */
export function aiCompleteStream(
  systemPrompt: string,
  userPrompt: string,
  options: AICompleteOptions = {},
  preferGroq = false
): ReadableStream<string> {
  const { maxTokens = 2048, temperature = 0.3, title = 'Crypto News AI' } = options;
  return new ReadableStream<string>({
    async start(controller) {
      try {
        const response = await openCompletionStream(systemPrompt, userPrompt, maxTokens, temperature, title, preferGroq, options.signal);
        if (response) {
          for await (const token of streamTokens(response)) {
            controller.enqueue(`data: ${JSON.stringify({ token })}\n\n`);
          }
        } else {
          const text = await aiComplete(systemPrompt, userPrompt, options, preferGroq);
          controller.enqueue(`data: ${JSON.stringify({ token: text })}\n\n`);
        }
      } catch (err) {
        controller.error(err);
        return;
      }
      controller.enqueue('data: [DONE]\n\n');
      controller.close();
    },
  });
}

/**
 * Stream AI completion responses as raw text chunks (UTF-8 bytes).
 *
 * Streams from the first OpenAI-compatible rung that answers; when none does,
 * falls back to one buffered chunk from aiComplete (which also tries Gemini).
 */
export async function aiStream(
  systemPrompt: string,
  userPrompt: string,
  options: AICompleteOptions = {},
  preferGroq = false
): Promise<ReadableStream<Uint8Array>> {
  const { maxTokens = 2000, temperature = 0.3, title = 'Crypto News AI' } = options;
  const encoder = new TextEncoder();
  const response = await openCompletionStream(systemPrompt, userPrompt, maxTokens, temperature, title, preferGroq, options.signal);

  if (!response) {
    const text = await aiComplete(systemPrompt, userPrompt, { ...options, maxTokens }, preferGroq);
    return new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(text));
        controller.close();
      },
    });
  }

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const token of streamTokens(response)) controller.enqueue(encoder.encode(token));
      } finally {
        controller.close();
      }
    },
  });
}

/**
 * aiComplete with automatic retry + exponential back-off.
 * Useful for rate-limited providers (OpenAI, Anthropic) under heavy load.
 */
export async function aiCompleteWithRetry(
  systemPrompt: string,
  userPrompt: string,
  options: AICompleteOptions = {},
  preferGroq = false,
  maxRetries = 3
): Promise<string> {
  let lastError: Error | undefined;
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      return await aiComplete(systemPrompt, userPrompt, options, preferGroq);
    } catch (err) {
      lastError = err as Error;
      const isRateLimit = lastError.message.includes('429') || lastError.message.includes('rate');
      const isTransient = lastError.message.includes('502') || lastError.message.includes('503') || lastError.message.includes('timeout');
      if (!isRateLimit && !isTransient) throw lastError; // non-retryable
      const delay = Math.min(1000 * 2 ** attempt + Math.random() * 500, 10000);
      await new Promise(r => setTimeout(r, delay));
    }
  }
  throw lastError;
}

/**
 * JSON prompt helper — returns parsed JSON using the multi-provider fallback chain.
 * Drop-in replacement for `promptGroqJson` with automatic provider failover on auth errors.
 */
export async function promptAIJson<T>(
  systemPrompt: string,
  userPrompt: string,
  options: AICompleteOptions = {},
  preferGroq = true
): Promise<T> {
  const raw = await aiComplete(
    systemPrompt + '\n\nAlways respond with valid JSON only, no markdown.',
    userPrompt,
    { ...options, jsonMode: true },
    preferGroq
  );
  return parseGroqJson<T>(raw);
}

/**
 * Cached JSON prompt helper — caches responses for efficiency.
 * Drop-in replacement for `promptGroqJsonCached` with automatic provider failover.
 */
export async function promptAIJsonCached<T>(
  cachePrefix: string,
  systemPrompt: string,
  userPrompt: string,
  options: AICompleteOptions = {},
  preferGroq = true
): Promise<T> {
  const promptHash = simpleHash(systemPrompt + userPrompt);
  const cacheKey = generateCacheKey(cachePrefix, { hash: promptHash });
  const ttl = AI_CACHE_TTL[cachePrefix as keyof typeof AI_CACHE_TTL] || AI_CACHE_TTL.default;

  return withCache(aiCache, cacheKey, ttl, async () => {
    return promptAIJson<T>(systemPrompt, userPrompt, options, preferGroq);
  });
}

/**
 * Check if any AI provider is configured (Groq, OpenAI, Anthropic, Gemini, or OpenRouter).
 */
export function isAIConfigured(): boolean {
  return getAIConfigOrNull() !== null;
}
