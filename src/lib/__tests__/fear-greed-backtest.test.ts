/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET, POST } from '@/app/api/backtest/route';
import { FEE, replayFearGreed, type DailyCandle } from '@/lib/fear-greed-backtest';

const DAY = 86_400_000;
const START = Date.parse('2025-01-01');
/** [open, high, low, close, fear & greed] per day */
const history = (rows: Array<[number, number, number, number, number]>) => ({
  candles: rows.map(([open, high, low, close], i): DailyCandle => ({ day: START + i * DAY, open, high, low, close })),
  index: new Map(rows.map((row, i) => [START + i * DAY, row[4]])),
});
const replay = (rows: Parameters<typeof history>[0]) => {
  const { candles, index } = history(rows);
  return replayFearGreed(candles, index, 1000);
};
const afterFees = (gross: number) => (1 - FEE) ** 2 * gross - 1;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('replayFearGreed', () => {
  it('stays out of the market without extreme fear', () => {
    const result = replay([[100, 101, 99, 100, 50], [100, 121, 99, 120, 50]]);
    expect(result).toMatchObject({ trades: [], totalReturn: 0, winRate: null, sharpeRatio: null });
    expect(result.buyHoldReturn).toBeCloseTo(0.2);
  });

  it('buys the close, not the day’s range, and takes profit at +15%', () => {
    // The entry day itself ranges to 130 and 80: neither may trigger an exit
    const { trades, finalCapital } = replay([[100, 130, 80, 100, 10], [100, 120, 98, 118, 50]]);
    expect(trades).toHaveLength(1);
    expect(trades[0]).toMatchObject({ entryDate: '2025-01-01', exitDate: '2025-01-02', exitReason: 'take_profit', fearGreedAtEntry: 10 });
    expect(trades[0].exitPrice).toBeCloseTo(115);
    expect(trades[0].return).toBeCloseTo(afterFees(1.15));
    expect(finalCapital).toBeCloseTo(1000 * (1 + trades[0].return));
  });

  it('takes the stop first when a day touches both levels, and the open on a gap', () => {
    expect(replay([[100, 100, 100, 100, 10], [100, 120, 90, 118, 50]]).trades[0]).toMatchObject({ exitPrice: 95, exitReason: 'stop_loss' });
    expect(replay([[100, 100, 100, 100, 10], [80, 85, 78, 84, 50]]).trades[0].exitPrice).toBe(80);
  });

  it('sells on extreme greed and closes what is left at the end', () => {
    expect(replay([[100, 100, 100, 100, 10], [100, 108, 99, 107, 85], [107, 107, 107, 107, 50]]).trades[0]).toMatchObject({ exitPrice: 107, exitReason: 'extreme_greed' });
    expect(replay([[100, 100, 100, 100, 10], [100, 104, 99, 103, 15]]).trades).toMatchObject([{ exitPrice: 103, exitReason: 'end_of_period' }]);
  });

  it('measures drawdown on the daily equity', () => {
    const { maxDrawdown } = replay([[100, 100, 100, 100, 10], [100, 100, 90, 92, 50], [92, 92, 92, 92, 50]]);
    expect(maxDrawdown).toBeCloseTo(afterFees(0.95), 5);
  });
});

describe('/api/backtest', () => {
  const get = (query: string) => GET(new NextRequest(`http://localhost/api/backtest${query}`));

  it('answers the same request with the same result, from history', async () => {
    const { candles, index } = history([[100, 100, 100, 100, 10], [100, 120, 98, 118, 50], [118, 119, 117, 118, 50]]);
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) =>
      String(input).includes('alternative.me')
        ? Response.json({ data: [...index].map(([day, value]) => ({ value: String(value), timestamp: String(day / 1000) })) })
        : Response.json(candles.map((c) => [c.day, String(c.open), String(c.high), String(c.low), String(c.close)])),
    ));
    const query = '?asset=btc&start=2025-01-01&end=2025-01-03';
    const [first, second] = [await (await get(query)).json(), await (await get(query)).json()];
    expect(first).toEqual(second);
    expect(first.backtest).toMatchObject({
      strategyId: 'fear_greed_contrarian',
      asset: 'BTC',
      period: { start: '2025-01-01', end: '2025-01-03' },
      metrics: { totalTrades: 1, winRate: '100.0%' },
      comparison: { vsBuyHold: { buyHoldReturn: '18.0%' } },
    });
  });

  it('refuses strategies that have no history instead of inventing results', async () => {
    const res = await get('?strategy=sentiment_momentum');
    expect(res.status).toBe(422);
    expect((await res.json()).availableStrategies).toEqual(['fear_greed_contrarian']);
    const { strategies } = await (await get('?action=strategies')).json();
    expect(strategies.filter((s: { available: boolean }) => s.available)).toHaveLength(1);
  });

  it('answers 400 for bad input and 503 when history cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await get('?strategy=nope')).status).toBe(400);
    expect((await get('?start=2025-02-01&end=2025-01-01')).status).toBe(400);
    expect((await get('?asset=B/C')).status).toBe(400);
    expect((await POST(new NextRequest('http://localhost/api/backtest', { method: 'POST', body: 'null' }))).status).toBe(400);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('no', { status: 403 })));
    expect((await get('')).status).toBe(503);
  });
});
