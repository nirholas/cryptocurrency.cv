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
 * Story lookup across instances, and strict `limit` on the provenance routes.
 *
 * Only the feed and Redis are replaced. The feed double keeps the behaviour that
 * caused the original bug: `getLatestNews` clamps its `limit` argument to 50 and
 * honours `perPage`.
 */

import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { newsCache, staleCache } from '@/lib/cache';

import { articleStoryId, clusterStories, isSyntheticPost } from '../index';
import type { ProvenanceInput } from '../types';
import { FIXTURE_NOW, LABELLED_CORPUS } from './fixtures';

const world = vi.hoisted(() => ({
  feed: [] as unknown[],
  feedCalls: 0,
  redisUp: false,
  redis: new Map<string, string>(),
}));

vi.mock('@/lib/crypto-news', () => ({
  getLatestNews: async (limit = 10, _source?: string, options?: { perPage?: number }) => {
    world.feedCalls++;
    const size = options?.perPage || Math.min(Math.max(1, limit), 50);
    return { articles: world.feed.slice(0, size), totalCount: world.feed.length };
  },
}));

vi.mock('@/lib/redis', async () => {
  const { newsCache: memory } = await import('@/lib/cache');
  return {
    redisGet: async (key: string) => {
      const stored = world.redisUp ? world.redis.get(key) : undefined;
      return stored ? JSON.parse(stored) : memory.get(key);
    },
    redisSet: async (key: string, value: unknown, ttl: number) => {
      memory.set(key, value, ttl);
      if (world.redisUp) world.redis.set(key, JSON.stringify(value));
      return true;
    },
  };
});

import { GET as getStories } from '@/app/api/stories/route';
import { GET as getStoryById } from '@/app/api/stories/[id]/route';
import { GET as getLeaderboard } from '@/app/api/sources/leaderboard/route';
import { GET as getOrigins, POST as postOrigins } from '@/app/api/origins/route';

const minutesAgo = (minutes: number) =>
  new Date(FIXTURE_NOW.getTime() - minutes * 60_000).toISOString();

function article(source: string, minutes: number, title: string, extra: Partial<ProvenanceInput> = {}) {
  const sourceKey = source.toLowerCase().replace(/\W/g, '');
  return {
    title,
    description: '',
    link: `https://${sourceKey}.example/${encodeURIComponent(title.slice(0, 40))}`,
    pubDate: minutesAgo(minutes),
    source,
    sourceKey,
    category: 'general',
    ...extra,
  };
}

const SYNTHETIC = [
  article('Etherscan', 0, '⛽ ETH Gas: 🐢 0.0642 | 🚶 0.0642 | 🚀 0.0706 Gwei', {
    link: 'https://etherscan.io/gastracker',
  }),
  article('Alternative.me', 0, '😟 Crypto Fear & Greed Index: 27 (Fear)'),
  article('TradingView Crypto Ideas', 0, 'BTCUSDT.P long setup into the weekly close'),
  article('TradingView Crypto Ideas', 0, 'Bitcoin is down 42%. What came next?', {
    link: 'https://www.tradingview.com/chart/BTCUSD/abc-Bitcoin/',
  }),
];

/** Newer than every labelled story, so a 50-article window contains no cluster. */
const FILLER = Array.from({ length: 60 }, (_, i) =>
  article(`Filler ${i}`, 1, `Zq${i}alpha zq${i}beta zq${i}gamma zq${i}delta`),
);

const byDate = (articles: ProvenanceInput[]) =>
  [...articles].sort((a, b) => Date.parse(b.pubDate) - Date.parse(a.pubDate));

const url = (path: string) => new NextRequest(`https://cryptocurrency.cv${path}`);

async function listStories(query = '') {
  const response = await getStories(url(`/api/stories${query}`));
  expect(response.status).toBe(200);
  return response.json();
}

const lookup = (id: string) =>
  getStoryById(url(`/api/stories/${id}`), { params: Promise.resolve({ id }) });

/** What a request landing on another instance sees: nothing in memory. */
function switchInstance() {
  newsCache.clear();
  staleCache.clear();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: FIXTURE_NOW });
  switchInstance();
  world.redis.clear();
  world.redisUp = false;
  world.feedCalls = 0;
  world.feed = byDate([...SYNTHETIC, ...FILLER, ...LABELLED_CORPUS]);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('story lookup', () => {
  it('resolves every listed id, exclusives included, after the memory cache is cleared', async () => {
    const { stories } = await listStories('?min_outlets=1&limit=10');
    expect(stories).toHaveLength(10);
    expect(stories.some((s: { outletCount: number }) => s.outletCount === 1)).toBe(true);

    for (const story of stories) {
      switchInstance();
      const response = await lookup(story.id);
      expect(response.status, story.title).toBe(200);
      expect((await response.json()).story.id).toBe(story.id);
    }
  });

  it('serves a story from memory without fetching the feed again', async () => {
    const { stories } = await listStories('?min_outlets=1&limit=5');
    const calls = world.feedCalls;
    for (const story of stories) expect((await lookup(story.id)).status).toBe(200);
    expect(world.feedCalls).toBe(calls);
  });

  it('serves a story from Redis when another instance listed it and the feed moved on', async () => {
    world.redisUp = true;
    const { stories } = await listStories('?limit=1');
    switchInstance();
    world.feed = [];
    expect((await lookup(stories[0].id)).status).toBe(200);
  });

  it('derives the same ids whatever order the feed arrives in', () => {
    const ids = (corpus: ProvenanceInput[]) =>
      clusterStories(corpus, { now: FIXTURE_NOW, minOutlets: 1 }).stories.map((s) => s.id);
    expect(ids([...LABELLED_CORPUS].reverse())).toEqual(ids(LABELLED_CORPUS));
  });

  it('keeps an old id working when an earlier report renames the story', async () => {
    const { stories } = await listStories('?limit=1');
    switchInstance();
    world.feed = byDate([
      ...LABELLED_CORPUS,
      article('Early Wire', 230, "BlackRock's bitcoin ETF takes record $1.2 billion daily inflow", {
        description: 'The iShares Bitcoin Trust saw its largest single session inflow since launch.',
      }),
    ]);
    const response = await lookup(stories[0].id);
    expect(response.status).toBe(200);
    const { story } = await response.json();
    expect(story.originator.source).toBe('Early Wire');
    expect(story.id).not.toBe(stories[0].id);
  });

  it('does not give unrelated Chinese headlines one id', () => {
    const link = 'https://example.test/a';
    expect(articleStoryId({ title: '比特币 BTC 突破 70000', link })).not.toBe(
      articleStoryId({ title: '巨鲸买入 BTC 70000', link }),
    );
  });

  it('still answers 404 for an unknown id, uncached, and for names on Object.prototype', async () => {
    const response = await lookup('zzzzzzzzzzzz');
    expect(response.status).toBe(404);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect((await lookup('constructor')).status).toBe(404);
  });

  it('does not cluster the feed again for every unknown id', async () => {
    await lookup('zzzzzzzzzzzz');
    const calls = world.feedCalls;
    await lookup('yyyyyyyyyyyy');
    expect(world.feedCalls).toBe(calls);
  });
});

describe('GET /api/stories', () => {
  it('applies limit to exclusives and leaves out tickers and chart posts', async () => {
    const body = await listStories('?min_outlets=1&limit=10');
    expect(body.count).toBe(10);
    expect(body.stories).toHaveLength(10);
    expect(body.meta.total).toBeGreaterThan(10);

    const all = await listStories('?min_outlets=1&limit=300');
    for (const story of all.stories) {
      expect(story.title).not.toMatch(/ETH Gas|Fear & Greed|USDT\.P|What came next/);
    }
  });

  it('applies limit to clusters', async () => {
    expect((await listStories('?minOutlets=2&limit=3')).stories).toHaveLength(3);
  });

  it('finds stories beyond the 50 newest articles, and defaults to two outlets', async () => {
    const { stories } = await listStories();
    expect(stories.length).toBeGreaterThanOrEqual(7);
    for (const story of stories) expect(story.outletCount).toBeGreaterThanOrEqual(2);
  });

  it('counts the articles of filtered-out stories as unclustered', async () => {
    const { stories, meta } = await listStories();
    const grouped = stories.reduce((n: number, s: { appearances: [] }) => n + s.appearances.length, 0);
    expect(grouped + meta.unclustered).toBe(meta.analysed);
  });
});

describe('clustering quality', () => {
  const pair = [
    article('The Defiant', 200, 'Paribu Reopens Withdrawals After $13.6 Million Hack', {
      description: 'The Turkish exchange restored service and said customer balances are intact.',
    }),
    article('Unchained', 20, "Turkey's Paribu Is Back to Full Service, Will Absorb $13.6 Million Hot Wallet Loss", {
      description: 'Withdrawals resumed after the exploit drained one of its wallets on Tuesday.',
    }),
  ];
  const outletsFor = (articles: ProvenanceInput[]) =>
    clusterStories([...LABELLED_CORPUS, ...articles], { now: FIXTURE_NOW, minOutlets: 1 }).stories.find(
      (s) => s.appearances.some((a) => a.link === articles[0].link),
    )?.outletCount;

  it('groups two loosely worded reports that share the parties and the action', () => {
    expect(outletsFor(pair)).toBe(2);
  });

  it('does not extend that to reports more than a day apart', () => {
    expect(outletsFor([pair[0], { ...pair[1], pubDate: minutesAgo(200 + 25 * 60) }])).toBe(1);
  });

  it.each([
    ['Crypto Fear & Greed Index sinks to extreme fear as bitcoin slides', false],
    ['Ethereum gas fees fall to a five-year low', false],
    ['TradingView adds on-chain data for Solana tokens', false],
    ['RLUSD supply passes $2 billion', false],
    ['BTCUSDT | 4H Technical Outlook', true],
    ['Bitcoin weekly levels - TradingView', true],
  ])('%s: synthetic %s', (title, expected) => {
    expect(isSyntheticPost({ title, link: 'https://example.test/x' })).toBe(expected);
  });

  it('says the originator published before the others, not after', () => {
    const { stories } = clusterStories(LABELLED_CORPUS, { now: FIXTURE_NOW });
    expect(stories[0].confidenceReason).toContain('published 40m before the next outlet');
  });
});

describe('GET /api/sources/leaderboard', () => {
  it('applies limit and reports real origination figures', async () => {
    const response = await getLeaderboard(url('/api/sources/leaderboard?limit=5'));
    expect(response.status).toBe(200);
    const { count, sources, meta } = await response.json();
    expect(count).toBe(5);
    expect(sources).toHaveLength(5);
    expect(meta.total).toBeGreaterThan(5);

    expect(sources[0].sourceKey).toBe('theblock');
    expect(sources[0].originated).toBeGreaterThan(0);
    expect(sources[0].originationRate).toBeGreaterThan(0);
    for (const source of sources) expect(source.originated + source.followed).toBeGreaterThan(0);
    expect(sources.some((s: { medianLag: string | null }) => s.medianLag !== null)).toBe(true);
  });

  it('counts an outlet once per story, however often it updated its report', async () => {
    const figures = async () => {
      switchInstance();
      const response = await getLeaderboard(url('/api/sources/leaderboard'));
      const { sources } = await response.json();
      return sources.find((s: { sourceKey: string }) => s.sourceKey === 'theblock');
    };
    const before = await figures();
    const first = LABELLED_CORPUS[0];
    world.feed = byDate([
      ...(world.feed as ProvenanceInput[]),
      { ...first, title: `${first.title}, update`, link: `${first.link}-2`, pubDate: minutesAgo(100) },
    ]);
    const after = await figures();
    expect(after.articles).toBe(before.articles + 1);
    expect(after.originated).toBe(before.originated);
  });
});

describe('GET /api/origins', () => {
  interface Tracked {
    title: string;
    originalSources: Array<{ name: string; type: string; method: string; link?: string }>;
  }
  const analyse = async (feed: ProvenanceInput[], query = '?limit=5') => {
    world.feed = feed;
    const response = await getOrigins(url(`/api/origins${query}`));
    expect(response.status).toBe(200);
    return response.json();
  };

  it('tracks citations, primary hosts and clusters, and skips tickers', async () => {
    const feed = [
      ...SYNTHETIC,
      article('Outlet A', 1, 'Stablecoin transfers hit a record', {
        description: 'Volume doubled in a year, according to Etherealize co-founder Danny Ryan.',
      }),
      article('Outlet B', 2, 'Exchange hackers used stolen laptops, WSJ reports'),
      article('Arbitrum DAO', 3, 'Proposal: renew the grants programme', {
        link: 'https://forum.arbitrum.foundation/t/1',
      }),
      article('Outlet C', 4, 'Whale buys the dip in size'),
      article('Outlet D', 5, '数据：巨鲸回购 ETH', { description: '据 Lookonchain 监测，巨鲸正在回购。' }),
    ];
    const body = await analyse(feed);
    expect(body.analyzed).toBe(5);
    expect(body.summary.percentageTracked).toBe(80);
    expect(body.untracked.map((a: Tracked) => a.title)).toEqual(['Whale buys the dip in size']);

    const names = body.articles.map((a: Tracked) => a.originalSources[0].name);
    expect(names).toEqual([
      'Etherealize co-founder Danny Ryan',
      'The Wall Street Journal',
      'Arbitrum DAO',
      'Lookonchain',
    ]);
  });

  it('credits the first outlet of a multi-outlet story on every member', async () => {
    const body = await analyse(byDate(LABELLED_CORPUS), '?q=blackrock&limit=5');
    expect(body.summary.percentageTracked).toBe(100);
    const methods = body.articles.map((a: Tracked) => a.originalSources[0].method);
    expect(methods.filter((m: string) => m === 'first-publisher')).toHaveLength(1);
    expect(methods.filter((m: string) => m === 'cluster')).toHaveLength(4);
    for (const a of body.articles as Tracked[]) {
      expect(a.originalSources[0].name).toBe('The Block');
      expect(a.originalSources[0].link).toBe(LABELLED_CORPUS[0].link);
    }
  });

  it('reports 0 rather than null when nothing matched the query', async () => {
    const body = await analyse(byDate(LABELLED_CORPUS), '?q=nosuchword');
    expect(body.summary.percentageTracked).toBe(0);
  });

  const sourcesIn = async (title: string, description = '') => {
    const request = new NextRequest('https://cryptocurrency.cv/api/origins', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, description }),
    });
    const body = await (await postOrigins(request)).json();
    return body.originalSources.map((s: { name: string }) => s.name);
  };

  it.each([
    ['SEC sues derivatives venue over swaps', '', 'SEC'],
    ['Coinbase Confirms Theft of Corporate Funds', '', 'Coinbase'],
    ['Officials expect a rebuttal', 'A diplomat told Reuters the talks stalled.', 'Reuters'],
    ['Miner revenue slides', "It hit a low, per Luxor's hashprice estimate.", 'Luxor'],
    ['Token migration opens', 'The team posted on X that claims are live.', 'X (Twitter)'],
    ['Stolen data exposed', 'WalletConnect said no wallets were affected.', 'WalletConnect'],
  ])('finds the source in "%s"', async (title, description, expected) => {
    expect(await sourcesIn(title, description)).toContain(expected);
  });

  it.each([
    ['Open interest on Binance hits $7 billion', ''],
    ['Fees fall to 10 cents per transaction', 'Payments settle via Scroll.'],
    ['Czech treasury company adds bitcoin', 'The buyer spends on XRP too.'],
    ['Traders brace for volatility', 'Analysts said the range may break.'],
  ])('finds no source in "%s"', async (title, description) => {
    expect(await sourcesIn(title, description)).toEqual([]);
  });
});
