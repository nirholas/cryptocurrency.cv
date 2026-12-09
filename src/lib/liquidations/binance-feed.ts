/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * Where request handlers read Binance liquidations from.
 *
 * On Node.js hosts (Vercel, Docker, Cloud Run, Railway) the collector runs in the
 * server process itself. The Cloudflare build swaps this module for
 * `./binance-feed.workers`, which reads the same data from the Durable Object
 * that holds the socket there; both expose this exact interface.
 *
 * @module liquidations/binance-feed
 */

import type { BinanceLiquidationStreamStatus } from './binance-stream-core';
import { getBinanceLiquidationStream } from './binance-stream';
import type { LiquidationEvent } from './events';

export interface BinanceLiquidationFeed {
  /** Buffered events, newest first. */
  events: LiquidationEvent[];
  status: BinanceLiquidationStreamStatus;
}

/** The collector's buffered events and connection status, starting it on first use. */
export async function readBinanceLiquidations(): Promise<BinanceLiquidationFeed> {
  const stream = getBinanceLiquidationStream();
  return { events: stream.getEvents(), status: stream.getStatus() };
}

/** Resolve true once the collector's socket is open, or false after `timeoutMs`. */
export async function waitForBinanceConnection(timeoutMs: number): Promise<boolean> {
  const stream = getBinanceLiquidationStream();
  const deadline = Date.now() + timeoutMs;
  while (!stream.getStatus().connected && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return stream.getStatus().connected;
}
