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
 * Binance Futures Liquidations Adapter
 *
 * Aggregates forced liquidations per symbol from the `!forceOrder@arr` WebSocket stream
 * (`wss://fstream.binance.com/market/ws/!forceOrder@arr`, no API key). Binance retired
 * the REST endpoint `GET /fapi/v1/allForceOrders`, so the stream is the only public source.
 *
 * The events come from the in-process collector in `@/lib/liquidations/binance-stream`.
 * The `*24h` fields cover what that collector has seen: at most the last 24 hours, and
 * less on a process that started more recently.
 *
 * @module providers/adapters/derivatives/binance-liquidations
 */

import { getBinanceLiquidationStream } from '@/lib/liquidations/binance-stream';

import type { DataProvider, FetchParams, RateLimitConfig } from '../../types';
import type { LiquidationSummary } from './types';

// Reads are served from memory; this only bounds how often the chain asks.
const RATE_LIMIT: RateLimitConfig = {
  maxRequests: 300,
  windowMs: 60_000,
};

const QUOTE_ASSETS = /(USDT|USDC|FDUSD|BUSD|USD)$/;
const HEALTH_CHECK_WAIT_MS = 5000;

export const binanceLiquidationsAdapter: DataProvider<LiquidationSummary[]> = {
  name: 'binance-liquidations',
  description: 'Binance Futures: forced liquidations from the !forceOrder@arr stream',
  priority: 1,
  weight: 0.45,
  rateLimit: RATE_LIMIT,
  capabilities: ['liquidations'],

  async fetch(params: FetchParams): Promise<LiquidationSummary[]> {
    const wanted = new Set(
      (params.symbols ?? ['BTCUSDT', 'ETHUSDT', 'SOLUSDT']).map((symbol) =>
        symbol.toUpperCase().replace(QUOTE_ASSETS, ''),
      ),
    );
    const events = getBinanceLiquidationStream().getEvents();

    if (events.length === 0) {
      throw new Error('Binance liquidation stream has not delivered any events yet');
    }

    const now = new Date().toISOString();
    const bySymbol = new Map<string, LiquidationSummary>();

    for (const event of events) {
      if (!wanted.has(event.symbol)) continue;

      let summary = bySymbol.get(event.symbol);
      if (!summary) {
        summary = {
          symbol: event.symbol,
          longLiquidationsUsd24h: 0,
          shortLiquidationsUsd24h: 0,
          count24h: 0,
          largestSingleUsd: 0,
          timestamp: now,
        };
        bySymbol.set(event.symbol, summary);
      }

      if (event.side === 'long') summary.longLiquidationsUsd24h += event.amount;
      else summary.shortLiquidationsUsd24h += event.amount;
      summary.count24h += 1;
      if (event.amount > summary.largestSingleUsd) summary.largestSingleUsd = event.amount;
    }

    return [...bySymbol.values()].sort(
      (a, b) =>
        b.longLiquidationsUsd24h +
        b.shortLiquidationsUsd24h -
        (a.longLiquidationsUsd24h + a.shortLiquidationsUsd24h),
    );
  },

  async healthCheck(): Promise<boolean> {
    const stream = getBinanceLiquidationStream();
    const deadline = Date.now() + HEALTH_CHECK_WAIT_MS;
    while (!stream.getStatus().connected && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return stream.getStatus().connected;
  },

  validate(data: LiquidationSummary[]): boolean {
    if (!Array.isArray(data) || data.length === 0) return false;
    return data.every(
      (item) =>
        typeof item.symbol === 'string' &&
        typeof item.longLiquidationsUsd24h === 'number' &&
        typeof item.shortLiquidationsUsd24h === 'number',
    );
  },
};

// Re-export Liquidation type for consumers wanting individual events
export type { Liquidation } from './types';
