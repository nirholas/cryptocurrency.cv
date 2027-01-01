// @vitest-environment node
/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * The provider chain's time limits and circuit breaker, and the AI routes that
 * rely on them. Everything runs for real except the network, the news feed,
 * the payment check and Next's after(), which only works inside a request.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type * as NextServer from 'next/server';
import type * as CryptoNews from '@/lib/crypto-news';

const { mockGetLatestNews } = vi.hoisted(() => ({ mockGetLatestNews: vi.fn() }));

vi.mock('next/server', async (importOriginal) => ({ ...(await importOriginal<typeof NextServer>()), after: vi.fn() }));
vi.mock('@/lib/crypto-news', async (importOriginal) => ({
  ...(await importOriginal<typeof CryptoNews>()),
  getLatestNews: mockGetLatestNews,
}));
vi.mock('@/lib/x402', () => ({ hybridAuthMiddleware: async () => null }));

import { GET as digestStream } from '@/app/api/ai/digest/route';
import { GET as explainTopic } from '@/app/api/ai/explain/route';
import { GET as portfolioNews } from '@/app/api/ai/portfolio-news/route';
import { GET as synthesize } from '@/app/api/ai/synthesize/route';
import { GET as v1Explain } from '@/app/api/v1/ai/explain/route';
import { GET as v1Digest } from '@/app/api/v1/digest/route';
import { GET as v1Narratives } from '@/app/api/v1/narratives/route';
import { GET as v1Signals } from '@/app/api/v1/signals/route';
import { GET as v1Summarize } from '@/app/api/v1/summarize/route';
import {
  AI_CHAIN_BUDGET_MS,
  AI_FALLBACK_TIMEOUT_MS,
  aiComplete,
  aiCompleteWithRetry,
  aiStream,
  isAIUnavailableError,
  KILO_FREE_MODELS,
  OPENROUTER_FREE_MODELS,
  resetAIProviderCooldowns,
  ROUTE_AI_LIMITS,
  ROUTE_DEADLINE_MS,
} from '@/lib/ai-provider';
import { aiCache, cache, staleCache } from '@/lib/cache';

const DEAD_MODEL = 'nvidia/nemotron-3-ultra-550b-a55b:free';
const MINUTE = 60_000;

const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();

const chat = (content: string) => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
const gone = () =>
  new Response('{"error":"The requested model is currently unavailable.","error_type":"unavailable_model"}', { status: 404 });
/** A provider that accepts the connection and never answers; it does honour an abort. */
const stalled = (_url: string, init?: RequestInit) =>
  new Promise<Response>((_, reject) => init!.signal!.addEventListener('abort', () => reject(new Error('aborted'))));

const modelOf = (init?: RequestInit): string => JSON.parse(String(init!.body)).model;
const askedModels = () => fetchMock.mock.calls.map(([, init]) => modelOf(init));

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  // Only the keyless rungs, so that the chain is the same on every machine.
  for (const name of [
    'GROQ_API_KEY', 'GROQ_FALLBACK_KEYS', 'NVIDIA_API_KEY', 'NVIDIA_FALLBACK_KEYS', 'OPENROUTER_API_KEY',
    'OPENROUTER_FALLBACK_KEYS', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_AI_API_KEY',
    'CEREBRAS_API_KEY', 'SAMBANOVA_API_KEY', 'MISTRAL_API_KEY', 'ZAI_API_KEY', 'HF_TOKEN', 'HF_FALLBACK_TOKENS',
    'SILICONFLOW_API_KEY', 'CLOUDFLARE_AI_API_TOKEN', 'AI_DISABLE_KEYLESS',
  ]) vi.stubEnv(name, '');
  for (const level of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
  fetchMock.mockReset();
  resetAIProviderCooldowns();
  aiCache.clear();
  staleCache.clear();
  cache.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('free model lists', () => {
  it('do not contain the retired Nemotron 3 Ultra free model', () => {
    expect(KILO_FREE_MODELS).not.toContain(DEAD_MODEL);
    expect(OPENROUTER_FREE_MODELS).not.toContain(DEAD_MODEL);
    expect(KILO_FREE_MODELS.length).toBeGreaterThan(0);
  });
});

describe('circuit breaker', () => {
  const first = KILO_FREE_MODELS[0];
  /** The first model fails as told, every other one answers. */
  const firstFails = (failure: () => Response) =>
    fetchMock.mockImplementation(async (_url, init) => (modelOf(init) === first ? failure() : chat('ok')));

  it('skips a model that answered 404 unavailable_model for half an hour', async () => {
    vi.useFakeTimers();
    firstFails(gone);
    await expect(aiComplete('sys', 'user')).resolves.toBe('ok');
    expect(askedModels()[0]).toBe(first);

    for (const wait of [0, 5 * MINUTE, 24 * MINUTE]) {
      vi.advanceTimersByTime(wait);
      fetchMock.mockClear();
      await expect(aiComplete('sys', 'user')).resolves.toBe('ok');
      expect(askedModels()).not.toContain(first);
    }

    vi.advanceTimersByTime(2 * MINUTE);
    fetchMock.mockClear();
    await aiComplete('sys', 'user');
    expect(askedModels()[0]).toBe(first);
  });

  it('treats a 400 that names a decommissioned model the same way', async () => {
    firstFails(() => new Response('{"error":{"code":"model_decommissioned"}}', { status: 400 }));
    await expect(aiComplete('sys', 'user')).resolves.toBe('ok');
    fetchMock.mockClear();
    await aiComplete('sys', 'user');
    expect(askedModels()).not.toContain(first);
  });

  it('asks a retired model again under retry only when there is no other', async () => {
    firstFails(gone);
    await aiComplete('sys', 'user');
    fetchMock.mockClear();
    await aiCompleteWithRetry('sys', 'user');
    expect(askedModels()).not.toContain(first);
  });

  it('skips a rung for one minute after an outage and for two after a repeated one', async () => {
    vi.useFakeTimers();
    firstFails(() => new Response('', { status: 503 }));
    const askedAfter = async (wait: number) => {
      vi.advanceTimersByTime(wait);
      fetchMock.mockClear();
      await aiComplete('sys', 'user');
      return askedModels().includes(first);
    };
    expect(await askedAfter(0)).toBe(true);
    expect(await askedAfter(59_000)).toBe(false);
    expect(await askedAfter(2_000)).toBe(true); // fails again
    expect(await askedAfter(90_000)).toBe(false);
    expect(await askedAfter(31_000)).toBe(true);
  });

  it('logs a refusal once, not on every skip, and one line for a whole build', async () => {
    firstFails(gone);
    for (let i = 0; i < 5; i++) await aiComplete('sys', 'user');
    expect(console.warn).toHaveBeenCalledTimes(1);

    vi.mocked(console.warn).mockClear();
    vi.stubEnv('NEXT_PHASE', 'phase-production-build');
    fetchMock.mockImplementation(async () => gone());
    for (let i = 0; i < 3; i++) {
      resetAIProviderCooldowns();
      await aiComplete('sys', 'user').catch(() => {});
    }
    expect(console.warn).toHaveBeenCalledTimes(1);
  });
});

describe('time limits', () => {
  /** Runs `call` on fake time; resolves to its outcome and how long it took. */
  async function timed<T>(call: () => Promise<T>) {
    vi.useFakeTimers();
    const startedAt = Date.now();
    let outcome: { value?: T; error?: unknown; ms: number } | undefined;
    void call().then(
      (value) => { outcome = { value, ms: Date.now() - startedAt }; },
      (error: unknown) => { outcome = { error, ms: Date.now() - startedAt }; },
    );
    for (let waited = 0; !outcome && waited < 60_000; waited += 50) await vi.advanceTimersByTimeAsync(50);
    if (!outcome) throw new Error('still pending after a minute');
    return outcome;
  }

  it('are 4 s per provider and 8 s in all', () => {
    expect(AI_FALLBACK_TIMEOUT_MS).toBeLessThanOrEqual(4_000);
    expect(AI_CHAIN_BUDGET_MS).toBeLessThanOrEqual(8_000);
    expect(ROUTE_AI_LIMITS).toEqual({ timeoutMs: AI_FALLBACK_TIMEOUT_MS, budgetMs: AI_CHAIN_BUDGET_MS });
  });

  it('abort a stalled provider after 4 s and go on to the next one', async () => {
    fetchMock.mockImplementationOnce(stalled).mockResolvedValueOnce(chat('healthy'));
    const { value, ms } = await timed(() => aiComplete('sys', 'user', ROUTE_AI_LIMITS));
    expect(value).toBe('healthy');
    expect(ms).toBeLessThanOrEqual(4_050);
    expect(fetchMock.mock.calls[0][1]!.signal!.aborted).toBe(true);
  });

  it.each([
    ['with the route limits', ROUTE_AI_LIMITS],
    ['by default', {}],
  ])('end the whole chain within 8 s when every provider stalls, %s', async (_name, options) => {
    fetchMock.mockImplementation(stalled);
    const { error, ms } = await timed(() => aiComplete('sys', 'user', options));
    expect(isAIUnavailableError(error)).toBe(true);
    expect(ms).toBeLessThanOrEqual(8_050);
  });

  it('cover opening a stream and its buffered fallback together', async () => {
    fetchMock.mockImplementation(stalled);
    const { error, ms } = await timed(() => aiStream('sys', 'user', ROUTE_AI_LIMITS));
    expect(isAIUnavailableError(error)).toBe(true);
    expect(ms).toBeLessThanOrEqual(8_050);
  });

  it('do not hold a provider responsible for a wait the budget cut short', async () => {
    fetchMock.mockImplementation(stalled);
    await timed(() => aiComplete('sys', 'user', { timeoutMs: 4_000, budgetMs: 5_000 }));
    const [first, second] = askedModels();
    fetchMock.mockClear().mockImplementation(async () => chat('ok'));
    await aiComplete('sys', 'user');
    expect(askedModels()).toEqual([second]);
    expect(second).not.toBe(first);
  });
});

describe('AI routes without an AI', () => {
  const TITLES = [
    'Bitcoin ETF inflows climb as Bitcoin rallies',
    'Bitcoin ETF inflows climb as Bitcoin rallies again',
    'Solana ETF approval lifts Solana',
    'Solana rallies after ETF approval',
    'SEC lawsuit against exchange dismissed in court',
  ];
  const NEWS = TITLES.map((title, i) => ({
    title,
    link: `https://www.coindesk.com/${i}`,
    description: `${title}, according to people familiar with the matter.`,
    pubDate: new Date(Date.now() - i * 10 * MINUTE).toISOString(),
    source: 'CoinDesk',
    sourceKey: 'coindesk',
    category: 'general',
    timeAgo: `${i * 10}m ago`,
  }));

  type Handler = (request: NextRequest) => Promise<Response>;
  const NO_FALLBACK: [string, Handler][] = [
    ['/api/ai/digest?topic=bitcoin', digestStream],
    ['/api/ai/explain?topic=bitcoin', explainTopic],
    ['/api/ai/portfolio-news', portfolioNews],
    ['/api/ai/synthesize', synthesize],
    ['/api/v1/ai/explain?term=mev', v1Explain],
  ];
  const WITH_FALLBACK: [string, Handler, string][] = [
    ['/api/v1/digest', v1Digest, 'sections'],
    ['/api/v1/narratives', v1Narratives, 'narratives'],
    ['/api/v1/signals', v1Signals, 'signals'],
    ['/api/v1/summarize', v1Summarize, 'summaries'],
  ];

  beforeEach(() => {
    mockGetLatestNews.mockReset().mockResolvedValue({ articles: NEWS, totalCount: NEWS.length, sources: [], fetchedAt: '' });
  });

  async function answerOf(path: string, handler: Handler) {
    vi.useFakeTimers({ now: Date.now() });
    const startedAt = Date.now();
    let response: Response | undefined;
    void handler(new NextRequest(`http://localhost${path}`)).then((r) => { response = r; });
    while (!response && Date.now() - startedAt < 30_000) await vi.advanceTimersByTimeAsync(50);
    expect(response, 'still pending after 30 s').toBeDefined();
    expect(Date.now() - startedAt).toBeLessThanOrEqual(ROUTE_DEADLINE_MS + 50);
    // Let the work that outlives the response end, or the next test would share it.
    await vi.advanceTimersByTimeAsync(AI_CHAIN_BUDGET_MS);
    return response!;
  }

  const OUTAGES: [string, (url: string, init?: RequestInit) => Promise<Response>][] = [
    ['refuse', async () => gone()],
    ['stall', stalled],
  ];

  describe.each(OUTAGES)('when all providers %s', (_name, outage) => {
    beforeEach(() => { fetchMock.mockImplementation(outage); });

    it.each(NO_FALLBACK)('%s answers a 503 that is never charged for', async (path, handler) => {
      const response = await answerOf(path, handler);
      expect(response.status).toBe(503);
      const body = await response.json();
      expect(body).toMatchObject({ unavailable: true, error: expect.any(String), retryAfter: expect.any(Number) });
      expect(response.headers.get('Retry-After')).toBe(String(body.retryAfter));
      expect(JSON.stringify(body)).not.toMatch(/kilo|nemotron/i);
    });

    it.each(WITH_FALLBACK)('%s answers from the headlines, marked degraded', async (path, handler, list) => {
      const response = await answerOf(path, handler);
      expect(response.status).toBe(200);
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      const body = await response.json();
      expect(body.degraded).toBe(true);
      expect(body[list].length).toBeGreaterThan(0);
    });
  });

  it.each([...NO_FALLBACK.slice(0, 4), ...WITH_FALLBACK])('%s answers 503 when the news feed hangs too', async (path, handler) => {
    mockGetLatestNews.mockReturnValue(new Promise(() => {}));
    const response = await answerOf(path, handler);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ unavailable: true });
  });

  it('/api/v1/narratives and /api/v1/digest turn the article numbers of an AI answer into links', async () => {
    fetchMock.mockImplementation(async () => chat('{"narratives":[{"name":"ETFs","strength":80,"sentiment":"bullish","articles":[1,99]}]}'));
    const narratives = await (await answerOf('/api/v1/narratives', v1Narratives)).json();
    expect(narratives).not.toHaveProperty('degraded');
    expect(narratives.narratives[0].articles).toEqual([{ title: TITLES[0], link: NEWS[0].link, source: 'CoinDesk' }]);

    fetchMock.mockImplementation(async () =>
      chat('{"headline":"h","tldr":"t","sections":[{"title":"s","summary":"x","articles":[2]}],"mustRead":[{"article":3,"why":"w"},{"why":"no number"}]}'));
    const digest = await (await answerOf('/api/v1/digest', v1Digest)).json();
    expect(digest).not.toHaveProperty('degraded');
    expect(digest.sections[0].articles[0].link).toBe(NEWS[1].link);
    expect(digest.mustRead).toEqual([{ title: TITLES[2], link: NEWS[2].link, source: 'CoinDesk', why: 'w' }]);
  });

  it('/api/ai/digest still streams token frames when a provider answers', async () => {
    const sse = ['Bit', 'coin'].map((content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n`).join('');
    fetchMock.mockImplementation(async () => new Response(`${sse}data: [DONE]\n`, { status: 200 }));
    const response = await digestStream(new NextRequest('http://localhost/api/ai/digest?topic=bitcoin'));
    expect(response.headers.get('Content-Type')).toContain('text/event-stream');
    expect(await response.text()).toBe('data: {"token":"Bit"}\n\ndata: {"token":"coin"}\n\ndata: [DONE]\n\n');
  });
});
