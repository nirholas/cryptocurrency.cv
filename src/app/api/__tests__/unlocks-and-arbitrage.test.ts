/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

/**
 * /api/token-unlocks used to serve a hard-coded list whose dates had passed, and
 * /api/trading/arbitrage a summary of every pair whatever the filter was.
 */
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getUnlockFeed = vi.hoisted(() => vi.fn());
const scan = vi.hoisted(() => vi.fn());
vi.mock('@/lib/apis/tokenunlocks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/apis/tokenunlocks')>()),
  getUnlockFeed,
}));
vi.mock('@/lib/arbitrage-scanner', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/arbitrage-scanner')>()),
  scanArbitrageOpportunities: scan,
}));

import { GET as getArbitrage } from '../trading/arbitrage/route';
import { GET as getTokenUnlocks } from '../token-unlocks/route';

const midnight = (days: number) =>
  `${new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)}T00:00:00.000Z`;

describe('GET /api/token-unlocks', () => {
  const event = (days: number, percentOfCirculating: number | null) => ({
    date: midnight(days),
    amount: percentOfCirculating === null ? null : 92_650_000,
    valueUsd: percentOfCirculating === null ? null : 12_000_000,
    percentOfCirculating,
  });
  const call = async (query = '') =>
    (await getTokenUnlocks(new NextRequest(`http://localhost/api/token-unlocks${query}`))).json();

  beforeEach(() => {
    getUnlockFeed.mockResolvedValue({
      source: 'defillama',
      projects: [
        { id: 'arbitrum', name: 'Arbitrum', symbol: 'ARB', events: [event(9, 1.5), event(39, 1.5)] },
        { id: 'sui', name: 'Sui', symbol: 'SUI', events: [event(3, 6)] },
        { id: 'x', name: 'Unsized', symbol: 'UNS', events: [event(5, null)] },
      ],
    });
  });

  it('lists every upcoming unlock, soonest first, with null for unknown figures', async () => {
    const body = await call();
    expect(body.unlocks.map((u: { symbol: string }) => u.symbol)).toEqual(['SUI', 'UNS', 'ARB', 'ARB']);
    expect(body).toMatchObject({ source: 'defillama', total: 4, highImpact: 1 });
    expect(body.unlocks[1]).toMatchObject({ unlockValue: null, percentOfSupply: null, impact: 'unknown' });
    expect(body.unlocks[2]).toMatchObject({
      unlockAmount: '92.65M ARB',
      unlockValue: '~$12M',
      percentOfSupply: '1.50%',
    });
  });

  it('filters by symbol, impact and window', async () => {
    expect((await call('?symbol=arb&days=30')).total).toBe(1);
    expect((await call('?impact=high')).unlocks[0].symbol).toBe('SUI');
  });

  it('leaves out small unlocks unless one token is asked for, largest first within a day', async () => {
    const sized = (id: string, valueUsd: number) => ({
      id, name: id, symbol: id, events: [{ ...event(2, 1), valueUsd }],
    });
    getUnlockFeed.mockResolvedValue({
      source: 'defillama',
      projects: [sized('DUST', 900), sized('MID', 2_000_000), sized('BIG', 30_000_000)],
    });
    expect((await call()).unlocks.map((u: { symbol: string }) => u.symbol)).toEqual(['BIG', 'MID']);
    expect((await call('?symbol=dust')).total).toBe(1);
  });

  it('answers 500, not stale rows, when the feed fails', async () => {
    getUnlockFeed.mockRejectedValue(new Error('down'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await getTokenUnlocks(new NextRequest('http://localhost/api/token-unlocks'));
    expect(response.status).toBe(500);
  });
});

describe('GET /api/trading/arbitrage', () => {
  const opportunity = (symbol: string, spreadPercent: number) => ({
    id: symbol,
    symbol,
    buyExchange: 'okx',
    sellExchange: 'kraken',
    spreadPercent,
    netProfit: 1,
    overallScore: spreadPercent,
    direction: 'spot',
  });
  const result = {
    opportunities: [opportunity('SOLVUSDT', 9), opportunity('SOLUSDT', 1), opportunity('BTCUSDT', 2)],
    triangular: [],
    priceData: {},
    summary: { totalOpportunities: 3, bestSpread: 9, scannedPairs: 500, scanDuration: 5 },
    lastUpdated: '2026-12-28T00:00:00.000Z',
  };
  const call = async (query: string) =>
    (await getArbitrage(new NextRequest(`http://localhost/api/trading/arbitrage${query}`))).json();

  beforeEach(() => scan.mockResolvedValue(structuredClone(result)));

  it('matches the asset exactly and summarizes the rows it returns', async () => {
    const { data, meta } = await call('?symbol=SOL');
    expect(data.opportunities.map((o: { symbol: string }) => o.symbol)).toEqual(['SOLUSDT']);
    expect(data.summary).toMatchObject({ totalOpportunities: 1, bestSpread: 1, scannedPairs: 500 });
    expect(meta.returned).toBe(1);
  });

  it('reports none when nothing matches', async () => {
    const { data } = await call('?symbol=ETH');
    expect(data.opportunities).toEqual([]);
    expect(data.summary).toMatchObject({ totalOpportunities: 0, bestSpread: 0, bestOpportunity: null });
  });

  it('does not reorder the shared scan result', async () => {
    const shared = structuredClone(result);
    scan.mockResolvedValue(shared);
    await call('');
    expect(shared.opportunities.map((o) => o.symbol)).toEqual(['SOLVUSDT', 'SOLUSDT', 'BTCUSDT']);
  });
});
