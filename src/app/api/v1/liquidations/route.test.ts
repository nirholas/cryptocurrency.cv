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
 * The paid route used to read CoinGlass's keyless `liquidation_history` endpoint, which
 * now answers `{"code":"30001","msg":"API key missing."}`, so every caller was charged
 * for an empty list. These tests replay that answer next to OKX responses captured on
 * 4 Dec 2026 and expect real per-symbol totals.
 */

import type { AddressInfo } from 'node:net';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { WebSocketServer } from 'ws';

vi.mock('@/lib/x402', () => ({ hybridAuthMiddleware: vi.fn(async () => null) }));

const OKX_CONTRACT_VALUES: Record<string, string> = {
  'BTC-USDT': '0.01',
  'ETH-USDT': '0.1',
  'SOL-USDT': '1',
  'XRP-USDT': '100',
  'DOGE-USDT': '1000',
};

// family -> [bankruptcy price, order side, contracts, timestamp]
const OKX_FILLS: Record<string, Array<[string, 'buy' | 'sell', string, string]>> = {
  'BTC-USDT': [
    ['50412.8', 'sell', '41.33', '1796378335230'],
    ['50527.2', 'buy', '7.87', '1796378059980'],
  ],
  'ETH-USDT': [['2710.45', 'sell', '52.4', '1796378211004']],
};

const requestedHosts = new Set<string>();

function upstream(input: RequestInfo | URL): Promise<Response> {
  const parsed = new URL(String(input instanceof Request ? input.url : input));
  requestedHosts.add(parsed.hostname);
  const family = parsed.searchParams.get('instFamily') ?? '';

  if (parsed.hostname === 'open-api.coinglass.com') {
    return Promise.resolve(
      Response.json({ code: '30001', msg: 'API key missing.', success: false }),
    );
  }
  if (parsed.pathname === '/api/v5/public/instruments') {
    return Promise.resolve(
      Response.json({
        code: '0',
        msg: '',
        data: [
          {
            instId: `${family}-SWAP`,
            instFamily: family,
            ctVal: OKX_CONTRACT_VALUES[family],
            ctType: 'linear',
          },
        ],
      }),
    );
  }
  if (parsed.pathname === '/api/v5/public/liquidation-orders') {
    const details = (OKX_FILLS[family] ?? []).map(([bkPx, side, sz, ts]) => ({
      bkPx,
      side,
      sz,
      ts,
      posSide: side === 'sell' ? 'long' : 'short',
    }));
    return Promise.resolve(
      Response.json({
        code: '0',
        msg: '',
        data: details.length > 0 ? [{ instId: `${family}-SWAP`, instFamily: family, details }] : [],
      }),
    );
  }
  return Promise.reject(new Error(`unexpected upstream request: ${parsed.href}`));
}

interface V1Body {
  liquidations: Array<{
    symbol: string;
    longLiquidationUsd: number;
    shortLiquidationUsd: number;
    totalLiquidationUsd: number;
  }>;
  summary: { totalLongsUsd: number; totalShortsUsd: number; totalUsd: number };
  count: number;
}

describe('GET /api/v1/liquidations', () => {
  let quietStream: WebSocketServer;

  beforeAll(async () => {
    // A Binance stream that connects but reports nothing, so the totals are OKX's alone.
    quietStream = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await new Promise<void>((resolve) => quietStream.once('listening', () => resolve()));
    const { port } = quietStream.address() as AddressInfo;
    vi.stubEnv('BINANCE_FUTURES_WS_URL', `ws://127.0.0.1:${port}`);
    vi.spyOn(globalThis, 'fetch').mockImplementation(upstream);
    vi.useFakeTimers({ toFake: ['Date'], now: 1796378600000 });
  });

  afterAll(async () => {
    const stream = await import('@/lib/liquidations/binance-stream');
    stream.stopBinanceLiquidationStream();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await new Promise<void>((resolve) => quietStream.close(() => resolve()));
  });

  async function get(query = ''): Promise<V1Body> {
    const { GET } = await import('./route');
    const response = await GET(new NextRequest(`http://localhost/api/v1/liquidations?${query}`));
    expect(response.status).toBe(200);
    return (await response.json()) as V1Body;
  }

  it('returns per-symbol totals summed from exchange liquidations', async () => {
    const body = await get();

    expect(body.liquidations).toHaveLength(2);
    expect(body.liquidations[0]).toMatchObject({
      symbol: 'BTC',
      longLiquidationUsd: expect.closeTo(20835.61, 2),
      shortLiquidationUsd: expect.closeTo(3976.49, 2),
      totalLiquidationUsd: expect.closeTo(24812.1, 2),
    });
    expect(body.liquidations[1]).toMatchObject({
      symbol: 'ETH',
      longLiquidationUsd: expect.closeTo(14202.76, 2),
      shortLiquidationUsd: 0,
    });
    expect(body.summary.totalUsd).toBeCloseTo(39014.86, 2);
    expect(body.count).toBe(2);
  });

  it('filters by symbol, minimum value and limit', async () => {
    expect((await get('symbol=eth')).liquidations.map((row) => row.symbol)).toEqual(['ETH']);
    expect((await get('min_value=20000')).liquidations.map((row) => row.symbol)).toEqual(['BTC']);
    expect((await get('limit=1')).liquidations).toHaveLength(1);
  });

  it('does not call the CoinGlass endpoint that requires a key', async () => {
    await get();

    expect(requestedHosts).not.toContain('open-api.coinglass.com');
  });
});
