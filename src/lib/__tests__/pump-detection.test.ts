/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Candle } from '@/lib/pump-detection';

vi.mock('@/lib/market-data', () => ({
  getGlobalMarketData: async () => ({
    total_market_cap: { usd: 1.85e12 },
    total_volume: { usd: 4.4e10 },
    market_cap_percentage: { btc: 52.4 },
  }),
  getFearGreedIndex: async () => ({ value: '13', value_classification: 'Extreme Fear' }), // served as a string
}));

const NOW = Date.parse('2026-12-28T04:10:00Z');
const STEP = 5 * 60_000;
/** A flat day at price 100 and volume 10 per candle, with the last `n` candles changed. */
const day = (n = 0, closes: number[] = [], volume = 10): Candle[] =>
  Array.from({ length: 288 }, (_, i) => {
    const late = i - (288 - n);
    return {
      openTime: NOW - (288 - i) * STEP,
      open: late > 0 ? closes[late - 1] : 100,
      close: late >= 0 ? closes[late] : 100,
      quoteVolume: late >= 0 ? volume : 10,
    };
  });
const toRow = (c: Candle) => [
  c.openTime, String(c.open), '0', '0', String(c.close), '0', c.openTime + STEP - 1, String(c.quoteVolume),
];
const ticker = (symbol: string, open: number, last: number, quoteVolume: number, closeTime = NOW) => ({
  symbol, openPrice: String(open), lastPrice: String(last), quoteVolume: String(quoteVolume), closeTime,
});

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('detectMove', () => {
  it('finds nothing in a flat market', async () => {
    const { detectMove } = await import('@/lib/pump-detection');
    expect(detectMove(day())).toEqual({ move: null, unusual: false });
  });

  it('needs volume as well as price, and price as well as volume', async () => {
    const { detectMove } = await import('@/lib/pump-detection');
    expect(detectMove(day(1, [106])).move).toBeNull();
    expect(detectMove(day(1, [100], 90))).toEqual({ move: null, unusual: true });
  });

  it('measures a move against the pair’s own day', async () => {
    const { detectMove } = await import('@/lib/pump-detection');
    const { move } = detectMove(day(1, [106], 90));
    expect(move?.timeFrame).toBe('5m');
    expect(move?.priceChange).toBeCloseTo(6);
    expect(move?.volumeChange).toBeCloseTo(800);
    expect(detectMove(day(3, [97, 95, 92], 90)).move?.priceChange).toBeLessThan(0);
  });
});

describe('choosePairs', () => {
  it('leaves out pegged, thin, halted and non-USDT pairs', async () => {
    const { choosePairs } = await import('@/lib/pump-detection');
    const pairs = choosePairs(
      [
        ticker('BTCUSDT', 100, 101, 1e9),
        ticker('USDCUSDT', 1, 1, 1e9),
        ticker('THINUSDT', 1, 2, 1000),
        ticker('MATICUSDT', 1, 1.5, 1e9, NOW - 90 * 86_400_000),
        ticker('ETHBTC', 1, 1, 1e9),
      ],
      NOW,
    );
    expect(pairs.map((p) => p.symbol)).toEqual(['BTC']);
  });
});

describe('GET /api/market/pumps', () => {
  const serve = (klines: (url: string) => Response) =>
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (!url.includes('/klines')) {
        return Response.json([ticker('AAAUSDT', 100, 106, 5e6), ticker('BBBUSDT', 100, 100, 5e6)]);
      }
      return klines(url);
    }));

  it('reports what the candles show and the real market overview', async () => {
    serve((url) => Response.json((url.includes('AAAUSDT') ? day(1, [106], 90) : day()).map(toRow)));
    const { GET } = await import('@/app/api/market/pumps/route');
    const body = await (await GET()).json();
    expect(body).toMatchObject({ totalAlerts: 1, scannedPairs: 2 });
    expect(body.alerts[0]).toMatchObject({ pair: 'AAA/USDT', exchange: 'Binance', timeFrame: '5m', price: 106 });
    expect(body.marketOverview).toMatchObject({
      totalMarketCap: 1.85e12,
      btcDominance: 52.4,
      fearGreedValue: 13,
      fearGreedLabel: 'Extreme Fear',
      pumpingCoins: 1,
      dumpingCoins: 0,
      unusualActivity: 1,
    });
  });

  it('answers 503 when the candles cannot be read, rather than "no pumps"', async () => {
    serve(() => new Response('no', { status: 403 }));
    const { GET } = await import('@/app/api/market/pumps/route');
    expect((await GET()).status).toBe(503);
  });
});
