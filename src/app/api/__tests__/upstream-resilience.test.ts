import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env.GLASSNODE_API_KEY = 'test-key';
  delete process.env.THEGRAPH_API_KEY;
  delete process.env.CRYPTOCOMPARE_API_KEY;
});
vi.mock('@/lib/x402', () => ({ hybridAuthMiddleware: async () => null }));

import { cache, staleCache } from '@/lib/cache';
import { CircuitBreaker } from '@/lib/circuit-breaker';
import { clearKeylessMarketCache } from '@/lib/keyless-market';
import { GET as coincapAsset } from '../coincap/assets/[id]/route';
import { GET as coincap } from '../coincap/route';
import { GET as bybitFunding } from '../derivatives/bybit/funding/[symbol]/route';
import { GET as bybitOpenInterest } from '../derivatives/bybit/open-interest/[symbol]/route';
import { GET as bybitTickers } from '../derivatives/bybit/tickers/route';
import { GET as dydxMarkets } from '../derivatives/dydx/markets/route';
import { GET as okxFunding } from '../derivatives/okx/funding/route';
import { GET as okxOpenInterest } from '../derivatives/okx/open-interest/route';
import { GET as okxTickers } from '../derivatives/okx/tickers/route';
import { GET as l2Project } from '../l2/projects/[projectId]/route';
import { GET as gmx } from '../onchain/gmx/stats/route';
import { GET as lido } from '../onchain/lido/stats/route';
import { GET as lthMetrics } from '../onchain/lth-metrics/route';
import { GET as maker } from '../onchain/maker/stats/route';
import { GET as whaleMetrics } from '../onchain/whale-metrics/route';
import { GET as oracle } from '../oracle/prices/route';
import { GET as historical } from '../v1/historical/[coinId]/route';

// ---------------------------------------------------------------------------
// Upstreams
// ---------------------------------------------------------------------------

type Upstream = (url: string, init?: RequestInit) => unknown;

const DAY = 86_400_000;
const daily = (n: number, value: number): Array<[number, number]> =>
  Array.from({ length: n }, (_, i) => [Date.now() - (n - 1 - i) * DAY, value + i]);

const coincapRecord = {
  id: 'bitcoin',
  rank: '1',
  symbol: 'BTC',
  name: 'Bitcoin',
  supply: '20000000',
  maxSupply: '21000000',
  marketCapUsd: '1000',
  volumeUsd24Hr: '100',
  priceUsd: '50',
  changePercent24Hr: '1',
};
const subgraphMarket = {
  id: 'm',
  name: 'Market',
  inputToken: { symbol: 'ETH', name: 'Ether' },
  totalValueLockedUSD: '10',
  cumulativeVolumeUSD: '365',
  openInterestUSD: '4',
  totalBorrowBalanceUSD: '5',
  rates: [],
};

/** The provider each route is named after. */
const PRIMARIES: Record<string, Upstream> = {
  'api.coincap.io': (url) => ({
    data: url.includes('/assets/bitcoin') ? coincapRecord : [coincapRecord],
  }),
  'api.bybit.com': () => ({ result: { list: [{ symbol: 'BTCUSDT' }] } }),
  // OKX answers 400 to a funding request that names no instrument
  'www.okx.com': (url) =>
    url.includes('funding-rate') && !url.includes('instId=ANY')
      ? undefined
      : { data: [{ instId: 'BTC-USDT-SWAP' }] },
  'indexer.dydx.trade': () => ({
    markets: { 'BTC-USD': { ticker: 'BTC-USD', oraclePrice: '50', trades24H: 7 } },
  }),
  'l2beat.com': () => ({
    projects: {
      arbitrum: {
        id: 'arbitrum',
        name: 'Arbitrum One',
        slug: 'arbitrum',
        category: 'Optimistic Rollup',
        stage: 'Stage 1',
        risks: [{ name: 'Exit Window', value: '10d', sentiment: 'good' }],
      },
    },
  }),
  'api.thegraph.com': () => ({
    data: {
      marketInfos: [subgraphMarket],
      protocol: [{ totalValueLockedUSD: '10' }],
      protocols: [{ totalValueLockedUSD: '10' }],
      markets: [subgraphMarket],
    },
  }),
  'api.glassnode.com': () => [
    { t: 1, v: 10 },
    { t: 2, v: 11 },
  ],
  'api.coingecko.com': (url) =>
    url.includes('market_chart')
      ? { prices: daily(30, 50), market_caps: daily(30, 1000), total_volumes: daily(30, 100) }
      : { bitcoin: { usd: 50, last_updated_at: 1 } },
};

const paprikaTicker = {
  id: 'btc-bitcoin',
  name: 'Bitcoin',
  symbol: 'BTC',
  rank: 1,
  circulating_supply: 20,
  total_supply: 20,
  max_supply: 21,
  quotes: { USD: { price: 51, market_cap: 1000, volume_24h: 100, percent_change_24h: 1 } },
};
const coinloreTicker = {
  id: '90',
  symbol: 'BTC',
  name: 'Bitcoin',
  nameid: 'bitcoin',
  rank: 1,
  price_usd: '52',
  market_cap_usd: '1000',
  volume24: 100,
};

/** The providers the routes fall back to. */
const FALLBACKS: Record<string, Upstream> = {
  'api.coinpaprika.com': () => [
    paprikaTicker,
    { ...paprikaTicker, id: 'eth-ethereum', name: 'Ethereum', symbol: 'ETH', rank: 2 },
  ],
  'api.coinlore.net': (url) =>
    url.includes('/coin/markets')
      ? [{ name: 'Kraken', base: 'BTC', quote: 'USD', price_usd: 52, volume_usd: 9 }]
      : { data: url.includes('start=0&') ? [coinloreTicker] : [] },
  'coins.llama.fi': (url) =>
    url.includes('/percentage/')
      ? { coins: { 'coingecko:bitcoin': 2 } }
      : {
          coins: {
            'coingecko:bitcoin': { price: 52, symbol: 'BTC', timestamp: 1 },
            'coingecko:staked-ether': { price: 5, symbol: 'STETH', timestamp: 1 },
          },
        },
  'api.llama.fi': (url) => {
    if (url.includes('/v2/chains')) return [{ name: 'Arbitrum', tvl: 99 }];
    return url.includes('/tvl/') ? 77 : { total24h: 3 };
  },
  'stablecoins.llama.fi': () => [{ totalCirculating: { peggedUSD: 44 } }],
  'data-api.binance.vision': () =>
    daily(30, 53).map(([t, close]) => [t - 1000, close, close, close, close, 1, t, 200]),
};

let upstreams: Record<string, Upstream> = {};
let outage: () => Promise<Response> = async () => new Response('down', { status: 500 });

const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = input instanceof Request ? input.url : String(input);
  const upstream = upstreams[new URL(url).host];
  if (!upstream) return outage();
  const body = upstream(url, init);
  return body === undefined
    ? new Response('bad request', { status: 400 })
    : new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
});

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

const request = (path: string) => new NextRequest(`http://localhost/api/${path}`);
const withParams = <T extends object>(params: T) => ({ params: Promise.resolve(params) });

const ROUTES: Record<string, () => Promise<Response>> = {
  coincap: () => coincap(request('coincap')),
  'coincap/assets/bitcoin': () =>
    coincapAsset(request('coincap/assets/bitcoin'), withParams({ id: 'bitcoin' })),
  'derivatives/bybit/tickers': () => bybitTickers(request('derivatives/bybit/tickers')),
  'derivatives/bybit/funding': () =>
    bybitFunding(request('derivatives/bybit/funding/BTCUSDT'), withParams({ symbol: 'BTCUSDT' })),
  'derivatives/bybit/open-interest': () =>
    bybitOpenInterest(
      request('derivatives/bybit/open-interest/BTCUSDT'),
      withParams({ symbol: 'BTCUSDT' }),
    ),
  'derivatives/okx/funding': () => okxFunding(request('derivatives/okx/funding')),
  'derivatives/okx/open-interest': () => okxOpenInterest(request('derivatives/okx/open-interest')),
  'derivatives/okx/tickers': () => okxTickers(request('derivatives/okx/tickers')),
  'derivatives/dydx/markets': () => dydxMarkets(request('derivatives/dydx/markets')),
  'l2/projects/arbitrum': () =>
    l2Project(request('l2/projects/arbitrum'), withParams({ projectId: 'arbitrum' })),
  'v1/historical/bitcoin': () =>
    historical(request('v1/historical/bitcoin?interval=daily'), withParams({ coinId: 'bitcoin' })),
  'onchain/gmx/stats': () => gmx(request('onchain/gmx/stats')),
  'onchain/lido/stats': () => lido(request('onchain/lido/stats')),
  'onchain/maker/stats': () => maker(request('onchain/maker/stats')),
  'onchain/lth-metrics': () => lthMetrics(request('onchain/lth-metrics')),
  'onchain/whale-metrics': () => whaleMetrics(request('onchain/whale-metrics')),
  'oracle/prices': () => oracle(request('oracle/prices?assets=bitcoin')),
};

/** Asks every route at once: most of the time goes to retry delays. */
async function callAll() {
  return Promise.all(
    Object.entries(ROUTES).map(async ([name, call]) => {
      const response = await call();
      return { name, status: response.status, headers: response.headers, body: await response.json() };
    }),
  );
}

/** Each test starts a day later, past every cache and back-off the last one left. */
let now = Date.now();

beforeEach(() => {
  now += DAY;
  vi.useFakeTimers({ toFake: ['Date'], now });
  cache.clear();
  staleCache.clear();
  clearKeylessMarketCache();
  CircuitBreaker.resetAll();
  vi.stubGlobal('fetch', fetchMock);
  for (const level of ['error', 'warn', 'log', 'info'] as const) {
    vi.spyOn(console, level).mockImplementation(() => {});
  }
  upstreams = {};
  outage = async () => new Response('down', { status: 500 });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('every upstream is down and nothing is cached', () => {
  it.each<[string, () => Promise<Response>]>([
    ['HTTP 403', async () => new Response('blocked', { status: 403 })],
    ['HTTP 429', async () => new Response('slow down', { status: 429 })],
    ['HTTP 500', async () => new Response('down', { status: 500 })],
    ['a network error', async () => Promise.reject(new TypeError('fetch failed'))],
  ])('answers a structured 503 to %s', async (_, failure) => {
    outage = failure;

    for (const { name, status, headers, body } of await callAll()) {
      expect(status, name).toBe(503);
      expect(headers.get('Retry-After'), name).toBe('60');
      expect(headers.get('Cache-Control'), name).toBe('no-store');
      expect(body, name).toMatchObject({
        error: expect.any(String),
        code: expect.stringMatching(/^UPSTREAM_(UNAVAILABLE|GEO_BLOCKED)$/),
        unavailable: true,
        upstream: expect.any(String),
        retryAfter: 60,
      });
      // Upstream URLs carry API keys and must not reach the caller
      expect(JSON.stringify(body), name).not.toContain('http');
    }
  }, 20_000);

  it.each([403, 451])('tells a geo-block (%i) from an outage', async (status) => {
    outage = async () => new Response('blocked', { status });
    const answers = (await callAll()).filter(({ name }) => name.startsWith('derivatives/'));

    expect(answers).toHaveLength(7);
    for (const { name, body } of answers) expect(body.code, name).toBe('UPSTREAM_GEO_BLOCKED');
  }, 20_000);

  it('gives up on a hanging exchange within five seconds', async () => {
    outage = () => new Promise(() => {});
    const start = performance.now();
    const response = await ROUTES['derivatives/bybit/tickers']();

    expect(response.status).toBe(503);
    expect(performance.now() - start).toBeLessThan(5_000);
  });
});

describe('an upstream fails after it has answered', () => {
  it('serves the last good data, marked as stale', async () => {
    upstreams = PRIMARIES;
    for (const { name, status, body } of await callAll()) {
      expect(status, name).toBe(200);
      expect(body.degraded, name).toBeUndefined();
      expect(body.stale, name).toBeUndefined();
    }

    upstreams = {};
    vi.setSystemTime(now + 20 * 60_000);
    for (const { name, status, body } of await callAll()) {
      expect(status, name).toBe(200);
      expect(body, name).toMatchObject({ degraded: true, stale: true });
    }
  }, 20_000);

  it('keeps the exchange rows intact inside a stale answer', async () => {
    upstreams = PRIMARIES;
    const fresh = await (await ROUTES['derivatives/okx/tickers']()).json();
    upstreams = {};
    vi.setSystemTime(now + 20 * 60_000);
    const stale = await (await ROUTES['derivatives/okx/tickers']()).json();

    expect(fresh).toEqual([{ instId: 'BTC-USDT-SWAP' }]);
    expect(stale).toMatchObject({ data: fresh, source: 'okx', cachedAt: new Date(now).toISOString() });
  });

  it('prefers a recent full L2Beat assessment to the DefiLlama fallback', async () => {
    upstreams = PRIMARIES;
    await ROUTES['l2/projects/arbitrum']();
    upstreams = FALLBACKS;
    vi.setSystemTime(now + 20 * 60_000);
    const body = await (await ROUTES['l2/projects/arbitrum']()).json();

    expect(body).toMatchObject({ source: 'l2beat', stale: true, exitWindow: { value: '10d' } });
  });

  it('stops serving stale data after an hour', async () => {
    upstreams = PRIMARIES;
    await ROUTES['derivatives/bybit/tickers']();
    upstreams = {};
    vi.setSystemTime(now + 61 * 60_000);

    expect((await ROUTES['derivatives/bybit/tickers']()).status).toBe(503);
  });
});

describe('fallback providers', () => {
  beforeEach(() => {
    upstreams = FALLBACKS;
    outage = async () => new Response('slow down', { status: 429 });
  });

  const ask = async (name: string) => {
    const response = await ROUTES[name]();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.degraded).toBe(true);
    expect(body.stale).toBeUndefined();
    return body;
  };

  it('lists CoinCap assets from CoinPaprika under CoinCap ids', async () => {
    const body = await ask('coincap');
    expect(body).toMatchObject({ source: 'coinpaprika', count: 2 });
    expect(body.data[0]).toMatchObject({ id: 'bitcoin', symbol: 'btc', current_price: 51 });
  });

  it('applies search, limit and offset to the fallback list', async () => {
    const search = await (await coincap(request('coincap?search=ether'))).json();
    expect(search.data.map((a: { id: string }) => a.id)).toEqual(['ethereum']);
    const page = await (await coincap(request('coincap?limit=1&offset=1'))).json();
    expect(page.data.map((a: { id: string }) => a.id)).toEqual(['ethereum']);
  });

  it('lists CoinCap assets from CoinLore when CoinPaprika is down too', async () => {
    upstreams = { ...FALLBACKS };
    delete upstreams['api.coinpaprika.com'];
    const body = await ask('coincap');
    expect(body).toMatchObject({ source: 'coinlore', data: [{ id: 'bitcoin', current_price: 52 }] });
  });

  it('answers a CoinCap asset and its markets', async () => {
    const response = await coincapAsset(
      request('coincap/assets/bitcoin?include_markets=true'),
      withParams({ id: 'bitcoin' }),
    );
    const body = await response.json();
    expect(body).toMatchObject({
      id: 'bitcoin',
      current_price: 51,
      source: 'coinpaprika',
      degraded: true,
      marketsSource: 'coinlore',
      markets: [{ exchangeId: 'kraken', priceUsd: '52' }],
    });
    expect(body.raw).toBeUndefined();
  });

  it('answers 404 for an asset no working provider knows', async () => {
    const response = await coincapAsset(
      request('coincap/assets/nope'),
      withParams({ id: 'nope' }),
    );
    expect(response.status).toBe(404);
  });

  it('gives DefiLlama TVL for an L2, without inventing risk factors', async () => {
    expect(await ask('l2/projects/arbitrum')).toMatchObject({
      source: 'defillama',
      projectId: 'arbitrum',
      tvl: 99,
      exitWindow: null,
      overallRiskScore: null,
    });
  });

  it('gives DefiLlama figures for the protocols, with unknown ones null', async () => {
    expect((await ask('onchain/gmx/stats')).data).toMatchObject({
      totalTvl: 77,
      fees24h: 3,
      openInterest: 3,
      volume24h: null,
    });
    expect((await ask('onchain/lido/stats')).data).toMatchObject({
      totalValueLockedUsd: 77,
      stethPrice: 5,
      apr: null,
    });
    expect((await ask('onchain/maker/stats')).data).toMatchObject({ totalTvl: 77, daiSupply: 44 });
  });

  it('builds history from exchange candles when CoinGecko is rate limited', async () => {
    const body = await ask('v1/historical/bitcoin');
    expect(body).toMatchObject({ success: true, meta: { source: 'exchange-candles' } });
    expect(body.data.prices).toHaveLength(30);
    expect(body.data.prices[0]).toMatchObject({ price: 53, market_cap: null });
  });

  it('returns the oracle prices it can still get', async () => {
    const body = await (await oracle(request('oracle/prices?assets=bitcoin,unknown-coin'))).json();
    expect(body).toMatchObject({
      source: 'defillama',
      degraded: true,
      assetsRequested: 2,
      assetsReturned: 1,
      prices: { bitcoin: { price: 52, change24h: 2 } },
    });
  });

  it('does not pass dollar prices off as another currency', async () => {
    const response = await oracle(request('oracle/prices?assets=bitcoin&currency=eur'));
    expect(response.status).toBe(503);
  });
});

describe('endpoints that had moved', () => {
  it('asks OKX for the funding of every instrument', async () => {
    upstreams = PRIMARIES;
    expect(await (await ROUTES['derivatives/okx/funding']()).json()).toEqual([
      { instId: 'BTC-USDT-SWAP' },
    ]);
  });

  it('keeps the dYdX v3 field names on v4 data', async () => {
    upstreams = PRIMARIES;
    expect(await (await ROUTES['derivatives/dydx/markets']()).json()).toMatchObject({
      'BTC-USD': { market: 'BTC-USD', baseAsset: 'BTC', quoteAsset: 'USD', trades24H: '7' },
    });
  });
});
