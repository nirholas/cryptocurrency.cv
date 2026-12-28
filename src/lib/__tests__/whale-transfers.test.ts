/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const { mockFetch, mockPrices } = vi.hoisted(() => ({ mockFetch: vi.fn(), mockPrices: vi.fn() }));
vi.mock('@/lib/resilient-fetch', () => ({ resilientFetchResponse: mockFetch }));
vi.mock('@/lib/market-data', () => ({ getSimplePrices: mockPrices }));

import { GET } from '@/app/api/whale-alerts/route';
import { getWhaleTransfers, netBitcoinTransfer, resetWhaleTransfers } from '@/lib/whale-transfers';

const ETH_TIP = 1000;
const BINANCE = '0x28c6c06298d514db089934071355e5743bf21d60';
const eth = (n: number) => `0x${(BigInt(n) * 10n ** 18n).toString(16)}`;
const nowSeconds = () => Math.floor(Date.now() / 1000);

/** Every Ethereum block is empty but the newest; Bitcoin has one block. */
function chains({ ethDown = false, btcDown = false } = {}) {
  mockFetch.mockImplementation(async (url: string, init?: { body?: string }) => {
    if (!url.startsWith('https://mempool.space')) {
      if (ethDown) throw new Error('down');
      const { method, params } = JSON.parse(init!.body!);
      if (method === 'eth_blockNumber') return Response.json({ result: `0x${ETH_TIP.toString(16)}` });
      const height = Number(params[0]);
      const transactions =
        height === ETH_TIP
          ? [
              { hash: '0xbig', from: '0xabc', to: BINANCE, value: eth(5000) },
              { hash: '0xsmall', from: '0xabc', to: '0xdef', value: eth(1) },
              { hash: '0xcreate', from: '0xabc', to: null, value: eth(9000) },
            ]
          : [];
      const timestamp = `0x${(nowSeconds() - (ETH_TIP - height) * 12).toString(16)}`;
      return Response.json({ result: { number: params[0], timestamp, transactions } });
    }
    if (btcDown) return new Response('no', { status: 503 });
    const path = url.replace('https://mempool.space/api', '');
    if (path === '/v1/blocks') {
      return Response.json([{ id: 'b1', height: 7, timestamp: nowSeconds() - 60 }]);
    }
    if (path === '/v1/block/b1/summary') {
      return Response.json([
        { txid: 'miner', value: 900e8 },
        { txid: 'paid', value: 300e8 },
        { txid: 'change-only', value: 200e8 },
      ]);
    }
    const tx = {
      '/tx/paid': {
        vin: [{ prevout: { scriptpubkey_address: 'alice', value: 300e8 } }],
        vout: [
          { scriptpubkey_address: 'bob', value: 100e8 },
          { scriptpubkey_address: 'alice', value: 200e8 },
        ],
      },
      '/tx/change-only': {
        vin: [{ prevout: { scriptpubkey_address: 'carol', value: 200e8 } }],
        vout: [{ scriptpubkey_address: 'carol', value: 200e8 }],
      },
    }[path];
    if (!tx) throw new Error(`unexpected ${path}`);
    return Response.json(tx);
  });
}

beforeEach(() => {
  resetWhaleTransfers();
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mockPrices.mockResolvedValue({ bitcoin: { usd: 50_000 }, ethereum: { usd: 2_000 } });
});

describe('netBitcoinTransfer', () => {
  it('does not count what goes back to a sender', () => {
    const tx = {
      vin: [{ prevout: { scriptpubkey_address: 'a', value: 160e8 } }],
      vout: [
        { scriptpubkey_address: 'b', value: 0.8e8 },
        { scriptpubkey_address: 'a', value: 159.2e8 },
      ],
    };
    expect(netBitcoinTransfer(tx)).toEqual({ amount: 0.8, from: { address: 'a' }, to: { address: 'b' } });
  });
});

describe('getWhaleTransfers', () => {
  it('reads recent transfers from both chains and says how far back it looked', async () => {
    chains();
    const { transfers, coverage } = await getWhaleTransfers();

    expect(transfers.map((t) => [t.hash, t.amount, t.amountUsd])).toEqual([
      ['0xbig', 5000, 10_000_000],
      ['paid', 100, 5_000_000],
    ]);
    expect(transfers[0].to).toEqual({ address: BINANCE, owner: 'Binance' });
    expect(transfers.every((t) => Date.now() - t.timestamp < 3_600_000)).toBe(true);
    expect(coverage.ethereum?.blocks).toBe(25);
    expect(coverage.bitcoin?.blocks).toBe(1);
  });

  it('reads each block once', async () => {
    chains();
    await Promise.all([getWhaleTransfers(), getWhaleTransfers()]);
    const calls = mockFetch.mock.calls.length;
    await getWhaleTransfers();
    expect(mockFetch.mock.calls.length).toBe(calls);
    expect(calls).toBe(1 + 25 + 4);
  });

  it('answers from one chain when the other is down', async () => {
    chains({ ethDown: true });
    const { transfers, coverage } = await getWhaleTransfers();
    expect(transfers.map((t) => t.hash)).toEqual(['paid']);
    expect(coverage.ethereum).toBeUndefined();
  });

  it('fails without a price instead of assuming one', async () => {
    chains();
    mockPrices.mockResolvedValue({ bitcoin: { usd: 0 }, ethereum: { usd: 0 } });
    await expect(getWhaleTransfers()).rejects.toThrow('No whale source available');
  });
});

describe('GET /api/whale-alerts', () => {
  const get = (query = '') => GET(new NextRequest(`http://localhost/api/whale-alerts${query}`));

  it('labels deposits to an exchange', async () => {
    chains();
    const body = await (await get('?blockchain=ethereum')).json();
    expect(body.alerts).toHaveLength(1);
    expect(body.alerts[0]).toMatchObject({
      blockchain: 'Ethereum',
      transactionType: 'exchange_deposit',
      significance: 'notable',
    });
    expect(body.summary).toMatchObject({ totalTransactions: 1, exchangeDeposits: 1 });
  });

  it('answers 503 when nothing can be read, and 400 for an unknown chain', async () => {
    chains({ ethDown: true, btcDown: true });
    expect((await get()).status).toBe(503);
    expect((await get('?blockchain=dogecoin')).status).toBe(400);
  });
});
