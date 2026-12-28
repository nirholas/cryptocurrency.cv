// @vitest-environment node
/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * The public AI routes with their providers out of quota, slow or answering
 * nonsense. Everything runs for real except the network, the news feed and
 * Next's after(), which only works inside a request.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type * as NextServer from 'next/server';
import type * as CryptoNews from '@/lib/crypto-news';

const { mockAfter, mockGetLatestNews } = vi.hoisted(() => ({ mockAfter: vi.fn(), mockGetLatestNews: vi.fn() }));

vi.mock('next/server', async (importOriginal) => ({ ...(await importOriginal<typeof NextServer>()), after: mockAfter }));
vi.mock('@/lib/crypto-news', async (importOriginal) => ({
  ...(await importOriginal<typeof CryptoNews>()),
  getLatestNews: mockGetLatestNews,
}));
vi.mock('@/lib/market-data', () => ({
  getTopCoins: async () => [],
  getFearGreedIndex: async () => ({ value: '13' }), // a string, as the live API sends it
  getGlobalMarketData: async () => null,
  getSimplePrices: async () => ({ bitcoin: { usd: 48_500, usd_24h_change: -3 } }),
}));
vi.mock('@/lib/ratelimit', () => ({
  checkRateLimitFromRequest: async () => ({ allowed: true }),
  getRateLimitErrorResponse: vi.fn(),
}));

import { GET as ask, POST as askPost } from '@/app/api/ask/route';
import { GET as brief } from '@/app/api/ai/brief/route';
import { GET as narratives } from '@/app/api/ai/narratives/route';
import { GET as research } from '@/app/api/ai/research/route';
import { GET as predictions } from '@/app/api/predictions/route';
import { GET as rag } from '@/app/api/rag/route';
import { GET as sentiment } from '@/app/api/sentiment/route';
import { GET as signals } from '@/app/api/signals/route';
import { GET as summarize } from '@/app/api/summarize/route';
import {
  AI_REQUEST_TIMEOUT_MS,
  aiComplete,
  answerWithin,
  assetsIn,
  headlineTone,
  isAIUnavailableError,
  newsWithinBudget,
  resetAIProviderCooldowns,
  summarySentences,
} from '@/lib/ai-provider';
import { aiCache, cache, staleCache } from '@/lib/cache';
import { callGroq } from '@/lib/groq';
import { vectorStore } from '@/lib/rag/index';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

function article(title: string, minutes: number, extra: Partial<CryptoNews.NewsArticle> = {}): CryptoNews.NewsArticle {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return {
    title,
    link: `https://www.coindesk.com/${slug}`,
    description: `${title}, according to people familiar with the matter. More details are expected later.`,
    pubDate: minutesAgo(minutes),
    source: 'CoinDesk',
    sourceKey: 'coindesk',
    category: 'general',
    timeAgo: `${minutes}m ago`,
    ...extra,
  };
}

const CHART_IDEA = article('BTCUSD bitcoin long setup today', 1, {
  link: 'https://www.tradingview.com/chart/BTCUSD/abc/',
  source: 'TradingView Crypto Ideas',
  sourceKey: 'tradingview',
});
const GAS_TICKER = article('ETH gas: 12 gwei', 2, { link: 'https://etherscan.io/gastracker', source: 'Etherscan', sourceKey: 'etherscan_gas' });
const EDITORIAL = [
  article('Bitcoin slips as liquidations hit leveraged traders', 5),
  article('Bitcoin ETF outflows continue as fear grows', 20),
  article('Solana rallies after Fidelity approval', 30),
  article('Lawmakers in the Senate delay the crypto market structure bill', 45),
  article('Bitcoin miners warn of losses', 60),
  article('Ethereum upgrade approved by core developers', 90),
  article('Stablecoin payments growth reaches a record high', 120),
  article('Exchange hack drains wallets, investigation opened', 150),
  article('Solana ETF inflows climb', 200),
  article('SEC regulation of tokenized stocks moves ahead', 240),
];
const NEWS = [CHART_IDEA, GAS_TICKER, ...EDITORIAL];

const get = (path: string) => new NextRequest(`http://localhost${path}`);
const refused = () => new Response('{"error":{"message":"Rate limit reached, tokens per day"}}', { status: 429 });
const chat = (content: string) => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });

const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();

const KEYS = ['GROQ_API_KEY', 'NVIDIA_API_KEY', 'OPENROUTER_API_KEY'];

beforeEach(async () => {
  vi.stubGlobal('fetch', fetchMock);
  for (const name of KEYS) vi.stubEnv(name, `test-${name}`);
  for (const name of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_AI_API_KEY']) vi.stubEnv(name, '');
  for (const level of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
  fetchMock.mockReset().mockImplementation(async () => refused());
  mockAfter.mockReset();
  mockGetLatestNews.mockReset().mockImplementation(async () => ({
    articles: NEWS,
    totalCount: NEWS.length,
    sources: ['CoinDesk'],
    fetchedAt: new Date().toISOString(),
  }));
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

// ---------------------------------------------------------------------------
// Provider chain
// ---------------------------------------------------------------------------

describe('provider cooldown', () => {
  it('skips every rung that answered 429, without a request and in under 5 ms', async () => {
    await expect(aiComplete('sys', 'user')).rejects.toSatisfy(isAIUnavailableError);
    const calls = fetchMock.mock.calls.length;
    expect(calls).toBeGreaterThan(KEYS.length);

    // Best of five, so that a busy machine does not fail the test.
    const times: number[] = [];
    for (let i = 0; i < 5; i++) {
      const startedAt = performance.now();
      const error = await aiComplete('sys', 'user').catch((e: unknown) => e);
      times.push(performance.now() - startedAt);
      expect(isAIUnavailableError(error)).toBe(true);
    }
    expect(Math.min(...times)).toBeLessThan(5);
    expect(fetchMock).toHaveBeenCalledTimes(calls);
  });

  it('tries the rungs again after five minutes', async () => {
    vi.useFakeTimers();
    await aiComplete('sys', 'user').catch(() => {});
    fetchMock.mockClear();

    vi.advanceTimersByTime(4 * 60_000);
    await aiComplete('sys', 'user').catch(() => {});
    expect(fetchMock).not.toHaveBeenCalled();

    vi.advanceTimersByTime(61_000);
    fetchMock.mockResolvedValueOnce(chat('back again'));
    await expect(aiComplete('sys', 'user')).resolves.toBe('back again');
  });

  it('is shared by callGroq and aiComplete', async () => {
    await callGroq([{ role: 'user', content: 'hi' }]).catch(() => {});
    fetchMock.mockClear();
    await callGroq([{ role: 'user', content: 'hi' }]).catch(() => {});
    await aiComplete('sys', 'user').catch(() => {});
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('gives a stalled provider six seconds, then moves on', async () => {
    vi.useFakeTimers();
    fetchMock
      .mockImplementationOnce(
        (_url, init) => new Promise((_, reject) => init!.signal!.addEventListener('abort', () => reject(new Error('aborted')))),
      )
      .mockResolvedValueOnce(chat('from the next one'));
    const answer = aiComplete('sys', 'user');
    await vi.advanceTimersByTimeAsync(AI_REQUEST_TIMEOUT_MS - 1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(answer).resolves.toBe('from the next one');
    expect(AI_REQUEST_TIMEOUT_MS).toBe(6_000);
  });

  it.each([
    ['a long output', { maxTokens: 4_096 }],
    ['a caller that asks for it', { maxTokens: 500, timeoutMs: 30_000 }],
  ])('gives %s thirty seconds', async (_name, options) => {
    for (const call of [
      () => aiComplete('sys', 'user', options),
      () => callGroq([{ role: 'user', content: 'hi' }], options),
    ]) {
      vi.useFakeTimers();
      const limits = vi.spyOn(AbortSignal, 'timeout');
      resetAIProviderCooldowns();
      let aborted = false;
      fetchMock.mockReset().mockImplementationOnce((_url, init) => new Promise((resolve) => {
        init!.signal!.addEventListener('abort', () => { aborted = true; });
        setTimeout(() => resolve(chat('long text')), 29_000);
      }));
      const answer = call();
      await vi.advanceTimersByTimeAsync(29_000);
      const text = await answer;
      expect(typeof text === 'string' ? text : text.content).toBe('long text');
      expect(aborted).toBe(false);
      for (const [ms] of limits.mock.calls) expect(ms).toBe(30_000);
      limits.mockRestore();
    }
  });

  it('skips a provider that did not answer for a minute, so that it costs one request its timeout, not all', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(async () => new Response('', { status: 503 }));
    await aiComplete('sys', 'user').catch(() => {});
    fetchMock.mockClear();
    await expect(aiComplete('sys', 'user')).rejects.toSatisfy(isAIUnavailableError);
    expect(fetchMock).not.toHaveBeenCalled();

    vi.advanceTimersByTime(60_001);
    fetchMock.mockResolvedValueOnce(chat('recovered'));
    await expect(aiComplete('sys', 'user')).resolves.toBe('recovered');
  });

  it('moves on when a 200 is not a complete JSON answer', async () => {
    fetchMock.mockResolvedValueOnce(new Response('<html>gateway</html>')).mockResolvedValueOnce(chat('real answer'));
    await expect(aiComplete('sys', 'user')).resolves.toBe('real answer');
  });
});

describe('answerWithin', () => {
  const inFiveSeconds = () => Date.now() + 5_000;

  it('serves a warm answer from memory, then a stale one while it makes a new one', async () => {
    vi.useFakeTimers();
    const keepAlive = vi.fn();
    const produce = vi.fn(async () => 'one');
    await answerWithin('k', inFiveSeconds(), produce, keepAlive);
    expect(await answerWithin('k', inFiveSeconds(), produce, keepAlive)).toEqual({ value: 'one' });
    expect(produce).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(6 * 60_000);
    produce.mockResolvedValue('two');
    expect(await answerWithin('k', inFiveSeconds(), produce, keepAlive)).toEqual({ value: 'one' });
    await keepAlive.mock.calls[0][0];
    expect(await answerWithin('k', inFiveSeconds(), produce, keepAlive)).toEqual({ value: 'two' });
  });

  it('does not serve an answer older than 30 minutes', async () => {
    vi.useFakeTimers();
    await answerWithin('k', inFiveSeconds(), async () => 'old', vi.fn());
    vi.advanceTimersByTime(31 * 60_000);
    const outcome = await answerWithin('k', inFiveSeconds(), async () => { throw new Error('bad output'); }, vi.fn());
    expect(outcome).toEqual({ value: null, reason: 'ai_error' });
  });
});

describe('newsWithinBudget', () => {
  const list = (...articles: string[]) => ({ articles });

  it('uses the curated feed when the full one is slow', async () => {
    vi.useFakeTimers();
    const news = newsWithinBudget(() => new Promise<ReturnType<typeof list>>(() => {}), async () => list('curated'), 2_500);
    await vi.advanceTimersByTimeAsync(2_500);
    await expect(news).resolves.toEqual(list('curated'));
  });

  it('leaves the curated feed alone when the full one is quick', async () => {
    const curated = vi.fn();
    await expect(newsWithinBudget(async () => list('full'), curated)).resolves.toEqual(list('full'));
    expect(curated).not.toHaveBeenCalled();
  });
});

describe('headline reading', () => {
  it('reads tickers by case, so ordinary words are not assets', () => {
    expect(assetsIn('Bitcoin trading near $48K as the op-ed asks for a link')).toEqual(['BTC']);
    expect(assetsIn('NEAR and $LINK climb')).toEqual(['LINK', 'NEAR']);
  });

  it('keeps abbreviations inside a sentence', () => {
    const description = 'Bitcoin fell after limits on U.S. chip sales. Accounts were frozen after Dec. 25 at two banks. Short.';
    expect(summarySentences({ description })).toEqual([
      'Bitcoin fell after limits on U.S. chip sales.',
      'Accounts were frozen after Dec. 25 at two banks.',
    ]);
  });

  it('scores whole words only: a bank is not a ban, a window is not a win', () => {
    expect(headlineTone('Bank opens a window for custody')).toBe(0);
    expect(headlineTone('Bitcoin crashes in panic')).toBeLessThan(0);
    expect(headlineTone('Bitcoin rallies on ETF approval')).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// /api/ask
// ---------------------------------------------------------------------------

describe('GET /api/ask', () => {
  const URL_BTC = '/api/ask?q=what+is+moving+bitcoin+today';

  it('answers from another provider when Groq is out of quota, citing editorial articles only', async () => {
    fetchMock.mockImplementation(async (url) => (new URL(url).hostname === 'api.groq.com' ? refused() : chat('Liquidations, says CoinDesk.')));
    const response = await ask(get(URL_BTC));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({ mode: 'ai', answer: 'Liquidations, says CoinDesk.' });
    expect(body.citations[0].title).toMatch(/Bitcoin/);
    expect(body.citations.every((c: { link: string }) => c.link.startsWith('https://www.coindesk.com/'))).toBe(true);

    const prompt = String(fetchMock.mock.calls.at(-1)![1]!.body);
    expect(prompt).not.toMatch(/TradingView|gwei/);
    expect(prompt.length / 4).toBeLessThan(3_000);
  });

  it('quotes matching articles when every provider refuses', async () => {
    const response = await ask(get(URL_BTC));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.mode).toBe('extractive_fallback');
    expect(body.citations.length).toBeGreaterThan(0);
    expect(body.citations.length).toBeLessThanOrEqual(5);
    expect(body.citations.every((c: { title: string }) => /bitcoin/i.test(c.title))).toBe(true);
    expect(body.answer).toContain(body.citations[0].title);
    expect(body.answer).not.toMatch(/TradingView/);
  });

  it('finds an asset asked for by a lower-case ticker, and says so when nothing matches', async () => {
    const sol = await (await ask(get('/api/ask?q=why+is+sol+moving'))).json();
    expect(sol.citations.map((c: { title: string }) => c.title)).toEqual(expect.arrayContaining(['Solana ETF inflows climb']));
    const none = await (await ask(get('/api/ask?q=zebra+migration'))).json();
    expect(none.answer).toMatch(/no recent article matches/);
  });

  it('answers a repeated question from memory', async () => {
    fetchMock.mockImplementation(async () => chat('cached answer'));
    await ask(get(URL_BTC));
    const calls = fetchMock.mock.calls.length;
    const body = await (await ask(get('/api/ask?q=What+is+moving++Bitcoin+today'))).json();
    expect(body.answer).toBe('cached answer');
    expect(fetchMock).toHaveBeenCalledTimes(calls);
  });

  it('answers within 5.5 s when every provider hangs', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(() => new Promise(() => {}));
    const pending = ask(get(URL_BTC));
    await vi.advanceTimersByTimeAsync(5_500);
    const body = await (await pending).json();
    expect(body).toMatchObject({ mode: 'extractive_fallback', degradedReason: 'ai_slow' });
    expect(mockAfter).toHaveBeenCalled();
  });

  it('after a failed answer, answers at once and asks the AI again in the background', async () => {
    const question = '/api/ask?q=is+bitcoin+recovering';
    fetchMock.mockImplementation(async () => new Response('', { status: 503 }));
    await ask(get(question));
    vi.useFakeTimers();
    vi.advanceTimersByTime(120_000); // the providers are due for another try
    let answerNow: () => void = () => {};
    fetchMock.mockImplementation(() => new Promise((resolve) => { answerNow = () => resolve(chat('recovered')); }));
    const settled = vi.fn();
    const second = ask(get(question)).then((response) => { settled(); return response; });
    await vi.advanceTimersByTimeAsync(10);
    expect(settled).toHaveBeenCalled();
    expect(await (await second).json()).toMatchObject({ mode: 'extractive_fallback', degradedReason: 'ai_unavailable' });
    answerNow();
    await vi.advanceTimersByTimeAsync(10);
    expect(await (await ask(get(question))).json()).toMatchObject({ mode: 'ai', answer: 'recovered' });
  });

  it('does not wait again for an answer that is already late', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(() => new Promise(() => {}));
    const first = ask(get(URL_BTC));
    await vi.advanceTimersByTimeAsync(5_500);
    await first;
    const settled = vi.fn();
    const second = ask(get(URL_BTC)).then((response) => { settled(); return response; });
    await vi.advanceTimersByTimeAsync(10);
    expect(settled).toHaveBeenCalled();
    expect(await (await second).json()).toMatchObject({ mode: 'extractive_fallback', degradedReason: 'ai_slow' });
  });

  it('streams the quoted articles when every provider refuses', async () => {
    const text = await (await ask(get(`${URL_BTC}&stream=true`))).text();
    expect(text).toMatch(/^data: \{"token":"AI answers are temporarily unavailable/);
    expect(text.endsWith('data: [DONE]\n\n')).toBe(true);
  });

  it('answers POST the same way and rejects an empty question', async () => {
    const post = (body: unknown) =>
      askPost(new NextRequest('http://localhost/api/ask', { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }));
    const response = await post({ question: 'What is moving bitcoin?', context: 'earlier turn' });
    expect(response.status).toBe(200);
    expect((await response.json()).mode).toBe('extractive_fallback');
    expect((await post({ question: ' ' })).status).toBe(400);
  });
});

// ---------------------------------------------------------------------------
// Heuristic fallbacks
// ---------------------------------------------------------------------------

describe('with every provider answering 429', () => {
  async function timed(handler: (request: NextRequest) => Promise<Response>, path: string) {
    const startedAt = performance.now();
    const response = await handler(get(path));
    expect(performance.now() - startedAt).toBeLessThan(2_000);
    expect(response.status).toBe(200);
    return response.json();
  }

  it('/api/ai/narratives counts themes in the headlines', async () => {
    const body = await timed(narratives, '/api/ai/narratives');
    expect(body).toMatchObject({ success: true, _fallback: 'heuristic', headlinesAnalyzed: EDITORIAL.length });
    const all = [...body.activeNarratives, ...body.emergingNarratives, ...body.decliningNarratives];
    expect(all.map((n: { id: string }) => n.id)).toContain('etf-flows');
    expect(body.marketCycle.cyclePhase).toBeTruthy();
  });

  it('/api/ai/narratives?predict= extends the coverage trend', async () => {
    const body = await timed(narratives, '/api/ai/narratives?predict=etf-flows');
    expect(body).toMatchObject({ success: true, _fallback: 'heuristic', narrative: { id: 'etf-flows' } });
    expect(body.prediction.confidence).toBeLessThanOrEqual(0.45);
  });

  it('/api/ai/research reports on the topic from its headlines', async () => {
    const body = await timed(research, '/api/ai/research?topic=bitcoin');
    expect(body).toMatchObject({ success: true, _fallback: 'heuristic', articlesAnalyzed: 3 });
    expect(body.report.investmentThesis.verdict).toBe('bearish');
    expect(body.report.investmentThesis.bearCase.arguments.length).toBeGreaterThan(0);
  });

  it.each(['topic=btc&mode=quick', 'compare=BTC,SOL', 'contrarian=true'])('/api/ai/research?%s has a fallback too', async (query) => {
    expect(await timed(research, `/api/ai/research?${query}`)).toMatchObject({ success: true, _fallback: 'heuristic' });
  });

  it('/api/sentiment reads the keywords', async () => {
    const body = await timed(sentiment, '/api/sentiment');
    expect(body._fallback).toBe('heuristic');
    expect(body.articles.length).toBe(NEWS.length);
  });

  it('/api/signals returns capped, never "strong" signals', async () => {
    const body = await timed(signals, '/api/signals');
    expect(body._fallback).toBe('heuristic');
    expect(body.signals.length).toBeGreaterThan(0);
    for (const s of body.signals) {
      expect(s.confidence).toBeLessThanOrEqual(45);
      expect(s.signal).not.toMatch(/strong/);
    }
  });

  it('/api/signals?ticker= accepts a coin name and honours an explicit min_confidence', async () => {
    const byName = await timed(signals, '/api/signals?ticker=bitcoin');
    expect(byName.signals).toEqual([expect.objectContaining({ ticker: 'BTC', signal: 'sell' })]);
    expect((await timed(signals, '/api/signals?ticker=BTC&min_confidence=90')).signals).toEqual([]);
  });

  it('/api/ai/brief is built from headlines, with null for figures it could not read', async () => {
    const body = await timed(brief, '/api/ai/brief');
    expect(body).toMatchObject({ success: true, _fallback: 'heuristic' });
    expect(body.brief.topStories.length).toBeGreaterThan(0);
    expect(body.brief.marketOverview.keyMetrics).toEqual({ fearGreedIndex: 13, btcDominance: null, totalMarketCap: null });
  });

  it('/api/summarize uses the articles own summaries', async () => {
    const body = await timed(summarize, '/api/summarize?limit=5');
    expect(body).toMatchObject({ _fallback: 'heuristic', count: EDITORIAL.length });
    expect(body.summaries[0]).toMatchObject({ title: EDITORIAL[0].title, sentiment: 'bearish', tickers: ['BTC'] });
  });
});

describe('with a provider answering nonsense or not at all', () => {
  it('falls back when the model output is not JSON', async () => {
    fetchMock.mockImplementation(async () => chat('Sure! Here are the narratives you asked for'));
    const response = await narratives(get('/api/ai/narratives'));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ _fallback: 'heuristic', degradedReason: 'ai_error' });
  });

  it.each([
    ['narratives', narratives, '/api/ai/narratives'],
    ['research', research, '/api/ai/research?topic=bitcoin'],
    ['signals', signals, '/api/signals?ticker=BTC'],
    ['brief', brief, '/api/ai/brief'],
    ['summarize', summarize, '/api/summarize'],
    ['sentiment', sentiment, '/api/sentiment'],
  ] as const)('/%s answers within 5.5 s when every provider hangs', async (_name, handler, path) => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(() => new Promise(() => {}));
    const settled = vi.fn();
    const pending = handler(get(path)).then((response) => { settled(); return response; });
    await vi.advanceTimersByTimeAsync(5_500);
    expect(settled).toHaveBeenCalled();
    expect(await (await pending).json()).toMatchObject({ _fallback: 'heuristic' });
  });

  it.each([
    ['ask', ask, '/api/ask?q=bitcoin'],
    ['narratives', narratives, '/api/ai/narratives'],
    ['signals', signals, '/api/signals'],
    ['sentiment', sentiment, '/api/sentiment'],
  ] as const)('/%s stays within 5.5 s when the full news read hangs too', async (_name, handler, path) => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(() => new Promise(() => {}));
    mockGetLatestNews.mockImplementation((_limit, _source, options) =>
      options?.homepageOnly ? Promise.resolve({ articles: NEWS }) : new Promise(() => {}),
    );
    const settled = vi.fn();
    const pending = handler(get(path)).then((response) => { settled(); return response; });
    await vi.advanceTimersByTimeAsync(5_500);
    expect(settled).toHaveBeenCalled();
    expect((await pending).status).toBe(200);
  });
});

// ---------------------------------------------------------------------------
// /api/rag and /api/predictions
// ---------------------------------------------------------------------------

describe('GET /api/rag', () => {
  it('seeds an empty vector store from live editorial news, once', async () => {
    vi.stubEnv('HUGGINGFACE_API_KEY', '');
    vi.spyOn(vectorStore, 'load').mockRejectedValue(new Error('no store on disk'));
    const [first, second] = await Promise.all([rag(get('/api/rag')), rag(get('/api/rag'))]);
    const { stats } = await first.json();
    expect(stats.totalDocuments).toBe(EDITORIAL.length);
    expect(stats.dateRange.latest).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect((await second.json()).stats.totalDocuments).toBe(EDITORIAL.length);
    expect(mockGetLatestNews).toHaveBeenCalledTimes(1);
  });
});

describe('GET /api/predictions', () => {
  const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
  const market = (id: string, question: string, days: number, extra = {}) => ({
    id, question, slug: `m-${id}`, active: true, closed: false, endDate: inDays(days), startDate: inDays(-1),
    outcomes: '["Yes", "No"]', outcomePrices: '["0.081", "0.919"]', volumeNum: 5, volume24hr: 1, liquidityNum: 2,
    events: [{ slug: `event-${id}` }], ...extra,
  });
  const MARKETS = [
    market('1', 'Will Bitcoin dip to $42,500 in December?', 3),
    market('2', 'Will the price of Bitcoin be between $48,000 and $50,000 on January 2?', 20),
    market('3', 'Will Ethereum reach $1,700 in December?', 3),
    market('4', 'Variational FDV above $3B one day after launch?', 300),
    market('5', 'Will Bitcoin reach $99,000 yesterday?', -1),
    market('6', 'Bitcoin market that has not opened', 3, { outcomePrices: undefined }),
  ];

  beforeEach(() => {
    fetchMock.mockImplementation(async (url) => Response.json(new URL(url).searchParams.get('offset') === '0' ? MARKETS : []));
  });
  const list = async (query: string) => (await predictions(get(`/api/predictions${query}`))).json();

  it('lists live Bitcoin markets when nothing is registered', async () => {
    const body = await list('?coin=bitcoin');
    expect(body.meta).toMatchObject({ source: 'polymarket', count: 2 });
    expect(body.data[0]).toMatchObject({
      asset: 'BTC', type: 'price_below', targetValue: 42_500, confidence: 8.1, probability: 0.081,
      status: 'pending', timeframe: '3d', url: 'https://polymarket.com/event/event-1',
    });
    expect(body.data[1]).toMatchObject({ type: 'price_range', targetValueMin: 48_000, targetValueMax: 50_000 });
  });

  it('asks for the crypto tag by id, since the API ignores tag=crypto', async () => {
    await list('');
    const params = new URL(fetchMock.mock.calls[0][0]).searchParams;
    expect(params.get('tag_id')).toBe('21');
    expect(params.has('tag')).toBe(false);
  });

  it('filters by words and timeframe, and reads a valuation as an event', async () => {
    expect((await list('?query=ethereum')).data.map((m: { id: string }) => m.id)).toEqual(['polymarket_3']);
    expect((await list('?coin=btc&timeframe=7d')).meta.count).toBe(1);
    expect((await list('?q=variational')).data[0]).toMatchObject({ type: 'event', asset: 'CRYPTO' });
  });

  it('never shows markets as one user\'s predictions, or as resolved ones', async () => {
    expect((await list('?userId=alice')).data).toEqual([]);
    expect((await list('?status=correct')).data).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('says so when Polymarket is down', async () => {
    fetchMock.mockImplementation(async () => new Response('', { status: 502 }));
    const body = await list('');
    expect(body).toMatchObject({ success: true, data: [], meta: { marketsUnavailable: true } });
  });
});
