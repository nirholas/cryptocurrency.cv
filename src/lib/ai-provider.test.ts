/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  AIAuthError,
  aiComplete,
  aiCompleteWithRetry,
  getAllAIConfigs,
  isAIUnavailableError,
  isProviderUnavailableStatus,
  resetAIProviderCooldowns,
  aiStream,
  getOpenRouterFreeModels,
  OPENROUTER_FREE_MODELS,
} from './ai-provider';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const mockFetch = vi.fn();
global.fetch = mockFetch;

// The keyless rungs (Kilo, OVH, Pollinations, LLM7) are always in the chain in
// production. Tests that count fetch calls opt out of them here, and the
// "free provider chain" block below opts back in where it tests them.
beforeEach(() => {
  process.env.AI_DISABLE_KEYLESS = '1';
});

function openaiChatResponse(content: string): Response {
  return new Response(
    JSON.stringify({
      id: 'chatcmpl-test',
      choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
}

function rateLimitResponse(): Response {
  return new Response(JSON.stringify({ error: { message: 'rate limit exceeded 429' } }), {
    status: 429,
    headers: { 'Content-Type': 'application/json' },
  });
}

function serverErrorResponse(status = 502): Response {
  return new Response('Bad Gateway', { status });
}

// ---------------------------------------------------------------------------
// Tests: aiCompleteWithRetry
// ---------------------------------------------------------------------------

describe('aiCompleteWithRetry', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.OPENAI_API_KEY = 'test-key';
    vi.useFakeTimers();
  });

  afterEach(() => {
    delete process.env.OPENAI_API_KEY;
    vi.useRealTimers();
  });

  it('returns result on first attempt', async () => {
    mockFetch.mockResolvedValueOnce(openaiChatResponse('Bitcoin is bullish.'));

    const result = await aiCompleteWithRetry(
      'You are a crypto analyst.',
      'Summarise the market.',
      { maxTokens: 100 }
    );

    expect(result).toBe('Bitcoin is bullish.');
    expect(mockFetch).toHaveBeenCalledOnce();
  });

  it('retries on 429 rate-limit error and succeeds', async () => {
    // First two calls fail with rate-limit, third succeeds
    mockFetch
      .mockImplementationOnce(() => Promise.resolve(rateLimitResponse()))
      .mockImplementationOnce(() => Promise.resolve(rateLimitResponse()))
      .mockImplementationOnce(() => Promise.resolve(openaiChatResponse('Success after retries.')));

    const resultPromise = aiCompleteWithRetry(
      'system',
      'user',
      { maxTokens: 50 },
      false,
      3
    );

    // Tick timers repeatedly until the promise settles
    await vi.runAllTimersAsync();
    await vi.runAllTimersAsync();

    const result = await resultPromise;
    expect(result).toBe('Success after retries.');
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });

  it('retries on 502 transient error and succeeds', async () => {
    mockFetch
      .mockImplementationOnce(() => Promise.resolve(serverErrorResponse(502)))
      .mockImplementationOnce(() => Promise.resolve(openaiChatResponse('OK')));

    const resultPromise = aiCompleteWithRetry('sys', 'usr', {}, false, 3);
    await vi.runAllTimersAsync();

    const result = await resultPromise;
    expect(result).toBe('OK');
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('throws immediately on non-retryable errors', async () => {
    mockFetch.mockImplementationOnce(() => Promise.resolve(new Response('Not Found', { status: 404 })));

    // 404 is not a rate-limit / transient error — should throw without retry
    await expect(
      aiCompleteWithRetry('sys', 'usr', {}, false, 3)
    ).rejects.toThrow('404');
    expect(mockFetch).toHaveBeenCalledOnce();
  });

  it('throws after exhausting all retries', async () => {
    mockFetch.mockImplementation(() => Promise.resolve(rateLimitResponse()));

    const resultPromise = aiCompleteWithRetry('sys', 'usr', {}, false, 3);
    // Catch early to avoid unhandled rejection warning while timers run
    const settled = resultPromise.then(
      (v) => ({ ok: true, value: v }),
      (e: Error) => ({ ok: false, error: e })
    );

    // Advance past all back-off delays (3 attempts × up to ~4.5 s each)
    await vi.runAllTimersAsync();
    await vi.runAllTimersAsync();
    await vi.runAllTimersAsync();

    const result = await settled;
    expect(result.ok).toBe(false);
    expect(mockFetch.mock.calls.length).toBeGreaterThanOrEqual(3);
  });
});

// ---------------------------------------------------------------------------
// Tests: provider chain failover
// ---------------------------------------------------------------------------

/**
 * Regression: Groq caps free-tier requests at 8k tokens/minute and answers 413
 * for anything larger. That status used to escape `aiComplete`'s provider loop,
 * so one small-context provider at the head of the chain took down every
 * large-prompt endpoint (/api/narratives among them) while a 1M-context
 * provider sat configured right behind it.
 */
describe('aiComplete provider chain', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  afterEach(() => {
    delete process.env.GROQ_API_KEY;
    delete process.env.OPENAI_API_KEY;
  });

  it('fails over to the next provider when one answers 413', async () => {
    process.env.GROQ_API_KEY = 'groq-key';
    process.env.OPENAI_API_KEY = 'openai-key';

    mockFetch
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: 'Request too large' } }), { status: 413 })
      )
      .mockResolvedValueOnce(openaiChatResponse('Narratives identified.'));

    const result = await aiComplete('sys', 'usr', {}, true);

    expect(result).toBe('Narratives identified.');
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('classifies 413 as a provider-unavailable status', () => {
    expect(isProviderUnavailableStatus(413)).toBe(true);
    expect(isProviderUnavailableStatus(503)).toBe(true);
    expect(isProviderUnavailableStatus(400)).toBe(false);
    expect(isProviderUnavailableStatus(429)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Tests: OpenRouter fallback keys, auth cooldown, all-unavailable error
// ---------------------------------------------------------------------------

describe('provider credentials and cooldowns', () => {
  const AI_ENV = [
    'OPENAI_API_KEY',
    'ANTHROPIC_API_KEY',
    'GROQ_API_KEY',
    'GEMINI_API_KEY',
    'GOOGLE_AI_API_KEY',
    'OPENROUTER_API_KEY',
    'OPENROUTER_FALLBACK_KEYS',
  ];
  let saved: Record<string, string | undefined>;

  beforeEach(() => {
    vi.clearAllMocks();
    resetAIProviderCooldowns();
    saved = Object.fromEntries(AI_ENV.map((k) => [k, process.env[k]]));
    for (const k of AI_ENV) delete process.env[k];
  });

  afterEach(() => {
    for (const k of AI_ENV) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    resetAIProviderCooldowns();
  });

  it('uses OPENROUTER_FALLBACK_KEYS when no primary key is set, one rung per free model per key', () => {
    process.env.OPENROUTER_FALLBACK_KEYS = 'sk-or-one, sk-or-two,,sk-or-one';
    const rungs = getAllAIConfigs().map((c) => `${c.model}|${c.apiKey}`);
    expect(rungs).toEqual(
      OPENROUTER_FREE_MODELS.flatMap((model) => [`${model}|sk-or-one`, `${model}|sk-or-two`]),
    );
  });

  it('fails over to the next OpenRouter key when one is out of credit', async () => {
    process.env.OPENROUTER_FALLBACK_KEYS = 'sk-or-empty,sk-or-funded';
    mockFetch
      .mockResolvedValueOnce(new Response('{"error":{"message":"Insufficient credits"}}', { status: 402 }))
      .mockResolvedValueOnce(openaiChatResponse('from the second key'));

    await expect(aiComplete('sys', 'user')).resolves.toBe('from the second key');
    const authHeaders = mockFetch.mock.calls.map(([, init]) => (init as RequestInit).headers as Record<string, string>);
    expect(authHeaders.map((h) => h.Authorization)).toEqual(['Bearer sk-or-empty', 'Bearer sk-or-funded']);
  });

  it('skips a key that refused on auth or billing, on every model and for the next requests', async () => {
    process.env.OPENROUTER_FALLBACK_KEYS = 'sk-or-revoked,sk-or-ok';
    mockFetch
      .mockResolvedValueOnce(new Response('{"error":"invalid key"}', { status: 401 }))
      .mockResolvedValueOnce(openaiChatResponse('first'))
      .mockResolvedValueOnce(openaiChatResponse('second'));

    await expect(aiComplete('sys', 'a')).resolves.toBe('first');
    await expect(aiComplete('sys', 'b')).resolves.toBe('second');

    const auth = mockFetch.mock.calls.map(([, init]) => ((init as RequestInit).headers as Record<string, string>).Authorization);
    expect(auth).toEqual(['Bearer sk-or-revoked', 'Bearer sk-or-ok', 'Bearer sk-or-ok']);
  });

  it('says quota or billing, not bad keys, when every provider is unavailable', async () => {
    process.env.GROQ_API_KEY = 'gsk-exhausted';
    mockFetch.mockResolvedValue(rateLimitResponse());

    const error = await aiComplete('sys', 'user', {}, true).catch((e: Error) => e);
    expect(error).toBeInstanceOf(AIAuthError);
    expect((error as Error).message).toMatch(/out of quota/);
    expect((error as Error).message).not.toMatch(/check api keys/i);
  });
});

describe('isAIUnavailableError', () => {
  function named(name: string): Error {
    return Object.assign(new Error('upstream refused'), { name });
  }

  it('matches every provider-side refusal by error name', () => {
    expect(isAIUnavailableError(new AIAuthError('openai', 401, 'bad key'))).toBe(true);
    for (const name of ['AIRateLimitError', 'AIProviderUnavailableError', 'GroqAuthError', 'GroqRateLimitError']) {
      expect(isAIUnavailableError(named(name))).toBe(true);
    }
  });

  it('leaves handler faults and non-errors alone', () => {
    expect(isAIUnavailableError(new TypeError('Cannot read properties of undefined'))).toBe(false);
    expect(isAIUnavailableError(new SyntaxError('Unexpected token'))).toBe(false);
    expect(isAIUnavailableError({ name: 'AIAuthError', message: 'plain object' })).toBe(false);
    expect(isAIUnavailableError('AIAuthError')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Tests: free provider chain
// ---------------------------------------------------------------------------

describe('free provider chain', () => {
  const CHAIN_ENV = [
    'AI_DISABLE_KEYLESS', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GROQ_API_KEY', 'GROQ_FALLBACK_KEYS',
    'GEMINI_API_KEY', 'GOOGLE_AI_API_KEY', 'OPENROUTER_API_KEY', 'OPENROUTER_FALLBACK_KEYS', 'OPENROUTER_MODEL',
    'OPENROUTER_PAID_MODEL', 'OPENROUTER_PAID_DAILY_USD', 'OPENROUTER_PAID_MONTHLY_USD',
    'NVIDIA_API_KEY', 'NVIDIA_FALLBACK_KEYS', 'CEREBRAS_API_KEY', 'CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_AI_API_TOKEN',
    'HF_TOKEN', 'KILO_API_KEY', 'LLM7_API_KEY',
  ];
  let saved: Record<string, string | undefined>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
    resetAIProviderCooldowns();
    saved = Object.fromEntries(CHAIN_ENV.map((k) => [k, process.env[k]]));
    for (const k of CHAIN_ENV) delete process.env[k];
  });

  afterEach(() => {
    for (const k of CHAIN_ENV) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    resetAIProviderCooldowns();
  });

  const providers = () => getAllAIConfigs().map((c) => c.provider);
  const hosts = () => mockFetch.mock.calls.map(([url]) => new URL(String(url)).hostname);

  it('always has the keyless rungs, so the chain is never empty', () => {
    expect(providers()).toEqual(['kilo', 'kilo', 'ovh', 'pollinations', 'llm7']);
  });

  it('leaves the keyless rungs out with AI_DISABLE_KEYLESS=1', () => {
    process.env.AI_DISABLE_KEYLESS = '1';
    expect(providers()).toEqual([]);
  });

  it('orders free rungs first and puts paid providers last, only when their key is set', () => {
    process.env.OPENAI_API_KEY = 'sk-paid';
    process.env.GROQ_API_KEY = 'gsk-a';
    process.env.NVIDIA_API_KEY = 'nvapi-a';
    process.env.OPENROUTER_API_KEY = 'sk-or-a';
    process.env.CLOUDFLARE_ACCOUNT_ID = 'acct';
    process.env.CLOUDFLARE_AI_API_TOKEN = 'cf-token';
    const chain = providers();
    expect(chain[0]).toBe('groq');
    expect(chain.at(-1)).toBe('openai');
    expect(chain.indexOf('openrouter')).toBeLessThan(chain.indexOf('nvidia'));
    expect(chain.indexOf('nvidia')).toBeLessThan(chain.indexOf('cloudflare'));
    expect(chain.indexOf('cloudflare')).toBeLessThan(chain.indexOf('kilo'));
    expect(chain.lastIndexOf('groq')).toBeLessThan(chain.indexOf('openai'));
  });

  it('tries every Groq key, primary first, each on its own models', () => {
    process.env.AI_DISABLE_KEYLESS = '1';
    process.env.GROQ_API_KEY = 'gsk-new';
    process.env.GROQ_FALLBACK_KEYS = 'gsk-old,gsk-new';
    const groq = getAllAIConfigs().filter((c) => c.provider === 'groq').map((c) => c.apiKey);
    expect(groq).toEqual(['gsk-new', 'gsk-old', 'gsk-new', 'gsk-old', 'gsk-new', 'gsk-old']);
  });

  it('only ever requests ":free" OpenRouter models, ignoring a paid OPENROUTER_MODEL', () => {
    process.env.OPENROUTER_API_KEY = 'sk-or-a';
    process.env.OPENROUTER_MODEL = 'meta-llama/llama-3.3-70b-instruct';
    expect(getOpenRouterFreeModels()).toEqual([...OPENROUTER_FREE_MODELS]);
    process.env.OPENROUTER_MODEL = 'qwen/some-new-model:free';
    expect(getOpenRouterFreeModels()[0]).toBe('qwen/some-new-model:free');
    const models = getAllAIConfigs().filter((c) => c.provider === 'openrouter').map((c) => c.model);
    expect(models.length).toBeGreaterThan(0);
    expect(models.every((m) => m.endsWith(':free'))).toBe(true);
  });

  it('switches reasoning off for OpenRouter Nemotron models and for no other model', () => {
    process.env.OPENROUTER_API_KEY = 'sk-or-a';
    for (const c of getAllAIConfigs().filter((c) => c.provider === 'openrouter')) {
      expect(c.extraBody).toEqual(c.model.startsWith('nvidia/nemotron') ? { reasoning: { enabled: false } } : undefined);
    }
  });

  describe('paid OpenRouter backstop', () => {
    const PAID = 'google/gemma-4-31b-it';
    const paidRungs = () => getAllAIConfigs().filter((c) => c.metered);
    const paidAnswer = (cost?: number) =>
      new Response(JSON.stringify({ choices: [{ message: { content: 'paid' } }], usage: { cost } }), { status: 200 });
    /** Every free model is out of quota; the paid one answers. */
    const onlyPaidAnswers = (cost?: number) =>
      mockFetch.mockImplementation((_url: string, init: RequestInit) =>
        Promise.resolve(JSON.parse(String(init.body)).model === PAID ? paidAnswer(cost) : rateLimitResponse()));

    beforeEach(async () => {
      await (await import('./database')).db.delete('ai:paid-spend');
      process.env.AI_DISABLE_KEYLESS = '1';
      process.env.OPENROUTER_API_KEY = 'sk-or-funded';
      process.env.OPENROUTER_FALLBACK_KEYS = 'sk-or-other';
      process.env.OPENROUTER_PAID_MODEL = PAID;
    });

    it('is off without OPENROUTER_PAID_MODEL, without a primary key, or with a free model', () => {
      expect(paidRungs()).toHaveLength(1);
      process.env.OPENROUTER_PAID_MODEL = `${PAID}:free`;
      expect(paidRungs()).toHaveLength(0);
      delete process.env.OPENROUTER_PAID_MODEL;
      expect(paidRungs()).toHaveLength(0);
      process.env.OPENROUTER_PAID_MODEL = PAID;
      delete process.env.OPENROUTER_API_KEY;
      expect(paidRungs()).toHaveLength(0);
    });

    it('answers after every free rung refused, on the primary key', async () => {
      onlyPaidAnswers(0.0001);
      await expect(aiComplete('sys', 'user')).resolves.toBe('paid');
      const chain = getAllAIConfigs();
      expect(chain.at(-1)).toMatchObject({ model: PAID, apiKey: 'sk-or-funded' });
      expect(mockFetch).toHaveBeenCalledTimes(chain.length);
    });

    it('sends a price ceiling with every paid call and none with a free one', async () => {
      onlyPaidAnswers(0.0001);
      await aiComplete('sys', 'user');
      for (const [, init] of mockFetch.mock.calls) {
        const body = JSON.parse(String((init as RequestInit).body));
        expect(body.provider).toEqual(body.model === PAID ? { max_price: { prompt: 1, completion: 3 } } : undefined);
      }
    });

    it('makes no paid call once the budget is spent', async () => {
      process.env.OPENROUTER_PAID_DAILY_USD = '0.01';
      onlyPaidAnswers(0.009);
      await aiComplete('sys', 'a');
      const paidCalls = () => mockFetch.mock.calls.filter(([, init]) => JSON.parse(String((init as RequestInit).body)).model === PAID).length;
      expect(paidCalls()).toBe(1);
      await expect(aiComplete('sys', 'b')).rejects.toBeInstanceOf(AIAuthError);
      expect(paidCalls()).toBe(1);
    });

    it('returns the reservation when the provider refuses, and keeps it when the call breaks off', async () => {
      const { db } = await import('./database');
      const spent = async () => Number((await db.hget('ai:paid-spend', new Date().toISOString().slice(0, 10))) ?? 0);
      mockFetch.mockImplementation(() => Promise.resolve(rateLimitResponse()));
      await expect(aiComplete('sys', 'a')).rejects.toBeInstanceOf(AIAuthError);
      expect(await spent()).toBe(0);
      resetAIProviderCooldowns();
      mockFetch.mockImplementation((_url: string, init: RequestInit) =>
        JSON.parse(String(init.body)).model === PAID ? Promise.reject(new Error('socket hang up')) : Promise.resolve(rateLimitResponse()));
      await expect(aiComplete('sys', 'b')).rejects.toBeInstanceOf(AIAuthError);
      expect(await spent()).toBeGreaterThan(0);
    });

    it('is not used for streaming, where the cost cannot be counted', async () => {
      onlyPaidAnswers(0.0001);
      const text = await new Response(await aiStream('sys', 'user')).text();
      expect(text).toBe('paid');
      const paidCalls = mockFetch.mock.calls.map(([, init]) => JSON.parse(String((init as RequestInit).body))).filter((b) => b.model === PAID);
      expect(paidCalls).toHaveLength(1);
      expect(paidCalls[0].stream).toBeUndefined();
    });
  });

  it('sends no Authorization header to a keyless provider', async () => {
    mockFetch.mockResolvedValueOnce(openaiChatResponse('from kilo'));
    await expect(aiComplete('sys', 'user')).resolves.toBe('from kilo');
    const [url, init] = mockFetch.mock.calls[0];
    expect(new URL(String(url)).hostname).toBe('api.kilo.ai');
    expect((init as RequestInit).headers as Record<string, string>).not.toHaveProperty('Authorization');
    expect(JSON.parse(String((init as RequestInit).body))).toMatchObject({ reasoning: { enabled: false } });
  });

  it('moves on when a rung answers an empty message (a reasoning model out of budget)', async () => {
    mockFetch
      .mockResolvedValueOnce(openaiChatResponse(''))
      .mockResolvedValueOnce(openaiChatResponse('real answer'));
    await expect(aiComplete('sys', 'user')).resolves.toBe('real answer');
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('moves on when a model was retired (404) or the provider is unreachable', async () => {
    mockFetch
      .mockResolvedValueOnce(new Response('{"error":"model not found"}', { status: 404 }))
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(openaiChatResponse('from ovh'));
    await expect(aiComplete('sys', 'user')).resolves.toBe('from ovh');
    expect(hosts()).toEqual(['api.kilo.ai', 'api.kilo.ai', 'oai.endpoints.kepler.ai.cloud.ovh.net']);
  });

  it('still stops at once on a malformed request (400)', async () => {
    mockFetch.mockResolvedValueOnce(new Response('{"error":"bad request"}', { status: 400 }));
    await expect(aiComplete('sys', 'user')).rejects.toThrow('400');
    expect(mockFetch).toHaveBeenCalledOnce();
  });

  it('moves a rate-limited rung to the back of the chain for the next requests', async () => {
    process.env.AI_DISABLE_KEYLESS = '1';
    process.env.GROQ_API_KEY = 'gsk-a';
    process.env.NVIDIA_API_KEY = 'nvapi-a';
    mockFetch
      .mockResolvedValueOnce(rateLimitResponse()) // groq qwen
      .mockResolvedValueOnce(openaiChatResponse('first')) // groq gpt-oss-120b
      .mockResolvedValueOnce(openaiChatResponse('second'));
    await aiComplete('sys', 'a');
    await aiComplete('sys', 'b');
    const models = mockFetch.mock.calls.map(([, init]) => JSON.parse(String((init as RequestInit).body)).model);
    expect(models).toEqual(['qwen/qwen3.8-27b', 'openai/gpt-oss-120b', 'openai/gpt-oss-120b']);
  });

  it('leaves out providers the caller excludes', async () => {
    process.env.GROQ_API_KEY = 'gsk-a';
    mockFetch.mockResolvedValueOnce(openaiChatResponse('not groq'));
    await expect(aiComplete('sys', 'user', { excludeProviders: ['groq'] })).resolves.toBe('not groq');
    expect(hosts()).toEqual(['api.kilo.ai']);
  });

  it('streams from the next rung when the first one refuses', async () => {
    const sse = ['data: {"choices":[{"delta":{"content":"Hel"}}]}', 'data: {"choices":[{"delta":{"content":"lo"}}]}', 'data: [DONE]', ''].join('\n');
    mockFetch
      .mockResolvedValueOnce(rateLimitResponse())
      .mockResolvedValueOnce(new Response(sse, { status: 200 }));
    const stream = await aiStream('sys', 'user');
    const text = await new Response(stream).text();
    expect(text).toBe('Hello');
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });
});
