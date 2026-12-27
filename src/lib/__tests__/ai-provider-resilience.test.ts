/**
 * @vitest-environment node
 *
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 *
 * What the AI, RAG and predictions endpoints answer when providers are out of
 * quota, slow or broken. The routes and the provider chain are real; only the
 * network, the news feed, market data and the database are replaced.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const { getLatestNews, listDocuments } = vi.hoisted(() => ({ getLatestNews: vi.fn(), listDocuments: vi.fn() }));

vi.mock('@/lib/crypto-news', () => ({ getLatestNews }));
vi.mock('@/lib/market-data', () => ({
  getTopCoins: vi.fn(async () => []),
  getFearGreedIndex: vi.fn(async () => null),
  getGlobalMarketData: vi.fn(async () => null),
  getSimplePrices: vi.fn(async () => null),
}));
vi.mock('@/lib/database', () => ({ db: { listDocuments } }));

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
  aiComplete,
  aiOrFallback,
  editorialArticles,
  parseRetryAfter,
  plainText,
  resetAIProviderCooldowns,
} from '@/lib/ai-provider';
import { aiCache, cache, staleCache } from '@/lib/cache';
import { callGroq } from '@/lib/groq';
import { resetVectorStoreHydration, vectorStore } from '@/lib/rag';

const mockFetch = vi.fn();
const request = (path: string) => new NextRequest(`http://localhost${path}`);

const limited = (headers?: Record<string, string>) =>
  new Response('{"error":{"message":"quota exceeded"}}', { status: 429, headers });
const chat = (content: string) =>
  new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });

function article(title: string, description: string, minutesAgo: number, extra: Record<string, unknown> = {}) {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return {
    title,
    description,
    link: `https://news.example/${slug}`,
    pubDate: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
    source: 'Example Wire',
    sourceKey: 'example',
    category: 'general',
    timeAgo: `${minutesAgo}m ago`,
    ...extra,
  };
}

const chartPost = article('Bitcoin BTC long setup today', 'Bitcoin chart idea moving up.', 1, {
  source: 'TradingView Crypto Ideas',
  sourceKey: 'tradingview_crypto',
  link: 'https://www.tradingview.com/chart/BTCUSD/abc/',
});
const gasTicker = article('ETH Gas: 1 | 2 | 3 Gwei', 'Current Ethereum gas prices.', 1, {
  source: 'Etherscan',
  sourceKey: 'etherscan_gas',
  link: 'https://etherscan.io/gastracker',
});
const news = [
  chartPost,
  gasTicker,
  article('Bitcoin ETF inflows surge to a record', 'Spot Bitcoin ETF funds saw record growth. Adoption keeps rising.', 5),
  article('Exchange hack drains Ethereum wallets', 'The hack led to a crash in deposits and a lawsuit.', 15),
  article('Bitcoin ETF approval widens access', 'A second Bitcoin ETF approval is a win for adoption.', 25),
  article('SEC lawsuit targets a DeFi lender', 'The SEC lawsuit alleges fraud at the DeFi lender.', 45),
  article('DeFi lender answers the SEC regulation push', 'DeFi teams question the SEC regulation.', 55),
  article('Stablecoin rules reach parliament', 'Lawmakers debate the bill next week.', 65),
];

const ENV_KEYS = [
  'AI_DISABLE_KEYLESS', 'AI_PROVIDER_TIMEOUT_MS', 'GROQ_API_KEY', 'GROQ_FALLBACK_KEYS', 'GROQ_MODEL', 'NVIDIA_API_KEY',
  'OPENROUTER_API_KEY', 'OPENROUTER_FALLBACK_KEYS', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY',
  'GOOGLE_AI_API_KEY',
];

beforeEach(() => {
  for (const key of ENV_KEYS) vi.stubEnv(key, undefined);
  vi.stubEnv('AI_DISABLE_KEYLESS', '1');
  vi.stubEnv('GROQ_API_KEY', 'gsk-test');
  vi.stubGlobal('fetch', mockFetch);
  mockFetch.mockReset();
  getLatestNews.mockReset().mockResolvedValue({ articles: news, totalCount: news.length, sources: [], fetchedAt: '' });
  listDocuments.mockReset().mockResolvedValue([]);
  resetAIProviderCooldowns();
  aiCache.clear();
  staleCache.clear();
  cache.clear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('provider cooldown', () => {
  it('skips a provider that answered 429 without contacting it again', async () => {
    mockFetch.mockImplementation(async () => limited());
    await expect(aiComplete('sys', 'a')).rejects.toThrow(/out of quota/);
    const contacted = mockFetch.mock.calls.length;
    expect(contacted).toBeGreaterThan(0);

    const started = performance.now();
    await expect(aiComplete('sys', 'b')).rejects.toThrow(/out of quota/);
    expect(performance.now() - started).toBeLessThan(5);
    expect(mockFetch).toHaveBeenCalledTimes(contacted);
  });

  it('tries the provider again after five minutes', async () => {
    vi.useFakeTimers();
    mockFetch.mockImplementation(async () => limited());
    await expect(aiComplete('sys', 'a')).rejects.toThrow();
    mockFetch.mockReset().mockImplementation(async () => chat('back'));

    vi.advanceTimersByTime(5 * 60_000 - 1);
    await expect(aiComplete('sys', 'a')).rejects.toThrow();
    vi.advanceTimersByTime(1);
    await expect(aiComplete('sys', 'a')).resolves.toBe('back');
  });

  it('comes back sooner when the provider names a shorter wait', async () => {
    vi.useFakeTimers();
    mockFetch.mockImplementation(async () => limited({ 'retry-after': '7' }));
    await expect(aiComplete('sys', 'a')).rejects.toThrow();
    mockFetch.mockReset().mockImplementation(async () => chat('back'));
    vi.advanceTimersByTime(7_000);
    await expect(aiComplete('sys', 'a')).resolves.toBe('back');
  });

  it('shares the cooldown between callGroq and aiComplete', async () => {
    mockFetch.mockImplementation(async () => limited());
    await expect(callGroq([{ role: 'user', content: 'hi' }])).rejects.toThrow();
    mockFetch.mockClear();
    await expect(aiComplete('sys', 'a')).rejects.toThrow(/out of quota/);
    await expect(callGroq([{ role: 'user', content: 'hi' }])).rejects.toThrow();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('reads Retry-After as seconds or a date', () => {
    expect(parseRetryAfter('30')).toBe(30_000);
    expect(parseRetryAfter(new Date(Date.now() + 60_000).toUTCString())).toBeGreaterThan(50_000);
    expect(parseRetryAfter('soon')).toBeUndefined();
    expect(parseRetryAfter(null)).toBeUndefined();
  });
});

describe('slow and broken providers', () => {
  it('moves on when a provider stalls after sending its headers', async () => {
    vi.stubEnv('AI_PROVIDER_TIMEOUT_MS', '30');
    mockFetch
      .mockImplementationOnce(async (_url: string, init: RequestInit) => {
        const body = new ReadableStream({
          start: (c) => init.signal!.addEventListener('abort', () => c.error(init.signal!.reason)),
        });
        return new Response(body, { status: 200 });
      })
      .mockImplementationOnce(async () => chat('from the next rung'));
    await expect(aiComplete('sys', 'user')).resolves.toBe('from the next rung');
  });

  it('gives one provider at most six seconds', async () => {
    vi.useFakeTimers();
    mockFetch
      .mockImplementationOnce(
        (_url: string, init: RequestInit) =>
          new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason))),
      )
      .mockImplementationOnce(async () => chat('second'));
    const answer = aiComplete('sys', 'user');
    await vi.advanceTimersByTimeAsync(5_999);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(answer).resolves.toBe('second');
  });
});

describe('aiOrFallback', () => {
  it('answers from the fallback when the budget runs out, then serves the late AI answer', async () => {
    let finish: (value: string) => void = () => {};
    const compute = vi.fn(() => new Promise<string>((resolve) => { finish = resolve; }));
    const options = { key: 'late', budgetMs: 10, compute, fallback: () => 'heuristic' };
    await expect(aiOrFallback(options)).resolves.toEqual({ value: 'heuristic', source: 'heuristic', reason: 'ai_slow' });
    finish('ai');
    await vi.waitFor(() => expect(aiCache.get('late')).toBe('ai'));
    await expect(aiOrFallback(options)).resolves.toEqual({ value: 'ai', source: 'ai' });
    expect(compute).toHaveBeenCalledTimes(1);
  });

  it('serves a stale answer at once and refreshes it, for 30 minutes', async () => {
    vi.useFakeTimers();
    const compute = vi.fn().mockResolvedValueOnce('one').mockResolvedValueOnce('two').mockRejectedValue(new Error('down'));
    const options = { key: 'swr', budgetMs: 1_000, compute, fallback: () => 'heuristic' };
    await aiOrFallback(options);
    vi.advanceTimersByTime(6 * 60_000);
    await expect(aiOrFallback(options)).resolves.toMatchObject({ value: 'one', source: 'stale' });
    await vi.advanceTimersByTimeAsync(0);
    await expect(aiOrFallback(options)).resolves.toMatchObject({ value: 'two', source: 'ai' });
    vi.advanceTimersByTime(31 * 60_000);
    await expect(aiOrFallback(options)).resolves.toMatchObject({ value: 'heuristic', reason: 'ai_unavailable' });
  });
});

describe('article context', () => {
  it('drops TradingView chart posts and gas tickers', () => {
    expect(editorialArticles(news as never)).toHaveLength(news.length - 2);
  });

  it('turns escaped feed markup into plain text and keeps comparisons', () => {
    expect(plainText('&lt;span class="x"&gt;Bitcoin &amp; Ether&lt;/span&gt; <b>rise</b>', 100)).toBe('Bitcoin & Ether rise');
    expect(plainText('BTC < $50k', 100)).toBe('BTC < $50k');
    expect(plainText('one two three four', 10)).toBe('one two\u2026');
  });
});

describe('GET /api/ask', () => {
  const url = '/api/ask?q=what+is+moving+bitcoin+today';

  it('answers from the next provider when Groq is out of quota, citing editorial articles only', async () => {
    vi.stubEnv('NVIDIA_API_KEY', 'nvapi-test');
    mockFetch.mockImplementation(async (to: string) => (to.includes('groq.com') ? limited() : chat('ETF inflows, per Example Wire.')));
    const response = await ask(request(url));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body).toMatchObject({ mode: 'ai', answer: 'ETF inflows, per Example Wire.' });
    expect(body.sources[0].title).toMatch(/Bitcoin/);
    expect(JSON.stringify(body.sources)).not.toMatch(/tradingview|gastracker/);
    const prompt = String((mockFetch.mock.lastCall![1] as RequestInit).body);
    expect(prompt).not.toMatch(/long setup|Gwei/);

    mockFetch.mockClear();
    expect((await (await ask(request('/api/ask?q=What+is++moving+Bitcoin+today'))).json()).answer).toBe(body.answer);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('quotes the matching articles when every provider is out of quota', async () => {
    mockFetch.mockImplementation(async () => limited());
    const response = await ask(request(url));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body).toMatchObject({ mode: 'extractive_fallback', _fallback: 'heuristic', sourcesUsed: 2 });
    expect(body.answer).toContain('Bitcoin ETF inflows surge to a record');
    expect(body.answer).toContain('https://news.example/bitcoin-etf-inflows-surge-to-a-record');
    expect(body.answer).not.toMatch(/tradingview/i);
  });

  it('streams the quoted answer when no provider can stream', async () => {
    mockFetch.mockImplementation(async () => limited());
    const text = await (await ask(request(`${url}&stream=true`))).text();
    expect(text).toContain('Bitcoin ETF inflows surge to a record');
    expect(text.trimEnd().endsWith('data: [DONE]')).toBe(true);
  });

  it('does not cache an answer that used the caller\'s own context', async () => {
    mockFetch.mockImplementation(async () => chat('private'));
    const post = () =>
      askPost(new NextRequest('http://localhost/api/ask', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ question: 'bitcoin?', context: 'my position' }),
      }));
    expect((await (await post()).json()).answer).toBe('private');
    await post();
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('answers 503, not 500, when the news feed is down', async () => {
    getLatestNews.mockRejectedValue(new Error('feeds down'));
    expect((await ask(request(url))).status).toBe(503);
  });
});

describe('heuristic fallbacks when every provider answers 429', () => {
  beforeEach(() => mockFetch.mockImplementation(async () => limited()));

  async function read(handler: (r: NextRequest) => Promise<Response>, path: string) {
    const started = performance.now();
    const response = await handler(request(path));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(performance.now() - started).toBeLessThan(2_000);
    expect(body._fallback).toBe('heuristic');
    return body;
  }

  it('/api/ai/narratives', async () => {
    const body = await read(narratives, '/api/ai/narratives');
    const all = [...body.activeNarratives, ...body.emergingNarratives, ...body.decliningNarratives];
    expect(all.length).toBeGreaterThan(0);
    expect(all[0]).toMatchObject({ name: expect.any(String), strength: expect.any(Number), velocity: expect.any(Number) });
    expect(body.marketCycle.cyclePhase).toEqual(expect.any(String));
  });

  it('/api/ai/research, in every mode', async () => {
    const full = await read(research, '/api/ai/research?topic=bitcoin');
    expect(full.report.newsAnalysis.totalArticles).toBe(2);
    expect(full.report.investmentThesis.bullCase.arguments[0]).toMatch(/Bitcoin/);
    expect((await read(research, '/api/ai/research?topic=bitcoin&mode=quick')).quickTake.sentiment).toBe('bullish');
    expect((await read(research, '/api/ai/research?compare=bitcoin,ethereum')).comparison.winner).toBe('bitcoin');
    expect((await read(research, '/api/ai/research?contrarian=true')).opportunities).toEqual(expect.any(Array));
  });

  it('/api/sentiment', async () => {
    const body = await read(sentiment as never, '/api/sentiment');
    expect(body.meta.method).toBe('keyword');
    expect(body.articles.length).toBe(news.length);
  });

  it('/api/signals, with and without a ticker', async () => {
    const btc = await read(signals, '/api/signals?ticker=BTC');
    expect(btc.signals).toHaveLength(1);
    expect(btc.signals[0]).toMatchObject({ ticker: 'BTC', signal: 'buy' });
    expect(btc.signals[0].confidence).toBeLessThanOrEqual(40);
    expect((await read(signals, '/api/signals')).signals.length).toBeGreaterThan(1);
    // A threshold the caller asked for still holds.
    expect((await read(signals, '/api/signals?min_confidence=90')).signals).toEqual([]);
  });

  it('/api/ai/brief', async () => {
    const { brief: day } = await read(brief, '/api/ai/brief');
    expect(day.topStories.length).toBeGreaterThan(0);
    expect(day.executiveSummary).toMatch(/articles from the last 24 hours/);
  });

  it('/api/summarize', async () => {
    const body = await read(summarize, '/api/summarize?limit=5');
    expect(body.summaries[2]).toMatchObject({
      summary: 'Spot Bitcoin ETF funds saw record growth.',
      sentiment: 'bullish',
      tickers: expect.arrayContaining(['BTC']),
    });
  });
});

describe('GET /api/rag', () => {
  beforeEach(async () => {
    for (const { id } of await vectorStore.getAll()) await vectorStore.delete(id);
    resetVectorStoreHydration();
  });

  it('fills an empty index from the latest editorial news, once', async () => {
    const [first] = await Promise.all([rag(request('/api/rag')), rag(request('/api/rag'))]);
    const { stats } = await first.json();
    expect(stats.totalDocuments).toBe(news.length - 2);
    expect(stats.dateRange.latest).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(getLatestNews).toHaveBeenCalledTimes(1);
    expect(getLatestNews).toHaveBeenCalledWith(50);
  });

  it('still answers when the news feed is down, and tries again next time', async () => {
    getLatestNews.mockRejectedValueOnce(new Error('feeds down'));
    const down = await rag(request('/api/rag'));
    expect(down.status).toBe(200);
    expect((await down.json()).stats.totalDocuments).toBe(0);
    expect((await (await rag(request('/api/rag'))).json()).stats.totalDocuments).toBeGreaterThan(0);
  });
});

describe('GET /api/predictions', () => {
  const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
  const market = (id: string, question: string, extra: Record<string, unknown> = {}) => ({
    id,
    question,
    slug: `market-${id}`,
    outcomes: '["Yes", "No"]',
    outcomePrices: '["0.255", "0.745"]',
    endDate: inDays(5),
    createdAt: inDays(-5),
    volumeNum: 1000,
    events: [{ slug: `event-${id}` }],
    ...extra,
  });
  const gamma = [
    market('1', 'Will Bitcoin reach $52,000 this week?'),
    market('2', 'Will Ethereum dip to $1.5k in December?'),
    market('3', 'Clarity Act signed into law in 2026?'),
    market('4', 'Will Bitcoin reach $1?', { endDate: inDays(-1) }),
    market('5', 'Will Bitcoin break?', { outcomePrices: undefined }),
  ];

  it('lists live Polymarket markets for a coin when there are no community predictions', async () => {
    mockFetch.mockImplementation(async () => Response.json(gamma));
    const body = await (await predictions(request('/api/predictions?coin=bitcoin'))).json();
    expect(body.meta).toMatchObject({ count: 1, source: 'polymarket' });
    expect(body.data[0]).toMatchObject({
      id: 'polymarket_1',
      asset: 'BTC',
      type: 'price_above',
      targetValue: 52_000,
      timeframe: '1w',
      confidence: 25.5,
      status: 'pending',
      market: { outcome: 'Yes', probability: 0.255, url: 'https://polymarket.com/event/event-1' },
    });
    // Gamma ignores tag=crypto and answers with politics; the id is what filters.
    expect(String(mockFetch.mock.calls[0][0])).toContain('tag_id=21');

    const byQuery = await (await predictions(request('/api/predictions?query=clarity+act'))).json();
    expect(byQuery.data.map((p: { asset: string }) => p.asset)).toEqual(['CRYPTO']);
    const eth = await (await predictions(request('/api/predictions?asset=ETH'))).json();
    expect(eth.data[0]).toMatchObject({ type: 'price_below', targetValue: 1500 });
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('prefers community predictions, and never fills a user\'s own list', async () => {
    const own = { id: 'p1', userId: 'u1', asset: 'BTC', type: 'price_above', isPublic: true, status: 'pending', createdAt: inDays(-1) };
    listDocuments.mockResolvedValue([{ data: own }]);
    const all = await (await predictions(request('/api/predictions'))).json();
    expect(all.meta).toMatchObject({ count: 1, source: 'community' });
    expect((await (await predictions(request('/api/predictions?coin=bitcoin'))).json()).data[0].id).toBe('p1');
    expect((await (await predictions(request('/api/predictions?userId=nobody'))).json()).data).toEqual([]);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('answers an empty list when Polymarket is down', async () => {
    mockFetch.mockRejectedValue(new Error('unreachable'));
    const response = await predictions(request('/api/predictions'));
    expect(response.status).toBe(200);
    expect((await response.json()).data).toEqual([]);
  });
});
