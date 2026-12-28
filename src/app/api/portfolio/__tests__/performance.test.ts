/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const { mockLoadMarketChart } = vi.hoisted(() => ({ mockLoadMarketChart: vi.fn() }));

vi.mock('@/lib/market-data', () => ({ loadMarketChart: mockLoadMarketChart }));

import { POST } from '../performance/route';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Eight daily prices ending today, rising from `from` to `to`. */
const chart = (from: number, to: number) => ({
  status: 'ok',
  data: {
    prices: Array.from({ length: 8 }, (_, i) => [
      Date.now() - (7 - i) * DAY_MS,
      from + ((to - from) * i) / 7,
    ]),
  },
});
const failed = (status: string) => ({ status, data: { prices: [] } });

const holding = (coinId: string, symbol: string, amount: number, buyPrice: number) => ({
  coinId,
  symbol,
  amount,
  buyPrice,
  buyDate: '2026-01-01',
});

async function post(holdings: unknown[]) {
  const response = await POST(
    new NextRequest('http://localhost/api/portfolio/performance', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ holdings, timeframe: '7d' }),
    }),
  );
  return { response, body: await response.json() };
}

describe('POST /api/portfolio/performance', () => {
  beforeEach(() => mockLoadMarketChart.mockReset());

  it('values holdings from the shared price history', async () => {
    mockLoadMarketChart.mockImplementation(async (id: string) =>
      id === 'bitcoin' ? chart(40_000, 50_000) : chart(1_000, 1_000),
    );

    const { body } = await post([
      holding('bitcoin', 'BTC', 1, 25_000),
      holding('ethereum', 'ETH', 10, 2_000),
    ]);

    expect(body).toMatchObject({ startValue: 50_000, endValue: 60_000, totalChangePercent: 20 });
    expect(body.allocation.map((a: { symbol: string; value: number }) => [a.symbol, a.value])).toEqual(
      [['BTC', 50_000], ['ETH', 10_000]],
    );
    expect(body.topPerformers[0]).toEqual({ symbol: 'BTC', change: 100 });
    expect(body.worstPerformers[0]).toEqual({ symbol: 'ETH', change: -50 });
  });

  it('answers 503 instead of a total loss when prices are unavailable', async () => {
    mockLoadMarketChart.mockImplementation(async (id: string) =>
      id === 'bitcoin' ? chart(40_000, 50_000) : failed('unavailable'),
    );

    const { response, body } = await post([
      holding('bitcoin', 'BTC', 1, 25_000),
      holding('ethereum', 'ETH', 10, 2_000),
    ]);

    expect(response.status).toBe(503);
    expect(response.headers.get('Retry-After')).toBe('60');
    expect(body.coins).toEqual(['ethereum']);
    expect(body.endValue).toBeUndefined();
  });

  it('names a coin that does not exist', async () => {
    mockLoadMarketChart.mockResolvedValue(failed('not_found'));

    const { response, body } = await post([holding('no-such-coin', 'NOPE', 1, 1)]);

    expect(response.status).toBe(400);
    expect(body.coins).toEqual(['no-such-coin']);
  });
});
