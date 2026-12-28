/**
 * @vitest-environment node
 *
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getTopCoins: vi.fn(),
  getBreakingNews: vi.fn(),
  getAllAlertRules: vi.fn(),
}));

vi.mock('@/lib/market-data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/market-data')>()),
  getTopCoins: mocks.getTopCoins,
}));
vi.mock('@/lib/crypto-news', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/crypto-news')>()),
  getBreakingNews: mocks.getBreakingNews,
}));
vi.mock('@/lib/alerts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/alerts')>()),
  getAllAlertRules: mocks.getAllAlertRules,
}));

import { GET as getAirdrops } from '@/app/api/airdrops/route';
import { GET as getArchive } from '@/app/api/archive/route';
import { GET as getEvents } from '@/app/api/events/route';
import { GET as getGlossary } from '@/app/api/glossary/route';
import { GET as getUnlocks } from '@/app/api/unlocks/route';
import { clearUnlockFeedCache, getScheduledUnlocks } from '@/lib/apis/tokenunlocks';
import {
  clearArchiveV2MonthCache,
  inferSourceFromUrl,
  resolveArchiveWindow,
} from '@/lib/archive-v2';

const NOW = new Date('2026-12-27T20:10:19.197Z');
const DAY = 86_400_000;
const MIDNIGHT_UTC = /^\d{4}-\d{2}-\d{2}T00:00:00\.000Z$/;

const seconds = (iso: string) => Date.parse(iso) / 1000;

const EMISSIONS_INDEX = {
  data: [
    {
      protocolSlug: 'same-day',
      name: 'Same Day',
      circSupply: 1000,
      tokenPrice: [{ price: 1, symbol: 'DUST' }],
      unlockEvents: [
        {
          timestamp: seconds('2027-01-14T01:00:00Z'),
          cliffAllocations: [{ recipient: 'Team', amount: 1 }],
        },
      ],
    },
    {
      protocolSlug: 'arbitrum-foundation',
      name: 'Arbitrum Foundation',
      gecko_id: 'arbitrum',
      circSupply: 7_461_000_000,
      totalLocked: 2_538_000_000,
      maxSupply: 10_000_000_000,
      mcap: 752_000_000,
      tokenPrice: [{ price: 0.1, symbol: 'ARB' }],
      unlockEvents: [
        {
          timestamp: seconds('2026-12-15T10:58:00Z'),
          cliffAllocations: [{ recipient: 'Investors', amount: 1 }],
        },
        {
          timestamp: seconds('2027-01-14T21:27:42Z'),
          cliffAllocations: [
            { recipient: 'Team', amount: 56_000_000 },
            { recipient: 'Investors', amount: 36_000_000 },
          ],
        },
        {
          timestamp: seconds('2027-02-14T07:56:45Z'),
          cliffAllocations: [{ recipient: 'Team', amount: 92_000_000 }],
        },
      ],
    },
    {
      protocolSlug: 'tiny',
      name: 'Tiny',
      circSupply: 1000,
      tokenPrice: [{ price: 1, symbol: 'tiny' }],
      unlockEvents: [
        {
          timestamp: seconds('2027-01-02T03:00:00Z'),
          cliffAllocations: [{ recipient: 'Team', amount: 100 }],
        },
      ],
    },
    { protocolSlug: 'bitcoin', name: 'Bitcoin', tokenPrice: [{ price: 1, symbol: 'BTC' }], unlockEvents: [] },
  ],
};

const ARCHIVE_STATS = {
  version: '2.0.0',
  total_articles: 4,
  first_article_date: '2017-09-23T10:00:42.000Z',
  last_article_date: '2025-12-03T10:28:51.000Z',
  sources: { odaily: 3, unknown: 1 },
  tickers: { BTC: 3 },
};

function archived(id: string, seen: string, extra: Record<string, unknown> = {}) {
  return JSON.stringify({
    id,
    title: id,
    pub_date: seen,
    first_seen: seen,
    source: 'Odaily',
    source_key: 'odaily',
    tickers: ['BTC'],
    sentiment: { score: 0, label: 'neutral', confidence: 0.5 },
    ...extra,
  });
}

const ARCHIVE_MONTHS: Record<string, string> = {
  '2025-11': [
    archived('too-old', '2025-11-01T10:00:00.000Z'),
    archived('nov', '2025-11-20T10:00:00.000Z', {
      source: 'Unknown',
      source_key: 'unknown',
      link: 'https://www.coindesk.com/markets/story',
    }),
    // The dataset leaves `tickers` out when it found none
    archived('no-tickers', '2025-11-21T10:00:00.000Z', { tickers: undefined }),
  ].join('\n'),
  '2025-12': archived('dec', '2025-12-03T10:28:51.000Z'),
};

/** Upstreams as they answer today; `down` lists the ones that fail. */
function stubUpstreams({ down = [] as string[] } = {}) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input);
    if (down.some((part) => url.includes(part))) throw new TypeError('fetch failed');
    if (url.includes('emissionsIndex')) return Response.json(EMISSIONS_INDEX);
    if (url.endsWith('/meta/stats.json')) return Response.json(ARCHIVE_STATS);
    const month = /articles\/(\d{4}-\d{2})\.jsonl$/.exec(url)?.[1];
    if (month) {
      return ARCHIVE_MONTHS[month]
        ? new Response(ARCHIVE_MONTHS[month])
        : new Response('', { status: 404 });
    }
    throw new Error(`unexpected fetch: ${url}`);
  });
}

type Handler = (request: NextRequest) => Promise<Response>;

async function call(handler: Handler, path: string) {
  const response = await handler(new NextRequest(`http://localhost${path}`));
  return { status: response.status, headers: response.headers, body: await response.json() };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  vi.stubEnv('DATABASE_URL', '');
  vi.stubEnv('POSTGRES_URL', '');
  clearArchiveV2MonthCache();
  clearUnlockFeedCache();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('GET /api/glossary', () => {
  it.each(['term', 'q', 'search'])('finds a term through ?%s=', async (param) => {
    const { body } = await call(getGlossary, `/api/glossary?${param}=impermanent+loss`);
    expect(body.terms[0].term).toBe('Impermanent Loss');
    expect(body.terms.some((t: { term: string }) => t.term === 'HODL')).toBe(false);
  });

  it('ranks exact and prefix term matches above definition matches', async () => {
    const { body } = await call(getGlossary, '/api/glossary?term=STAKING');
    const names = body.terms.map((t: { term: string }) => t.term);
    expect(names[0]).toBe('Staking');
    expect(names[1]).toBe('Liquid Staking');
  });

  it('filters by category, including the names MCP clients send', async () => {
    const nft = await call(getGlossary, '/api/glossary?category=nft');
    expect(nft.body.terms.map((t: { term: string }) => t.term)).toEqual(['NFT']);
    const defi = await call(getGlossary, '/api/glossary?category=defi&term=loan');
    expect(defi.body.total).toBeGreaterThan(0);
    expect(new Set(defi.body.terms.map((t: { category: string }) => t.category))).toEqual(
      new Set(['DeFi']),
    );
  });

  it('returns nothing for an unknown term, and has no duplicate terms', async () => {
    expect((await call(getGlossary, '/api/glossary?term=zzzz')).body.terms).toEqual([]);
    const { body } = await call(getGlossary, '/api/glossary');
    const names = body.terms.map((t: { term: string }) => t.term.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
  });
});

describe('GET /api/airdrops', () => {
  const closesAt = (deadline: string) =>
    Date.parse(deadline.length === 10 ? `${deadline}T23:59:59.999Z` : deadline);

  // The later dates check that entries expire without anyone editing the list
  it.each(['2026-12-27T20:10:00Z', '2026-12-31T08:00:01Z', '2027-01-22T12:00:00Z', '2027-06-01T00:00:00Z'])(
    'never lists a closed claim as active, and counts add up, at %s',
    async (now) => {
      vi.setSystemTime(new Date(now));
      const active = (await call(getAirdrops, '/api/airdrops?status=active')).body;
      for (const airdrop of active.airdrops) {
        expect(airdrop.status).toBe('active');
        if (airdrop.claimDeadline) {
          expect(closesAt(airdrop.claimDeadline)).toBeGreaterThanOrEqual(Date.now());
        }
      }

      const { body } = await call(getAirdrops, '/api/airdrops');
      const { counts } = body;
      expect(counts.active + counts.upcoming + counts.expired).toBe(counts.all);
      expect(body.total).toBe(body.airdrops.length);
      expect(body.total).toBe(counts.all);
      expect(active.total).toBe(active.airdrops.length);
      expect(active.total).toBe(counts.active);
      expect(active.counts).toEqual(counts);
    },
  );

  it('keeps a date-only deadline open through the end of that day', async () => {
    vi.setSystemTime(new Date('2027-01-22T23:00:00Z'));
    const open = await call(getAirdrops, '/api/airdrops?status=active');
    expect(open.body.airdrops.map((a: { id: string }) => a.id)).toEqual(['grass-stage-2']);
    vi.setSystemTime(new Date('2027-01-23T00:00:00Z'));
    const closed = await call(getAirdrops, '/api/airdrops?status=active');
    expect(closed.body.airdrops).toEqual([]);
  });

  it('drops launched tokens and accepts "ended" for expired', async () => {
    const { body } = await call(getAirdrops, '/api/airdrops');
    const tokens = body.airdrops.map((a: { token: string }) => a.token);
    for (const token of ['BERA', 'MON', 'SCR']) expect(tokens).not.toContain(token);
    const ended = await call(getAirdrops, '/api/airdrops?status=ended');
    expect(ended.body.total).toBe(body.counts.expired);
    expect(ended.body.total).toBeGreaterThan(0);
  });
});

describe('GET /api/unlocks', () => {
  it('returns calendar dates from DefiLlama, merged per day and valued', async () => {
    stubUpstreams();
    const { body } = await call(getUnlocks, '/api/unlocks');
    expect(body.source).toBe('defillama');
    expect(body.unlocks.map((u: { symbol: string }) => u.symbol)).toEqual(['TINY', 'ARB', 'DUST']);
    const arb = body.unlocks[1];
    expect(arb.name).toBe('Arbitrum');
    expect(arb.nextUnlock.date).toBe('2027-01-14T00:00:00.000Z');
    expect(arb.nextUnlock.amount).toBe(92_000_000);
    expect(arb.nextUnlock.valueUsd).toBeCloseTo(9_200_000);
    expect(arb.impact).toBe('low');
    expect(body.unlocks[0].impact).toBe('high');
  });

  it('honors days, project and calendar', async () => {
    const fetchSpy = stubUpstreams();
    const soon = await call(getUnlocks, '/api/unlocks?days=7');
    expect(soon.body.unlocks.map((u: { symbol: string }) => u.symbol)).toEqual(['TINY']);

    for (const project of ['arbitrum', 'ARB', 'arbitrum-foundation']) {
      const { body } = await call(getUnlocks, `/api/unlocks?project=${project}`);
      expect(body.schedule.map((e: { date: string }) => e.date)).toEqual([
        '2027-01-14T00:00:00.000Z',
        '2027-02-14T00:00:00.000Z',
      ]);
    }
    expect((await call(getUnlocks, '/api/unlocks?project=nope')).status).toBe(404);

    const calendar = await call(getUnlocks, '/api/unlocks?calendar=true');
    expect(calendar.body.calendar).toHaveLength(3);
    // One download serves every request for an hour
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('falls back to fixed calendar days when DefiLlama is down', async () => {
    stubUpstreams({ down: ['llama.fi'] });
    const { body, headers } = await call(getUnlocks, '/api/unlocks');
    expect(body.source).toBe('schedule_fallback');
    expect(headers.get('cache-control')).toContain('s-maxage=60,');
    expect(
      Object.fromEntries(
        body.unlocks.map((u: { symbol: string; nextUnlock: { date: string } }) => [
          u.symbol,
          u.nextUnlock.date,
        ]),
      ),
    ).toEqual({
      SUI: '2027-01-01T00:00:00.000Z',
      APT: '2027-01-12T00:00:00.000Z',
      STRK: '2027-01-15T00:00:00.000Z',
      ARB: '2027-01-16T00:00:00.000Z',
    });
  });

  it('does not move the dates with the clock', async () => {
    stubUpstreams({ down: ['llama.fi'] });
    const dates = async () => {
      const { body } = await call(getUnlocks, '/api/unlocks');
      return body.unlocks.map((u: { nextUnlock: { date: string } }) => u.nextUnlock.date);
    };
    const first = await dates();
    for (const date of first) {
      expect(date).toMatch(MIDNIGHT_UTC);
      expect(date).not.toBe(new Date(NOW.getTime() + 7 * DAY).toISOString());
    }
    vi.setSystemTime(new Date(NOW.getTime() + 3 * 3_600_000 + 17));
    expect(await dates()).toEqual(first);
  });

  it('stops listing a schedule after its last unlock', () => {
    const symbols = (iso: string) => getScheduledUnlocks(new Date(iso)).map((p) => p.symbol);
    expect(symbols('2027-03-16T12:00:00Z')).toContain('ARB');
    expect(symbols('2027-03-17T00:00:00Z')).not.toContain('ARB');
  });
});

describe('GET /api/events', () => {
  it.each([7, 30, 90])('returns only upcoming events within %i days', async (days) => {
    stubUpstreams();
    const { body } = await call(getEvents, `/api/events?days=${days}`);
    const today = Date.parse('2026-12-27');
    for (const event of body.events) {
      expect(Date.parse(event.endDate ?? event.date)).toBeGreaterThanOrEqual(today);
      expect(Date.parse(event.date)).toBeLessThanOrEqual(today + days * DAY);
    }
    if (days >= 30) {
      const ids = body.events.map((e: { id: string }) => e.id);
      expect(ids).toContain('glamsterdam');
      expect(ids).toContain('unlock-arbitrum-foundation-2027-01-14');
      // Worth $100, so left to /api/unlocks
      expect(ids.some((id: string) => id.startsWith('unlock-tiny'))).toBe(false);
    }
  });

  it('has events for ?days=30 all through 2027, even without live unlocks', async () => {
    stubUpstreams({ down: ['llama.fi'] });
    for (let month = 0; month < 12; month++) {
      vi.setSystemTime(new Date(Date.UTC(2027, month, 1)));
      const { body } = await call(getEvents, '/api/events?days=30');
      expect(body.events.length).toBeGreaterThan(0);
    }
  });

  it('accepts the categories MCP clients send', async () => {
    const fetchSpy = stubUpstreams();
    const upgrades = await call(getEvents, '/api/events?category=hardfork');
    expect(upgrades.body.events.map((e: { id: string }) => e.id)).toEqual(['glamsterdam']);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect((await call(getEvents, '/api/events?category=all')).body.total).toBeGreaterThan(20);
    const unlocks = await call(getEvents, '/api/events?category=unlock');
    expect(unlocks.body.total).toBe(1);
  });

  it('keeps a multi-day event until its last day ends, with unique ids', async () => {
    stubUpstreams();
    vi.setSystemTime(new Date('2027-05-06T23:00:00Z'));
    const { body } = await call(getEvents, '/api/events');
    const ids = body.events.map((e: { id: string }) => e.id);
    expect(ids[0]).toBe('consensus-2027');
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('GET /api/archive', () => {
  it('defaults to the latest 30 days the archive holds', async () => {
    stubUpstreams();
    const { body } = await call(getArchive, '/api/archive?ticker=BTC');
    expect(body.count).toBeGreaterThan(0);
    expect(body.articles.map((a: { id: string }) => a.id)).toEqual(['dec', 'nov']);
    expect(body.archiveRange).toEqual({ earliest: '2017-09-23', latest: '2025-12-03' });
    expect(body.window).toEqual({ start_date: '2025-11-03', end_date: '2025-12-03' });
    expect(body.note).toContain('2025-11-03 to 2025-12-03');
  });

  it('leaves explicit dates alone but still reports the range', async () => {
    stubUpstreams();
    const { body } = await call(
      getArchive,
      '/api/archive?start_date=2025-11-01&end_date=2025-11-02',
    );
    expect(body.articles.map((a: { id: string }) => a.id)).toEqual(['too-old']);
    expect(body.archiveRange.latest).toBe('2025-12-03');
    expect(body.note).toBe('The archive covers 2017-09-23 to 2025-12-03.');
  });

  it('runs 30 days from a single date', () => {
    const range = { earliest: '2017-09-23', latest: '2025-12-03' };
    expect(resolveArchiveWindow({ endDate: '2020-03-31' }, range)).toMatchObject({
      startDate: '2020-03-01',
      endDate: '2020-03-31',
    });
    expect(resolveArchiveWindow({ startDate: '2020-03-01' }, range)).toMatchObject({
      startDate: '2020-03-01',
      endDate: '2020-03-31',
    });
  });

  it('attributes unknown sources from the article URL and makes them searchable', async () => {
    stubUpstreams();
    const { body } = await call(getArchive, '/api/archive?source=coindesk');
    expect(body.articles).toHaveLength(1);
    expect(body.articles[0]).toMatchObject({ source: 'CoinDesk', source_key: 'coindesk' });
  });

  it.each([
    ['https://markets.coindesk.com/x', 'CoinDesk'],
    ['https://news.example.co.uk/x', 'Example'],
    ['https://example.org', 'Example'],
    ['http://127.0.0.1/x', undefined],
    ['javascript:alert(1)', undefined],
    ['not a url', undefined],
    [undefined, undefined],
  ])('infers a source from %s', (url, name) => {
    expect(inferSourceFromUrl(url)?.name).toBe(name);
  });

  it('explains what is left under "unknown" in the stats', async () => {
    stubUpstreams();
    const { body } = await call(getArchive, '/api/archive?stats=true');
    expect(body.stats.total_articles).toBe(4);
    expect(body.archiveRange.latest).toBe('2025-12-03');
    expect(body.note).toContain('1 articles');
  });
});

describe('GET /api/alerts', () => {
  const coin = (id: string, change: number) => ({
    id,
    symbol: id.slice(0, 3),
    name: id,
    current_price: 1,
    price_change_percentage_24h: change,
    market_cap_rank: 1,
  });
  const story = {
    title: 'Exchange halts withdrawals',
    link: 'https://example.com/story',
    pubDate: '2026-12-27T19:30:00.000Z',
    source: 'Example',
    category: 'general',
  };

  /** A fresh module per test: the route keeps its alerts for two minutes. */
  async function alerts(path = '/api/alerts') {
    vi.resetModules();
    const { GET } = await import('@/app/api/alerts/route');
    return { GET, ...(await call(GET, path)) };
  }

  beforeEach(() => {
    mocks.getAllAlertRules.mockReset().mockResolvedValue([]);
    mocks.getTopCoins
      .mockReset()
      .mockResolvedValue([coin('bitcoin', 1.2), coin('solana', -12.3), coin('ethereum', 5.5)]);
    mocks.getBreakingNews.mockReset().mockResolvedValue({ articles: [story] });
  });

  it('returns live market and news alerts when no rules exist', async () => {
    const { body, GET } = await alerts();
    expect(body.total).toBe(3);
    expect(body.alerts.every((a: { type: string }) => a.type === 'market_auto')).toBe(true);
    expect(body.alerts.map((a: { title: string }) => a.title)).toEqual([
      'SOL down 12.3% in 24h',
      'ETH up 5.5% in 24h',
      'Exchange halts withdrawals',
    ]);

    await call(GET, '/api/alerts');
    expect(mocks.getTopCoins).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date(NOW.getTime() + 2 * 60_000 + 1));
    await call(GET, '/api/alerts');
    expect(mocks.getTopCoins).toHaveBeenCalledTimes(2);
  });

  it('still has alerts on a quiet day or when one source fails', async () => {
    mocks.getTopCoins.mockResolvedValue([coin('bitcoin', 0.4)]);
    mocks.getBreakingNews.mockRejectedValueOnce(new Error('down'));
    const { body, GET } = await alerts();
    expect(body.alerts).toHaveLength(1);
    expect(body.alerts[0].severity).toBe('info');
    // The failed source is asked again after 15 seconds, not two minutes
    vi.setSystemTime(new Date(NOW.getTime() + 15_001));
    expect((await call(GET, '/api/alerts')).body.total).toBe(2);
  });

  it('marks alerts built from last-known prices as stale', async () => {
    vi.resetModules();
    const { markStale } = await import('@/lib/coingecko');
    mocks.getTopCoins.mockResolvedValue(markStale([coin('solana', -12.3)]));
    const { GET } = await import('@/app/api/alerts/route');
    const { body } = await call(GET, '/api/alerts');
    expect(body.alerts[0].data._stale).toBe(true);
    expect(body.alerts[0].message).toContain('last known price');
  });

  it('retries at once instead of caching an empty result', async () => {
    mocks.getTopCoins.mockResolvedValueOnce([]);
    mocks.getBreakingNews.mockResolvedValueOnce({ articles: [] });
    const { body, GET } = await alerts();
    expect(body.alerts).toEqual([]);
    expect(body.note).toBeTruthy();
    expect((await call(GET, '/api/alerts')).body.total).toBe(3);
  });

  it('returns custom rules when there are any, and an honest list for action=rules', async () => {
    expect((await alerts('/api/alerts?action=rules')).body).toEqual({ alerts: [], total: 0 });
    mocks.getAllAlertRules.mockResolvedValue([{ id: 'rule-1', name: 'BTC above 100k' }]);
    const { body } = await alerts();
    expect(body.alerts).toEqual([{ id: 'rule-1', name: 'BTC above 100k' }]);
    expect(mocks.getTopCoins).not.toHaveBeenCalled();
  });
});
