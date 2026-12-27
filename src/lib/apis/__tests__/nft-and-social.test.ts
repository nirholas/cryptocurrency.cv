/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const { getLatestNews } = vi.hoisted(() => ({ getLatestNews: vi.fn() }));
vi.mock('@/lib/crypto-news', () => ({ getLatestNews }));

type Reply = { status?: number; body?: unknown };

/** Serve upstreams by URL substring; anything not listed answers 503. */
function mockUpstreams(replies: Record<string, Reply>) {
  vi.mocked(fetch).mockImplementation(async input => {
    const url = String(input);
    const match = Object.keys(replies).find(key => url.includes(key));
    const { status = 200, body = {} } = match ? replies[match] : { status: 503 };
    return new Response(JSON.stringify(body), { status });
  });
}

function requestedUrls(): string[] {
  return vi.mocked(fetch).mock.calls.map(([input]) => String(input));
}

function article(title: string, category = 'general') {
  return { title, link: `https://example.com/${encodeURIComponent(title)}`, category };
}

const NEWS = [
  article('Bitcoin surges as ETF inflows hit record'),
  article('Bitcoin rally extends on ETF approval hopes'),
  article('Ethereum exploit drained $40M in DeFi hack'),
  article('Ethereum outflows deepen as price drops'),
  article('Solana adoption climbs as stablecoins grow'),
  article('Pudgy Penguins floor jumps after toy deal'),
  article('Digital art fair opens in Basel', 'nft'),
];

const DEFILLAMA = [
  { collectionId: '0xbayc', name: 'Bored Ape Yacht Club', floor: 7, volume1d: 75, volume7d: 700, totalSupply: 10000 },
  { collectionId: '0xpudgy', name: 'Pudgy Penguins', floor: 2.5, volume1d: 125, volume7d: 500, totalSupply: 8888 },
  { collectionId: '0xquiet', name: 'Quiet', floor: 1, volume1d: 0, volume7d: 3, totalSupply: 100 },
];

beforeEach(() => {
  // The libraries keep a snapshot and read their API keys at module level.
  vi.resetModules();
  vi.unstubAllEnvs();
  vi.stubEnv('LUNARCRUSH_API_KEY', '');
  vi.stubEnv('RESERVOIR_API_KEY', '');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  getLatestNews.mockResolvedValue({ articles: NEWS });
});

describe('GET /api/nft', () => {
  async function get(query = '') {
    const { GET } = await import('@/app/api/nft/route');
    const response = await GET(new NextRequest(`https://example.com/api/nft${query}`));
    return { response, body: await response.json() };
  }

  it('returns NFT news and live market data from DefiLlama', async () => {
    mockUpstreams({ 'nft.llama.fi': { body: DEFILLAMA } });
    const { response, body } = await get();

    expect(response.status).toBe(200);
    expect(body.articles.map((a: { title: string }) => a.title)).toEqual([
      'Pudgy Penguins floor jumps after toy deal',
      'Digital art fair opens in Basel',
    ]);
    expect(body.count).toBe(2);
    expect(body.market.source).toBe('defillama');
    expect(body.market.totalVolume24h).toBe(200);
    expect(body.market.totalVolume7d).toBe(1200);
    expect(body.trending.map((t: { collection: { name: string } }) => t.collection.name)).toEqual([
      'Pudgy Penguins',
      'Bored Ape Yacht Club',
    ]);
    expect(body.fetchedAt).toBeTruthy();
    // Market and trending share one upstream request.
    expect(requestedUrls()).toHaveLength(1);
  });

  it('applies ?limit= to the articles', async () => {
    mockUpstreams({ 'nft.llama.fi': { body: DEFILLAMA } });
    const { body } = await get('?limit=1');
    expect(body.articles).toHaveLength(1);
    expect(body.trending).toHaveLength(2);
  });

  it('falls back to NFTPriceFloor and converts every currency to ETH', async () => {
    const project = (slug: string, currency: string, native: number, usd: number, volumeUsd: number | null) => ({
      name: slug,
      slug,
      blockchain: currency === 'eth' ? 'ethereum' : 'polygon',
      stats: {
        totalSupply: 100,
        floorInfo: { currentFloorNative: native, currentFloorUsd: usd, nativeCurrency: currency },
        salesTemporalityUsd: { volume: { val24h: volumeUsd, val7d: 8000 }, count: { val24h: 4 } },
      },
    });
    mockUpstreams({
      'nft.llama.fi': { status: 404 },
      'nftpricefloor.com': {
        body: [
          project('apes', 'eth', 2, 4000, 6000),
          project('cards', 'matic', 100, 20, 10000),
          project('idle', 'eth', 1, 2000, null),
        ],
      },
    });
    const { body } = await get();

    expect(body.market.source).toBe('nftpricefloor');
    expect(body.market.totalVolume24h).toBeCloseTo(8);
    expect(body.market.volumeByChain).toEqual({ polygon: 5, ethereum: 3 });
    expect(body.trending[0].collection.slug).toBe('cards');
    expect(body.trending[0].collection.stats.floorPrice).toBeCloseTo(0.01);
  });

  it('falls back to CoinGecko, skipping volumes that are not in ETH', async () => {
    mockUpstreams({
      'nft.llama.fi': { status: 404 },
      'api.coingecko.com': {
        body: {
          nfts: [
            { id: 'q', name: 'Quirkies', native_currency_symbol: 'eth', floor_price_in_native_currency: 1.5, data: { h24_volume: '1,019.99 ETH' } },
            { id: 'o', name: 'OMB', native_currency_symbol: 'btc', floor_price_in_native_currency: 0.02, data: { h24_volume: '0.34 BTC' } },
          ],
        },
      },
    });
    const { body } = await get();
    expect(body.market.source).toBe('coingecko');
    expect(body.market.totalVolume24h).toBeCloseTo(1019.99);
    expect(body.trending).toHaveLength(1);
  });

  it('still serves news when every market source is down, and 503s when both are', async () => {
    mockUpstreams({});
    const { response, body } = await get();
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toContain('s-maxage=30,');
    expect(body.market.source).toBe('unavailable');
    expect(body.articles).toHaveLength(2);

    getLatestNews.mockResolvedValue({ articles: [] });
    expect((await get()).response.status).toBe(503);
  });
});

describe('GET /api/social/sentiment', () => {
  const FNG = { 'alternative.me': { body: { data: [{ value: '16' }] } } };
  const REDDIT = {
    body: { data: { children: [{ data: { title: 'Dogecoin looks bullish, DOGE breakout soon' } }] } },
  };

  async function get(query = '') {
    const { GET } = await import('@/app/api/social/sentiment/route');
    const response = await GET(new NextRequest(`https://example.com/api/social/sentiment${query}`));
    return { response, body: await response.json() };
  }
  const symbols = (coins: Array<{ symbol: string }>) => coins.map(c => c.symbol);

  it('aggregates community sentiment without a LunarCrush key', async () => {
    mockUpstreams({ ...FNG, 'reddit.com': REDDIT });
    const { response, body } = await get();

    expect(response.status).toBe(200);
    expect(body.source).toBe('community_aggregator');
    expect(symbols(body.topBullish)).toEqual(expect.arrayContaining(['BTC', 'SOL', 'DOGE']));
    expect(symbols(body.topBearish)).toEqual(['ETH']);
    expect(body.topBearish[0]).toMatchObject({ mentions: 2, newsNegative: 2 });
    const shares = Object.values(body.socialDominance as Record<string, number>);
    expect(shares.reduce((sum, share) => sum + share, 0)).toBeCloseTo(100, 0);
    expect(body.trendingTopics[0]).toMatchObject({ topic: 'ETFs', mentions: 2, relatedCoins: ['BTC'] });
    expect(body.overallSentiment).toBeGreaterThanOrEqual(1);
    expect(body.overallSentiment).toBeLessThanOrEqual(5);
    expect(['bullish', 'neutral', 'bearish']).toContain(body.sentimentLabel);
    expect(body).not.toHaveProperty('coins');
  });

  it('works from headlines alone when every community source refuses', async () => {
    mockUpstreams({ 'reddit.com': { status: 403 } });
    const { body } = await get();
    expect(body.topBullish.length).toBeGreaterThan(0);
    expect(body.fearGreedIndex).toBeNull();
    expect(body.sampleSize).toEqual({ news: NEWS.length });
  });

  it('counts a post once across StockTwits streams, by its own tag, outside dominance', async () => {
    getLatestNews.mockResolvedValue({ articles: [article('Bitcoin holds steady')] });
    mockUpstreams({
      ...FNG,
      'stocktwits.com': {
        body: { messages: [{ id: 1, body: '$ADA.X going to crash', entities: { sentiment: { basic: 'Bullish' } } }] },
      },
    });
    const { body } = await get('?coin=ada');
    expect(body.coin).toMatchObject({ symbol: 'ADA', mentions: 1, bullishSentiment: 100 });
    expect(body.socialDominance).toEqual({ BTC: 100 });
  });

  it('reads negation and ignores tickers that are ordinary words', async () => {
    getLatestNews.mockResolvedValue({
      articles: [article('XRP lawsuit: no hack, not bearish'), article('OP says the HYPE is a LINK farm')],
    });
    mockUpstreams(FNG);
    const { body } = await get('?coin=xrp');
    expect(body.coin.mentions).toBe(1);
    expect(body.coin.newsPositive).toBe(1);
    expect(body.socialDominance).toEqual({ XRP: 100 });
  });

  it('supports ?coin= by name or symbol and 404s on unknown coins', async () => {
    mockUpstreams(FNG);
    expect((await get('?coin=bitcoin')).body.coin.symbol).toBe('BTC');
    expect((await get('?coin=btc')).body.coin.mentions).toBe(2);
    expect((await get('?coin=notacoin')).response.status).toBe(404);
  });

  it.each([401, 403, 429])('falls back when LunarCrush answers %i', async status => {
    vi.stubEnv('LUNARCRUSH_API_KEY', 'test-key');
    mockUpstreams({ ...FNG, 'lunarcrush.com': { status } });
    const { body } = await get();
    expect(body.source).toBe('community_aggregator');
    expect(body.topBullish.length).toBeGreaterThan(0);
  });

  it('uses LunarCrush when it answers', async () => {
    vi.stubEnv('LUNARCRUSH_API_KEY', 'test-key');
    mockUpstreams({
      'coins/list': {
        body: { data: [
          { symbol: 'BTC', name: 'Bitcoin', social_volume: 300, average_sentiment: 4 },
          { symbol: 'ETH', name: 'Ethereum', social_volume: 100, average_sentiment: 2 },
        ] },
      },
      'topics/trending': { body: { data: [{ topic: 'etf', mentions: 9 }] } },
    });
    const { body } = await get();
    expect(body).toMatchObject({
      source: 'lunarcrush',
      overallSentiment: 3.5,
      sentimentLabel: 'bullish',
      socialDominance: { BTC: 75, ETH: 25 },
    });
  });

  it('returns 500 rather than an empty answer when nothing responds', async () => {
    getLatestNews.mockRejectedValue(new Error('down'));
    mockUpstreams({});
    expect((await get()).response.status).toBe(500);
  });
});
