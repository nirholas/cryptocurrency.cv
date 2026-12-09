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
 * One merged view of recent liquidations across the keyless exchange sources:
 * the Binance `!forceOrder@arr` stream and the OKX liquidation-orders REST endpoint.
 *
 * Every number is summed from real exchange events. Coverage differs per source (Binance
 * since this process connected, OKX the latest 100 fills per instrument family), so the
 * snapshot reports the time span its totals cover instead of claiming a fixed 24h window.
 *
 * @module liquidations/snapshot
 */

import { readBinanceLiquidations } from './binance-feed';
import {
  summarizeBySymbol,
  type LiquidationEvent,
  type LiquidationWindow,
  type SymbolLiquidations,
} from './events';
import { fetchOkxLiquidations } from './okx';

/** Liquidations smaller than this are left out of the feed and the totals. */
export const MIN_LIQUIDATION_USD = 1000;
const MAX_AGE_MS = 24 * 60 * 60_000;

export interface LiquidationSnapshot {
  /** Events from the last 24 hours, newest first. */
  events: LiquidationEvent[];
  bySymbol: SymbolLiquidations[];
  totals: { totalLongs: number; totalShorts: number; totalUsd: number };
  /** Exchanges that contributed at least one event. */
  sources: string[];
  /** Oldest and newest event timestamps (ms) behind the totals, or null with no events. */
  window: LiquidationWindow | null;
}

export async function getLiquidationSnapshot(): Promise<LiquidationSnapshot> {
  let binance: LiquidationEvent[] = [];
  try {
    binance = (await readBinanceLiquidations()).events;
  } catch (error) {
    console.error('[liquidations] Binance feed read failed:', error);
  }

  let okx: LiquidationEvent[] = [];
  try {
    okx = await fetchOkxLiquidations();
  } catch (error) {
    console.error('[liquidations] OKX fetch failed:', error);
  }

  const cutoff = Date.now() - MAX_AGE_MS;
  const events = [...binance, ...okx]
    .filter((event) => event.amount >= MIN_LIQUIDATION_USD && event.timestamp >= cutoff)
    .sort((a, b) => b.timestamp - a.timestamp);

  const bySymbol = summarizeBySymbol(events);
  const totals = bySymbol.reduce(
    (acc, row) => {
      acc.totalLongs += row.longLiquidationUsd;
      acc.totalShorts += row.shortLiquidationUsd;
      acc.totalUsd += row.totalLiquidationUsd;
      return acc;
    },
    { totalLongs: 0, totalShorts: 0, totalUsd: 0 },
  );

  return {
    events,
    bySymbol,
    totals,
    sources: ['Binance', 'OKX'].filter((name) => events.some((event) => event.exchange === name)),
    window:
      events.length > 0
        ? { from: events[events.length - 1].timestamp, to: events[0].timestamp }
        : null,
  };
}
