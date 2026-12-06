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
 * Liquidations Chain: Unit Tests
 */
import type { AddressInfo } from 'node:net';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { WebSocketServer } from 'ws';
import { createLiquidationsChain } from '../adapters/derivatives';
import { binanceLiquidationsAdapter } from '../adapters/derivatives/binance-liquidations.adapter';
import { stopBinanceLiquidationStream } from '@/lib/liquidations/binance-stream';
import { registry } from '../registry';
import '../setup';

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

let streamServer: WebSocketServer | null = null;

/** Serve `frames` to every client, standing in for the Binance `!forceOrder@arr` stream. */
async function serveForceOrders(frames: object[]): Promise<void> {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  server.on('connection', (socket) => {
    for (const frame of frames) socket.send(JSON.stringify(frame));
  });
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  streamServer = server;
  vi.stubEnv('BINANCE_FUTURES_WS_URL', `ws://127.0.0.1:${(server.address() as AddressInfo).port}`);
}

function forceOrder(
  symbol: string,
  side: 'BUY' | 'SELL',
  price: string,
  qty: string,
  time: number,
) {
  return {
    e: 'forceOrder',
    E: time + 500,
    o: {
      s: symbol,
      S: side,
      o: 'LIMIT',
      f: 'IOC',
      q: qty,
      p: price,
      ap: price,
      X: 'FILLED',
      l: qty,
      z: qty,
      T: time,
    },
  };
}

beforeEach(() => {
  mockFetch.mockReset();
});

afterEach(async () => {
  stopBinanceLiquidationStream();
  vi.unstubAllEnvs();
  const server = streamServer;
  streamServer = null;
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
});

// =============================================================================
// BINANCE LIQUIDATIONS
// =============================================================================

describe('Binance Liquidations Adapter', () => {
  it('aggregates forced liquidation orders from the forceOrder stream', async () => {
    const now = Date.now();
    await serveForceOrders([
      forceOrder('BTCUSDT', 'SELL', '64000', '0.5', now - 2000), // Long liquidated
      forceOrder('BTCUSDT', 'BUY', '64500', '0.3', now - 1000), // Short liquidated
      forceOrder('PEPEUSDT', 'SELL', '0.00001', '1000000', now - 500), // Not a requested symbol
    ]);

    expect(await binanceLiquidationsAdapter.healthCheck?.()).toBe(true);

    const chain = createLiquidationsChain({
      strategy: 'fallback',
      cacheTtlSeconds: 0,
    });
    chain.removeProvider('hyperliquid-liquidations');

    await vi.waitFor(async () => {
      expect((await binanceLiquidationsAdapter.fetch({})).length).toBeGreaterThan(0);
    });
    const result = await chain.fetch({});

    expect(result.data).toHaveLength(1);

    const btc = result.data[0];
    expect(btc.symbol).toBe('BTC');
    expect(btc.longLiquidationsUsd24h).toBe(64000 * 0.5);
    expect(btc.shortLiquidationsUsd24h).toBe(64500 * 0.3);
    expect(btc.count24h).toBe(2);
    expect(btc.largestSingleUsd).toBe(64000 * 0.5);
    expect(result.lineage.provider).toBe('binance-liquidations');
    // The retired REST endpoint (GET /fapi/v1/allForceOrders) must not be polled.
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('reports unhealthy when the stream cannot be reached', async () => {
    const closed = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await new Promise<void>((resolve) => closed.once('listening', () => resolve()));
    const { port } = closed.address() as AddressInfo;
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    vi.stubEnv('BINANCE_FUTURES_WS_URL', `ws://127.0.0.1:${port}`);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(await binanceLiquidationsAdapter.healthCheck?.()).toBe(false);
  }, 10_000);
});

// =============================================================================
// REGISTRY
// =============================================================================

describe('Liquidations Registry', () => {
  it('registry resolves liquidations category', () => {
    expect(registry.has('liquidations')).toBe(true);
  });

  it('registry resolves coinglass-liquidations category', () => {
    expect(registry.has('coinglass-liquidations')).toBe(true);
  });
});

// =============================================================================
// FALLBACK BEHAVIOR
// =============================================================================

describe('Liquidations Chain Fallback', () => {
  it('falls back to Hyperliquid when Binance fails', async () => {
    // The Binance stream has delivered nothing, so its adapter throws and the chain moves on.
    await serveForceOrders([]);

    // Hyperliquid succeeds (metaAndAssetCtxs)
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => [
        {
          universe: [
            { name: 'BTC', szDecimals: 5 },
            { name: 'ETH', szDecimals: 4 },
          ],
        },
        [
          {
            funding: '0.0001',
            openInterest: '10000',
            prevDayPx: '64000',
            dayNtlVlm: '500000000',
            markPx: '65000',
            midPx: '65000',
            oraclePx: '65000',
          },
          {
            funding: '0.0002',
            openInterest: '100000',
            prevDayPx: '3400',
            dayNtlVlm: '200000000',
            markPx: '3500',
            midPx: '3500',
            oraclePx: '3500',
          },
        ],
      ],
    });

    const chain = createLiquidationsChain({
      strategy: 'fallback',
      cacheTtlSeconds: 0,
    });

    const result = await chain.fetch({});

    expect(result.data).toBeDefined();
    expect(result.lineage.provider).toBe('hyperliquid-liquidations');
  });
});
