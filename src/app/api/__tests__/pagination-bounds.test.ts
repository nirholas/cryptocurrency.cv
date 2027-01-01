import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  paprikaCoins: vi.fn(),
  paprikaTickers: vi.fn(),
  paprikaExchanges: vi.fn(),
  dexOverview: vi.fn(),
  pools: vi.fn(),
  coinsList: vi.fn(),
  topCoins: vi.fn(),
  categories: vi.fn(),
}));
vi.mock('@/lib/coinpaprika', async (original) => ({
  ...(await original<typeof import('@/lib/coinpaprika')>()),
  getCoins: mocks.paprikaCoins,
  getTickers: mocks.paprikaTickers,
  getExchanges: mocks.paprikaExchanges,
}));
vi.mock('@/lib/apis/llama-bulk', async (original) => ({
  ...(await original<typeof import('@/lib/apis/llama-bulk')>()),
  getLlamaDexOverview: mocks.dexOverview,
  getLlamaYieldPools: mocks.pools,
}));
vi.mock('@/lib/market-data', () => ({
  getCoinsList: mocks.coinsList,
  getTopCoins: mocks.topCoins,
  getCategories: mocks.categories,
}));

import { paginateArray, parsePagination } from '@/lib/pagination';
import { GET as paprikaCoins } from '../coinpaprika/coins/route';
import { GET as paprikaExchanges } from '../coinpaprika/exchanges/route';
import { GET as paprikaTickers } from '../coinpaprika/tickers/route';
import { GET as defiDexVolumes } from '../defi/dex-volumes/route';
import { GET as yields } from '../defi/yields/route';
import { GET as stablecoinYields } from '../defi/yields/stablecoins/route';
import { GET as dexVolumes } from '../dex-volumes/route';
import { GET as categories } from '../market/categories/route';
import { GET as marketCoins } from '../market/coins/route';

const TOTAL = 1000;
const rows = <T>(make: (i: number) => T, length = TOTAL) => Array.from({ length }, (_, i) => make(i));

beforeEach(() => {
  const named = rows((i) => ({ id: `id-${i}`, name: `Name ${i}`, symbol: `S${i}` }));
  for (const mock of [mocks.paprikaCoins, mocks.paprikaTickers, mocks.paprikaExchanges, mocks.coinsList, mocks.categories]) {
    mock.mockResolvedValue(named);
  }
  // Like the real one, which holds the top 250 and slices them
  mocks.topCoins.mockImplementation(async (limit = 50) => named.slice(0, Math.min(limit, 250)));
  mocks.dexOverview.mockResolvedValue({
    total24h: 500_500,
    protocols: rows((i) => ({
      defiLlamaId: String(i),
      name: `Dex ${i}`,
      chains: ['Ethereum', 'Base'],
      total24h: TOTAL - i,
      methodology: { Fees: 'x'.repeat(1000) },
    })),
  });
  mocks.pools.mockResolvedValue(
    rows((i) => ({
      pool: `pool-${i}`,
      chain: 'Ethereum',
      project: 'example',
      symbol: `P${i}`,
      tvlUsd: 10_000_000,
      apy: 1 + i / TOTAL,
      stablecoin: true,
      outlier: false,
    })),
  );
});

describe('parsePagination', () => {
  const parse = (query: string, options?: Parameters<typeof parsePagination>[1]) =>
    parsePagination(new URLSearchParams(query), options);

  it.each([
    ['', { limit: 50, offset: 0, page: 1 }],
    ['limit=250', { limit: 250, offset: 0, page: 1 }],
    ['limit=251', { limit: 250, offset: 0, page: 1 }],
    ['limit=0', { limit: 1, offset: 0, page: 1 }],
    ['limit=-5&offset=-10', { limit: 1, offset: 0, page: 1 }],
    ['limit=abc&offset=abc&page=abc', { limit: 50, offset: 0, page: 1 }],
    ['limit=&offset=', { limit: 50, offset: 0, page: 1 }],
    ['limit=Infinity', { limit: 50, offset: 0, page: 1 }],
    ['page=3', { limit: 50, offset: 100, page: 3 }],
    ['page=0', { limit: 50, offset: 0, page: 1 }],
    ['page=2&per_page=20', { limit: 20, offset: 20, page: 2 }],
    ['per_page=9999', { limit: 250, offset: 0, page: 1 }],
    ['limit=10&per_page=20', { limit: 10, offset: 0, page: 1 }],
    ['offset=100&page=9', { limit: 50, offset: 100, page: 3 }],
  ])('"%s"', (query, expected) => {
    expect(parse(query)).toEqual(expected);
  });

  it('keeps huge offsets and pages to safe integers', () => {
    for (const query of [`offset=${'9'.repeat(40)}`, `page=${'9'.repeat(40)}&limit=250`]) {
      expect(Number.isSafeInteger(parse(query).offset)).toBe(true);
    }
  });

  it('takes the limits of the route', () => {
    expect(parse('', { defaultLimit: 20, maxLimit: 100 }).limit).toBe(20);
    expect(parse('limit=101', { defaultLimit: 20, maxLimit: 100 }).limit).toBe(100);
  });
});

describe('paginateArray', () => {
  const items = rows((i) => i, 120);

  it.each([
    [0, 50, { count: 50, hasMore: true, nextOffset: 50 }],
    [50, 50, { count: 50, hasMore: true, nextOffset: 100 }],
    [100, 50, { count: 20, hasMore: false, nextOffset: null }],
    [70, 50, { count: 50, hasMore: false, nextOffset: null }],
    [500, 50, { count: 0, hasMore: false, nextOffset: null }],
  ])('offset %i, limit %i', (offset, limit, expected) => {
    const page = paginateArray(items, { limit, offset });
    expect(page.items).toEqual(items.slice(offset, offset + limit));
    expect(page.pagination).toEqual({ total: 120, limit, offset, ...expected });
  });

  it('describes an empty list', () => {
    expect(paginateArray([], { limit: 50, offset: 0 }).pagination).toEqual({
      total: 0, limit: 50, offset: 0, count: 0, hasMore: false, nextOffset: null,
    });
  });
});

type Handler = (request: NextRequest) => Promise<Response>;

/** Call a route and read its page, wherever the route keeps the metadata. */
async function call(handler: Handler, path: string, key: string | null) {
  const res = await handler(new NextRequest(`http://localhost${path}`));
  expect(res.status).toBe(200);
  const text = await res.text();
  const body = JSON.parse(text);
  if (key === null) {
    expect(Array.isArray(body)).toBe(true);
    const pagination = JSON.parse(res.headers.get('X-Pagination')!);
    expect(res.headers.get('X-Total-Count')).toBe(String(pagination.total));
    expect(res.headers.get('Access-Control-Expose-Headers')).toContain('X-Pagination');
    return { items: body, pagination, body, bytes: text.length };
  }
  return { items: body[key], pagination: body.pagination, body, bytes: text.length };
}

describe.each<[string, Handler, string | null, number, number]>([
  // path, handler, key of the rows (null: the body is the array), default, cap
  ['/api/coinpaprika/coins', paprikaCoins, null, 50, 250],
  ['/api/coinpaprika/tickers', paprikaTickers, null, 50, 250],
  ['/api/coinpaprika/exchanges', paprikaExchanges, null, 50, 250],
  ['/api/defi/dex-volumes', defiDexVolumes, null, 50, 250],
  ['/api/defi/yields', yields, null, 20, 100],
  ['/api/defi/yields?type=all', yields, null, 50, 250],
  ['/api/defi/yields/stablecoins', stablecoinYields, null, 50, 250],
  ['/api/market/categories', categories, null, 50, 250],
  ['/api/market/coins?type=list', marketCoins, 'coins', 50, 250],
  ['/api/dex-volumes', dexVolumes, 'protocols', 50, 250],
])('GET %s', (path, handler, key, defaultLimit, maxLimit) => {
  const at = (query: string) => call(handler, `${path}${path.includes('?') ? '&' : '?'}${query}`, key);

  it('returns one page by default', async () => {
    const { items, pagination, bytes } = await call(handler, path, key);
    expect(items).toHaveLength(defaultLimit);
    expect(pagination).toEqual({
      total: TOTAL, limit: defaultLimit, offset: 0, count: defaultLimit, hasMore: true, nextOffset: defaultLimit,
    });
    expect(bytes).toBeLessThan(150_000);
  });

  it('caps the limit', async () => {
    const { items, pagination } = await at('limit=9999');
    expect(items).toHaveLength(maxLimit);
    expect(pagination.limit).toBe(maxLimit);
  });

  it('pages without gaps or repeats', async () => {
    const all = (await at('limit=30')).items;
    const first = (await at('limit=15')).items;
    const byOffset = (await at('limit=15&offset=15')).items;
    const byPage = (await at('per_page=15&page=2')).items;
    expect([...first, ...byOffset]).toEqual(all);
    expect(byPage).toEqual(byOffset);
  });

  it('ends the last page', async () => {
    const { items, pagination } = await at('limit=50&offset=990');
    expect(items).toHaveLength(10);
    expect(pagination).toMatchObject({ count: 10, hasMore: false, nextOffset: null });
  });
});

describe('GET /api/market/coins', () => {
  it('pages through the top 250 and keeps `total` as the number of rows sent', async () => {
    const { items, body, pagination } = await call(marketCoins, '/api/market/coins', 'coins');
    expect(items).toHaveLength(50);
    expect(body.total).toBe(50);
    expect(pagination).toMatchObject({ total: 250, hasMore: true, nextOffset: 50 });

    const capped = await call(marketCoins, '/api/market/coins?type=top&limit=9999', 'coins');
    expect(capped.items).toHaveLength(250);
    expect(capped.pagination.hasMore).toBe(false);
  });

  it('keeps `total` as the size of the whole list for type=list', async () => {
    const { body } = await call(marketCoins, '/api/market/coins?type=list', 'coins');
    expect(body.total).toBe(TOTAL);
  });

  it('still refuses an unknown type', async () => {
    const res = await marketCoins(new NextRequest('http://localhost/api/market/coins?type=nope'));
    expect(res.status).toBe(400);
  });
});

describe('GET /api/dex-volumes', () => {
  it('keeps the totals of every protocol on each page', async () => {
    const { body } = await call(dexVolumes, '/api/dex-volumes?offset=50', 'protocols');
    expect(body.totalVolume24h).toBe(500_500);
    expect(body.timestamp).toEqual(expect.any(String));
  });

  it.each([['5', 5], ['9999', 250], ['-5', 1], ['abc', 20]])('bounds top=%s', async (top, count) => {
    const { items, body, pagination } = await call(dexVolumes, `/api/dex-volumes?top=${top}`, 'dexes');
    expect(items).toHaveLength(count);
    expect(body.count).toBe(count);
    expect(pagination.total).toBe(TOTAL);
  });
});
