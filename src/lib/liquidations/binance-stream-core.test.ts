// @vitest-environment node
/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * The transport-agnostic collector driven by the WHATWG `WebSocket` client (Node's
 * global, the same API the Cloudflare Durable Object uses) against a local server.
 * `./binance-stream.test.ts` covers parsing and the Node `ws` wrapper.
 */

import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocketServer, type WebSocket as ServerSocket } from 'ws';

import { BinanceLiquidationStream, type OpenStreamSocket } from './binance-stream-core';
import type { LiquidationEvent } from './events';

const openWhatwgSocket: OpenStreamSocket = (url) => new WebSocket(url);

function forceOrder(symbol: string, ageMs: number) {
  return {
    e: 'forceOrder',
    E: Date.now(),
    o: { s: symbol, S: 'SELL', o: 'LIMIT', f: 'IOC', q: '10', p: '2', ap: '2', X: 'FILLED', l: '10', z: '10', T: Date.now() - ageMs },
  };
}

function storedEvent(symbol: string, ageMs: number): LiquidationEvent {
  const timestamp = Date.now() - ageMs;
  return { id: `binance-${symbol}USDT-${timestamp}`, exchange: 'Binance', symbol, side: 'long', amount: 20, price: 2, timestamp };
}

describe('BinanceLiquidationStream core', () => {
  let server: WebSocketServer | null = null;
  let stream: BinanceLiquidationStream | null = null;

  async function listen(onConnection: (socket: ServerSocket, connectionNumber: number) => void) {
    let connections = 0;
    const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    wss.on('connection', (socket) => onConnection(socket, ++connections));
    await new Promise<void>((resolve) => wss.once('listening', () => resolve()));
    server = wss;
    return `ws://127.0.0.1:${(wss.address() as AddressInfo).port}`;
  }

  afterEach(async () => {
    stream?.stop();
    stream = null;
    vi.restoreAllMocks();
    const wss = server;
    server = null;
    if (wss) await new Promise<void>((resolve) => wss.close(() => resolve()));
  });

  it('collects text and binary frames through a WHATWG client', async () => {
    const url = await listen((socket) => {
      socket.send(JSON.stringify(forceOrder('AAAUSDT', 2000)));
      socket.send(Buffer.from(JSON.stringify(forceOrder('BBBUSDT', 1000))), { binary: true });
    });

    stream = new BinanceLiquidationStream({ url, openSocket: openWhatwgSocket });
    stream.start();

    await vi.waitFor(() => expect(stream?.getEvents().map((event) => event.symbol)).toEqual(['BBB', 'AAA']));
    expect(stream.getStatus().connected).toBe(true);
  });

  it('reports each new event once to onEvent, but not repeats or restored events', async () => {
    const seen: string[] = [];
    const frame = forceOrder('CCCUSDT', 1000);
    const url = await listen((socket) => {
      socket.send(JSON.stringify(frame));
      socket.send(JSON.stringify(frame));
      socket.send(JSON.stringify(forceOrder('DDDUSDT', 500)));
    });

    stream = new BinanceLiquidationStream({ url, openSocket: openWhatwgSocket, onEvent: (event) => seen.push(event.symbol) });
    stream.restore([storedEvent('OLD', 60_000)]);
    stream.start();

    await vi.waitFor(() => expect(stream?.getStatus().buffered).toBe(3));
    expect(seen).toEqual(['CCC', 'DDD']);
  });

  it('restores stored events without repeats or expired ones', () => {
    const kept = storedEvent('KEPT', 10_000);
    stream = new BinanceLiquidationStream({ url: 'ws://127.0.0.1:9', openSocket: openWhatwgSocket, retentionMs: 60_000 });
    stream.restore([kept, kept, storedEvent('EXPIRED', 120_000)]);

    expect(stream.getEvents()).toEqual([kept]);
    expect(stream.getStatus()).toMatchObject({ connected: false, buffered: 1 });
  });

  it('reconnects with a fresh WHATWG socket after the server drops the first one', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const url = await listen((socket, connectionNumber) => {
      if (connectionNumber === 1) {
        socket.send(JSON.stringify(forceOrder('EEEUSDT', 2000)));
        socket.terminate();
      } else {
        socket.send(JSON.stringify(forceOrder('FFFUSDT', 1000)));
      }
    });

    stream = new BinanceLiquidationStream({ url, openSocket: openWhatwgSocket });
    stream.start();

    await vi.waitFor(() => expect(stream?.getStatus().buffered).toBe(2), { timeout: 5000 });
    expect(stream.getStatus().connected).toBe(true);
  });

  it('retries when the client cannot even construct a socket', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const url = await listen((socket) => socket.send(JSON.stringify(forceOrder('GGGUSDT', 1000))));
    let attempts = 0;
    const flaky: OpenStreamSocket = (target) => {
      attempts++;
      if (attempts === 1) throw new SyntaxError('Invalid URL');
      return new WebSocket(target);
    };

    stream = new BinanceLiquidationStream({ url, openSocket: flaky });
    stream.start();

    await vi.waitFor(() => expect(stream?.getStatus().buffered).toBe(1), { timeout: 5000 });
    expect(attempts).toBe(2);
    expect(error).toHaveBeenCalledWith('[liquidations] Binance stream could not open:', 'Invalid URL');
  });

  it('ignores events from a socket it has already stopped', async () => {
    let serverSide: ServerSocket | null = null;
    const url = await listen((socket) => {
      serverSide = socket;
    });

    stream = new BinanceLiquidationStream({ url, openSocket: openWhatwgSocket });
    stream.start();
    await vi.waitFor(() => expect(stream?.getStatus().connected).toBe(true));
    stream.stop();
    (serverSide as ServerSocket | null)?.send(JSON.stringify(forceOrder('HHHUSDT', 1000)));
    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(stream.getEvents()).toEqual([]);
    expect(stream.getStatus().connected).toBe(false);
  });
});
