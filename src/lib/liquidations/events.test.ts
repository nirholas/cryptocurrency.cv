/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

import { describe, expect, it } from 'vitest';

import { describeWindow, summarizeBySymbol, type LiquidationEvent } from './events';

function event(symbol: string, side: 'long' | 'short', amount: number): LiquidationEvent {
  return { id: `${symbol}-${side}-${amount}`, exchange: 'OKX', symbol, side, amount, price: 1, timestamp: 0 };
}

describe('summarizeBySymbol', () => {
  it('sums each side per base asset and ranks by total', () => {
    const rows = summarizeBySymbol([
      event('ETH', 'long', 1500),
      event('BTC', 'long', 4000),
      event('BTC', 'short', 2500),
      event('ETH', 'long', 500),
    ]);

    expect(rows).toEqual([
      { symbol: 'BTC', longLiquidationUsd: 4000, shortLiquidationUsd: 2500, totalLiquidationUsd: 6500 },
      { symbol: 'ETH', longLiquidationUsd: 2000, shortLiquidationUsd: 0, totalLiquidationUsd: 2000 },
    ]);
  });

  it('returns nothing for no events', () => {
    expect(summarizeBySymbol([])).toEqual([]);
  });
});

describe('describeWindow', () => {
  const to = 1796380000000;
  const minutes = (count: number) => ({ from: to - count * 60_000, to });

  it('labels spans under an hour in minutes', () => {
    expect(describeWindow(minutes(0))).toBe('1m');
    expect(describeWindow(minutes(12.2))).toBe('13m');
    expect(describeWindow(minutes(59))).toBe('59m');
  });

  it('labels longer spans in hours and never claims more than 24', () => {
    expect(describeWindow(minutes(60))).toBe('1h');
    expect(describeWindow(minutes(5.4 * 60))).toBe('5h');
    expect(describeWindow(minutes(30 * 60))).toBe('24h');
  });

  it('has no label without a usable window', () => {
    expect(describeWindow(null)).toBeNull();
    expect(describeWindow(undefined)).toBeNull();
    expect(describeWindow({ from: to, to: to - 1 })).toBeNull();
  });
});
