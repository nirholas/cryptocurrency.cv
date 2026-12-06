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
 * GET /api/liquidations
 *
 * Reproduces issue #142: Binance retired `GET /fapi/v1/allForceOrders` and the keyless
 * CoinGlass endpoint now demands a key, so the route answered with empty arrays and
 * `source: "none"`. The upstream responses below are the ones those services return today.
 * The Binance frames and OKX rows were captured from the live APIs on 4 Dec 2026.
 */

import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { WebSocketServer } from 'ws';

const BINANCE_FRAMES = [
  '{"e":"forceOrder","E":1796378531091,"o":{"s":"BTCUSDT","S":"SELL","o":"LIMIT","f":"IOC","q":"0.500","p":"50310.10","ap":"50400.00","X":"FILLED","l":"0.200","z":"0.500","T":1796378530267,"ps":"BTCUSDT","st":1}}',
  '{"e":"forceOrder","E":1796378531600,"o":{"s":"EVAAUSDT","S":"BUY","o":"LIMIT","f":"IOC","q":"461.6","p":"3.088800","ap":"3.278593","X":"FILLED","l":"23.0","z":"461.6","T":1796378530591,"ps":"EVAAUSDT","st":1}}',
];

const OKX_BTC_LIQUIDATIONS = {
  code: '0',
  msg: '',
  data: [
    {
      instFamily: 'BTC-USDT',
      instId: 'BTC-USDT-SWAP',
      instType: 'SWAP',
      totalLoss: '0',
      uly: 'BTC-USDT',
      details: [
        {
          bkLoss: '0',
          bkPx: '50412.8',
          ccy: '',
          posSide: 'long',
          side: 'sell',
          sz: '41.33',
          time: 1796378335230,
          ts: '1796378335230',
        },
        {
          bkLoss: '0',
          bkPx: '50527.2',
          ccy: '',
          posSide: 'short',
          side: 'buy',
          sz: '7.87',
          time: 1796378059980,
          ts: '1796378059980',
        },
      ],
    },
  ],
};

function okxInstrument(family: string, ctVal: string) {
  return {
    code: '0',
    msg: '',
    data: [
      {
        instId: `${family}-SWAP`,
        instFamily: family,
        instType: 'SWAP',
        ctVal,
        ctValCcy: family.split('-')[0],
        ctType: 'linear',
        settleCcy: 'USDT',
        state: 'live',
      },
    ],
  };
}

const OKX_CONTRACT_VALUES: Record<string, string> = {
  'BTC-USDT': '0.01',
  'ETH-USDT': '0.1',
  'SOL-USDT': '1',
  'XRP-USDT': '100',
  'DOGE-USDT': '1000',
};

const requestedUrls: string[] = [];

function upstream(input: RequestInfo | URL): Promise<Response> {
  const url = String(input instanceof Request ? input.url : input);
  requestedUrls.push(url);
  const parsed = new URL(url);

  if (parsed.pathname === '/fapi/v1/allForceOrders') {
    return Promise.resolve(
      new Response('<html><body><h1>404 Not Found</h1></body></html>', {
        status: 404,
        headers: { 'content-type': 'text/html' },
      }),
    );
  }
  if (parsed.hostname === 'open-api.coinglass.com') {
    return Promise.resolve(
      Response.json({ code: '30001', msg: 'API key missing.', success: false }),
    );
  }
  if (parsed.hostname === 'www.okx.com' && parsed.pathname === '/api/v5/public/instruments') {
    const family = parsed.searchParams.get('instFamily') ?? '';
    return Promise.resolve(Response.json(okxInstrument(family, OKX_CONTRACT_VALUES[family])));
  }
  if (
    parsed.hostname === 'www.okx.com' &&
    parsed.pathname === '/api/v5/public/liquidation-orders'
  ) {
    const family = parsed.searchParams.get('instFamily');
    return Promise.resolve(
      Response.json(
        family === 'BTC-USDT' ? OKX_BTC_LIQUIDATIONS : { code: '0', msg: '', data: [] },
      ),
    );
  }
  return Promise.reject(new Error(`unexpected upstream request: ${url}`));
}

interface LiquidationsBody {
  bySymbol: Array<{
    symbol: string;
    longLiquidationUsd: number;
    shortLiquidationUsd: number;
    totalLiquidationUsd: number;
  }>;
  recentEvents: Array<{
    id: string;
    exchange: string;
    symbol: string;
    side: 'long' | 'short';
    amount: number;
    price: number;
    timestamp: number;
  }>;
  totals: { totalLongs: number; totalShorts: number; totalUsd: number };
  source: string;
}

describe('GET /api/liquidations', () => {
  let streamServer: WebSocketServer;

  beforeAll(async () => {
    streamServer = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    streamServer.on('connection', (socket) => {
      for (const frame of BINANCE_FRAMES) socket.send(frame);
    });
    await new Promise<void>((resolve) => streamServer.once('listening', () => resolve()));
    const { port } = streamServer.address() as AddressInfo;
    vi.stubEnv('BINANCE_FUTURES_WS_URL', `ws://127.0.0.1:${port}`);
    vi.spyOn(globalThis, 'fetch').mockImplementation(upstream);
    // Only the clock is pinned (to just after the captured events); timers stay real so
    // the WebSocket and the polling loop below run normally.
    vi.useFakeTimers({ toFake: ['Date'], now: 1796378600000 });
  });

  afterAll(async () => {
    const stream = await import('@/lib/liquidations/binance-stream');
    stream.stopBinanceLiquidationStream();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await new Promise<void>((resolve) => streamServer.close(() => resolve()));
  });

  async function fetchUntilBinanceEvents(): Promise<LiquidationsBody> {
    const { GET } = await import('./route');
    let body = (await (await GET()).json()) as LiquidationsBody;
    for (let attempt = 0; attempt < 60; attempt++) {
      const delivered = body.recentEvents.filter((event) => event.exchange === 'Binance');
      if (delivered.length >= BINANCE_FRAMES.length) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
      body = (await (await GET()).json()) as LiquidationsBody;
    }
    return body;
  }

  it('returns Binance liquidations from the forceOrder stream', async () => {
    const body = await fetchUntilBinanceEvents();

    const binance = body.recentEvents.filter((event) => event.exchange === 'Binance');
    expect(binance).toEqual([
      {
        id: 'binance-BTCUSDT-1796378530267',
        exchange: 'Binance',
        symbol: 'BTC',
        side: 'long',
        amount: 25200,
        price: 50400,
        timestamp: 1796378530267,
      },
      {
        id: 'binance-EVAAUSDT-1796378530591',
        exchange: 'Binance',
        symbol: 'EVAA',
        side: 'short',
        amount: expect.closeTo(1513.4, 1),
        price: 3.278593,
        timestamp: 1796378530591,
      },
    ].sort((a, b) => b.timestamp - a.timestamp));
  });

  it('returns OKX liquidations priced in USD from the contract size', async () => {
    const body = await fetchUntilBinanceEvents();

    const okx = body.recentEvents.filter((event) => event.exchange === 'OKX');
    expect(okx).toHaveLength(2);
    expect(okx[0]).toMatchObject({
      symbol: 'BTC',
      side: 'long',
      price: 50412.8,
      timestamp: 1796378335230,
    });
    // 41.33 contracts x 0.01 BTC per contract x 50412.8 USD
    expect(okx[0].amount).toBeCloseTo(20835.61, 2);
    expect(okx[1]).toMatchObject({ symbol: 'BTC', side: 'short', timestamp: 1796378059980 });
    // 7.87 contracts x 0.01 BTC per contract x 50527.2 USD
    expect(okx[1].amount).toBeCloseTo(3976.49, 2);
  });

  it('names its sources and totals the real events instead of reporting "none"', async () => {
    const body = await fetchUntilBinanceEvents();

    expect(body.source).toBe('Binance, OKX');
    const btc = body.bySymbol.find((row) => row.symbol === 'BTC');
    expect(btc?.longLiquidationUsd).toBeCloseTo(25200 + 20835.61, 2);
    expect(btc?.shortLiquidationUsd).toBeCloseTo(3976.49, 2);
    expect(body.totals.totalUsd).toBeCloseTo(
      body.recentEvents.reduce((sum, event) => sum + event.amount, 0),
      2,
    );
    expect(body.totals.totalUsd).toBeCloseTo(body.totals.totalLongs + body.totals.totalShorts, 6);
  });

  it('does not invent events for exchanges it has no data from', async () => {
    const body = await fetchUntilBinanceEvents();

    expect(new Set(body.recentEvents.map((event) => event.exchange))).toEqual(
      new Set(['Binance', 'OKX']),
    );
    expect(body.recentEvents.every((event) => event.price > 0)).toBe(true);
  });

  it('no longer calls the retired allForceOrders endpoint', async () => {
    await fetchUntilBinanceEvents();

    expect(requestedUrls.filter((url) => url.includes('allForceOrders'))).toEqual([]);
  });
});
