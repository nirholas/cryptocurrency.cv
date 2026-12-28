import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock('@/lib/resilient-fetch', async (original) => ({
  ...(await original<object>()),
  resilientFetchResponse: mocks.fetch,
}));

import { newsCache, staleCache } from '@/lib/cache';
import { GET as citations, POST as addCitation } from '../citations/route';
import { GET as listKeys, POST as createKey } from '../keys/route';
import { GET as markets, POST as bet } from '../predictions/markets/route';

const request = (path: string, body?: unknown) =>
  new NextRequest(
    `http://localhost${path}`,
    body ? { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {},
  );

const market = (id: string, volume24hr: number, extra = {}) => ({
  id,
  question: `Question ${id}`,
  outcomes: '["Yes", "No"]',
  outcomePrices: '["0.02", "0.98"]',
  volumeNum: 900.4,
  volume24hr,
  endDate: '2027-01-01T05:00:00Z',
  ...extra,
});

beforeEach(() => {
  newsCache.clear();
  staleCache.clear();
  mocks.fetch.mockResolvedValue(
    Response.json([
      { slug: 'btc-event', title: 'BTC', tags: [{ slug: 'bitcoin' }], markets: [market('1', 5), market('2', 50, { closed: true })] },
      { slug: 'eth-event', title: 'ETH', tags: [{ slug: 'ethereum' }], markets: [market('3', 20), market('4', 1, { outcomePrices: 'broken' })] },
    ]),
  );
});

describe('/api/predictions/markets', () => {
  it('lists open Polymarket markets, most traded first', async () => {
    const body = await (await markets(request('/api/predictions/markets'))).json();
    expect(body.markets.map((m: { id: string }) => m.id)).toEqual(['3', '1']);
    expect(body.markets[1]).toMatchObject({
      outcomes: [{ name: 'Yes', probability: 0.02 }, { name: 'No', probability: 0.98 }],
      url: 'https://polymarket.com/event/btc-event',
    });
    expect(body.stats).toEqual({ openMarkets: 2, volume24h: 25 });
  });

  it('filters by tag and finds one market', async () => {
    const tagged = await (await markets(request('/api/predictions/markets?tag=bitcoin'))).json();
    expect(tagged.markets).toHaveLength(1);
    expect((await (await markets(request('/api/predictions/markets?id=3'))).json()).market.event).toBe('ETH');
    expect((await markets(request('/api/predictions/markets?id=2'))).status).toBe(404);
  });

  it('answers 503 when the source is down, not with made-up markets', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.fetch.mockRejectedValue(new Error('down'));
    expect((await markets(request('/api/predictions/markets'))).status).toBe(503);
  });

  it('takes no bets', () => {
    expect(bet().status).toBe(410);
  });
});

describe('/api/citations', () => {
  it('lists no papers until real ones are added', async () => {
    const body = await (await citations(request('/api/citations?action=citing-us'))).json();
    expect(body).toMatchObject({ data: [], count: 0 });
    const res = await addCitation(request('/api/citations', { action: 'add-paper', nodeId: 'x', title: 'x', authors: [], year: 2026 }));
    expect([401, 403, 503]).toContain(res.status);
  });
});

describe('/api/keys', () => {
  it('issues no keys that nothing accepts, and lists nobody', async () => {
    for (const answer of [listKeys(), createKey()]) {
      expect(answer.status).toBe(410);
      expect(JSON.stringify(await answer.json())).not.toMatch(/cda_|"keys"/);
    }
  });
});
