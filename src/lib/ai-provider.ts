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
import { aiCache, generateCacheKey, staleCache, withCache } from './cache';
// Shared defaults. Read the env var here rather than trusting the module-level
// constant alone: a constant is resolved once at import, so a process that sets
// (or a test that overrides) MODEL after this module loads would otherwise be
// silently ignored. The constant stays the single place a default lives.
import { ANTHROPIC_MODEL, GEMINI_MODEL, GROQ_MODEL, OPENAI_MODEL } from './ai-models';
import { PAID_MAX_PRICE, reservePaidSpend, worstCaseCostUsd } from './paid-ai-budget';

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

/** The provider does not serve this model any more. Asking again soon gets the same answer. */
class AIModelGoneError extends AIProviderUnavailableError {}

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
  if (/\[(408|413|422|5\d\d) |too large|payload size|deadline|unavailable|internal error|abort|timed? ?out/i.test(message)) {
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
  /** Billed per token, within the budget in paid-ai-budget: see paidOpenRouterRung. */
  metered?: boolean;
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
  /** Longest one provider may take; see rungTimeoutMs for the default. */
  timeoutMs?: number;
  /** Longest the whole chain may take, all providers together; see chainBudgetMs for the default. */
  budgetMs?: number;
  /**
   * Providers to leave out of the chain for this call, e.g. a caller that
   * already tried Groq directly and is falling back to everything else.
   */
  excludeProviders?: AIProvider[];
  /**
   * Also try rungs that are cooling down after a quota refusal or an outage,
   * last. For callers that wait between attempts on purpose (aiCompleteWithRetry).
   */
  retryCoolingRungs?: boolean;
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
 * OpenRouter models, every one with the ':free' suffix so these rungs can never
 * be billed. A saturated free model throttles every key at once, so more models,
 * not more keys, keep this rung serving. Order and pins measured 2026-12-28:
 * both Nemotrons answer in 1 to 2 s, Gemma is often throttled upstream, and
 * Nemotron Ultra ':free' is still listed but answers 404.
 */
export const OPENROUTER_FREE_MODELS: readonly string[] = Object.freeze([
  'nvidia/nemotron-3.5-super-vl:free',
  'nvidia/nemotron-3.5-lightning:free',
  'google/gemma-4-31b-it:free',
]);

const NVIDIA_URL = 'https://integrate.api.nvidia.com/v1';
const NVIDIA_ULTRA_MODEL = 'nvidia/nemotron-3-ultra-550b-a55b';
const NVIDIA_LIGHTNING_MODEL = 'nvidia/nemotron-3.5-lightning-30b-a3b';
/** Nemotron 3 reasons by default; with thinking off the answer lands in `content`. */
const NVIDIA_NO_THINK = Object.freeze({ chat_template_kwargs: { enable_thinking: false } });
const SAMBANOVA_MODEL = 'Meta-Llama-3.3-70B-Instruct';
const MISTRAL_MODEL = 'mistral-small-latest';
const ZAI_MODEL = 'glm-4.7-flash';
const CLOUDFLARE_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
const HUGGINGFACE_MODEL = 'meta-llama/Llama-3.3-70B-Instruct';

/**
 * Kilo Code's keyless free pool, on Kilo's own NVIDIA capacity (about 200
 * requests/hour per IP). Nemotron 3 Ultra ':free' left it: Kilo answers 404
 * `unavailable_model` (checked 2027-01-01).
 */
const KILO_URL = 'https://api.kilo.ai/api/gateway';
export const KILO_FREE_MODELS: readonly string[] = Object.freeze([
  'nvidia/nemotron-3.5-super-vl:free',
  'nvidia/nemotron-3.5-lightning:free',
]);
/** OpenRouter's and Kilo's switch for a model's hidden reasoning. */
const NO_REASONING = Object.freeze({ reasoning: { enabled: false } });

/** OVHcloud AI Endpoints anonymous lane: keyless, about 2 requests/minute per IP. */
const OVH_URL = 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1';
const OVH_MODEL = 'Meta-Llama-3_3-70B-Instruct';

const POLLINATIONS_URL = 'https://text.pollinations.ai/openai';
const POLLINATIONS_MODEL = 'openai-fast';
const LLM7_URL = 'https://api.llm7.io/v1';
const LLM7_MODEL = 'gemma4:31b';
const SILICONFLOW_MODEL = 'Qwen/Qwen3-8B';

/**
 * Longest a single text request may take. One stalled rung used to hold a
 * request for 25 to 30 s; the next rung usually answers in under two.
 * AI_PROVIDER_TIMEOUT_MS overrides it for deployments with slower models.
 * The vision chain sets its own, longer limit.
 */
export const AI_REQUEST_TIMEOUT_MS = Number(process.env.AI_PROVIDER_TIMEOUT_MS) || 6_000;

/**
 * Limit for a free rung after the first one tried, and for every rung when a
 * route asks for it: by then the caller has already waited.
 */
export const AI_FALLBACK_TIMEOUT_MS = Number(process.env.AI_PROVIDER_TIMEOUT_MS) || 4_000;

/** Longest the chain may take in all, so that several slow rungs cannot add up to a hung request. */
export const AI_CHAIN_BUDGET_MS = 8_000;

/** With less than this left of the budget, asking another rung is pointless. */
const MIN_RUNG_MS = 250;

/** A stream that sends no bytes for this long is given up. */
const AI_STREAM_STALL_MS = 10_000;

/**
 * Limit for jobs that write a lot and that nobody waits on for an instant
 * answer (translations, article summaries, blog posts, chart analysis). At 100
 * tokens a second, 3,000 tokens take 30 s; six would cut every one of them off.
 */
export const AI_LONG_REQUEST_TIMEOUT_MS = Math.max(30_000, AI_REQUEST_TIMEOUT_MS);

/** Output budgets above this get the long limit without asking for it. */
const LONG_ANSWER_TOKENS = 2_500;

/** How long one provider may take to write up to `maxTokens`. */
export function requestTimeoutMs(maxTokens: number, base = AI_REQUEST_TIMEOUT_MS): number {
  return maxTokens > LONG_ANSWER_TOKENS ? Math.max(base, AI_LONG_REQUEST_TIMEOUT_MS) : base;
}

/**
 * How long `rung` may take. The first rung and the paid ones (billed even when
 * cut off) get AI_REQUEST_TIMEOUT_MS, the other free ones AI_FALLBACK_TIMEOUT_MS.
 */
function rungTimeoutMs(rung: AIConfig, isFirst: boolean, maxTokens: number, options: AICompleteOptions): number {
  const patient = isFirst || rung.metered || PAID_PROVIDERS.has(rung.provider);
  return (
    options.timeoutMs ??
    rung.timeoutMs ??
    requestTimeoutMs(maxTokens, patient ? AI_REQUEST_TIMEOUT_MS : AI_FALLBACK_TIMEOUT_MS)
  );
}

/**
 * How long a whole call may take. Calls that allow one provider more than
 * AI_CHAIN_BUDGET_MS are long jobs nobody waits on, and have no overall limit
 * unless they set one.
 */
function chainBudgetMs(maxTokens: number, options: AICompleteOptions): number {
  if (options.budgetMs !== undefined) return options.budgetMs;
  const perProvider = options.timeoutMs ?? requestTimeoutMs(maxTokens);
  return perProvider > AI_CHAIN_BUDGET_MS ? Infinity : AI_CHAIN_BUDGET_MS;
}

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

/**
 * One OpenRouter rung. Nemotron reasons by default and spends a short answer's
 * whole budget on it (120 tokens gave a cut-off or empty answer), so reasoning
 * is switched off there. Only there: some other models answer 400 to the switch.
 */
function openRouterRung(model: string, apiKey: string): AIConfig {
  return {
    provider: 'openrouter',
    model,
    apiKey,
    baseUrl: 'https://openrouter.ai/api/v1',
    ...(model.startsWith('nvidia/nemotron') && { extraBody: NO_REASONING }),
  };
}

/**
 * The paid OpenRouter backstop, or null. Off unless OPENROUTER_PAID_MODEL names
 * a model. It bills OPENROUTER_API_KEY only, never a fallback key. Every call
 * reserves its cost first (see paid-ai-budget) and carries a price ceiling: an
 * uncapped paid default once drained the account's credits one call at a time.
 */
function paidOpenRouterRung(): AIConfig | null {
  const model = process.env.OPENROUTER_PAID_MODEL?.trim();
  const apiKey = envList('OPENROUTER_API_KEY')[0];
  if (!model || model.endsWith(':free') || !apiKey) return null;
  const rung = openRouterRung(model, apiKey);
  return { ...rung, extraBody: { ...rung.extraBody, provider: { max_price: PAID_MAX_PRICE } }, metered: true };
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
      chain.push(openRouterRung(model, apiKey));
    }
  }
  // 5. NVIDIA NIM developer tier: the largest free model in the chain.
  for (const apiKey of nvidiaKeys) {
    chain.push({ provider: 'nvidia', model: NVIDIA_ULTRA_MODEL, apiKey, baseUrl: NVIDIA_URL, extraBody: NVIDIA_NO_THINK });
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
      chain.push({ provider: 'kilo', model, apiKey: process.env.KILO_API_KEY?.trim() ?? '', baseUrl: KILO_URL, extraBody: NO_REASONING });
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
    chain.push({ provider: 'nvidia', model: NVIDIA_LIGHTNING_MODEL, apiKey, baseUrl: NVIDIA_URL, extraBody: NVIDIA_NO_THINK });
  }
  for (const apiKey of groqKeys) {
    chain.push({ provider: 'groq', model: GROQ_INSTANT_MODEL, apiKey, baseUrl: 'https://api.groq.com/openai/v1', extraBody: GROQ_REASONING_LOW });
  }
  // Paid backstops: only when a deployment turns them on, on purpose.
  const paidOpenRouter = paidOpenRouterRung();
  if (paidOpenRouter) chain.push(paidOpenRouter);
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

/** The endpoint a config's completions are posted to. */
function chatCompletionsUrl(config: AIConfig): string {
  if (config.provider === 'anthropic') return 'https://api.anthropic.com/v1/messages';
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
  const timeoutMs = config.timeoutMs ?? AI_REQUEST_TIMEOUT_MS;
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

/**
 * Parse an OK response. The timeout still runs while the body downloads, and a
 * gateway can answer 200 with an HTML error page; both used to surface as
 * untyped errors that ended the chain instead of moving it on.
 */
async function readAnswer(config: AIConfig, response: Response, callerSignal: AbortSignal | undefined) {
  try {
    return await response.json();
  } catch (err) {
    if (callerSignal?.aborted) throw err;
    throw new AIProviderUnavailableError(config.provider, 504, `${config.provider} (${config.model}) sent no complete answer: ${(err as Error).message}`);
  }
}

/** Providers' own words for a model they no longer serve, for those that answer 400 instead of 404. */
const MODEL_GONE = /unavailable_model|model_not_found|model_decommissioned/i;

/** Typed error for a non-OK response from an OpenAI-compatible provider. */
function responseError(config: AIConfig, status: number, detail: string): Error {
  const label = `${config.provider} (${config.model})`;
  if (status === 401 || status === 403) {
    return new AIAuthError(config.provider, status, `${label} authentication failed (${status}): ${detail}`);
  }
  if (status === 429 || status === 402) {
    return new AIRateLimitError(config.provider, status, `${label} rate-limited / out of quota (${status}): ${detail}`);
  }
  // Free tiers retire model ids without notice; the next rung still works.
  if (status === 404 || status === 410 || (status === 400 && MODEL_GONE.test(detail))) {
    return new AIModelGoneError(config.provider, status, `${label} is not served any more (${status}): ${detail}`);
  }
  if (isProviderUnavailableStatus(status)) {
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
 * A rung that answered 429/402 is out of quota and is skipped for five
 * minutes. Asking it again on every request cost a round trip per rung, about
 * 6 s per call once most of the free tiers were spent.
 */
const QUOTA_COOLDOWN_MS = 5 * 60_000;

/**
 * A rung that timed out or answered 5xx is skipped for a minute, and for two
 * when it fails again on its next try. With the other rungs out of quota, one
 * stalled provider at the end of the chain otherwise costs every request its
 * full timeout.
 */
const OUTAGE_COOLDOWN_MS = 60_000;
const REPEATED_OUTAGE_COOLDOWN_MS = 2 * 60_000;

/** An outage this soon after the last one, with no answer in between, is a repeated one. */
const REPEATED_OUTAGE_WINDOW_MS = 5 * 60_000;

/** A model the provider no longer serves (404) is skipped for half an hour: it rarely comes back. */
const RETIRED_COOLDOWN_MS = 30 * 60_000;

const authCooldownUntil = new Map<string, number>();
const quotaCooldownUntil = new Map<string, number>();
const outageCooldownUntil = new Map<string, number>();
const retiredCooldownUntil = new Map<string, number>();
const lastOutageAt = new Map<string, number>();

/** The part of a config that identifies a rung. */
type Rung = Pick<AIConfig, 'provider' | 'model' | 'apiKey'>;

type CooldownReason = 'auth' | 'quota' | 'outage' | 'retired';

/** Auth state belongs to a key: one revoked key fails on every model. */
function credentialKey(rung: Rung): string {
  return `${rung.provider}:${rung.apiKey.slice(-6)}`;
}

/** Everything else belongs to a key and model: Groq and OpenRouter meter each model separately. */
function quotaKey(rung: Rung): string {
  return `${rung.provider}:${rung.model}:${rung.apiKey.slice(-6)}`;
}

function isActive(until: Map<string, number>, key: string): boolean {
  const end = until.get(key);
  if (end === undefined) return false;
  if (Date.now() < end) return true;
  until.delete(key);
  return false;
}

/**
 * Why a rung is being skipped right now, or null when it may be tried. Shared
 * with groq.ts, so a refusal seen by either client spares both.
 */
export function rungCooldown(rung: Rung): CooldownReason | null {
  if (isActive(authCooldownUntil, credentialKey(rung))) return 'auth';
  if (isActive(retiredCooldownUntil, quotaKey(rung))) return 'retired';
  if (isActive(quotaCooldownUntil, quotaKey(rung))) return 'quota';
  if (isActive(outageCooldownUntil, quotaKey(rung))) return 'outage';
  return null;
}

/** Start the cooldown for a rung that refused or did not answer. */
export function coolDownRung(rung: Rung, reason: CooldownReason): void {
  const now = Date.now();
  const key = quotaKey(rung);
  if (reason === 'auth') authCooldownUntil.set(credentialKey(rung), now + AUTH_COOLDOWN_MS);
  else if (reason === 'quota') quotaCooldownUntil.set(key, now + QUOTA_COOLDOWN_MS);
  else if (reason === 'retired') retiredCooldownUntil.set(key, now + RETIRED_COOLDOWN_MS);
  // Concurrent requests report the same outage: only the first one starts the cooldown.
  else if (!isActive(outageCooldownUntil, key)) {
    const repeated = now - (lastOutageAt.get(key) ?? -Infinity) < REPEATED_OUTAGE_WINDOW_MS;
    outageCooldownUntil.set(key, now + (repeated ? REPEATED_OUTAGE_COOLDOWN_MS : OUTAGE_COOLDOWN_MS));
    lastOutageAt.set(key, now);
  }
}

/** A rung that answered is healthy, whatever it did before. */
function noteAnswer(rung: Rung): void {
  const key = quotaKey(rung);
  outageCooldownUntil.delete(key);
  retiredCooldownUntil.delete(key);
  lastOutageAt.delete(key);
}

/** Test hook: forget every cooldown and back-off. */
export function resetAIProviderCooldowns(): void {
  authCooldownUntil.clear();
  quotaCooldownUntil.clear();
  outageCooldownUntil.clear();
  retiredCooldownUntil.clear();
  lastOutageAt.clear();
}

const COOLDOWN_LABELS: Record<Exclude<CooldownReason, 'auth'>, string> = {
  quota: 'out of quota within the last 5 minutes',
  outage: 'no answer within the last minutes',
  retired: 'model not served within the last 30 minutes',
};

/**
 * The chain for one call, without excluded providers and cooling rungs. With
 * `retryCoolingRungs`, rungs cooling after a quota refusal or outage come last;
 * a retired model is asked again only when there is no other rung at all.
 */
function chainForCall(
  preferGroq: boolean,
  options: Pick<AICompleteOptions, 'excludeProviders' | 'retryCoolingRungs'> = {},
  chain: AIConfig[] = getAllAIConfigs(preferGroq),
): { configs: AIConfig[]; skipped: Error[] } {
  const skipped: Error[] = [];
  const ready: AIConfig[] = [];
  const last: AIConfig[] = [];
  const retired: AIConfig[] = [];
  for (const config of chain) {
    if (options.excludeProviders?.includes(config.provider)) continue;
    const cooldown = rungCooldown(config);
    if (cooldown === 'auth') {
      skipped.push(new Error(`${config.provider} skipped: refused by billing or auth within the last 10 minutes`));
    } else if (cooldown && (cooldown === 'retired' || !options.retryCoolingRungs)) {
      if (cooldown === 'retired') retired.push(config);
      skipped.push(new Error(`${config.provider} (${config.model}) skipped: ${COOLDOWN_LABELS[cooldown]}`));
    } else {
      (cooldown ? last : ready).push(config);
    }
  }
  const configs = [...ready, ...last];
  return { configs: configs.length === 0 && options.retryCoolingRungs ? retired : configs, skipped };
}

/** Record what a refusal says about a rung, for the next calls. */
function noteRefusal(config: AIConfig, err: Error): void {
  if (err instanceof AIAuthError || err.name === 'GroqAuthError') coolDownRung(config, 'auth');
  else if (err instanceof AIRateLimitError || err.name === 'GroqRateLimitError') coolDownRung(config, 'quota');
  else if (err instanceof AIModelGoneError) coolDownRung(config, 'retired');
  // 413 and 422 are about this request's size or shape, not the rung's health.
  else if (err instanceof AIProviderUnavailableError && err.statusCode !== 413 && err.statusCode !== 422) {
    coolDownRung(config, 'outage');
  }
}

let warnedDuringBuild = false;

/**
 * Log a refusal. The rung cools down afterwards, so it is logged about once
 * per cooldown, not once per request. A static build walks the chain from many
 * pages and workers, so there one line stands for all of them.
 */
function warnRefusal(what: string, config: AIConfig, err: Error): void {
  if (process.env.NEXT_PHASE === 'phase-production-build') {
    if (!warnedDuringBuild) console.warn('AI providers are refusing during the build; further refusals are not logged.');
    warnedDuringBuild = true;
    return;
  }
  console.warn(`${what} ${config.provider} (${config.model}) unavailable (${err.name}), trying next provider...`, err.message);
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
 * answer), until the call's time budget is spent. Other errors (a 400 for a
 * malformed request) propagate at once.
 */
export async function aiComplete(
  systemPrompt: string,
  userPrompt: string,
  options: AICompleteOptions = {},
  preferGroq = false
): Promise<string> {
  const { configs, skipped } = chainForCall(preferGroq, options);
  if (configs.length === 0 && skipped.length === 0) throw new Error(NO_PROVIDER_MESSAGE);

  const { maxTokens = 1000 } = options;
  const budgetMs = chainBudgetMs(maxTokens, options);
  const deadline = Date.now() + budgetMs;
  const skipErrors: Error[] = [...skipped];
  for (const [index, config] of configs.entries()) {
    const startedAt = Date.now();
    const limitMs = rungTimeoutMs(config, index === 0, maxTokens, options);
    const timeoutMs = Math.min(limitMs, deadline - startedAt);
    if (timeoutMs < MIN_RUNG_MS) {
      skipErrors.push(new Error(`time budget of ${budgetMs} ms spent, ${configs.length - index} providers not asked`));
      break;
    }
    try {
      const answer = await aiCompleteWithConfig({ ...config, timeoutMs }, systemPrompt, userPrompt, options);
      noteAnswer(config);
      return answer;
    } catch (err) {
      if (!isSkippable(err)) throw err;
      warnRefusal('AI provider', config, err);
      // A rung cut off early by the budget, not by its own limit, may be fine.
      const cutShort = timeoutMs < limitMs && Date.now() - startedAt >= timeoutMs - 10;
      if (!cutShort) noteRefusal(config, err);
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
    keys.map((apiKey): AIConfig => ({ ...openRouterRung(model, apiKey), timeoutMs: 60_000 }));
  chain.push(...openrouter(VISION_SUPER_VL_MODEL));
  if (keylessEnabled()) {
    chain.push({
      provider: 'kilo',
      model: VISION_SUPER_VL_MODEL,
      apiKey: process.env.KILO_API_KEY?.trim() ?? '',
      baseUrl: KILO_URL,
      extraBody: NO_REASONING,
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
  const { configs, skipped } = chainForCall(false, options, buildVisionChain());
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
      warnRefusal('AI vision', config, err);
      noteRefusal(config, err);
      skipErrors.push(err);
    }
  }
  throw new AIAllProvidersUnavailableError(skipErrors.length ? skipErrors.map((e) => e.message) : ['no free vision provider available']);
}

/**
 * Internal: execute a completion against a specific provider config, within its `timeoutMs`.
 */
async function aiCompleteWithConfig(
  config: AIConfig & { timeoutMs: number },
  systemPrompt: string,
  userPrompt: string,
  options: AICompleteOptions = {}
): Promise<string> {
  const { maxTokens = 1000, temperature = 0.3, jsonMode = false, title = 'Crypto News AI' } = options;

  if (config.provider === 'anthropic') {
    const response = await postWithTimeout(
      config,
      {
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
      },
      options.signal,
    );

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

    const data = await readAnswer(config, response, options.signal);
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
    }, { timeout: config.timeoutMs });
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
  const body = chatBody(config, systemPrompt, userContent, maxTokens, temperature, jsonMode ? { response_format: { type: 'json_object' } } : {});
  const reservation = config.metered ? await reservePaidSpend(worstCaseCostUsd(body, maxTokens)) : null;
  if (config.metered && !reservation) {
    throw new AIRateLimitError(config.provider, 402, `${config.provider} (${config.model}) is over the site's paid AI budget`);
  }
  // A call that times out or breaks off may still be billed, so it keeps its reservation.
  const response = await postWithTimeout(config, { headers: requestHeaders(config, title), body }, options.signal);

  if (!response.ok) {
    await reservation?.release();
    throw responseError(config, response.status, await response.text().catch(() => ''));
  }

  const data = await readAnswer(config, response, options.signal);
  await reservation?.settle(data?.usage?.cost);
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
 * answered before `deadline`; callers then fall back to a buffered completion,
 * which also covers Gemini and Anthropic.
 */
async function openCompletionStream(
  systemPrompt: string,
  userPrompt: string,
  maxTokens: number,
  temperature: number,
  title: string,
  preferGroq: boolean,
  options: AICompleteOptions,
  deadline: number,
): Promise<Response | null> {
  // A stream reports no cost to count, so the capped rung only answers buffered.
  const rungs = chainForCall(preferGroq, options).configs.filter((c) => isOpenAICompatible(c) && !c.metered);
  for (const [index, rung] of rungs.entries()) {
    // Only the wait for the headers is limited, so the length of the answer does not matter.
    const limitMs = rungTimeoutMs(rung, index === 0, 0, options);
    const timeoutMs = Math.min(limitMs, deadline - Date.now());
    if (timeoutMs < MIN_RUNG_MS) return null;
    const config = { ...rung, timeoutMs };
    let response: Response;
    try {
      response = await postWithTimeout(
        config,
        {
          headers: requestHeaders(config, title),
          body: chatBody(config, systemPrompt, userPrompt, maxTokens, temperature, { stream: true }),
        },
        options.signal,
        true,
      );
    } catch (err) {
      if (!isSkippable(err)) throw err;
      if (timeoutMs === limitMs) noteRefusal(config, err);
      continue;
    }
    if (response.ok && response.body) {
      noteAnswer(config);
      return response;
    }
    const err = responseError(config, response.status, await response.text().catch(() => ''));
    if (!isSkippable(err)) throw err;
    warnRefusal('AI stream', config, err);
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
      const chunk = await settleWithin(reader.read(), AI_STREAM_STALL_MS);
      if (!chunk) {
        reader.cancel().catch(() => {});
        throw new Error(`AI stream sent nothing for ${AI_STREAM_STALL_MS} ms`);
      }
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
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
        const deadline = Date.now() + chainBudgetMs(maxTokens, options);
        const response = await openCompletionStream(systemPrompt, userPrompt, maxTokens, temperature, title, preferGroq, options, deadline);
        if (response) {
          for await (const token of streamTokens(response)) {
            controller.enqueue(`data: ${JSON.stringify({ token })}\n\n`);
          }
        } else {
          const text = await aiComplete(systemPrompt, userPrompt, { ...options, budgetMs: deadline - Date.now() }, preferGroq);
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
  const deadline = Date.now() + chainBudgetMs(maxTokens, options);
  const response = await openCompletionStream(systemPrompt, userPrompt, maxTokens, temperature, title, preferGroq, options, deadline);

  if (!response) {
    const text = await aiComplete(systemPrompt, userPrompt, { ...options, maxTokens, budgetMs: deadline - Date.now() }, preferGroq);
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
      return await aiComplete(systemPrompt, userPrompt, { ...options, retryCoolingRungs: true }, preferGroq);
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
 * Its callers are routes with a visitor waiting, so each provider gets the short
 * fallback limit unless the caller or a long output asks for more.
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
    const timeoutMs = options.timeoutMs ?? requestTimeoutMs(options.maxTokens ?? 1000, AI_FALLBACK_TIMEOUT_MS);
    return promptAIJson<T>(systemPrompt, userPrompt, { ...options, timeoutMs }, preferGroq);
  });
}

/**
 * Check if any AI provider is configured (Groq, OpenAI, Anthropic, Gemini, or OpenRouter).
 */
export function isAIConfigured(): boolean {
  return getAIConfigOrNull() !== null;
}

// =============================================================================
// ANSWERING WITHIN A TIME BUDGET
// =============================================================================
//
// Shared by the public AI routes (/api/ask, /api/signals, /api/ai/*,
// /api/summarize). Each asks the AI for an answer and, when none arrives in
// time, answers from the headlines with the helpers in the next section.

/** Total time a public AI route may spend before it answers without the AI. */
export const ROUTE_BUDGET_MS = 5_500;

/** The same for a route that has no other answer to give, and replies 503 instead. */
export const ROUTE_DEADLINE_MS = 7_500;

/** Time limits for the AI call of a route with a visitor or a paying caller waiting. */
export const ROUTE_AI_LIMITS = Object.freeze({ timeoutMs: AI_FALLBACK_TIMEOUT_MS, budgetMs: AI_CHAIN_BUDGET_MS });

/** Seconds a client should wait before it retries after a 503 for lack of an AI. */
const RETRY_AFTER_SECONDS = 120;

/**
 * Body and init of the 503 a route sends when no provider answered:
 * `NextResponse.json(...aiUnavailableReply(details))`. `unavailable: true`
 * tells the payment gate (middleware/x402) not to charge. `details` is logged,
 * never sent: provider errors name accounts and budgets.
 */
export function aiUnavailableReply(details: string) {
  console.warn('[ai] no provider answered:', details);
  return [
    {
      success: false,
      unavailable: true,
      error: 'AI service temporarily unavailable',
      message: AI_UNAVAILABLE_MESSAGE,
      retryAfter: RETRY_AFTER_SECONDS,
    },
    { status: 503, headers: { 'Retry-After': String(RETRY_AFTER_SECONDS), 'Cache-Control': 'no-store' } },
  ] as const;
}

/** How long an AI answer is served as fresh. */
const ANSWER_TTL_SECONDS = 5 * 60;

/** How long an expired answer may still be served while a new one is made. */
const ANSWER_STALE_SECONDS = 30 * 60;

/** Why an answer was made without the AI. */
export type DegradedReason = 'ai_slow' | 'ai_unavailable' | 'ai_error';

function missReason(error: unknown): DegradedReason {
  return isAIUnavailableError(error) ? 'ai_unavailable' : 'ai_error';
}

export type BudgetedAnswer<T> = { value: T; reason?: undefined } | { value: null; reason: DegradedReason };

/** Resolves to null when `promise` has not settled within `ms`; rejects if it rejects first. */
export async function settleWithin<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), Math.max(0, ms));
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The result of `work`, or an AIAllProvidersUnavailableError when it is not
 * there by `deadline` (epoch ms). Late work carries on and may fill a cache.
 */
export async function beforeDeadline<T>(work: Promise<T>, deadline: number, what: string): Promise<T> {
  const result = await settleWithin(
    work.then((value) => ({ value })),
    deadline - Date.now(),
  );
  if (!result) throw new AIAllProvidersUnavailableError([`${what} not ready in time`]);
  return result.value;
}

/** How long after a late or failed answer nobody waits for the next try. */
const NO_WAIT_SECONDS = 5 * 60;

/**
 * An AI answer, cached and time-limited.
 *
 * - Made in the last 5 minutes: returned from memory.
 * - Made in the last 30 minutes: returned at once while a new one is made.
 * - Otherwise `produce` runs, shared by concurrent callers, and has until
 *   `deadline` (epoch ms). Past it the caller gets `ai_slow` and answers some
 *   other way; the work carries on and fills the cache for the next request.
 * - After a late or failed answer, callers in the next 5 minutes get the other
 *   answer at once while the AI is asked again in the background, so a visitor
 *   does not wait each time a provider that hangs is due for another try.
 *
 * `key` is used verbatim, so include everything the answer depends on.
 * `keepAlive` receives work that outlives the response; routes pass `after`.
 */
export async function answerWithin<T>(
  key: string,
  deadline: number,
  produce: () => Promise<T>,
  keepAlive: (work: Promise<void>) => void,
): Promise<BudgetedAnswer<T>> {
  const cacheKey = `answer:${key}`;
  const staleKey = `answer-stale:${key}`;
  const missedKey = `answer-missed:${key}`;
  const noteMiss = (reason: DegradedReason) => staleCache.set(missedKey, reason, NO_WAIT_SECONDS);
  const fresh = aiCache.get<T>(cacheKey);
  if (fresh !== null) return { value: fresh };

  const pending = withCache(
    aiCache,
    cacheKey,
    ANSWER_TTL_SECONDS,
    async () => {
      const value = await produce();
      staleCache.set(staleKey, value, ANSWER_STALE_SECONDS);
      return value;
    },
    { serveStaleOnError: false },
  );
  const finishLater = () =>
    keepAlive(
      pending.then(
        () => undefined,
        (error) => console.warn(`[ai] background answer for ${key.slice(0, 80)} failed:`, String(error)),
      ),
    );

  const stale = staleCache.get<T>(staleKey);
  if (stale !== null) {
    finishLater();
    return { value: stale };
  }

  const missed = staleCache.get<DegradedReason>(missedKey);
  if (missed !== null) {
    pending.catch((error) => noteMiss(missReason(error)));
    finishLater();
    return { value: null, reason: missed };
  }

  try {
    const value = await settleWithin(pending, deadline - Date.now());
    if (value !== null) return { value };
    noteMiss('ai_slow');
    finishLater();
    return { value: null, reason: 'ai_slow' };
  } catch (error) {
    const reason = missReason(error);
    noteMiss(reason);
    // A refusal is routine; anything else (unparseable output, a bug) is not.
    if (reason === 'ai_error') console.error(`[ai] answer for ${key.slice(0, 80)} failed:`, error);
    else console.warn(`[ai] no provider could answer ${key.slice(0, 80)}`);
    return { value: null, reason };
  }
}

/** How long to wait for the full news aggregate before also asking the curated feed. */
const FULL_NEWS_WAIT_MS = 1_500;

/**
 * News for an AI route. The full aggregate reads hundreds of feeds and can
 * take 20 s after a restart, longer than the route's whole budget, so past
 * `FULL_NEWS_WAIT_MS` the small curated feed is asked too and the first of the
 * two to answer wins. The full read continues and warms the news cache.
 */
export async function newsWithinBudget<T extends { articles: unknown[] }>(
  full: () => Promise<T>,
  curated: () => Promise<T>,
  waitMs = FULL_NEWS_WAIT_MS,
): Promise<T> {
  const primary = full();
  const quick = await settleWithin(primary.catch(() => null), waitMs);
  if (quick) return quick;
  const nonEmpty = async (news: Promise<T>) => {
    const result = await news;
    if (result.articles.length === 0) throw new Error('news feed returned no articles');
    return result;
  };
  // Both empty or failed: report what the full read says.
  return Promise.any([nonEmpty(primary), nonEmpty(curated())]).catch(() => primary);
}

// =============================================================================
// READING HEADLINES WITHOUT AN AI
// =============================================================================

/** The article fields the helpers below read. */
export interface HeadlineArticle {
  title: string;
  description?: string | null;
  source: string;
  link: string;
  pubDate: string;
  timeAgo?: string;
}

/** Highest confidence (0-100) a headline reading may claim: it is evidence, not analysis. */
export const HEURISTIC_CONFIDENCE_CAP = 45;

const POSITIVE_TERMS =
  /\b(?:surge[sd]?|surging|soar(?:s|ed|ing)?|rall(?:y|ies|ied|ying)|gain(?:s|ed)?|bullish|breakout|adopt(?:s|ed|ion)|growth|milestone|record (?:high|inflows?)|all-time high|profits?|approv(?:al|es|ed)|partner(?:s|ship)?|rebound(?:s|ed)?|recover(?:s|y|ed)?|inflows?|accumulat(?:es|ed|ing|ion)|climb(?:s|ed)?|jump(?:s|ed)?|upgrade[sd]?)\b/gi;
const NEGATIVE_TERMS =
  /\b(?:crash(?:es|ed)?|plunge[sd]?|plummet(?:s|ed)?|dump(?:s|ed|ing)?|bearish|loss(?:es)?|fail(?:s|ed|ure)?|scams?|hack(?:s|ed|er|ers)?|exploit(?:s|ed)?|fraud|lawsuits?|sue[sd]?|ban(?:s|ned)?|warn(?:s|ed|ing)?|collapse[sd]?|fears?|panic|crisis|reject(?:s|ed)?|investigat(?:es|ed|ion)|outflows?|liquidat(?:ed|ions?)|slump(?:s|ed)?|slip(?:s|ped)?|tumble[sd]?|drop(?:s|ped)?|falls?|fell|slide[sd]?|worst|sell-?off)\b/gi;

/** Tone of a text from -1 (negative) to 1 (positive), from whole-word headline terms. */
export function headlineTone(text: string): number {
  const score = (text.match(POSITIVE_TERMS)?.length ?? 0) - (text.match(NEGATIVE_TERMS)?.length ?? 0);
  return Math.max(-1, Math.min(1, score / 3));
}

export function toneLabel(tone: number): 'bullish' | 'bearish' | 'neutral' {
  if (tone > 0.1) return 'bullish';
  return tone < -0.1 ? 'bearish' : 'neutral';
}

/** Mean of a list, 0 when it is empty. */
export function mean(values: number[]): number {
  return values.length > 0 ? values.reduce((sum, v) => sum + v, 0) / values.length : 0;
}

/** Title and summary of an article as one text, without markup or feed footers. */
export function articleText(article: Pick<HeadlineArticle, 'title' | 'description'>): string {
  const description = (article.description ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/(?:^|\s)The post .* appeared first on .*$/s, '');
  return `${article.title}. ${description}`.replace(/\s+/g, ' ').trim();
}

interface ArticleReading {
  text: string;
  tone: number;
  assets: string[];
}

/** Readings by article: a request looks at the same articles once per theme, story and count. */
const articleReadings = new WeakMap<object, ArticleReading>();

/** The text, tone and named assets of an article. */
export function readingOf(article: Pick<HeadlineArticle, 'title' | 'description'>): ArticleReading {
  let reading = articleReadings.get(article);
  if (!reading) {
    const text = articleText(article);
    reading = { text, tone: headlineTone(text), assets: assetsIn(text) };
    articleReadings.set(article, reading);
  }
  return reading;
}

const ASSET_NAMES: ReadonlyArray<readonly [ticker: string, names: string]> = [
  ['BTC', 'bitcoin'],
  ['ETH', 'ethereum|ether'],
  ['SOL', 'solana'],
  ['XRP', 'ripple'],
  ['BNB', 'binance coin|bnb chain'],
  ['DOGE', 'dogecoin'],
  ['ADA', 'cardano'],
  ['AVAX', 'avalanche'],
  ['LINK', 'chainlink'],
  ['DOT', 'polkadot'],
  ['LTC', 'litecoin'],
  ['BCH', 'bitcoin cash'],
  ['TRX', 'tron'],
  ['XLM', 'stellar'],
  ['UNI', 'uniswap'],
  ['AAVE', 'aave'],
  ['ATOM', 'cosmos'],
  ['NEAR', 'near protocol'],
  ['APT', 'aptos'],
  ['SUI', 'sui network'],
  ['ARB', 'arbitrum'],
  ['OP', 'optimism'],
  ['POL', 'polygon|matic'],
  ['SHIB', 'shiba inu'],
  ['HYPE', 'hyperliquid'],
  ['ZEC', 'zcash'],
  ['XMR', 'monero'],
  ['TON', 'toncoin'],
];

const ASSET_PATTERNS = ASSET_NAMES.map(([ticker, names]) => ({
  ticker,
  name: new RegExp(`\\b(?:${names})\\b`, 'i'),
  // Case matters: "near", "link" and "op" are words, NEAR, LINK and OP are tickers.
  symbol: new RegExp(`(?:^|[^A-Za-z0-9])\\$?${ticker}(?![A-Za-z0-9])`),
}));

/** Tickers of the major assets a text names, by coin name or upper-case symbol. */
export function assetsIn(text: string): string[] {
  return ASSET_PATTERNS.filter((a) => a.name.test(text) || a.symbol.test(text)).map((a) => a.ticker);
}

/** Ticker for a coin given by name, id or symbol ("bitcoin", "btc"); upper-cases anything unknown. */
export function toTicker(coin: string): string {
  const wanted = coin.trim().replace(/^\$/, '');
  const known = ASSET_NAMES.find(
    ([ticker, names]) => ticker === wanted.toUpperCase() || names.split('|').includes(wanted.toLowerCase().replace(/-/g, ' ')),
  );
  return known ? known[0] : wanted.toUpperCase();
}

const THEMES: ReadonlyArray<{ id: string; name: string; description: string; pattern: RegExp }> = [
  { id: 'etf-flows', name: 'ETFs and institutional flows', description: 'Fund approvals, inflows and outflows, and large institutions moving into or out of crypto.', pattern: /\b(?:etfs?|etps?|inflows?|outflows?|institution(?:s|al)?|blackrock|fidelity|grayscale)\b/i },
  { id: 'regulation', name: 'Regulation and policy', description: 'Laws, agency decisions and court cases that set the rules for crypto.', pattern: /\b(?:sec|cftc|regulat\w*|legislation|lawmakers?|congress|senate|bill|mica|court|lawsuits?|licen[cs]e\w*|compliance)\b/i },
  { id: 'corporate-treasuries', name: 'Corporate treasuries', description: 'Companies and governments buying or selling crypto as a reserve asset.', pattern: /\b(?:treasur(?:y|ies)|microstrategy|metaplanet|strategic reserve|balance sheet)\b/i },
  { id: 'stablecoins', name: 'Stablecoins and payments', description: 'Stablecoin issuance, rules and use in payments.', pattern: /\b(?:stablecoins?|usdt|usdc|tether|circle|payments?|remittances?)\b/i },
  { id: 'defi', name: 'DeFi', description: 'Decentralized lending, trading and yield.', pattern: /\b(?:defi|decentrali[sz]ed finance|dex(?:es)?|lending protocol|yield|staking|liquidity pools?|tvl)\b/i },
  { id: 'layer-2', name: 'Layer 2 and scaling', description: 'Rollups and other work to make blockchains faster and cheaper.', pattern: /\b(?:layer[- ]?2s?|l2s?|rollups?|arbitrum|optimism|base network|zksync|starknet|scaling)\b/i },
  { id: 'tokenization', name: 'Tokenized real-world assets', description: 'Stocks, bonds, funds and property issued on a blockchain.', pattern: /\b(?:tokeni[sz]\w*|rwas?|real[- ]world assets?)\b/i },
  { id: 'ai-crypto', name: 'AI and crypto', description: 'AI agents, compute networks and tokens tied to artificial intelligence.', pattern: /\b(?:ai|artificial intelligence|agentic)\b/i },
  { id: 'memecoins', name: 'Memecoins', description: 'Tokens driven by jokes, communities and celebrities.', pattern: /\b(?:meme ?coins?|dogecoin|shiba inu|pepe|bonk)\b/i },
  { id: 'security', name: 'Hacks and security', description: 'Exploits, thefts, scams and the response to them.', pattern: /\b(?:hack(?:s|ed|er|ers)?|exploit(?:s|ed)?|stolen|theft|phishing|scams?|drained|vulnerabilit\w*)\b/i },
  { id: 'macro', name: 'Macro economy', description: 'Interest rates, inflation, trade and their effect on crypto.', pattern: /\b(?:fed|federal reserve|fomc|interest rates?|rate cuts?|inflation|cpi|tariffs?|recession|treasury yields?)\b/i },
  { id: 'mining', name: 'Mining', description: 'Miners, hash rate and energy.', pattern: /\b(?:min(?:ers?|ing)|hash ?rate)\b/i },
  { id: 'price-action', name: 'Price moves and positioning', description: 'Rallies, sell-offs, liquidations and technical levels.', pattern: /\b(?:price|rall(?:y|ies)|sell-?off|liquidations?|support|resistance|breakout|bull|bear|all-time high)\b/i },
  { id: 'quantum', name: 'Quantum security', description: 'Preparing blockchains for quantum computers.', pattern: /\b(?:quantum)\b/i },
];

export interface HeadlineTheme<A extends HeadlineArticle = HeadlineArticle> {
  id: string;
  name: string;
  description: string;
  articles: A[];
  /** Mean tone of its articles, -1 to 1. */
  tone: number;
  /** Change in coverage from the older half of the sample's time span to the newer, -1 to 1. */
  velocity: number;
  /** Assets its articles name, most mentioned first. */
  assets: string[];
}

/** Assets named across `articles`, most mentioned first. */
export function rankAssets(articles: HeadlineArticle[]): Array<{ ticker: string; mentions: number }> {
  const counts = new Map<string, number>();
  for (const article of articles) {
    for (const ticker of readingOf(article).assets) counts.set(ticker, (counts.get(ticker) ?? 0) + 1);
  }
  return [...counts].map(([ticker, mentions]) => ({ ticker, mentions })).sort((a, b) => b.mentions - a.mentions);
}

/**
 * How coverage of `subset` changed between the older and the newer half of
 * `sample`, -1 to 1. The halves hold equal numbers of articles, so a busy hour
 * does not make every subject look like it is growing.
 */
export function coverageVelocity(subset: HeadlineArticle[], sample: HeadlineArticle[]): number {
  return velocityAgainst(subset, newerHalf(sample));
}

/** The newer half of `sample`, or null when it is too small to compare halves. */
function newerHalf(sample: HeadlineArticle[]): Set<HeadlineArticle> | null {
  if (sample.length < 4) return null;
  const newestFirst = sample
    .map((article) => ({ article, time: Date.parse(article.pubDate) }))
    .sort((a, b) => b.time - a.time);
  return new Set(newestFirst.slice(0, Math.floor(sample.length / 2)).map((entry) => entry.article));
}

function velocityAgainst(subset: HeadlineArticle[], newer: Set<HeadlineArticle> | null): number {
  if (!newer) return 0;
  const recent = subset.filter((a) => newer.has(a)).length;
  const older = subset.length - recent;
  return Math.max(-1, Math.min(1, (recent - older) / Math.max(older, 1)));
}

/** Market themes covered by at least `minArticles` of `articles`, most covered first. */
export function headlineThemes<A extends HeadlineArticle>(articles: A[], minArticles = 2): HeadlineTheme<A>[] {
  const newer = newerHalf(articles);
  return THEMES.map(({ pattern, ...theme }) => {
    const matched = articles.filter((a) => pattern.test(readingOf(a).text));
    return {
      ...theme,
      articles: matched,
      tone: mean(matched.map((a) => readingOf(a).tone)),
      velocity: velocityAgainst(matched, newer),
      assets: rankAssets(matched).map((a) => a.ticker),
    };
  })
    .filter((theme) => theme.articles.length >= minArticles)
    .sort((a, b) => b.articles.length - a.articles.length);
}

/** `text` cut to `max` characters at a word boundary. */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max).replace(/\s+\S*$/, '')}…`;
}

/** An article's own summary, without markup or feed footers; empty when the feed gave none. */
export function articleSummary(article: Pick<HeadlineArticle, 'description'>): string {
  return articleText({ title: '', description: article.description }).replace(/^\.\s*/, '');
}

/**
 * The sentences of an article's summary. A sentence ends after a whole word and
 * before a capital, so "U.S. chip sales" and "Dec. 25" stay in one piece.
 */
export function summarySentences(article: Pick<HeadlineArticle, 'description'>): string[] {
  return articleSummary(article)
    .split(/(?<=[a-z0-9%)”"’']{2}[.!?…]["”’]?)\s+(?=["“‘]?[A-Z])/)
    .filter((sentence) => sentence.length >= 20);
}

/** First sentence of an article's summary, or null when the feed gave no usable one. */
export function firstSentence(article: Pick<HeadlineArticle, 'title' | 'description'>): string | null {
  const [sentence] = summarySentences(article);
  if (!sentence || sentence.toLowerCase().startsWith(article.title.toLowerCase())) return null;
  return clip(sentence, 280);
}

/** How many articles a prompt carries: with 200-character snippets, about 1,500 tokens. */
export const PROMPT_ARTICLES = 12;

/** Articles as compact numbered prompt lines: source, title, a short snippet and age. */
export function promptLines(articles: HeadlineArticle[], max = PROMPT_ARTICLES): string {
  return articles
    .slice(0, max)
    .map((a, i) => {
      const snippet = clip(articleSummary(a), 200);
      return `[${i + 1}] ${a.source}: ${clip(a.title, 200)}${snippet ? ` - ${snippet}` : ''}${a.timeAgo ? ` (${a.timeAgo})` : ''}`;
    })
    .join('\n');
}
