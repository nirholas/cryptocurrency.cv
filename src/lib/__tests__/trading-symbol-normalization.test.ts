/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

type Handler = (url: URL) => unknown;

/** A reply that never arrives, for timeout tests. */
const HANG = Symbol('hang');
/** What Binance and Bybit answer from a restricted region. */
const BLOCKED = Symbol('blocked');

let hosts: Record<string, Handler>;

function stubFetch() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      const body = hosts[url.hostname]?.(url) ?? BLOCKED;
      if (body === HANG) {
        return new Promise((_, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          );
        });
      }
      if (body === BLOCKED) return new Response('restricted', { status: 451 });
      return Response.json(body);
    }),
  );
}

/** Import a route with empty module caches and call its GET. */
async function get(path: string) {
  const url = `http://localhost${path}`;
  const { pathname } = new URL(url);
  const routes: Record<string, () => Promise<{ GET: (r: NextRequest) => Promise<Response> }>> = {
    '/api/arbitrage': () => import('@/app/api/arbitrage/route'),
    '/api/orderbook': () => import('@/app/api/orderbook/route'),
    '/api/trading/orderbook': () => import('@/app/api/trading/orderbook/route'),
    '/api/funding': () => import('@/app/api/funding/route'),
    '/api/funding-rates': () => import('@/app/api/funding-rates/route'),
    '/api/options': () => import('@/app/api/options/route'),
    '/api/dex-volumes': () => import('@/app/api/dex-volumes/route'),
  };
  const { GET } = await routes[pathname]();
  const res = await GET(new NextRequest(url));
  const text = await res.text();
  return { status: res.status, text, body: JSON.parse(text) };
}

beforeEach(() => {
  vi.resetModules();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  hosts = {};
  stubFetch();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('normalizeBaseSymbol', () => {
  it.each([
    ['BTC', 'BTC'],
    ['btc', 'BTC'],
    ['BTCUSDT', 'BTC'],
    ['BTCUSDC', 'BTC'],
    ['BTCUSD', 'BTC'],
    ['btc-usd', 'BTC'],
    ['ETH/USDT', 'ETH'],
    ['SOL-PERP', 'SOL'],
    ['SOLPERP', 'SOL'],
    ['BTCUSDTPERP', 'BTC'],
    ['BTC-USDT-SWAP', 'BTC'],
    [' eth_usdt ', 'ETH'],
    // Assets that only look like they carry a suffix
    ['USDT', 'USDT'],
    ['USDC', 'USDC'],
    ['PERP', 'PERP'],
    ['PERPUSDT', 'PERP'],
    ['TUSD', 'TUSD'],
    ['TUSDUSDT', 'TUSD'],
    ['ARBUSD', 'ARB'],
  ])('%s -> %s', async (input, expected) => {
    const { normalizeBaseSymbol } = await import('@/lib/orderbook-aggregator');
    expect(normalizeBaseSymbol(input)).toBe(expected);
  });
});

describe('arbitrage', () => {
  const okx = (rows: Array<[string, number, number]>) => ({
    data: rows.map(([base, bid, ask]) => ({
      instId: `${base}-USDT`, bidPx: `${bid}`, bidSz: '10', askPx: `${ask}`, askSz: '10', last: `${bid}`, vol24h: '1',
    })),
  });
  const kucoin = (rows: Array<[string, number, number]>, size?: string) => ({
    data: {
      ticker: rows.map(([base, bid, ask]) => ({
        symbol: `${base}-USDT`, buy: `${bid}`, sell: `${ask}`, last: `${bid}`, vol: '1',
        bestBidSize: size, bestAskSize: size,
      })),
    },
  });

  beforeEach(() => {
    hosts['www.okx.com'] = () => okx([['BTC', 100, 100.1], ['ETH', 10, 10.01], ['SOL', 5, 5.01]]);
    // Bids above OKX's asks: BTC by 1.9%, ETH by 2.9%, SOL by nothing
    hosts['api.kucoin.com'] = () => kucoin([['BTC', 102, 102.1], ['ETH', 10.3, 10.31], ['SOL', 5, 5.01]], '3');
  });

  it.each(['BTC', 'BTCUSDT', 'btc-usd'])('symbol=%s matches BTCUSDT and the summary agrees', async (symbol) => {
    const { body } = await get(`/api/arbitrage?symbol=${symbol}`);
    const { opportunities, summary, priceData } = body.data;

    expect(opportunities.map((o: { symbol: string }) => o.symbol)).toEqual(['BTCUSDT']);
    expect(summary.totalOpportunities).toBe(opportunities.length);
    expect(summary.bestSpread).toBe(opportunities[0].spreadPercent);
    expect(summary.avgSpread).toBe(opportunities[0].spreadPercent);
    expect(summary.bestOpportunity.symbol).toBe('BTCUSDT');
    expect(Object.keys(priceData)).toEqual(['BTCUSDT']);
  });

  it('converts Kraken USD prices to USDT', async () => {
    hosts['api.kraken.com'] = (url) =>
      url.searchParams.get('pair') === 'USDTUSD'
        ? { error: [], result: { USDTZUSD: { a: ['0.5'], b: ['0.5'] } } }
        : { error: [], result: { XXBTZUSD: { a: ['50.05', '1'], b: ['50', '1'], c: ['50'], v: ['1', '1'] } } };
    const { body } = await get('/api/arbitrage?symbol=BTC');
    const row = body.data.priceData.BTCUSDT.find((p: { exchange: string }) => p.exchange === 'kraken');
    expect(JSON.stringify(row)).toContain('100.1');
  });

  it('sorts by spread before applying limit', async () => {
    const { body } = await get('/api/arbitrage?limit=1');
    expect(body.data.opportunities[0].symbol).toBe('ETHUSDT');
    expect(body.data.summary.totalOpportunities).toBe(1);
    expect(body.meta.matched).toBe(2);
  });

  it('reports an empty summary when nothing matches', async () => {
    const { body } = await get('/api/arbitrage?symbol=SOL');
    expect(body.data.opportunities).toEqual([]);
    expect(body.data.summary).toMatchObject({
      totalOpportunities: 0, bestSpread: 0, avgSpread: 0, bestOpportunity: null,
    });
    expect(Object.keys(body.data.priceData)).toEqual(['SOLUSDT']);
  });

  it('keeps opportunities on a venue that reports no size', async () => {
    hosts['api.kucoin.com'] = () => kucoin([['BTC', 102, 102.1]]);
    const { body } = await get('/api/arbitrage');
    expect(body.data.opportunities).toHaveLength(1);
    expect(body.data.opportunities[0].netProfitPercent).toBeGreaterThan(1);
  });

  it('ignores halted Binance pairs, which quote zero', async () => {
    hosts['data-api.binance.vision'] = () => [
      { symbol: 'BTCUSDT', bidPrice: '0.0', bidQty: '0', askPrice: '0.0', askQty: '0' },
    ];
    const { body } = await get('/api/arbitrage?symbol=BTC');
    expect(body.data.priceData.BTCUSDT.map((p: { exchange: string }) => p.exchange)).toEqual(['okx', 'kucoin']);
  });
});

describe('order book', () => {
  const levels = (start: number, step: number) =>
    Array.from({ length: 30 }, (_, i) => [`${start + i * step}`, '1']);
  const book = (mid: number) => ({ bids: levels(mid - 1, -1), asks: levels(mid + 1, 1) });

  beforeEach(() => {
    hosts['www.okx.com'] = () => ({ code: '0', data: [book(50_000)] });
    hosts['api.kraken.com'] = () => ({ error: [], result: { XXBTZUSD: book(49_950) } });
    hosts['api.kucoin.com'] = () => ({ code: '200000', data: book(50_010) });
    hosts['api.exchange.coinbase.com'] = () => book(49_960);
  });

  const stable = ({ timestamp: _timestamp, ...rest }: Record<string, unknown>) => rest;

  it.each(['BTCUSDT', 'BTC-USD', 'btc/usdt'])('symbol=%s equals symbol=BTC', async (symbol) => {
    const plain = await get('/api/orderbook?symbol=BTC');
    const pair = await get(`/api/orderbook?symbol=${symbol}`);
    expect(pair.status).toBe(200);
    expect(stable(pair.body)).toEqual(stable(plain.body));
    expect(pair.body.exchanges).toEqual(['okx', 'kraken', 'kucoin', 'coinbase']);
    expect(pair.body.bids).toHaveLength(20);
    expect(pair.body.totalBidDepthUsd).toBeGreaterThan(0);
  });

  it('fills /api/trading/orderbook for a pair, where it used to be all zeros', async () => {
    const { text } = await get('/api/trading/orderbook?symbol=BTCUSDT');
    expect(text).toContain('"kraken"');
    expect(text).toContain('50009');
  });

  it('flags a crossed book and gives a spread that exists on one exchange', async () => {
    const { body } = await get('/api/orderbook?symbol=BTC');
    expect(body.bestBid).toMatchObject({ exchange: 'kucoin', price: 50_009 });
    expect(body.bestAsk).toMatchObject({ exchange: 'kraken', price: 49_951 });
    expect(body.crossedBook).toBe(true);
    expect(body.bestValidSpread.spread).toBe(2);
    for (const venue of body.exchangeBreakdown) {
      expect(venue.spread).toBe(2);
      expect(venue.bestAsk).toBeGreaterThan(venue.bestBid);
    }
  });

  it('leaves out a book more than 2% from the median', async () => {
    hosts['api.kucoin.com'] = () => ({ code: '200000', data: book(52_000) });
    const { body } = await get('/api/orderbook?symbol=BTC');
    expect(body.exchanges).not.toContain('kucoin');
    expect(body.bestBid.price).toBe(49_999);
    expect(body.excludedExchanges).toEqual([
      expect.objectContaining({ exchange: 'kucoin', midPrice: 52_000 }),
    ]);
  });

  describe('with a USDT/USD rate', () => {
    const kraken = (rate: string | null) => (url: URL) =>
      url.pathname.endsWith('/Ticker')
        ? { error: [], result: rate ? { USDTZUSD: { a: [rate], b: [rate] } } : {} }
        : { error: [], result: { XXBTZUSD: book(49_950) } };

    it('merges in USD and keeps each venue\'s own prices in the breakdown', async () => {
      hosts['api.kraken.com'] = kraken('0.999');
      const { body } = await get('/api/orderbook?symbol=BTC');
      expect(body.usdtUsdRate).toBe(0.999);
      // KuCoin's 50,009 USDT bid is $49,958.99, just under Coinbase's
      expect(body.bestBid).toMatchObject({ exchange: 'coinbase', price: 49_959 });
      expect(body.bestAsk).toMatchObject({ exchange: 'okx', price: 49_950.999 });
      expect(body.bids.map((l: { price: number }) => l.price)).toContain(49_958.991);
      const kucoin = body.exchangeBreakdown.find((e: { exchange: string }) => e.exchange === 'kucoin');
      expect(kucoin).toMatchObject({ quoteCurrency: 'USDT', bestBid: 50_009, bestAsk: 50_011 });
      const native = Array.from({ length: 30 }, (_, i) => 50_009 - i).reduce((a, b) => a + b);
      expect(kucoin.bidDepthUsd).toBeCloseTo(native * 0.999, 3);
    });

    it('falls back to Coinbase', async () => {
      hosts['api.kraken.com'] = kraken(null);
      hosts['api.exchange.coinbase.com'] = (url) =>
        url.pathname.endsWith('/ticker') ? { bid: '0.998', ask: '0.998' } : book(49_960);
      expect((await get('/api/orderbook?symbol=BTC')).body.usdtUsdRate).toBe(0.998);
    });

    it('says so and leaves prices alone when there is no rate', async () => {
      hosts['api.kraken.com'] = kraken(null);
      const { body } = await get('/api/orderbook?symbol=BTC');
      expect(body.usdtUsdRate).toBeNull();
      expect(body.bestBid.price).toBe(50_009);
    });

    it('finds no arbitrage in the USDT discount alone', async () => {
      // 0.4% apart in raw numbers, level once USDT is worth $0.996
      const usdt = 49_950 / 0.996;
      hosts['www.okx.com'] = () => ({ code: '0', data: [book(usdt)] });
      hosts['api.kucoin.com'] = () => ({ code: '200000', data: book(usdt) });
      hosts['api.kraken.com'] = kraken('0.996');
      const converted = await get('/api/orderbook?symbol=BTC&view=dashboard');
      expect(converted.body.data.arbitrage).toBeNull();
      vi.resetModules();
      hosts['api.kraken.com'] = kraken(null);
      const raw = await get('/api/orderbook?symbol=BTC&view=dashboard');
      expect(raw.body.data.arbitrage.exists).toBe(true);
    });
  });

  it('keeps the liquidity score within 100 when the book is crossed', async () => {
    hosts['www.okx.com'] = () => ({ code: '0', data: [book(50_900)] });
    const { body } = await get('/api/orderbook?symbol=BTC&view=liquidity');
    expect(body.liquidity.score).toBeLessThanOrEqual(100);
  });

  it('counts OKX swap sizes in coins, not contracts', async () => {
    const { body } = await get('/api/orderbook?symbol=BTC&market=futures');
    expect(body.exchanges).toEqual(['okx']);
    expect(body.bids[0].quantity).toBe(0.01);
  });

  it('/api/trading/orderbook honours the exchanges filter', async () => {
    const { body } = await get('/api/trading/orderbook?symbol=BTC&exchanges=okx,kraken');
    expect(body.data.exchanges).toEqual(['okx', 'kraken']);
  });

  it('still rejects an unsupported symbol', async () => {
    expect((await get('/api/orderbook?symbol=NOPEUSDT')).status).toBe(400);
  });
});

describe('funding', () => {
  const HOUR = 3_600_000;
  const next = Date.UTC(2026, 11, 28, 8);

  /** 25 coins with extreme rates, so BTC never reaches the top 20. */
  const extremes = Array.from({ length: 25 }, (_, i) => `X${i}`);

  beforeEach(() => {
    hosts['www.okx.com'] = ({ pathname, searchParams }) => {
      if (pathname.endsWith('/funding-rate')) {
        // The real endpoint refuses a request without instId
        if (searchParams.get('instId') !== 'ANY') return { code: '50014', data: [] };
        return {
          code: '0',
          data: ['BTC', ...extremes].map((base) => ({
            instId: `${base}-USDT-SWAP`,
            fundingRate: base === 'BTC' ? '0.0001' : '0.009',
            nextFundingRate: '',
            fundingTime: `${next}`,
            nextFundingTime: `${next + (base === 'BTC' ? 8 : 4) * HOUR}`,
          })),
        };
      }
      if (pathname.endsWith('/open-interest')) return { data: [{ instId: 'BTC-USDT-SWAP', oiUsd: '5000000' }] };
      return { data: [{ instId: 'BTC-USDT-SWAP', last: '50000', volCcy24h: '10' }] };
    };
    hosts['api.bitget.com'] = ({ pathname }) =>
      pathname.endsWith('/current-fund-rate')
        ? { code: '00000', data: [{ symbol: 'BTCUSDT', fundingRate: '0.0002', fundingRateInterval: '8', nextUpdate: `${next}` }] }
        : { data: [{ symbol: 'BTCUSDT', markPrice: '50000', indexPrice: '50000', holdingAmount: '2', usdtVolume: '7' }] };
    hosts['api.hyperliquid.xyz'] = () => [
      { universe: [{ name: 'BTC', szDecimals: 5 }, { name: 'OLD', szDecimals: 0, isDelisted: true }] },
      [
        { funding: '0.0000125', openInterest: '3', markPx: '50000', oraclePx: '50000', dayNtlVlm: '9' },
        { funding: '0', openInterest: '0', markPx: '1', oraclePx: '1', dayNtlVlm: '0' },
      ],
    ];
    hosts['indexer.dydx.trade'] = () => ({
      markets: {
        'BTC-USD': { ticker: 'BTC-USD', status: 'ACTIVE', oraclePrice: '50000', volume24H: '1', nextFundingRate: '0', openInterest: '1' },
        'DEAD-USD': { ticker: 'DEAD-USD', status: 'FINAL_SETTLEMENT', oraclePrice: '1', volume24H: '0', nextFundingRate: '1', openInterest: '0' },
        'WIF,RAYDIUM,ABC-USD': { ticker: 'WIF,RAYDIUM,ABC-USD', status: 'ACTIVE', oraclePrice: '1', volume24H: '1', nextFundingRate: '0', openInterest: '1' },
      },
    });
  });

  it.each(['BTC', 'BTCUSDT', 'BTC-PERP'])('symbol=%s returns every venue that answers', async (symbol) => {
    const { body } = await get(`/api/funding?symbol=${symbol}`);
    const venues = body.data.rates.map((r: { exchange: string }) => r.exchange).sort();
    expect(venues).toEqual(['bitget', 'dydx', 'hyperliquid', 'okx']);
    expect(body.data.rates.every((r: { baseAsset: string }) => r.baseAsset === 'BTC')).toBe(true);
    expect(body.data.topPositive).toHaveLength(3);
    expect(body.data.crossExchange).toHaveLength(1);
    expect(body.meta.exchanges.sort()).toEqual(venues);
  });

  it('compares venues per 8 hours, not per payment', async () => {
    const { body } = await get('/api/funding?symbol=BTC');
    const hyperliquid = body.data.rates.find((r: { exchange: string }) => r.exchange === 'hyperliquid');
    expect(hyperliquid.fundingRate).toBeCloseTo(0.00125);
    expect(hyperliquid.fundingRate8h).toBeCloseTo(0.01);
    expect(hyperliquid.fundingRateAnnualized).toBeCloseTo(10.95);
    expect(body.data.crossExchange[0]).toMatchObject({ bestLong: 'dydx', bestShort: 'bitget' });
    expect(body.data.crossExchange[0].spread).toBeCloseTo(0.02);
  });

  it('reads the payment interval and time OKX states', async () => {
    const { body } = await get('/api/funding?symbol=X1');
    expect(body.data.rates[0]).toMatchObject({ exchange: 'okx', fundingInterval: 4, nextFundingTime: next });
  });

  it('filters by exchange, and leaves out delisted and settled markets', async () => {
    const { body } = await get('/api/funding?exchange=dydx');
    expect(body.data.rates.map((r: { symbol: string }) => r.symbol).sort()).toEqual(['BTCUSDT', 'WIFUSDT']);
    const all = await get('/api/funding-rates?limit=1000');
    expect(all.text).not.toMatch(/OLDUSDT|DEADUSDT/);
  });

  it('asks OKX for single contracts if the all-contracts request stops working', async () => {
    const answer = hosts['www.okx.com'];
    hosts['www.okx.com'] = (url) => {
      if (!url.pathname.endsWith('/funding-rate')) return answer(url);
      const instId = url.searchParams.get('instId');
      if (instId !== 'BTC-USDT-SWAP') return { code: '51001', data: [] };
      return { code: '0', data: [{ instId, fundingRate: '0.0001', nextFundingRate: '', fundingTime: `${next}`, nextFundingTime: `${next + 8 * HOUR}` }] };
    };
    const { body } = await get('/api/funding?symbol=BTC&exchange=okx');
    expect(body.data.rates).toHaveLength(1);
  });

  it('does not wait more than 3 s for a venue that hangs', async () => {
    vi.useFakeTimers();
    hosts['api.bybit.com'] = () => HANG;
    const { getFundingRates } = await import('@/lib/funding-rates');
    const pending = getFundingRates({ symbol: 'BTC' });
    await vi.advanceTimersByTimeAsync(3_001);
    expect((await pending).length).toBe(4);
  });

  it.each(['BTC', 'BTCUSDT'])('/api/funding-rates?symbol=%s is an array of decimal rates', async (symbol) => {
    const { body } = await get(`/api/funding-rates?symbol=${symbol}`);
    expect(body).toHaveLength(4);
    const bitget = body.find((r: { exchange: string }) => r.exchange === 'bitget');
    expect(bitget).toMatchObject({ symbol: 'BTCUSDT', openInterestUsd: 100_000, fundingIntervalHours: 8 });
    expect(bitget.fundingRate).toBeCloseTo(0.0002, 8);
  });
});

describe('options', () => {
  const strikes = Array.from({ length: 60 }, (_, i) => 20_000 + i * 1_000);
  const expiries = ['29JAN27', '5FEB27', '26FEB27', '26MAR27', '25JUN27', '24SEP27', '31DEC27'];

  beforeEach(() => {
    hosts['www.deribit.com'] = ({ pathname, searchParams }) => {
      const coin = searchParams.get('currency');
      if (pathname.endsWith('/get_last_trades_by_currency')) {
        return {
          result: {
            // Every trade is over the $100k block threshold: the largest payload there can be
            trades: Array.from({ length: 100 }, (_, i) => ({
              trade_id: `49993859${i}`,
              instrument_name: `${coin}-${expiries[i % 7]}-${strikes[i % 60]}-${i % 2 ? 'C' : 'P'}`,
              price: 0.0123, amount: 2.5 + i / 7, direction: i % 3 ? 'buy' : 'sell',
              timestamp: 1_798_431_064_929 + i, iv: 81.07, index_price: 48_422.99,
            })),
          },
        };
      }
      return {
        result: expiries.flatMap((expiry) =>
          strikes.flatMap((strike) =>
            ['C', 'P'].map((type) => ({
              instrument_name: `${coin}-${expiry}-${strike}-${type}`,
              mark_price: 0.0123, mark_iv: 80.18, bid_price: 0.012, ask_price: 0.013, last: 0.0121,
              volume: (strike / 1_000) % 7, open_interest: strike / 90, underlying_price: 48_576.7,
            })),
          ),
        ),
      };
    };
  });

  it('is compact by default and keeps the aggregates', async () => {
    const { body, text } = await get('/api/options?coin=BTC');
    expect(text.length).toBeLessThan(35_000);
    expect(body.data.flow.trades).toHaveLength(25);
    expect(body.data.topContracts).toHaveLength(25);
    expect(body.data.unusualActivity).toHaveLength(25);
    expect(body.data.topContracts[0].volume24h).toBe(6);
    expect(body.data.flow.summary.putCallRatio).toBeGreaterThan(0);
    expect(body.data.maxPain.maxPainPrice).toBeGreaterThan(0);
    expect(Object.keys(body.data.surface.atmIV)).toHaveLength(expiries.length);
    expect(body.data.gamma).toHaveProperty('netGamma');
  });

  it('gives every expiry an at-the-money IV and skew from strikes it lists', async () => {
    const answer = hosts['www.deribit.com'];
    const option = (instrument_name: string, mark_iv: number) => ({
      instrument_name, mark_iv, mark_price: 0.01, volume: 1, open_interest: 1, underlying_price: 50_000,
    });
    hosts['www.deribit.com'] = (url) =>
      url.pathname.endsWith('/get_last_trades_by_currency')
        ? answer(url)
        : {
            result: [
              option('BTC-29JAN27-50000-C', 50), option('BTC-29JAN27-45000-P', 60),
              option('BTC-29JAN27-55000-C', 48), option('BTC-29JAN27-10000-P', 150),
              // No 50,000 strike here
              option('BTC-25JUN27-52000-C', 55), option('BTC-25JUN27-44000-P', 62),
              option('BTC-25JUN27-56000-C', 53),
            ],
          };
    const { body } = await get('/api/options?coin=BTC');
    expect(body.data.surface.atmIV).toEqual({ '2027-01-29': 50, '2027-06-25': 55 });
    expect(body.data.surface.skew).toEqual({ '2027-01-29': 12, '2027-06-25': 9 });
  });

  it('estimates gamma: calls add to dealer gamma, puts take away', async () => {
    const answer = hosts['www.deribit.com'];
    const day = new Date(Date.now() + 60 * 86_400_000);
    const code = `${day.getUTCDate()}${day.toLocaleString('en', { month: 'short', timeZone: 'UTC' }).toUpperCase()}${String(day.getUTCFullYear()).slice(2)}`;
    const gammaFor = async (calls: number, puts: number, iv = 60) => {
      vi.resetModules();
      hosts['www.deribit.com'] = (url) =>
        url.pathname.endsWith('/get_last_trades_by_currency')
          ? answer(url)
          : {
              result: ([['55000-C', calls], ['45000-P', puts]] as const).map(([leg, open_interest]) => ({
                instrument_name: `BTC-${code}-${leg}`, open_interest, mark_iv: iv,
                mark_price: 0.01, volume: 1, underlying_price: 50_000,
              })),
            };
      return (await get('/api/options?coin=BTC')).body.data.gamma;
    };

    const long = await gammaFor(1_000, 10);
    expect(long.netGamma).toBeGreaterThan(0);
    expect(long.greeksAvailable).toBe(true);
    expect((await gammaFor(10, 1_000)).netGamma).toBeLessThan(0);

    const balanced = await gammaFor(1_000, 1_000);
    expect(balanced.gammaFlipPrice).toBeGreaterThan(45_000);
    expect(balanced.gammaFlipPrice).toBeLessThan(55_000);

    expect(await gammaFor(1_000, 1_000, 0)).toMatchObject({
      netGamma: 0, gammaFlipPrice: null, greeksAvailable: false,
    });
  });

  it('stays under the 60,000 character MCP limit at limit=100, and clamps above it', async () => {
    const { body, text } = await get('/api/options?coin=BTC&limit=5000');
    expect(body.data.flow.trades).toHaveLength(100);
    expect(text.length).toBeLessThan(60_000);
  });

  it('reads coin as well as underlying', async () => {
    const byCoin = await get('/api/options?coin=eth');
    const byUnderlying = await get('/api/options?underlying=ETH');
    expect(byCoin.body.meta.underlying).toBe('ETH');
    expect(byCoin.body.data.topContracts).toEqual(byUnderlying.body.data.topContracts);
  });

  it.each(['full', 'dashboard'])('view=%s returns everything', async (view) => {
    const { body } = await get(`/api/options?coin=BTC&view=${view}`);
    expect(body.data.flow.trades).toHaveLength(100);
    expect(body.data.surface.ivMatrix).toHaveLength(expiries.length);
  });
});

describe('DEX volumes', () => {
  const dex = (name: string, chains: string[], total24h: number, category = 'Dexs') => ({
    name, chains, total24h, total48hto24h: total24h / 2, total7d: total24h * 7, category,
  });

  beforeEach(() => {
    hosts['api.llama.fi'] = () => ({
      total24h: 1_650, total48hto24h: 825, total7d: 11_550, change_1d: 0,
      protocols: [
        dex('Kalshi', ['Off Chain'], 1_000, 'Prediction Market'),
        dex('Uniswap V3', ['Ethereum', 'Base'], 400),
        dex('Polymarket International', ['Polygon'], 100, 'Prediction Market'),
        dex('Aster Spot', ['off-chain'], 100),
        dex('No Chains', [], 50),
      ],
    });
  });

  it('excludes venues with no blockchain, from the ranking and the totals', async () => {
    const { body } = await get('/api/dex-volumes');
    expect(body.protocols.map((p: { name: string }) => p.name)).toEqual(['Uniswap V3', 'Polymarket International']);
    expect(body.totalVolume24h).toBe(500);
    expect(body.totalVolume7d).toBe(3_500);
    expect(body.totalChange24h).toBe(100);
  });

  it('ranks top DEXes by their share of on-chain volume', async () => {
    const { body } = await get('/api/dex-volumes?top=1');
    expect(body.dexes[0]).toMatchObject({ name: 'Uniswap V3', dominance: 80 });
  });

  it('has no data for the off-chain bucket', async () => {
    expect((await get('/api/dex-volumes?chain=off-chain')).status).toBe(404);
  });
});
