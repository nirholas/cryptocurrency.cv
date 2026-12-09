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
 * The Binance liquidation collector for Node.js hosts.
 *
 * Keeps one `!forceOrder@arr` socket (through `ws`) open for the lifetime of the Node
 * process and holds the most recent events in memory, so request handlers can read them
 * synchronously. It needs a long-lived Node runtime: on a freshly started instance the
 * buffer starts empty and fills as liquidations happen. On Cloudflare Workers the socket
 * lives in a Durable Object instead (see `./binance-feed.workers`).
 *
 * @module liquidations/binance-stream
 */

import WebSocket from 'ws';

import {
  BinanceLiquidationStream as CoreLiquidationStream,
  type BinanceLiquidationStreamOptions as CoreOptions,
  type OpenStreamSocket,
} from './binance-stream-core';

export {
  BINANCE_LIQUIDATION_STREAM_URL,
  parseForceOrder,
  type BinanceLiquidationStreamStatus,
  type OpenStreamSocket,
  type StreamSocket,
} from './binance-stream-core';

export type BinanceLiquidationStreamOptions = Partial<CoreOptions>;

/** Node's `ws` client: it supports `terminate()` for sockets stuck mid-handshake. */
export const openWsSocket: OpenStreamSocket = (url) => new WebSocket(url);

/** The collector with Node's `ws` client unless another one is passed. */
export class BinanceLiquidationStream extends CoreLiquidationStream {
  constructor(options: BinanceLiquidationStreamOptions = {}) {
    super({ ...options, openSocket: options.openSocket ?? openWsSocket });
  }
}

// One collector per process, kept on globalThis so dev-server module reloads reuse the socket.
const GLOBAL_KEY = Symbol.for('free-crypto-news.binance-liquidation-stream');
type GlobalWithStream = typeof globalThis & { [GLOBAL_KEY]?: BinanceLiquidationStream };

/** The process-wide collector, started on first use. */
export function getBinanceLiquidationStream(): BinanceLiquidationStream {
  const store = globalThis as GlobalWithStream;
  let stream = store[GLOBAL_KEY];
  if (!stream) {
    stream = new BinanceLiquidationStream();
    store[GLOBAL_KEY] = stream;
  }
  stream.start();
  return stream;
}

/** Stop and discard the process-wide collector (graceful shutdown, test teardown). */
export function stopBinanceLiquidationStream(): void {
  const store = globalThis as GlobalWithStream;
  store[GLOBAL_KEY]?.stop();
  delete store[GLOBAL_KEY];
}
