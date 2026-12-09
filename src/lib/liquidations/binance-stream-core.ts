/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * Binance USD-M futures liquidations, collected from the `!forceOrder@arr` stream.
 *
 * Binance has no REST endpoint for market-wide liquidations: `GET /fapi/v1/allForceOrders`
 * stopped accepting requests, and since the 2026 WebSocket re-route the stream is only
 * delivered on the `/market` path (the legacy `/ws/!forceOrder@arr` URL still connects but
 * stays silent). The stream pushes, per symbol, the largest liquidation of each second.
 *
 * This module is the transport-agnostic collector: it takes the WebSocket client as an
 * argument, so the same parsing, buffering and reconnect logic runs in the Node process
 * (`./binance-stream`, with `ws`) and in the Cloudflare Durable Object that holds the
 * socket on Workers (`cloudflare/liquidation-stream.ts`, with the runtime's WebSocket).
 *
 * Docs: https://developers.binance.com/docs/derivatives/usds-margined-futures/websocket-market-streams/All-Market-Liquidation-Order-Streams
 *
 * @module liquidations/binance-stream-core
 */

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

/** Text of a frame: a string from WHATWG clients, a Buffer or ArrayBuffer for binary frames. */
function decodeFrame(data: unknown): string {
  if (typeof data === 'string') return data;
  if (data instanceof ArrayBuffer) return new TextDecoder().decode(data);
  if (ArrayBuffer.isView(data)) return new TextDecoder().decode(data);
  return String(data);
}

/** Close `socket` without waiting for the closing handshake where the client allows it. */
function dropSocket(socket: StreamSocket): void {
  try {
    if (socket.terminate) socket.terminate();
    else socket.close();
  } catch {
    // Already closed or never opened: nothing left to release.
  }
}

/**
 * The subset of the WHATWG WebSocket client the collector uses. Node's `ws`, the
 * Node 22+ global `WebSocket` and the Cloudflare Workers `WebSocket` all provide it.
 */
export interface StreamSocket {
  addEventListener(type: 'open' | 'close' | 'error', listener: (event: unknown) => void): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  close(code?: number, reason?: string): void;
  /** Set to `'arraybuffer'` so binary frames arrive in a form every client can decode. */
  binaryType?: string;
  /** Drop the connection without a closing handshake, where the client supports it (`ws`). */
  terminate?(): void;
}

/** Open a client socket to `url`. */
export type OpenStreamSocket = (url: string) => StreamSocket;

export interface BinanceLiquidationStreamOptions {
  /** Opens the socket. Required: the Node and Workers entry points each pass their client. */
  openSocket: OpenStreamSocket;
  /** Stream URL. Defaults to `BINANCE_FUTURES_WS_URL`, then the public `/market` route. */
  url?: string;
  /** Maximum events held in memory (default 2000). */
  maxEvents?: number;
  /** Events older than this are dropped (default 24 hours). */
  retentionMs?: number;
  /** Called once for every new event, after it is buffered (persistence hook). */
  onEvent?: (event: LiquidationEvent) => void;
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
  private readonly openSocket: OpenStreamSocket;
  private readonly onEvent?: (event: LiquidationEvent) => void;
  /** Newest first. */
  private events: LiquidationEvent[] = [];
  private socket: StreamSocket | null = null;
  private running = false;
  private connectedAt: number | null = null;
  private lastEventAt: number | null = null;
  private lastMessageAt = 0;
  private reconnectDelayMs = RECONNECT_MIN_MS;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private silenceTimer: ReturnType<typeof setInterval> | null = null;

  constructor(options: BinanceLiquidationStreamOptions) {
    this.openSocket = options.openSocket;
    this.onEvent = options.onEvent;
    this.url = options.url || process.env.BINANCE_FUTURES_WS_URL || BINANCE_LIQUIDATION_STREAM_URL;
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
    // Its listeners stay attached but ignore a socket that is no longer current,
    // including the last error one that never finished connecting emits on teardown.
    if (socket) dropSocket(socket);
  }

  /**
   * Seed the buffer with events kept from an earlier run (a restarted Durable
   * Object reloads them from storage). Repeats and expired events are skipped.
   */
  restore(events: readonly LiquidationEvent[]): void {
    for (const event of events) this.insert(event);
    this.prune();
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
    let socket: StreamSocket;
    try {
      socket = this.openSocket(this.url);
    } catch (error) {
      console.error('[liquidations] Binance stream could not open:', (error as Error).message);
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;
    if ('binaryType' in socket) socket.binaryType = 'arraybuffer';

    socket.addEventListener('open', () => {
      if (this.socket !== socket) return;
      this.connectedAt = Date.now();
      this.lastMessageAt = Date.now();
      this.reconnectDelayMs = RECONNECT_MIN_MS;
    });

    socket.addEventListener('message', (event) => {
      if (this.socket !== socket) return;
      this.lastMessageAt = Date.now();
      let parsed: unknown;
      try {
        parsed = JSON.parse(decodeFrame(event.data));
      } catch {
        return;
      }
      for (const item of Array.isArray(parsed) ? parsed : [parsed]) {
        const liquidation = parseForceOrder(item);
        if (liquidation) this.record(liquidation);
      }
    });

    // `error` is always followed by `close`, which is where reconnection is scheduled.
    socket.addEventListener('error', (event) => {
      if (this.socket !== socket) return;
      const message = (event as { message?: string; error?: Error }).message ?? (event as { error?: Error }).error?.message;
      console.error('[liquidations] Binance stream error:', message ?? 'connection failed');
    });

    socket.addEventListener('close', () => {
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
    const socket = this.socket;
    this.socket = null;
    this.connectedAt = null;
    dropSocket(socket);
    this.scheduleReconnect();
  }

  private record(event: LiquidationEvent): void {
    if (!this.insert(event)) return;
    this.lastEventAt = Date.now();
    this.onEvent?.(event);
  }

  /** Buffer `event` unless it is a repeat; true when it was added. */
  private insert(event: LiquidationEvent): boolean {
    if (this.events.some((existing) => existing.id === event.id)) return false;
    this.events.unshift(event);
    this.events.sort((a, b) => b.timestamp - a.timestamp);
    if (this.events.length > this.maxEvents) this.events.length = this.maxEvents;
    return true;
  }

  private prune(): void {
    const cutoff = Date.now() - this.retentionMs;
    while (this.events.length > 0 && this.events[this.events.length - 1].timestamp < cutoff) {
      this.events.pop();
    }
  }
}
