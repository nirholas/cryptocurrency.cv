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
 * Backtest of "buy extreme fear, sell extreme greed" on real history: the daily
 * Fear & Greed Index (alternative.me, since 2018-02-01) against Binance daily
 * candles. Every trade is replayed from published data; nothing is simulated.
 *
 * Rules: all capital in one long position. Enter at the close of a day whose index
 * is below 20. From the next day on, exit at the stop loss or the take profit when
 * the day's range touches it (the stop first if both), or at the close of a day
 * whose index is above 80. Each side pays FEE.
 *
 * @module lib/fear-greed-backtest
 */

import { resilientFetchResponse } from '@/lib/resilient-fetch';

export const FEAR_GREED_RULES = { enterBelow: 20, exitAbove: 80, takeProfit: 0.15, stopLoss: 0.05 };
/** Binance's standard spot fee, per side. */
export const FEE = 0.001;
export const FIRST_INDEX_DAY = Date.parse('2018-02-01');

const DAY_MS = 86_400_000;

export interface DailyCandle {
  day: number; // epoch ms at 00:00 UTC
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface BacktestTrade {
  entryDate: string;
  exitDate: string;
  entryPrice: number;
  exitPrice: number;
  /** After fees, as a fraction. */
  return: number;
  exitReason: 'take_profit' | 'stop_loss' | 'extreme_greed' | 'end_of_period';
  fearGreedAtEntry: number;
}

export interface BacktestOutcome {
  trades: BacktestTrade[];
  equityCurve: Array<{ date: string; value: number }>;
  finalCapital: number;
  totalReturn: number;
  annualizedReturn: number;
  buyHoldReturn: number;
  winRate: number | null;
  avgWin: number | null;
  avgLoss: number | null;
  profitFactor: number | null;
  maxDrawdown: number;
  sharpeRatio: number | null;
}

/** The caller asked for something that has no data; the message is safe to show. */
export class BacktestInputError extends Error {}

const isoDay = (day: number) => new Date(day).toISOString().slice(0, 10);
const average = (values: number[]) =>
  values.length === 0 ? null : values.reduce((sum, v) => sum + v, 0) / values.length;

/** Replay the rules over `candles` (oldest first). Pure. */
export function replayFearGreed(
  candles: DailyCandle[],
  index: Map<number, number>,
  initialCapital: number,
): BacktestOutcome {
  const { enterBelow, exitAbove, takeProfit, stopLoss } = FEAR_GREED_RULES;
  const trades: BacktestTrade[] = [];
  const equity: number[] = [];
  let cash = initialCapital;
  let position: { units: number; cost: number; price: number; day: number; fearGreed: number } | null = null;

  candles.forEach((candle, i) => {
    const fearGreed = index.get(candle.day);
    if (position) {
      const stop = position.price * (1 - stopLoss);
      const target = position.price * (1 + takeProfit);
      let exit: { price: number; reason: BacktestTrade['exitReason'] } | null = null;
      // A day that opens beyond a level trades at the open, not at the level.
      if (candle.low <= stop) exit = { price: Math.min(candle.open, stop), reason: 'stop_loss' };
      else if (candle.high >= target) exit = { price: Math.max(candle.open, target), reason: 'take_profit' };
      else if (fearGreed !== undefined && fearGreed > exitAbove) exit = { price: candle.close, reason: 'extreme_greed' };
      else if (i === candles.length - 1) exit = { price: candle.close, reason: 'end_of_period' };

      if (exit) {
        cash = position.units * exit.price * (1 - FEE);
        trades.push({
          entryDate: isoDay(position.day),
          exitDate: isoDay(candle.day),
          entryPrice: position.price,
          exitPrice: exit.price,
          return: cash / position.cost - 1,
          exitReason: exit.reason,
          fearGreedAtEntry: position.fearGreed,
        });
        position = null;
      }
    } else if (fearGreed !== undefined && fearGreed < enterBelow && i < candles.length - 1) {
      position = {
        units: (cash * (1 - FEE)) / candle.close,
        cost: cash,
        price: candle.close,
        day: candle.day,
        fearGreed,
      };
    }
    equity.push(position ? position.units * candle.close : cash);
  });

  const returns = equity.slice(1).map((value, i) => value / equity[i] - 1);
  const mean = average(returns) ?? 0;
  const deviation = Math.sqrt(average(returns.map((r) => (r - mean) ** 2)) ?? 0);
  let peak = initialCapital;
  let maxDrawdown = 0;
  for (const value of equity) {
    peak = Math.max(peak, value);
    maxDrawdown = Math.min(maxDrawdown, value / peak - 1);
  }
  const wins = trades.filter((t) => t.return > 0).map((t) => t.return);
  const losses = trades.filter((t) => t.return <= 0).map((t) => t.return);
  const lost = Math.abs(losses.reduce((sum, r) => sum + r, 0));
  const totalReturn = cash / initialCapital - 1;

  return {
    trades,
    equityCurve: candles.map((c, i) => ({ date: isoDay(c.day), value: equity[i] })),
    finalCapital: cash,
    totalReturn,
    annualizedReturn: (1 + totalReturn) ** (365 / candles.length) - 1,
    buyHoldReturn: candles[candles.length - 1].close / candles[0].close - 1,
    winRate: trades.length > 0 ? wins.length / trades.length : null,
    avgWin: average(wins),
    avgLoss: average(losses),
    profitFactor: lost > 0 ? wins.reduce((sum, r) => sum + r, 0) / lost : null,
    maxDrawdown,
    sharpeRatio: deviation > 0 ? (mean / deviation) * Math.sqrt(365) : null,
  };
}

async function fetchIndex(): Promise<Map<number, number>> {
  const response = await resilientFetchResponse('https://api.alternative.me/fng/?limit=0', {
    service: 'alternative-me',
    timeoutMs: 8000,
    retries: 1,
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(`alternative.me HTTP ${response.status}`);
  const { data = [] } = (await response.json()) as { data?: Array<{ value: string; timestamp: string }> };
  if (data.length === 0) throw new Error('alternative.me returned no history');
  return new Map(
    data.map((d) => [Math.floor((Number(d.timestamp) * 1000) / DAY_MS) * DAY_MS, Number(d.value)]),
  );
}

async function fetchCandles(asset: string, start: number, end: number): Promise<DailyCandle[]> {
  const candles: DailyCandle[] = [];
  for (let from = start; from <= end; ) {
    const url = `https://data-api.binance.vision/api/v3/klines?symbol=${asset}USDT&interval=1d&limit=1000&startTime=${from}&endTime=${end}`;
    const response = await resilientFetchResponse(url, {
      service: 'binance-vision',
      timeoutMs: 8000,
      retries: 1,
      cache: 'no-store',
    });
    if (response.status === 400) throw new BacktestInputError(`No price history for ${asset}`);
    if (!response.ok) throw new Error(`Binance HTTP ${response.status}`);
    const rows = (await response.json()) as Array<[number, string, string, string, string]>;
    if (rows.length === 0) break;
    for (const [day, open, high, low, close] of rows) {
      candles.push({ day, open: Number(open), high: Number(high), low: Number(low), close: Number(close) });
    }
    from = rows[rows.length - 1][0] + DAY_MS;
  }
  return candles;
}

/** Run the backtest on real history. `start` and `end` are epoch ms. */
export async function runFearGreedBacktest(asset: string, start: number, end: number, initialCapital: number) {
  if (!/^[A-Z0-9]{2,10}$/.test(asset)) throw new BacktestInputError('Invalid asset');
  const firstDay = Math.max(Math.floor(start / DAY_MS) * DAY_MS, FIRST_INDEX_DAY);
  const lastDay = Math.min(Math.floor(end / DAY_MS), Math.floor(Date.now() / DAY_MS) - 1) * DAY_MS; // closed days only
  if (firstDay >= lastDay) {
    throw new BacktestInputError('start must be before end, and the range must reach past 2018-02-01');
  }
  const [index, candles] = await Promise.all([fetchIndex(), fetchCandles(asset, firstDay, lastDay)]);
  if (candles.length < 2) throw new BacktestInputError(`No price history for ${asset} in this period`);
  return {
    start: isoDay(candles[0].day),
    end: isoDay(candles[candles.length - 1].day),
    ...replayFearGreed(candles, index, initialCapital),
  };
}
