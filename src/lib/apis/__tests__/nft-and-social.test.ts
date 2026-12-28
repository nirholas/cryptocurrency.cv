/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

// @vitest-environment node

import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getLatestNews = vi.hoisted(() => vi.fn());
vi.mock('@/lib/crypto-news', () => ({ getLatestNews }));

type Reply = { status?: number; body?: unknown } | 'network-error';
type Handler = Reply | ((url: URL) => Reply);

const LLAMA = 'nft.llama.fi';
const PRICE_FLOOR = 'api-bff.nftpricefloor.com';
const COINGECKO = 'api.coingecko.com';
const REDDIT = 'www.reddit.com';
const STOCKTWITS = 'api.stocktwits.com';
const FEAR_GREED = 'api.alternative.me';
const LUNARCRUSH = 'lunarcrush.com';

let hosts: Record<string, Handler>;
let requested: string[];

function article(title: string, link = `https://example.com/${encodeURIComponent(title)}`, minutesAgo = 5) {
  return {
    title,
    link,
    description: '',
    pubDate: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
    source: 'Example',
    sourceKey: 'example',
    category: 'general',
    timeAgo: '5m ago',
  };
}

/** `category` answers the category query, `nftFeeds` each NFT feed, `headlines` the main outlets. */
function mockNews({
  category = [],
  headlines = [],
  nftFeeds = [],
}: Partial<Record<'category' | 'headlines' | 'nftFeeds', ReturnType<typeof article>[]>>) {
  getLatestNews.mockImplementation(async (_limit: number, source?: string, options?: { category?: string }) => ({
    articles: source ? nftFeeds : options?.category ? category : headlines,
    totalCount: 0,
    sources: [],
    fetchedAt: new Date().toISOString(),
  }));
}

const LLAMA_COLLECTIONS = [
  { collectionId: '0xsmall', name: 'Small', floor: 0.1, volume1d: 5, volume7d: 20, totalSupply: 1000 },
  { collectionId: '0xbig', name: 'Big', floor: 2, volume1d: 40, volume7d: 300, totalSupply: 10_000 },
  { collectionId: '0xidle', name: 'Idle', floor: 1, volume1d: 0, volume7d: 7, totalSupply: 500 },
];

function priceFloorProject(
  name: string,
  { chain = 'ethereum', currency = 'eth', native = 1, usd = 2000, volumeUsd = 0 } = {},
) {
  return {
    name,
    slug: name.toLowerCase(),
    blockchain: chain,
    nativeCurrency: currency,
    stats: {
      totalSupply: 100,
      floorInfo: { currentFloorNative: native, currentFloorUsd: usd },
      floorTemporalityUsd: { diff24h: 1, diff7d: 2 },
      salesTemporalityUsd: {
        volume: { val24h: volumeUsd, diff24h: 10, val7d: volumeUsd * 5, diff7d: 3 },
        count: { val24h: 4, val7d: 20 },
      },
    },
  };
}

function redditListing(...titles: string[]) {
  return { body: { data: { children: titles.map((title) => ({ data: { title, selftext: '' } })) } } };
}

const FEAR_GREED_13 = { body: { data: [{ value: '13', value_classification: 'Extreme Fear' }] } };

const HEADLINES = [
  article('Bitcoin surges as ETF inflows hit record high'),
  article('Bitcoin rally extends after ETF approval'),
  article('Solana jumps on ETF adoption hopes'),
  article('Ethereum exploit drains DeFi protocol'),
  article('Ethereum slumps as liquidations mount'),
  article('XRP lawsuit weighs on price as holders dump'),
];

async function get(route: 'nft' | 'sentiment', query = '') {
  const path = route === 'nft' ? '/api/nft' : '/api/social/sentiment';
  const { GET } = route === 'nft' ? await import('@/app/api/nft/route') : await import('@/app/api/social/sentiment/route');
  const response = await GET(new NextRequest(`https://cryptocurrency.cv${path}${query}`));
  return { status: response.status, headers: response.headers, body: await response.json() };
}

beforeEach(() => {
  // Caches, breakers and API keys are module state, so every test starts from fresh modules.
  vi.resetModules();
  for (const key of ['LUNARCRUSH_API_KEY', 'OPENSEA_API_KEY', 'RESERVOIR_API_KEY', 'COINGECKO_API_KEY']) {
    vi.stubEnv(key, '');
  }
  hosts = {};
  requested = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      requested.push(url.hostname);
      const handler = hosts[url.hostname] ?? { status: 503 };
      const reply = typeof handler === 'function' ? handler(url) : handler;
      if (reply === 'network-error') throw new TypeError('fetch failed');
      return new Response(JSON.stringify(reply.body ?? {}), { status: reply.status ?? 200 });
    }),
  );
  mockNews({});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('GET /api/nft', () => {
  it('returns articles, trending and a non-zero market from DefiLlama', async () => {
    hosts[LLAMA] = { body: LLAMA_COLLECTIONS };
    mockNews({ category: [article('Pudgy Penguins NFT floor climbs')] });

    const { status, body } = await get('nft');

    expect(status).toBe(200);
    expect(body.articles).toHaveLength(1);
    expect(body.count).toBe(1);
    expect(Date.parse(body.fetchedAt)).not.toBeNaN();
    expect(body.market).toMatchObject({ source: 'defillama', totalVolume24h: 45, totalVolume7d: 327, currency: 'ETH' });
    expect(body.market.topCollections.map((t: { collection: { name: string } }) => t.collection.name)).toEqual(['Big', 'Small']);
    expect(body.trending[0]).toMatchObject({ rank: 1, volume24h: 40, collection: { name: 'Big', stats: { floorPrice: 2 } } });
    expect(body.unavailable).toBeUndefined();
    expect(body.partial).toBeUndefined();
  });

  it('falls back to NFTPriceFloor and converts every chain to ETH', async () => {
    hosts[LLAMA] = { status: 404 };
    hosts[PRICE_FLOOR] = {
      body: [
        priceFloorProject('Punks', { volumeUsd: 20_000 }),
        priceFloorProject('Cards', { chain: 'polygon', currency: 'matic', native: 50, usd: 5, volumeUsd: 100_000 }),
        priceFloorProject('Quiet'),
      ],
    };

    const { body } = await get('nft');

    expect(body.market.source).toBe('nftpricefloor');
    expect(body.market.totalVolume24hUsd).toBe(120_000);
    expect(body.market.totalVolume24h).toBeCloseTo(60);
    expect(body.market.volumeByChain).toEqual({ polygon: 50, ethereum: 10 });
    expect(body.trending.map((t: { collection: { name: string } }) => t.collection.name)).toEqual(['Cards', 'Punks']);
    expect(body.trending[0].collection.stats.floorPrice).toBeCloseTo(0.0025);
  });

  it('uses CoinGecko last and does not invent a 7-day volume', async () => {
    hosts[LLAMA] = 'network-error';
    hosts[COINGECKO] = ({ pathname }) =>
      pathname.endsWith('/cryptopunks')
        ? { body: { id: 'cryptopunks', name: 'CryptoPunks', floor_price: { native_currency: 28 }, volume_24h: { native_currency: 65, usd: 100_000 }, one_day_sales: 2 } }
        : { status: 404 };

    const { body } = await get('nft');

    expect(body.market).toMatchObject({ source: 'coingecko', totalVolume24h: 65, totalVolume7d: null });
  });

  it('asks each provider once per refresh and leaves a failed one alone', async () => {
    hosts[LLAMA] = { status: 404 };
    hosts[PRICE_FLOOR] = { body: [priceFloorProject('Punks', { volumeUsd: 1000 })] };

    await get('nft');
    await get('nft');

    expect(requested.filter((host) => !/publicnode|cloudflare/.test(host))).toEqual([LLAMA, PRICE_FLOOR]);
  });

  it('merges the NFT feeds with the catalog, newest first, and honours ?limit=', async () => {
    hosts[LLAMA] = { body: LLAMA_COLLECTIONS };
    const shared = article('OpenSea launches token', 'https://example.com/opensea', 1);
    mockNews({
      nftFeeds: [shared, article('NFT lending grows', undefined, 30)],
      category: [shared, article('BAYC maker sells studio', undefined, 10)],
    });

    const all = await get('nft');
    expect(all.body.articles.map((a: { title: string }) => a.title)).toEqual([
      'OpenSea launches token',
      'BAYC maker sells studio',
      'NFT lending grows',
    ]);
    const limited = await get('nft', '?limit=1');
    expect(limited.body).toMatchObject({ count: 1, articles: [{ title: 'OpenSea launches token' }] });
  });

  it('does not wait for the slow catalog when the NFT feeds already fill the list', async () => {
    hosts[LLAMA] = { body: LLAMA_COLLECTIONS };
    mockNews({ nftFeeds: [article('NFT lending grows')] });
    const feeds = getLatestNews.getMockImplementation() as typeof getLatestNews;
    getLatestNews.mockImplementation((limit: number, source?: string, options?: { category?: string }) =>
      options?.category ? new Promise(() => {}) : feeds(limit, source, options),
    );
    const { body, headers } = await get('nft', '?limit=1');
    expect(body.count).toBe(1);
    expect(body.partial).toBeUndefined();
    expect(headers.get('Cache-Control')).toContain('s-maxage=300,');
  });

  it('answers from the quick feeds while the full catalog is still loading', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      hosts[LLAMA] = { body: LLAMA_COLLECTIONS };
      mockNews({ nftFeeds: [article('A digital art prize')] });
      const quick = getLatestNews.getMockImplementation() as typeof getLatestNews;
      getLatestNews.mockImplementation((limit: number, source?: string, options?: { category?: string }) =>
        options?.category ? new Promise(() => {}) : quick(limit, source, options),
      );

      const pending = get('nft');
      await vi.waitFor(() => expect(getLatestNews).toHaveBeenCalledTimes(5)); // four feeds, then the catalog
      await vi.advanceTimersByTimeAsync(8000);
      const { body, headers } = await pending;

      expect(body).toMatchObject({ count: 1, partial: true, articles: [{ title: 'A digital art prize' }] });
      expect(headers.get('Cache-Control')).toContain('s-maxage=30,');
    } finally {
      vi.useRealTimers();
    }
  });

  it('says the market is missing instead of reporting zeros as real', async () => {
    mockNews({ category: [article('NFT lending grows')] });
    const { status, body, headers } = await get('nft');
    expect(status).toBe(200);
    expect(body.unavailable).toEqual(['market']);
    expect(body.market.source).toBeNull();
    expect(headers.get('Cache-Control')).toContain('s-maxage=30,');
  });

  it('answers 503 when neither news nor market data is available', async () => {
    getLatestNews.mockRejectedValue(new Error('feeds down'));
    const { status, headers } = await get('nft');
    expect(status).toBe(503);
    expect(headers.get('Cache-Control')).toBe('no-store');
  });
});

describe('GET /api/social/sentiment without LUNARCRUSH_API_KEY', () => {
  beforeEach(() => {
    mockNews({ headlines: HEADLINES });
    hosts[FEAR_GREED] = FEAR_GREED_13;
  });

  it('fills every field from Reddit, headlines and Fear & Greed', async () => {
    hosts[REDDIT] = redditListing('Bitcoin breakout looks bullish', 'ETH whales are selling, bearish');

    const { status, body } = await get('sentiment');

    expect(status).toBe(200);
    expect(body.source).toBe('community_aggregator');
    expect(body.overallSentiment).toBeGreaterThanOrEqual(1);
    expect(body.overallSentiment).toBeLessThanOrEqual(5);
    expect(['bullish', 'neutral', 'bearish']).toContain(body.sentimentLabel);
    expect(body.topBullish[0]).toMatchObject({ symbol: 'BTC', sentimentLabel: 'bullish' });
    expect(body.topBullish[0].mentions).toBeGreaterThan(0);
    expect(body.topBearish.map((c: { symbol: string }) => c.symbol)).toEqual(expect.arrayContaining(['ETH', 'XRP']));
    const shares = Object.values(body.socialDominance as Record<string, number>);
    expect(shares.reduce((a, b) => a + b, 0)).toBeCloseTo(100, 0);
    expect(body.trendingTopics).toContainEqual(expect.objectContaining({ topic: 'ETFs', mentions: 3 }));
    expect(body.inputs).toMatchObject({ reddit: 8, news: 6, fearGreedIndex: 13 });
    expect(requested).not.toContain(LUNARCRUSH);
  });

  it('still works when Reddit refuses the request', async () => {
    hosts[REDDIT] = { status: 403 };
    const { status, body } = await get('sentiment');
    expect(status).toBe(200);
    expect(body.inputs.reddit).toBe(0);
    expect(body.topBullish.length).toBeGreaterThan(0);
    expect(Object.keys(body.socialDominance).length).toBeGreaterThan(0);
    expect(body.trendingTopics.length).toBeGreaterThan(0);
  });

  it('uses StockTwits tags for polarity without letting page size decide dominance', async () => {
    mockNews({});
    // BTC gets a post a minute and DOGE one an hour, but both streams return 10 posts.
    const stream = (symbol: string, everyMinutes: number, basic: string, idBase: number) => ({
      body: {
        messages: Array.from({ length: 10 }, (_, i) => ({
          id: idBase + i,
          body: `$${symbol}.X hello`,
          created_at: new Date(Date.now() - i * everyMinutes * 60_000).toISOString(),
          entities: { sentiment: { basic } },
          symbols: [{ symbol: `${symbol}.X` }, { symbol: 'SPY' }],
        })),
      },
    });
    hosts[STOCKTWITS] = ({ pathname }) =>
      pathname.includes('/BTC.X')
        ? stream('BTC', 1, 'Bearish', 0)
        : pathname.includes('/DOGE.X')
          ? stream('DOGE', 60, 'Bullish', 100)
          : { status: 429 };

    const { body } = await get('sentiment');

    expect(body.inputs.stocktwits).toBe(20);
    expect(body.topBullish[0]).toMatchObject({ symbol: 'DOGE', mentions: 10, bullishSentiment: 100 });
    expect(body.topBearish[0]).toMatchObject({ symbol: 'BTC', bearishSentiment: 100 });
    expect(body.socialDominance.BTC).toBeCloseTo(90.91);
    expect(body.socialDominance.SPY).toBeUndefined();
  });

  it.each(['bitcoin', 'btc', '$BTC'])('filters to one coin with ?coin=%s', async (coin) => {
    const { status, body } = await get('sentiment', `?coin=${encodeURIComponent(coin)}`);
    expect(status).toBe(200);
    expect(body.coin).toMatchObject({ symbol: 'BTC', name: 'Bitcoin', mentions: 2, newsPositive: 2 });
    expect(body.overallSentiment).toBe(body.coin.sentimentScore);
    expect(Object.keys(body.socialDominance)).toEqual(['BTC']);
    expect(body.topBullish).toHaveLength(1);
    expect(body.topBearish).toEqual([]);
    expect(body.market.overallSentiment).toBeTypeOf('number');
  });

  it('reports a tracked coin nobody mentioned as zero mentions, an unknown one as 404, junk as 400', async () => {
    const quiet = await get('sentiment', '?coin=litecoin');
    expect(quiet.body.coin).toMatchObject({ symbol: 'LTC', mentions: 0, sentimentLabel: 'neutral' });

    const unknown = await get('sentiment', '?coin=notacoin');
    expect(unknown.status).toBe(404);
    expect(unknown.body.supportedCoins).toContain('BTC');

    expect((await get('sentiment', '?coin=%3Cscript%3E')).status).toBe(400);
  });

  it('answers 503 instead of a made-up neutral when every input fails', async () => {
    getLatestNews.mockRejectedValue(new Error('feeds down'));
    hosts = {};
    const { status, body } = await get('sentiment');
    expect(status).toBe(503);
    expect(body.overallSentiment).toBeUndefined();
  });
});

describe('GET /api/social/sentiment with LUNARCRUSH_API_KEY', () => {
  beforeEach(() => {
    vi.stubEnv('LUNARCRUSH_API_KEY', 'test-key');
    mockNews({ headlines: HEADLINES });
  });

  it('uses LunarCrush when it answers', async () => {
    hosts[LUNARCRUSH] = ({ pathname }) =>
      pathname.endsWith('/coins/list')
        ? {
            body: {
              data: [
                { symbol: 'BTC', name: 'Bitcoin', social_volume: 300, average_sentiment: 4.2 },
                { symbol: 'ETH', name: 'Ethereum', social_volume: 100, average_sentiment: 2 },
              ],
            },
          }
        : { body: { data: [] } };

    const { body } = await get('sentiment');

    expect(body).toMatchObject({ source: 'lunarcrush', sentimentLabel: 'bullish', socialDominance: { BTC: 75, ETH: 25 } });
    expect(body.topBullish[0]).toMatchObject({ symbol: 'BTC', sentimentLabel: 'bullish' });
    expect(body.topBearish[0]).toMatchObject({ symbol: 'ETH', sentimentLabel: 'bearish' });
  });

  it.each([401, 403, 429])('falls back to the aggregator on HTTP %i', async (status) => {
    hosts[LUNARCRUSH] = { status };
    const { body } = await get('sentiment');
    expect(body.source).toBe('community_aggregator');
    expect(body.topBullish.length).toBeGreaterThan(0);
  });
});

describe('text scoring', () => {
  it('reads direction, mixed text and negation', async () => {
    const { scoreText } = await import('@/lib/apis/lunarcrush');
    expect(scoreText('Bitcoin rally continues')).toBe(1);
    expect(scoreText('Exchange hacked, tokens dump')).toBe(-1);
    expect(scoreText('Rally fades into a crash')).toBe(0);
    expect(scoreText('Analyst: this is not bullish')).toBe(-1);
    expect(scoreText('Conference opens in Lisbon')).toBe(0);
  });

  it('does not mistake ordinary words for tickers', async () => {
    const { extractCoins } = await import('@/lib/apis/lunarcrush');
    expect(extractCoins('LINK in bio, the HYPE is real, OP delivers')).toEqual([]);
    expect(extractCoins('$LINK and Hyperliquid lead; sol and ada are words')).toEqual(['LINK', 'HYPE']);
    expect(extractCoins('BTC, ETH and Solana')).toEqual(['BTC', 'ETH', 'SOL']);
  });
});
