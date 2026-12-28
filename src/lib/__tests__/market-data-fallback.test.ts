/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

// Redis is not part of these tests
vi.mock('@/lib/data-pipeline', () => ({ getPipelinePrices: async () => null }));

type Reply = { status?: number; body?: unknown; headers?: Record<string, string> } | 'hang';
type Provider = (url: URL) => Reply;

const HOSTS = {
  coingecko: 'api.coingecko.com',
  paprika: 'api.coinpaprika.com',
  coinlore: 'api.coinlore.net',
  llama: 'coins.llama.fi',
  binanceMirror: 'data-api.binance.vision',
  binance: 'api.binance.com',
} as const;

const down: Provider = () => ({ status: 503 });
const throttled: Provider = () => ({ status: 429, headers: { 'retry-after': '5' } });

function paprikaTicker(id: string, symbol: string, name: string, rank: number, price: number, cap: number) {
  return {
    id,
    symbol,
    name,
    rank,
    total_supply: 100,
    max_supply: null,
    quotes: {
      USD: {
        price,
        market_cap: cap,
        volume_24h: 5e9,
        percent_change_1h: 0.1,
        percent_change_24h: 10 - rank * 4,
        percent_change_7d: 3,
        percent_change_30d: 4,
        ath_price: price * 2,
        ath_date: '2025-10-06T00:00:00Z',
        percent_from_price_ath: -50,
      },
    },
  };
}

const PAPRIKA_TICKERS = [
  paprikaTicker('btc-bitcoin', 'BTC', 'Bitcoin', 1, 50_000, 1e12),
  paprikaTicker('eth-ethereum', 'ETH', 'Ethereum', 2, 2_000, 2e11),
  paprikaTicker('usdt-tether', 'USDT', 'Tether', 3, 1, 1.8e11),
  paprikaTicker('wld-worldcoin', 'WLD', 'Worldcoin', 4, 0.5, 1e9),
];

const paprika: Provider = ({ pathname }) => {
  if (pathname === '/v1/tickers') return { body: PAPRIKA_TICKERS };
  if (pathname === '/v1/global') {
    return {
      body: {
        market_cap_usd: 2e12,
        volume_24h_usd: 4e10,
        bitcoin_dominance_percentage: 52.85,
        cryptocurrencies_number: 11_000,
        market_cap_change_24h: -1.25,
      },
    };
  }
  if (pathname === '/v1/exchanges') {
    const row = (id: string, active: boolean, rank: number, volume: number) => ({
      id,
      name: id,
      active,
      adjusted_rank: rank,
      links: { website: [`https://${id}.example`] },
      quotes: { USD: { adjusted_volume_24h: volume } },
    });
    return { body: [row('second', true, 2, 1e9), row('dead', false, 1, 9e9), row('first', true, 1, 2e9)] };
  }
  return { status: 404 };
};

function coinloreTicker(nameid: string, symbol: string, rank: number, price: number, cap: number) {
  return {
    id: String(rank),
    nameid,
    symbol,
    name: symbol,
    rank,
    price_usd: String(price),
    market_cap_usd: String(cap),
    volume24: 1e9,
    percent_change_1h: '0.1',
    percent_change_24h: '1.5',
    percent_change_7d: '2',
    csupply: '10',
  };
}

const coinlore: Provider = ({ pathname, searchParams }) => {
  if (pathname === '/api/tickers/') {
    return {
      body: {
        data:
          searchParams.get('start') === '0'
            ? [coinloreTicker('bitcoin', 'BTC', 1, 50_000, 1e12), coinloreTicker('ethereum', 'ETH', 2, 2_000, 2e11)]
            : [],
      },
    };
  }
  if (pathname === '/api/global/') {
    return {
      body: [{ coins_count: 15_000, total_mcap: 1.9e12, total_volume: 4e10, btc_d: '53.1', eth_d: '10.9', mcap_change: '0.47' }],
    };
  }
  if (pathname === '/api/exchanges/') {
    return { body: { 5: { name: 'Binance', name_id: 'binance', volume_usd: 3e9, url: 'https://www.binance.com' } } };
  }
  return { status: 404 };
};

/** Knows bitcoin, ethereum and one coin Binance does not list */
const LLAMA_PRICES: Record<string, number> = { bitcoin: 50_000, ethereum: 2_000, 'small-coin': 0.25 };

const llama: Provider = ({ pathname, searchParams }) => {
  const ids = decodeURIComponent(pathname.split('/').pop() ?? '')
    .split(',')
    .map((id) => id.replace('coingecko:', ''));
  const known = ids.filter((id) => id in LLAMA_PRICES);
  const coins = (value: (id: string) => unknown) =>
    Object.fromEntries(known.map((id) => [`coingecko:${id}`, value(id)]));
  const now = Math.floor(Date.now() / 1000);
  if (pathname.startsWith('/prices/current/')) {
    return { body: { coins: coins((id) => ({ price: LLAMA_PRICES[id], symbol: id.slice(0, 3), timestamp: now })) } };
  }
  if (pathname.startsWith('/percentage/')) return { body: { coins: coins(() => 1.5) } };
  if (pathname.startsWith('/chart/')) {
    const span = Number(searchParams.get('span'));
    return {
      body: {
        coins: coins((id) => ({
          prices: Array.from({ length: span }, (_, i) => ({
            timestamp: now - (span - i) * 1_800,
            price: LLAMA_PRICES[id] * (1 + i / 1_000),
          })),
        })),
      },
    };
  }
  return { status: 404 };
};

const INTERVAL_MS: Record<string, number> = { '15m': 9e5, '4h': 144e5, '1d': 864e5, '1w': 6048e5 };

const binance: Provider = ({ pathname, searchParams }) => {
  if (pathname.endsWith('/klines')) {
    const step = INTERVAL_MS[searchParams.get('interval') ?? ''];
    const limit = Number(searchParams.get('limit'));
    const newest = Math.floor(Date.now() / step) * step;
    return {
      body: Array.from({ length: limit }, (_, i) => {
        const open = newest - (limit - 1 - i) * step;
        return [open, '100', '110', '90', String(100 + i), '7', open + step - 1, '700'];
      }),
    };
  }
  if (pathname.endsWith('/ticker/24hr')) {
    const row = (symbol: string, price: string, quoteVolume: string) => ({
      symbol,
      openPrice: '100',
      highPrice: '120',
      lowPrice: '90',
      lastPrice: price,
      quoteVolume,
    });
    return { body: [row('BTCUSDT', '110', '900'), row('ETHUSDT', '95', '500'), row('SOLUSDT', '100', '0')] };
  }
  return { status: 404 };
};

let providers: Record<keyof typeof HOSTS, Provider>;
let calls: string[];
const callsTo = (provider: keyof typeof HOSTS) =>
  calls.filter((url) => new URL(url).hostname === HOSTS[provider]);

/** What production saw on 2026-12-28: only CoinLore, DefiLlama and the Binance mirror answer */
function useProductionOutage() {
  providers.paprika = () => ({ status: 402 });
  providers.binance = () => ({ status: 451 });
}

const marketData = () => import('@/lib/market-data');
const request = (path: string) => new NextRequest(`http://localhost${path}`);

beforeEach(() => {
  vi.resetModules();
  for (const level of ['log', 'info', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation(() => {});
  }
  calls = [];
  providers = { coingecko: throttled, paprika, coinlore, llama, binanceMirror: binance, binance };
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    calls.push(url);
    const parsed = new URL(url);
    const name = (Object.keys(HOSTS) as Array<keyof typeof HOSTS>).find((key) => HOSTS[key] === parsed.hostname);
    if (!name) throw new TypeError(`fetch failed: ${parsed.hostname}`);
    const reply = providers[name](parsed);
    if (reply === 'hang') {
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      });
    }
    return Response.json(reply.body ?? {}, { status: reply.status ?? 200, headers: reply.headers });
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('CoinGecko circuit breaker', () => {
  it.each([429, 500, 503])('skips CoinGecko for 60 s after a %i, whatever Retry-After says', async (status) => {
    providers.coingecko = () => ({ status, headers: { 'retry-after': '5' } });
    const { getTopCoins, getGlobalMarketData, getExchanges } = await marketData();
    const { coinGeckoBackoffRemaining } = await import('@/lib/coingecko-backoff');

    await getTopCoins(5);
    expect(callsTo('coingecko')).toHaveLength(1);
    expect(coinGeckoBackoffRemaining()).toBeGreaterThan(55_000);

    const start = performance.now();
    await Promise.all([getGlobalMarketData(), getExchanges(5)]);
    expect(performance.now() - start).toBeLessThan(250);
    expect(callsTo('coingecko')).toHaveLength(1);
  });

  it('answers from a fallback well before a hanging CoinGecko times out', async () => {
    providers.coingecko = () => 'hang';
    const { getTopCoins } = await marketData();

    const start = performance.now();
    expect(await getTopCoins(2)).toHaveLength(2);
    expect(performance.now() - start).toBeLessThan(2_500);
  });

  it('gives up within 3.5 s when every provider hangs', async () => {
    for (const name of Object.keys(providers) as Array<keyof typeof HOSTS>) providers[name] = () => 'hang';
    const { fetchCoinGecko } = await import('@/lib/coingecko');

    const start = performance.now();
    expect(await fetchCoinGecko('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd')).toBeNull();
    expect(performance.now() - start).toBeLessThan(3_900);
  });
});

describe('getTopCoins', () => {
  it('falls back to CoinPaprika in the TokenPrice shape with CoinGecko ids', async () => {
    const { getTopCoins } = await marketData();
    const coins = await getTopCoins(10);

    expect(coins.map((coin) => coin.id)).toEqual(['bitcoin', 'ethereum', 'tether', 'worldcoin-wld']);
    expect(coins[0]).toMatchObject({
      symbol: 'btc',
      current_price: 50_000,
      market_cap: 1e12,
      market_cap_rank: 1,
      total_volume: 5e9,
      price_change_percentage_24h: 6,
      ath: 100_000,
    });
  });

  it('falls back to CoinLore when CoinPaprika has no quota left, and stops asking it', async () => {
    useProductionOutage();
    const { getTopCoins, getGlobalMarketData } = await marketData();

    expect((await getTopCoins(10)).map((coin) => coin.id)).toEqual(['bitcoin', 'ethereum']);
    await getGlobalMarketData();
    expect(callsTo('paprika')).toHaveLength(1);
  });

  it('falls back to Binance pairs last, leaving out pairs without volume', async () => {
    providers.paprika = providers.coinlore = down;
    const { getTopCoins } = await marketData();
    const coins = await getTopCoins(10);

    expect(coins.map((coin) => coin.id)).toEqual(['bitcoin', 'ethereum']);
    expect(coins[0].price_change_percentage_24h).toBeCloseTo(10);
  });

  it('never caches an empty list', async () => {
    providers.coingecko = () => ({ body: [] });
    providers.paprika = providers.coinlore = providers.binance = providers.binanceMirror = down;
    const { getTopCoins } = await marketData();
    expect(await getTopCoins(5)).toEqual([]);

    providers.coingecko = () => ({ body: [{ id: 'bitcoin', symbol: 'btc', current_price: 1 }] });
    expect(await getTopCoins(5)).toHaveLength(1);
  });

  it('refreshes expired data, then serves it marked stale for at most 30 minutes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    let price = 1;
    providers.coingecko = () => ({ body: [{ id: 'bitcoin', symbol: 'btc', current_price: price }] });
    const { getTopCoins } = await marketData();
    const { isStale } = await import('@/lib/coingecko');
    await getTopCoins(1);

    price = 2;
    vi.setSystemTime(Date.now() + 60_000);
    expect((await getTopCoins(1))[0].current_price).toBe(2);

    for (const name of Object.keys(providers) as Array<keyof typeof HOSTS>) providers[name] = down;
    vi.setSystemTime(Date.now() + 10 * 60_000);
    const stale = await getTopCoins(1);
    expect(stale[0].current_price).toBe(2);
    expect(isStale(stale)).toBe(true);

    vi.setSystemTime(Date.now() + 31 * 60_000);
    expect(await getTopCoins(1)).toEqual([]);
  });
});

describe('getCoinsList', () => {
  it('lists the fallback top coins', async () => {
    const { getCoinsList } = await marketData();
    expect((await getCoinsList())[0]).toEqual({ id: 'bitcoin', symbol: 'btc', name: 'Bitcoin' });
  });
});

describe('compareCoins', () => {
  it.each([
    ['CoinPaprika', () => {}],
    ['CoinLore', useProductionOutage],
    ['Binance', () => { providers.paprika = providers.coinlore = providers.llama = down; }],
  ])('returns both coins from %s', async (_source, arrange) => {
    arrange();
    const { compareCoins } = await marketData();
    const { coins } = await compareCoins(['ethereum', 'bitcoin']);

    expect(coins.map((coin) => coin.id).sort()).toEqual(['bitcoin', 'ethereum']);
    expect(coins.every((coin) => coin.current_price > 0)).toBe(true);
  });

  it('finds a coin that is in no top list', async () => {
    const { compareCoins } = await marketData();
    const { coins } = await compareCoins(['small-coin']);
    expect(coins).toMatchObject([{ id: 'small-coin', current_price: 0.25 }]);
  });
});

describe('getGlobalMarketData', () => {
  it.each([
    ['CoinPaprika', () => {}, 2e12, -1.25, 52.85, 2],
    ['CoinLore', useProductionOutage, 1.9e12, 0.47, 53.1, 1],
  ])('is fully populated from %s', async (_source, arrange, cap, change, btc, markets) => {
    arrange();
    const { getGlobalMarketData } = await marketData();
    const data = await getGlobalMarketData();

    expect(data?.total_market_cap.usd).toBe(cap);
    expect(data?.market_cap_change_percentage_24h_usd).toBe(change);
    expect(data?.markets).toBe(markets);
    expect(data?.market_cap_percentage.btc).toBe(btc);
    expect(data?.market_cap_percentage.eth).toBeGreaterThan(5);
  });

  it('feeds /api/market/dominance and /api/global', async () => {
    const dominance = await (await import('@/app/api/market/dominance/route')).GET(request('/api/market/dominance'));
    const body = await dominance.json();
    expect(body.totalMarketCap).toBe(2e12);
    expect(Object.keys(body.dominance).slice(0, 3)).toEqual(['btc', 'eth', 'usdt']);

    const global = await (await import('@/app/api/global/route')).GET();
    expect((await global.json()).markets).toBe(2);
  });

  it('never lets a cache keep the all-zero payload', async () => {
    for (const name of Object.keys(providers) as Array<keyof typeof HOSTS>) providers[name] = down;
    const response = await (await import('@/app/api/global/route')).GET();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });
});

describe('market list routes', () => {
  it('serves coins, gainers and losers', async () => {
    useProductionOutage();
    const coins = await (await import('@/app/api/market/coins/route')).GET(request('/api/market/coins?limit=2'));
    expect(await coins.json()).toMatchObject({ total: 2 });
    const gainers = await (await import('@/app/api/market/gainers/route')).GET(request('/api/market/gainers?limit=1'));
    expect(await gainers.json()).toMatchObject({ count: 1 });
    const losers = await (await import('@/app/api/market/losers/route')).GET(request('/api/market/losers?limit=1'));
    expect(await losers.json()).toMatchObject({ count: 1 });
  });

  it('ranks movers across the whole list, however small the limit', async () => {
    const mover = (id: string, rank: number, change: number) => {
      const ticker = paprikaTicker(id, id.slice(0, 3).toUpperCase(), id, rank, 1, 1e8 / rank);
      ticker.quotes.USD.percent_change_24h = change;
      return ticker;
    };
    providers.paprika = () => ({
      body: [...PAPRIKA_TICKERS, mover('up-riser', 60, 52), mover('dwn-faller', 61, -40)],
    });
    const gainers = await (await import('@/app/api/market/gainers/route')).GET(request('/api/market/gainers?limit=1'));
    expect((await gainers.json()).gainers[0].price_change_percentage_24h).toBe(52);
    const losers = await (await import('@/app/api/market/losers/route')).GET(request('/api/market/losers?limit=1'));
    expect((await losers.json()).losers[0].price_change_percentage_24h).toBe(-40);
  });

  it('accepts `coins` as well as `ids` on compare', async () => {
    const { GET } = await import('@/app/api/market/compare/route');
    for (const name of ['ids', 'coins']) {
      const response = await GET(request(`/api/market/compare?${name}=bitcoin,ethereum`));
      expect((await response.json()).coins).toHaveLength(2);
    }
  });
});

describe('OHLC and charts', () => {
  it('serves Binance klines from the mirror that US hosts can reach', async () => {
    useProductionOutage();
    const { GET } = await import('@/app/api/ohlc/route');
    const response = await GET(request('/api/ohlc?coinId=bitcoin&days=7'));
    const candles = await response.json();

    expect(response.status).toBe(200);
    expect(candles).toHaveLength(42);
    expect(candles[0]).toEqual({ timestamp: expect.any(Number), open: 100, high: 110, low: 90, close: 100 });
    expect(callsTo('binanceMirror')[0]).toContain('symbol=BTCUSDT&interval=4h&limit=42');
    expect(callsTo('binance')).toHaveLength(0);
  });

  it('serves the whole history as weekly candles for days=max', async () => {
    useProductionOutage();
    const { GET } = await import('@/app/api/ohlc/route');
    const response = await GET(request('/api/ohlc?coinId=bitcoin&days=max'));

    expect(response.status).toBe(200);
    expect((await response.json()).length).toBeGreaterThan(100);
    expect(callsTo('binanceMirror')[0]).toContain('interval=1w');
    expect((await GET(request('/api/ohlc?coinId=bitcoin&days=1825'))).status).toBe(400);
  });

  it('falls back to api.binance.com when the mirror is down', async () => {
    providers.binanceMirror = down;
    const { getOHLC } = await marketData();
    expect(await getOHLC('bitcoin', 1)).toHaveLength(96);
    expect(callsTo('binance')[0]).toContain('interval=15m&limit=96');
  });

  it('builds candles from DefiLlama for coins Binance does not list', async () => {
    const { GET } = await import('@/app/api/market/ohlc/[coinId]/route');
    const response = await GET(request('/api/market/ohlc/small-coin?days=7'), {
      params: Promise.resolve({ coinId: 'small-coin' }),
    });
    const candles = await response.json();

    expect(candles.length).toBeGreaterThan(30);
    expect(candles.every((c: { high: number; low: number }) => c.high >= c.low)).toBe(true);
  });

  it('serves /api/charts with prices, volumes and candles', async () => {
    const { GET } = await import('@/app/api/charts/route');
    const response = await GET(request('/api/charts?coin=bitcoin&range=7d'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.prices).toHaveLength(42);
    expect(body.prices[0]).toMatchObject({ price: 100, volume: 700 });
    expect(body.ohlc).toHaveLength(42);
  });

  it('answers 404 for unknown coins and 503 when nobody can tell', async () => {
    const { GET } = await import('@/app/api/charts/route');
    const { GET: ohlc } = await import('@/app/api/ohlc/route');
    expect((await GET(request('/api/charts?coin=fake-coin'))).status).toBe(404);
    expect((await ohlc(request('/api/ohlc?coinId=fake-coin&days=7'))).status).toBe(404);

    providers.llama = down;
    expect((await GET(request('/api/charts?coin=other-coin'))).status).toBe(503);
  });
});

describe('/api/exchanges', () => {
  it.each([
    ['CoinPaprika', () => {}, ['first', 'second']],
    ['CoinLore', useProductionOutage, ['binance']],
  ])('is served by %s with USD volume and no invented trust score', async (source, arrange, ids) => {
    arrange();
    const { GET } = await import('@/app/api/exchanges/route');
    const response = await GET(request('/api/exchanges?limit=5'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.source).toBe(source);
    expect(body.exchanges.map((row: { id: string }) => row.id)).toEqual(ids);
    expect(body.exchanges[0].volume24h).toBeGreaterThan(1e9);
    expect(body.exchanges[0].volume24hBtc).toBeCloseTo(body.exchanges[0].volume24h / 50_000);
    expect(body.exchanges[0].trustScore).toBeNull();
  });
});

describe('/api/prices', () => {
  const get = async (coins: string) =>
    (await import('@/app/api/prices/route')).GET(request(`/api/prices?coins=${coins}`));

  it('rejects malformed ids without asking anyone', async () => {
    await import('@/app/api/prices/route');
    const start = performance.now();
    const response = await get('FAKECOIN_XYZ_999');
    expect(performance.now() - start).toBeLessThan(500);
    expect(response.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('names coins no provider knows', async () => {
    await import('@/app/api/prices/route');
    const start = performance.now();
    const response = await get('FAKECOIN-XYZ-999');
    expect(performance.now() - start).toBeLessThan(500);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      prices: {},
      unknownCoins: ['fakecoin-xyz-999'],
      fetchedAt: expect.any(String),
    });
  });

  it('keeps the flat shape for known coins and reports the rest in a header', async () => {
    const response = await get('bitcoin,fake-coin');
    expect(Object.keys(await response.json())).toEqual(['bitcoin']);
    expect(response.headers.get('x-unknown-coins')).toBe('fake-coin');
  });

  it('does not call a real coin unknown while DefiLlama is down', async () => {
    providers.llama = down;
    expect(await (await get('bitcoin')).json()).toMatchObject({ bitcoin: { usd: 50_000 } });
  });

  it('answers within its budget when every provider hangs', async () => {
    for (const name of Object.keys(providers) as Array<keyof typeof HOSTS>) providers[name] = () => 'hang';
    const start = performance.now();
    const response = await get('bitcoin');
    expect(performance.now() - start).toBeLessThan(4_000);
    expect(await response.json()).toMatchObject({ _fallback: true });
  });
});
