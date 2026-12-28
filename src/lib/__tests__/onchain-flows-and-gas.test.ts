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
 * Exchange flows must never answer with zeros in place of missing data, and gas
 * must never answer with an old snapshot. Upstream responses are recorded
 * shapes; modules are re-imported per test because they hold in-memory caches.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const getPipelineGas = vi.fn();
const registryFetch = vi.fn();
vi.mock('@/lib/data-pipeline', () => ({ getPipelineGas: () => getPipelineGas() }));
vi.mock('@/lib/providers/registry', () => ({
  registry: { fetch: (...args: unknown[]) => registryFetch(...args) },
}));

type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const down: Handler = () => new Response('down', { status: 500 });

/** Route each outgoing request by a substring of its URL; anything else fails. */
let upstreams: Record<string, Handler> = {};
const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  const match = Object.keys(upstreams).find((part) => url.includes(part));
  if (!match) throw new TypeError(`fetch failed: ${url}`);
  return upstreams[match](url, init);
});
const calledUrls = () => fetchMock.mock.calls.map(([input]) => String(input));

const NOW = new Date('2026-12-28T04:10:00.000Z');

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('GLASSNODE_API_KEY', '');
  vi.stubEnv('ETHEREUM_RPC_URL', '');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  fetchMock.mockClear();
  getPipelineGas.mockReset().mockResolvedValue(null);
  registryFetch.mockReset().mockRejectedValue(new Error('no provider'));
  upstreams = {};
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

// ─── Exchange flows ─────────────────────────────────────────────────────────

const row = (asset: string, day: string, inflow?: string, outflow?: string, supply?: string) => ({
  asset,
  time: `${day}T00:00:00.000000000Z`,
  FlowInExNtv: inflow,
  FlowOutExNtv: outflow,
  SplyExNtv: supply,
});
const BTC_ROWS = [
  row('btc', '2026-12-26', '8707.82711373', '8449.39044428', '2390671.44468638'),
  row('btc', '2026-12-27', '8910.57237985', '11559.0977458', '2388064.57203835'),
];
const ETH_ROWS = [
  row('eth', '2026-12-26', '57806.38023956', '77813.44676041', '15817869.10312867'),
  row('eth', '2026-12-27', '80944.61501413', '78603.75042286', '15820206.19177565'),
];
const coinMetrics: Handler = (url) =>
  json({ data: url.includes('assets=eth') ? ETH_ROWS : BTC_ROWS });

const loadFlows = async () => (await import('@/lib/apis/glassnode')).getExchangeFlows;
const callFlowsRoute = async (query: string) => {
  const { GET } = await import('@/app/api/onchain/exchange-flows/route');
  return GET(new NextRequest(`http://localhost/api/onchain/exchange-flows${query}`));
};

describe('getExchangeFlows', () => {
  it('uses CoinMetrics when GLASSNODE_API_KEY is unset', async () => {
    upstreams = { 'community-api.coinmetrics.io': coinMetrics };
    const flows = await (await loadFlows())('BTC');

    if (!flows) throw new Error('expected flows');
    expect(flows).toMatchObject({
      asset: 'BTC',
      exchangeInflow: 8910.57237985,
      exchangeOutflow: 11559.0977458,
      exchangeBalance: 2388064.57203835,
      asOf: '2026-12-27',
      source: 'coinmetrics',
    });
    expect(flows.exchangeNetflow).toBe(flows.exchangeInflow - flows.exchangeOutflow);
    expect(flows.exchangeBalanceChange24h).toBeCloseTo(-2606.87264803, 6);
    expect(flows.exchangeBalanceChangePercent).toBeCloseTo(-0.10904, 4);
    expect(calledUrls().some((url) => url.includes('glassnode'))).toBe(false);
  });

  it('falls back to CoinMetrics when a configured Glassnode fails', async () => {
    vi.stubEnv('GLASSNODE_API_KEY', 'test-key');
    upstreams = {
      'api.glassnode.com': () => json({ error: 'forbidden' }, 403),
      'community-api.coinmetrics.io': coinMetrics,
    };
    expect((await (await loadFlows())('BTC'))?.source).toBe('coinmetrics');
    expect(calledUrls().some((url) => url.includes('api.glassnode.com'))).toBe(true);
  });

  it('prefers Glassnode when it answers', async () => {
    vi.stubEnv('GLASSNODE_API_KEY', 'test-key');
    const t = Date.parse('2026-12-27') / 1000;
    const series = (prev: number, last: number) => json([{ t: t - 86_400, v: prev }, { t, v: last }]);
    upstreams = {
      transfers_volume_to_exchanges_sum: () => series(90, 100),
      transfers_volume_from_exchanges_sum: () => series(80, 130),
      balance_exchanges: () => series(1000, 970),
      'community-api.coinmetrics.io': coinMetrics,
    };
    expect(await (await loadFlows())('BTC')).toMatchObject({
      source: 'glassnode',
      exchangeNetflow: -30,
      exchangeBalance: 970,
      exchangeBalanceChange24h: -30,
      exchangeBalanceChangePercent: -3,
    });
  });

  it('skips a day whose metrics are only partly published', async () => {
    const partial = row('btc', '2026-12-28', '10.5');
    upstreams = { 'community-api.coinmetrics.io': () => json({ data: [...BTC_ROWS, partial] }) };
    expect(await (await loadFlows())('BTC')).toMatchObject({
      asOf: '2026-12-27',
      exchangeOutflow: 11559.0977458,
    });
  });

  it('returns null, not zeros, when upstream data is empty or long out of date', async () => {
    const getExchangeFlows = await loadFlows();
    upstreams = { 'community-api.coinmetrics.io': () => json({ data: [] }) };
    expect(await getExchangeFlows('BTC')).toBeNull();

    const old = [row('btc', '2026-11-01', '1', '2', '3'), row('btc', '2026-11-02', '1', '2', '3')];
    upstreams = { 'community-api.coinmetrics.io': () => json({ data: old }) };
    expect(await getExchangeFlows('BTC')).toBeNull();
  });

  it('caches per asset for 10 minutes', async () => {
    const getExchangeFlows = await loadFlows();
    upstreams = { 'community-api.coinmetrics.io': coinMetrics };
    await getExchangeFlows('BTC');
    await getExchangeFlows('BTC');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((await getExchangeFlows('ETH'))?.asset).toBe('ETH');
    vi.setSystemTime(NOW.getTime() + 11 * 60_000);
    await getExchangeFlows('BTC');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe('GET /api/onchain/exchange-flows', () => {
  it.each(['?coin=ETH', '?asset=ETH', '?coin=eth&hours=24'])('accepts %s', async (query) => {
    upstreams = { 'community-api.coinmetrics.io': coinMetrics };
    const res = await callFlowsRoute(query);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.asset).toBe('ETH');
    for (const field of ['Inflow', 'Outflow', 'Netflow', 'Balance', 'BalanceChange24h']) {
      expect(body[`exchange${field}`], field).not.toBe(0);
    }
  });

  it('answers 503 instead of zeros when every upstream fails', async () => {
    upstreams = { 'community-api.coinmetrics.io': () => json({ error: 'gone' }, 404) };
    const res = await callFlowsRoute('?coin=ETH');
    expect(res.status).toBe(503);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({
      error: 'Exchange flow data temporarily unavailable',
      asset: 'ETH',
    });
  });

  it('rejects other assets', async () => {
    expect((await callFlowsRoute('?coin=DOGE')).status).toBe(400);
  });
});

// ─── Gas ────────────────────────────────────────────────────────────────────

/** Two blocks from 0x197cfc3 (26726339), so the newest is 26726340. */
const FEE_HISTORY = {
  oldestBlock: '0x197cfc3',
  baseFeePerGas: ['0x3b9aca00', '0x3b9aca00', '0x77359400'], // next base fee: 2 gwei
  gasUsedRatio: [0.5, 0.5],
  reward: [
    ['0x5f5e100', '0x3b9aca00', '0x77359400', '0xb2d05e00'], // 0.1, 1, 2, 3 gwei
    ['0x5f5e100', '0x3b9aca00', '0x77359400', '0xb2d05e00'],
  ],
};
const NEWEST_BLOCK = 0x197cfc3 + 1;
const rpc: Handler = (_url, init) => {
  const { method } = JSON.parse(String(init?.body));
  return json({ jsonrpc: '2.0', id: 1, result: method === 'eth_feeHistory' ? FEE_HISTORY : '0x197cfc4' });
};
const binance: Handler = () => json({ symbol: 'ETHUSDT', price: '1500.00' });
const LIVE = { 'ethereum-rpc.publicnode.com': rpc, 'data-api.binance.vision': binance };

const pipelineEntry = (ageMs: number) => ({
  network: 'ethereum',
  baseFee: 9,
  low: { gwei: 10, usd: null },
  medium: { gwei: 11, usd: null },
  high: { gwei: 12, usd: null },
  lastBlock: '26720000',
  timestamp: new Date(NOW.getTime() - ageMs).toISOString(),
  source: 'etherscan',
});
const snapshot = async () => (await import('@/lib/gas-snapshot')).getEthereumGasSnapshot();

describe('getEthereumGasSnapshot', () => {
  it('rejects a 6-hour-old pipeline entry and reads the chain', async () => {
    getPipelineGas.mockResolvedValue(pipelineEntry(6 * 3_600_000));
    upstreams = LIVE;
    const gas = await snapshot();

    expect(gas).toMatchObject({
      _cache: 'direct',
      lastBlock: NEWEST_BLOCK,
      lastUpdated: NOW.toISOString(),
      low: { gwei: 2.1, usd: 0.0662 },
      medium: { gwei: 3, usd: 0.0945 },
      high: { gwei: 4, usd: 0.126 },
    });
    expect(Number.isInteger(gas?.lastBlock)).toBe(true);
  });

  it('serves a fresh pipeline entry with USD costs and an integer block', async () => {
    getPipelineGas.mockResolvedValue(pipelineEntry(30_000));
    upstreams = LIVE;
    expect(await snapshot()).toMatchObject({
      _cache: 'pipeline',
      lastBlock: 26720000,
      low: { gwei: 10, usd: 0.315 },
      lastUpdated: pipelineEntry(30_000).timestamp,
    });
    expect(calledUrls().some((url) => url.includes('publicnode'))).toBe(false);
  });

  it('survives failing RPCs and price sources while one of each answers', async () => {
    upstreams = {
      'ethereum-rpc.publicnode.com': down,
      'eth.llamarpc.com': () => new Response('error code: 525', { status: 525 }),
      '1rpc.io': rpc,
      'data-api.binance.vision': () => json({ code: 0 }, 451),
      'api.coinpaprika.com': () => json({ quotes: { USD: { price: 1500 } } }),
    };
    expect(await snapshot()).toMatchObject({
      _provider: '1rpc.io',
      lastBlock: NEWEST_BLOCK,
      medium: { gwei: 3, usd: 0.0945 },
    });
  });

  it('adds the block number to a provider answer, and refuses a stale one', async () => {
    const provided = (lastUpdated: string) => ({
      data: {
        chain: 'ethereum', chainId: 1, slow: 1, standard: 2, fast: 3, instant: 4,
        baseFee: 1, unit: 'gwei', lastUpdated,
      },
      lineage: { provider: 'etherscan-gas', confidence: 0.8 },
    });
    upstreams = {
      '1rpc.io': (url, init) =>
        String(init?.body).includes('eth_feeHistory') ? json({ error: { message: 'no' } }) : rpc(url, init),
      'data-api.binance.vision': binance,
    };
    registryFetch.mockResolvedValue(provided(NOW.toISOString()));
    expect(await snapshot()).toMatchObject({ _cache: 'provider', lastBlock: NEWEST_BLOCK });

    registryFetch.mockResolvedValue(provided('2026-12-27T22:00:00.000Z'));
    expect(await snapshot()).toBeNull();
  });

  it('shares one live read between concurrent requests', async () => {
    upstreams = LIVE;
    await Promise.all([snapshot(), snapshot(), snapshot()]);
    expect(calledUrls().filter((url) => url.includes('publicnode'))).toHaveLength(1);
  });
});

describe('GET /api/gas', () => {
  it('is rendered per request, never prerendered, and cached briefly by the CDN', async () => {
    upstreams = LIVE;
    const route = await import('@/app/api/gas/route');
    expect(route.dynamic).toBe('force-dynamic');
    const res = await route.GET();
    expect(res.headers.get('cache-control')).toBe('public, s-maxage=15, stale-while-revalidate=30');
    expect((await res.json()).lastBlock).toBe(NEWEST_BLOCK);
  });

  it('answers 503 when every source is down', async () => {
    const { GET } = await import('@/app/api/gas/route');
    expect((await GET()).status).toBe(503);
  });
});
