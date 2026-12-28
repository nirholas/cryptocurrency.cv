import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  gas: vi.fn(),
  prices: vi.fn(),
  pools: vi.fn(),
  news: vi.fn(),
}));
vi.mock('@/lib/gas-snapshot', () => ({ getEthereumGasSnapshot: mocks.gas }));
vi.mock('@/lib/market-data', () => ({ getHistoricalPrices: mocks.prices }));
vi.mock('@/lib/apis/llama-bulk', () => ({ getLlamaYieldPools: mocks.pools }));
vi.mock('@/lib/crypto-news', () => ({
  getLatestNews: mocks.news,
  getBreakingNews: vi.fn().mockResolvedValue({ articles: [] }),
}));

import { GET as gasEstimate } from '../gas/estimate/route';
import { GET as benchmark } from '../portfolio/benchmark/route';
import { GET as sse } from '../sse/route';
import { GET as yields } from '../yields/route';

const get = (path: string) => new NextRequest(`http://localhost${path}`);
afterEach(() => vi.clearAllMocks());

describe('/api/gas/estimate', () => {
  it('keeps fees below 1 gwei instead of rounding them to 0', async () => {
    const level = (gwei: number) => ({ gwei, usd: 0.01 });
    mocks.gas.mockResolvedValue({
      baseFee: 0.05, low: level(0.06), medium: level(0.08), high: level(0.12), lastBlock: 1, timestamp: 't', source: 's',
    });
    const body = await (await gasEstimate(get('/api/gas/estimate'))).json();
    expect([body.slow.value, body.standard.value, body.fast.value]).toEqual([0.06, 0.08, 0.12]);
  });

  it('says so when no source answers, instead of inventing prices', async () => {
    mocks.gas.mockResolvedValue(null);
    expect((await gasEstimate(get('/api/gas/estimate'))).status).toBe(503);
  });
});

describe('/api/portfolio/benchmark', () => {
  it.each(['5,9', '-1,2', '1,', 'a,b', '0.6abc,0.4'])('refuses weights %s', async (weights) => {
    const res = await benchmark(get(`/api/portfolio/benchmark?coins=bitcoin,ethereum&weights=${weights}`));
    expect(res.status).toBe(400);
  });

  it('names the coin it has no prices for', async () => {
    mocks.prices.mockImplementation(async (id: string) => ({
      prices: id === 'nope' ? [] : [[0, 100], [86_400_000, 110]],
    }));
    const res = await benchmark(get('/api/portfolio/benchmark?coins=bitcoin,nope&weights=0.6,0.4'));
    expect(res.status).toBe(404);
    expect((await res.json()).message).toContain('nope');

    const ok = await benchmark(get('/api/portfolio/benchmark?coins=bitcoin,ethereum&weights=0.6,0.4'));
    expect((await ok.json()).portfolio.performance).toBe(10);
  });
});

describe('/api/yields', () => {
  it('filters by project', async () => {
    const pool = (project: string) => ({ pool: project, project, chain: 'Ethereum', symbol: 'X', tvlUsd: 1e6, apy: 5 });
    mocks.pools.mockResolvedValue([pool('lido'), pool('aave-v3')]);
    const body = await (await yields(get('/api/yields?project=Lido'))).json();
    expect(body.yields.map((y: { project: string }) => y.project)).toEqual(['lido']);
  });
});

describe('/api/sse', () => {
  it('streams every requested source, newest first', async () => {
    mocks.news.mockImplementation(async (_limit: number, source: string) => ({
      articles: [{ link: source, category: 'general', pubDate: source === 'b' ? '2026-12-02' : '2026-12-01' }],
    }));
    const reader = (await sse(get('/api/sse?sources=a,b&categories='))).body!.getReader();
    let text = '';
    while (!text.includes('event: news')) text += new TextDecoder().decode((await reader.read()).value);
    await reader.cancel();
    const { articles } = JSON.parse(/event: news\ndata: (.*)/.exec(text)![1]);
    expect(articles.map((a: { link: string }) => a.link)).toEqual(['b', 'a']);
  });
});
