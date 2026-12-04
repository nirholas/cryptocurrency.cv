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
 * Binance USD-M futures liquidations, collected from the `!forceOrder@arr` stream.
 *
 * Binance has no REST endpoint for market-wide liquidations: `GET /fapi/v1/allForceOrders`
 * stopped accepting requests, and since the 2026 WebSocket re-route the stream is only
 * delivered on the `/market` path (the legacy `/ws/!forceOrder@arr` URL still connects but
 * stays silent). The stream pushes, per symbol, the largest liquidation of each second.
 *
 * This module keeps one socket open for the lifetime of the Node process and holds the
 * most recent events in memory, so request handlers can read them synchronously. It needs
 * a long-lived Node runtime: on a freshly started (or serverless) instance the buffer
 * starts empty and fills as liquidations happen.
 *
 * Docs: https://developers.binance.com/docs/derivatives/usds-margined-futures/websocket-market-streams/All-Market-Liquidation-Order-Streams
 *
 * @module liquidations/binance-stream
 */

import WebSocket from 'ws';

import type { LiquidationEvent } from './events';

export const BINANCE_LIQUIDATION_STREAM_URL =
  'wss://fstream.binance.com/market/ws/!forceOrder@arr';

/**
 * Linear (stablecoin-margined) contracts: `BTCUSDT`, or dated like `BTCUSDT_270326`.
 * The stream also carries coin-margined contracts (`BTCUSD_PERP`), which do not match.
 */
const LINEAR_CONTRACT = /^(.+?)(USDT|USDC|FDUSD|BUSD)(_\d+)?$/;
const RECONNECT_MIN_MS = 1_000;
const RECONNECT_MAX_MS = 60_000;
/** The market-wide stream is never quiet this long; a silent socket is a dead route. */
const SILENCE_LIMIT_MS = 5 * 60_000;

/** Convert one `forceOrder` stream payload to a liquidation event, or null if it is not one. */
export function parseForceOrder(message: unknown): LiquidationEvent | null {
  if (!message || typeof message !== 'object') return null;
  const envelope = message as { e?: unknown; o?: unknown; data?: unknown };
  // Combined streams (`/stream?streams=`) wrap the event as { stream, data }.
  if (envelope.e === undefined && envelope.data) return parseForceOrder(envelope.data);
  if (envelope.e !== 'forceOrder' || !envelope.o || typeof envelope.o !== 'object') return null;

  const order = envelope.o as Record<string, unknown>;
  const pair = typeof order.s === 'string' ? order.s : '';
  const timestamp = Number(order.T);
  // `ap` and `z` are the average fill price and filled quantity; `p` and `q` are the
  // order's limit price and original quantity, used only when the fill fields are zero.
  const price = Number(order.ap) || Number(order.p);
  const quantity = Number(order.z) || Number(order.q);
  if (!pair || !Number.isFinite(timestamp) || !(price > 0) || !(quantity > 0)) return null;
  if (order.S !== 'SELL' && order.S !== 'BUY') return null;
  // Coin-margined quantities count fixed-USD contracts, so price x quantity is not their
  // notional. They are left out instead of being reported at an inflated value.
  const base = LINEAR_CONTRACT.exec(pair)?.[1];
  if (!base) return null;

  return {
    id: `binance-${pair}-${timestamp}`,
    exchange: 'Binance',
    symbol: base,
    // A forced SELL closes a long position; a forced BUY closes a short.
    side: order.S === 'SELL' ? 'long' : 'short',
    amount: price * quantity,
    price,
    timestamp,
  };
}

export interface BinanceLiquidationStreamOptions {
  /** Stream URL. Defaults to `BINANCE_FUTURES_WS_URL`, then the public `/market` route. */
  url?: string;
  /** Maximum events held in memory (default 2000). */
  maxEvents?: number;
  /** Events older than this are dropped (default 24 hours). */
  retentionMs?: number;
}

export interface BinanceLiquidationStreamStatus {
  connected: boolean;
  /** When the current socket opened (ms since the epoch), or null while disconnected. */
  connectedAt: number | null;
  /** When the last liquidation arrived (ms since the epoch), or null if none has yet. */
  lastEventAt: number | null;
  /** Number of events currently held. */
  buffered: number;
}

export class BinanceLiquidationStream {
  private readonly url: string;
  private readonly maxEvents: number;
  private readonly retentionMs: number;
  /** Newest first. */
  private events: LiquidationEvent[] = [];
  private socket: WebSocket | null = null;
  private running = false;
  private connectedAt: number | null = null;
  private lastEventAt: number | null = null;
  private lastMessageAt = 0;
  private reconnectDelayMs = RECONNECT_MIN_MS;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private silenceTimer: ReturnType<typeof setInterval> | null = null;

  constructor(options: BinanceLiquidationStreamOptions = {}) {
    this.url = options.url ?? process.env.BINANCE_FUTURES_WS_URL ?? BINANCE_LIQUIDATION_STREAM_URL;
    this.maxEvents = options.maxEvents ?? 2000;
    this.retentionMs = options.retentionMs ?? 24 * 60 * 60_000;
  }

  /** Open the socket. Safe to call repeatedly; only the first call connects. */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.connect();
    this.silenceTimer = setInterval(() => this.dropSilentSocket(), 60_000);
    this.silenceTimer.unref?.();
  }

  /** Close the socket and stop reconnecting. Buffered events are kept. */
  stop(): void {
    this.running = false;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.silenceTimer) clearInterval(this.silenceTimer);
    this.reconnectTimer = null;
    this.silenceTimer = null;
    const socket = this.socket;
    this.socket = null;
    this.connectedAt = null;
    if (socket) {
      socket.removeAllListeners();
      // A socket that never finished connecting emits one last error when torn down.
      socket.on('error', () => undefined);
      socket.terminate();
    }
  }

  /** Buffered events within the retention window, newest first. */
  getEvents(): LiquidationEvent[] {
    this.prune();
    return [...this.events];
  }

  getStatus(): BinanceLiquidationStreamStatus {
    return {
      connected: this.connectedAt !== null,
      connectedAt: this.connectedAt,
      lastEventAt: this.lastEventAt,
      buffered: this.events.length,
    };
  }

  private connect(): void {
    const socket = new WebSocket(this.url);
    this.socket = socket;

    socket.on('open', () => {
      this.connectedAt = Date.now();
      this.lastMessageAt = Date.now();
      this.reconnectDelayMs = RECONNECT_MIN_MS;
    });

    socket.on('message', (data) => {
      this.lastMessageAt = Date.now();
      let parsed: unknown;
      try {
        parsed = JSON.parse(data.toString());
      } catch {
        return;
      }
      for (const item of Array.isArray(parsed) ? parsed : [parsed]) {
        const event = parseForceOrder(item);
        if (event) this.record(event);
      }
    });

    // `error` is always followed by `close`, which is where reconnection is scheduled.
    socket.on('error', (error) => {
      console.error('[liquidations] Binance stream error:', error.message);
    });

    socket.on('close', () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.connectedAt = null;
      this.scheduleReconnect();
    });
  }

  private scheduleReconnect(): void {
    if (!this.running || this.reconnectTimer) return;
    const delay = this.reconnectDelayMs;
    this.reconnectDelayMs = Math.min(this.reconnectDelayMs * 2, RECONNECT_MAX_MS);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.running) this.connect();
    }, delay);
    this.reconnectTimer.unref?.();
  }

  private dropSilentSocket(): void {
    if (this.connectedAt === null || !this.socket) return;
    if (Date.now() - this.lastMessageAt < SILENCE_LIMIT_MS) return;
    console.error('[liquidations] Binance stream silent for 5 minutes, reconnecting');
    this.socket.terminate();
  }

  private record(event: LiquidationEvent): void {
    if (this.events.some((existing) => existing.id === event.id)) return;
    this.lastEventAt = Date.now();
    this.events.unshift(event);
    this.events.sort((a, b) => b.timestamp - a.timestamp);
    if (this.events.length > this.maxEvents) this.events.length = this.maxEvents;
  }

  private prune(): void {
    const cutoff = Date.now() - this.retentionMs;
    while (this.events.length > 0 && this.events[this.events.length - 1].timestamp < cutoff) {
      this.events.pop();
    }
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
