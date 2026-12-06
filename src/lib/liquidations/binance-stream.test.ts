/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocketServer, type WebSocket as ServerSocket } from 'ws';

import { BinanceLiquidationStream, parseForceOrder } from './binance-stream';

// Frames captured from wss://fstream.binance.com/market/ws/!forceOrder@arr on 4 Dec 2026.
const SHORT_LIQUIDATED = {
  e: 'forceOrder',
  E: 1796378531091,
  o: {
    s: 'BULLAUSDT',
    S: 'BUY',
    o: 'LIMIT',
    f: 'IOC',
    q: '34796',
    p: '0.0962200',
    ap: '0.0921605',
    X: 'FILLED',
    l: '3148',
    z: '34796',
    T: 1796378530267,
    ps: 'BULLAUSDT',
    st: 1,
  },
};
const LONG_LIQUIDATED = {
  e: 'forceOrder',
  E: 1796378531600,
  o: {
    s: 'EVAAUSDT',
    S: 'SELL',
    o: 'LIMIT',
    f: 'IOC',
    q: '461.6',
    p: '3.088800',
    ap: '3.278593',
    X: 'FILLED',
    l: '23.0',
    z: '461.6',
    T: 1796378530591,
    ps: 'EVAAUSDT',
    st: 1,
  },
};

describe('parseForceOrder', () => {
  it('prices a liquidation at its average fill price and filled quantity', () => {
    expect(parseForceOrder(SHORT_LIQUIDATED)).toEqual({
      id: 'binance-BULLAUSDT-1796378530267',
      exchange: 'Binance',
      symbol: 'BULLA',
      side: 'short',
      amount: 0.0921605 * 34796,
      price: 0.0921605,
      timestamp: 1796378530267,
    });
  });

  it('reads a forced SELL as a liquidated long', () => {
    expect(parseForceOrder(LONG_LIQUIDATED)).toMatchObject({ symbol: 'EVAA', side: 'long' });
  });

  it('falls back to the order price and quantity while nothing has filled', () => {
    const unfilled = { ...LONG_LIQUIDATED, o: { ...LONG_LIQUIDATED.o, ap: '0', z: '0' } };
    expect(parseForceOrder(unfilled)).toMatchObject({ price: 3.0888, amount: 3.0888 * 461.6 });
  });

  it('unwraps the combined-stream envelope', () => {
    expect(parseForceOrder({ stream: '!forceOrder@arr', data: LONG_LIQUIDATED })).toMatchObject({
      id: 'binance-EVAAUSDT-1796378530591',
    });
  });

  it('skips coin-margined contracts, whose quantity is a contract count and not coins', () => {
    // Seen live on the same stream: 8 BTCUSD_PERP contracts ($100 each) at 51759.1.
    // Pricing that as price x quantity would report $414,072 for an $800 liquidation.
    const inverse = {
      ...SHORT_LIQUIDATED,
      o: { ...SHORT_LIQUIDATED.o, s: 'BTCUSD_PERP', ps: 'BTCUSD', q: '8', z: '8', ap: '51759.1' },
    };
    expect(parseForceOrder(inverse)).toBeNull();
  });

  it('files a dated delivery contract under its base asset', () => {
    const quarterly = { ...LONG_LIQUIDATED, o: { ...LONG_LIQUIDATED.o, s: 'BTCUSDT_270326' } };
    expect(parseForceOrder(quarterly)).toMatchObject({
      id: 'binance-BTCUSDT_270326-1796378530591',
      symbol: 'BTC',
    });
  });

  it('keeps contracts whose base asset is not ASCII', () => {
    // Binance lists a few of these; this one was liquidated on the live stream.
    const named = { ...LONG_LIQUIDATED, o: { ...LONG_LIQUIDATED.o, s: '龙虾USDT' } };
    expect(parseForceOrder(named)).toMatchObject({ symbol: '龙虾' });
  });

  it('ignores anything that is not a usable forceOrder event', () => {
    expect(parseForceOrder(null)).toBeNull();
    expect(parseForceOrder({ e: 'markPriceUpdate', s: 'BTCUSDT' })).toBeNull();
    expect(parseForceOrder({ e: 'forceOrder' })).toBeNull();
    expect(
      parseForceOrder({ ...LONG_LIQUIDATED, o: { ...LONG_LIQUIDATED.o, S: 'HOLD' } }),
    ).toBeNull();
    expect(
      parseForceOrder({ ...LONG_LIQUIDATED, o: { ...LONG_LIQUIDATED.o, ap: '0', p: '0' } }),
    ).toBeNull();
  });
});

describe('BinanceLiquidationStream', () => {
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

  function recent(frame: typeof LONG_LIQUIDATED, ageMs: number) {
    return { ...frame, o: { ...frame.o, T: Date.now() - ageMs } };
  }

  afterEach(async () => {
    stream?.stop();
    stream = null;
    vi.restoreAllMocks();
    const wss = server;
    server = null;
    if (wss) await new Promise<void>((resolve) => wss.close(() => resolve()));
  });

  it('buffers stream events newest first and skips repeats and non-JSON frames', async () => {
    const older = recent(SHORT_LIQUIDATED, 5000);
    const newer = recent(LONG_LIQUIDATED, 1000);
    const url = await listen((socket) => {
      socket.send(JSON.stringify(older));
      socket.send('not json');
      socket.send(JSON.stringify(newer));
      socket.send(JSON.stringify(newer));
    });

    stream = new BinanceLiquidationStream({ url });
    stream.start();
    stream.start();

    await vi.waitFor(() => expect(stream?.getEvents()).toHaveLength(2));
    expect(stream.getEvents().map((event) => event.symbol)).toEqual(['EVAA', 'BULLA']);
    expect(stream.getStatus()).toMatchObject({ connected: true, buffered: 2 });
  });

  it('reconnects after the exchange drops the socket', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const url = await listen((socket, connectionNumber) => {
      if (connectionNumber === 1) {
        socket.send(JSON.stringify(recent(SHORT_LIQUIDATED, 5000)));
        socket.terminate();
      } else {
        socket.send(JSON.stringify(recent(LONG_LIQUIDATED, 1000)));
      }
    });

    stream = new BinanceLiquidationStream({ url });
    stream.start();

    await vi.waitFor(() => expect(stream?.getEvents()).toHaveLength(2), { timeout: 5000 });
    expect(stream.getStatus().connected).toBe(true);
  });

  it('keeps only the newest events once the buffer is full and drops expired ones', async () => {
    const btc = { ...LONG_LIQUIDATED, o: { ...LONG_LIQUIDATED.o, s: 'BTCUSDT' } };
    const eth = { ...LONG_LIQUIDATED, o: { ...LONG_LIQUIDATED.o, s: 'ETHUSDT' } };
    const url = await listen((socket) => {
      socket.send(JSON.stringify(recent(SHORT_LIQUIDATED, 3000)));
      socket.send(JSON.stringify(recent(LONG_LIQUIDATED, 2000)));
      socket.send(JSON.stringify(recent(btc, 1000)));
      // Older than the retention window below.
      socket.send(JSON.stringify(recent(eth, 120_000)));
    });

    stream = new BinanceLiquidationStream({ url, maxEvents: 3, retentionMs: 60_000 });
    stream.start();

    await vi.waitFor(() => expect(stream?.getStatus().buffered).toBe(3));
    await vi.waitFor(() =>
      expect(stream?.getEvents().map((event) => event.symbol)).toEqual(['BTC', 'EVAA', 'BULLA']),
    );
  });

  it('stops reconnecting once stopped', async () => {
    let connections = 0;
    const url = await listen((_socket, connectionNumber) => {
      connections = connectionNumber;
    });

    stream = new BinanceLiquidationStream({ url });
    stream.start();
    await vi.waitFor(() => expect(stream?.getStatus().connected).toBe(true));
    stream.stop();
    await new Promise((resolve) => setTimeout(resolve, 1500));

    expect(connections).toBe(1);
    expect(stream.getStatus().connected).toBe(false);
  });
});
