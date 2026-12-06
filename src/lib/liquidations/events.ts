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
 * Liquidation events: the shape every exchange source is normalised to, plus the
 * per-symbol aggregation built from those events.
 *
 * @module liquidations/events
 */

/** One forced liquidation as reported by an exchange. */
export interface LiquidationEvent {
  /** Stable per-source identifier, usable as a React key and for de-duplication. */
  id: string;
  /** Exchange that executed the liquidation. */
  exchange: string;
  /** Base asset, without the quote currency (`BTC`, not `BTCUSDT`). */
  symbol: string;
  /** Side of the position that was liquidated. */
  side: 'long' | 'short';
  /** Notional value in USD. */
  amount: number;
  /** Fill price (bankruptcy price where the exchange reports that instead). */
  price: number;
  /** Exchange timestamp, in milliseconds since the epoch. */
  timestamp: number;
}

/** Liquidated notional per base asset. */
export interface SymbolLiquidations {
  symbol: string;
  longLiquidationUsd: number;
  shortLiquidationUsd: number;
  totalLiquidationUsd: number;
}

/** Oldest and newest event timestamps (ms) behind a set of totals. */
export interface LiquidationWindow {
  from: number;
  to: number;
}

/**
 * Short label for the span a set of totals covers: `45m`, `6h`, capped at `24h`.
 * Returns null when there is no window to describe.
 */
export function describeWindow(window: LiquidationWindow | null | undefined): string | null {
  if (!window || !(window.to >= window.from)) return null;
  const minutes = Math.max(1, Math.ceil((window.to - window.from) / 60_000));
  if (minutes < 60) return `${minutes}m`;
  return `${Math.min(24, Math.round(minutes / 60))}h`;
}

/** Sum events per base asset, largest total first. */
export function summarizeBySymbol(events: LiquidationEvent[]): SymbolLiquidations[] {
  const bySymbol = new Map<string, SymbolLiquidations>();

  for (const event of events) {
    let row = bySymbol.get(event.symbol);
    if (!row) {
      row = {
        symbol: event.symbol,
        longLiquidationUsd: 0,
        shortLiquidationUsd: 0,
        totalLiquidationUsd: 0,
      };
      bySymbol.set(event.symbol, row);
    }
    if (event.side === 'long') row.longLiquidationUsd += event.amount;
    else row.shortLiquidationUsd += event.amount;
    row.totalLiquidationUsd += event.amount;
  }

  return [...bySymbol.values()].sort((a, b) => b.totalLiquidationUsd - a.totalLiquidationUsd);
}
