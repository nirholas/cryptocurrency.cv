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
 * What reaches the editorial feeds.
 *
 * Every upstream is replaced by a fake `fetch`, so these run the real parser,
 * aggregation, gates and routes against known articles without the network.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('next/headers', () => ({
  headers: async () => new Headers({ host: 'cryptocurrency.cv' }),
}));
vi.mock('@/lib/database', () => ({
  db: { get: async () => null, set: async () => {} },
}));

import { newsCache, staleCache } from '@/lib/cache';
import {
  getAltcoinNews,
  getBitcoinNews,
  getBreakingNews,
  getDefiNews,
  getEthereumNews,
  getFeedCategoryIds,
  getLatestNews,
  getSourceCatalog,
  getSourceContentType,
  getTrendingNews,
} from '@/lib/crypto-news';
import {
  getFeedHealthByUrl,
  isFeedQuarantined,
  recordFeedOutcome,
  resetFeedHealth,
  summarizeFeedHealth,
} from '@/lib/source-health';
import { GET as getAtom } from '@/app/api/atom/route';
import { GET as getRegulatory } from '@/app/api/regulatory/route';
import { GET as getRss } from '@/app/api/rss/route';
import { GET as getSourcesRoute } from '@/app/api/sources/route';
import { GET as getTrending } from '@/app/api/trending/route';

// ---------------------------------------------------------------------------
// Fake upstreams
// ---------------------------------------------------------------------------

interface Item {
  title: string;
  description?: string;
  minutesAgo?: number;
  link?: string;
}

const HOUR = 60;
const catalog = getSourceCatalog();
const urlOf = (key: string): string => {
  const source = catalog.find((s) => s.key === key);
  if (!source) throw new Error(`no source ${key}`);
  return source.url;
};

let feeds: Map<string, () => Response>;
let fetched: string[];

const xml = (body: string) => new Response(body, { headers: { 'Content-Type': 'text/xml' } });

function rss(items: Item[]): string {
  const rows = items.map(
    ({ title, description = '', minutesAgo = 5, link }, i) => `<item>
      <title><![CDATA[${title}]]></title>
      <link>${link ?? `https://news.example/${encodeURIComponent(title)}-${i}`}</link>
      <description><![CDATA[${description}]]></description>
      <pubDate>${new Date(Date.now() - minutesAgo * 60_000).toUTCString()}</pubDate>
    </item>`,
  );
  return `<?xml version="1.0"?><rss version="2.0"><channel>${rows.join('')}</channel></rss>`;
}

const serve = (key: string, items: Item[]) => feeds.set(urlOf(key), () => xml(rss(items)));

const TRADINGVIEW: Item = {
  title: 'BTCUSDT.P (30m) — Bullish Day-Trade Outlook',
  description: 'Bitcoin long above support. Rule: exit within 30 seconds of a break, ban FOMO.',
  minutesAgo: 1,
  link: 'https://www.tradingview.com/chart/BTCUSDT.P/abc/',
};
const NFL: Item = {
  title: 'Jaguars vs. Cowboys Sunday Night Football Predictions, Picks, and Odds',
  description: 'Bet on the NFL with crypto at these DeFi sportsbooks.',
  minutesAgo: 2,
};
const GUARDIAN_AI: Item = {
  title: 'If AI is so good, why is no one using it?',
  description: 'Companies have spent billions on chatbots.',
  minutesAgo: 2,
};
const DW_CONCERT: Item = {
  title: 'Several dead after concert crush at Paris stadium',
  description: 'Police have opened an investigation.',
  minutesAgo: 2,
};

const titles = (r: { articles: Array<{ title: string }> }) => r.articles.map((a) => a.title);
const sourceKeys = (r: { articles: Array<{ sourceKey: string }> }) =>
  r.articles.map((a) => a.sourceKey);
const request = (path: string) => new NextRequest(`https://cryptocurrency.cv${path}`);

beforeEach(() => {
  newsCache.clear();
  staleCache.clear();
  resetFeedHealth();
  fetched = [];
  feeds = new Map();

  serve('tradingview_crypto', [TRADINGVIEW]);
  serve('defirate', [NFL]);
  serve('guardian_tech', [GUARDIAN_AI]);
  serve('dw_news', [DW_CONCERT]);
  serve('coindesk', [
    { title: 'Bitcoin ETFs see $282 million rebound on Christmas Eve', minutesAgo: 10 },
    { title: 'Aave votes to expand lending markets on new chain', minutesAgo: 20 },
    { title: 'Ethereum developers set date for the next network upgrade', minutesAgo: 30 },
    { title: 'Solana and XRP lead altcoins higher after quiet week', minutesAgo: 40 },
  ]);
  feeds.set('https://api.etherscan.io/v2/api?chainid=1&module=gastracker&action=gasoracle', () =>
    Response.json({ result: { SafeGasPrice: '1', ProposeGasPrice: '2', FastGasPrice: '3' } }),
  );
  feeds.set('https://api.alternative.me/fng/?limit=1', () =>
    Response.json({
      data: [
        {
          value: '13',
          value_classification: 'Extreme Fear',
          timestamp: String(Math.floor(Date.now() / 1000) - 60),
        },
      ],
    }),
  );

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      const url = input instanceof Request ? input.url : String(input);
      fetched.push(url);
      return feeds.get(url)?.() ?? xml(rss([]));
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------

describe('synthetic sources', () => {
  it('tags chart ideas, metric tickers and broad outlets', () => {
    expect(getSourceContentType('tradingview_crypto')).toBe('chart_idea');
    expect(getSourceContentType('etherscan_gas')).toBe('metric_ticker');
    expect(getSourceContentType('fear_greed')).toBe('metric_ticker');
    expect(getSourceContentType('guardian_tech')).toBe('general_news');
    expect(getSourceContentType('defirate')).toBe('general_news');
    expect(getSourceContentType('coindesk')).toBe('editorial');
    expect(catalog.every((s) => s.contentType)).toBe(true);
  });

  it.each([
    ['getLatestNews', () => getLatestNews(50)],
    ['getLatestNews category=ethereum', () => getLatestNews(50, undefined, { category: 'ethereum' })],
    ['getBreakingNews', () => getBreakingNews(20)],
    ['getTrendingNews', () => getTrendingNews(50)],
    ['getBitcoinNews', () => getBitcoinNews(50)],
    ['getEthereumNews', () => getEthereumNews(50)],
    ['getAltcoinNews', () => getAltcoinNews(50)],
  ])('are left out of %s', async (_name, load) => {
    const result = await load();
    expect(result.articles.length).toBeGreaterThan(0);
    for (const key of ['tradingview_crypto', 'etherscan_gas', 'fear_greed']) {
      expect(sourceKeys(result)).not.toContain(key);
    }
  });

  it('come back with includeSynthetic, or when the source is named', async () => {
    const all = await getLatestNews(50, undefined, { includeSynthetic: true });
    expect(sourceKeys(all)).toEqual(expect.arrayContaining(['tradingview_crypto', 'etherscan_gas']));

    expect(titles(await getLatestNews(5, 'tradingview_crypto'))).toEqual([TRADINGVIEW.title]);
    expect(sourceKeys(await getLatestNews(5, 'etherscan_gas'))).toEqual(['etherscan_gas']);
  });

  it('are left out of /api/trending, which reports a numeric change', async () => {
    serve('coindesk', [
      { title: 'Bitcoin miners sell reserves as revenue falls', minutesAgo: 1 * HOUR },
      { title: 'Bitcoin treasury firm adds to holdings again', minutesAgo: 2 * HOUR },
      { title: 'Bitcoin slips below its weekly average price', minutesAgo: 20 * HOUR },
      { title: 'Solana validators approve the new fee market', minutesAgo: 1 * HOUR },
    ]);
    const body = await (await getTrending(request('/api/trending?hours=24'))).json();
    const topic = (name: string) =>
      body.trending.find((t: { topic: string }) => t.topic === name) as {
        count: number;
        change: number;
        recentHeadlines: string[];
      };

    expect(topic('Bitcoin').count).toBe(3);
    expect(topic('Bitcoin').change).toBe(100); // 1 earlier -> 2 recent
    expect(topic('Solana').change).toBe(0); // nothing earlier to compare with
    expect(body.trending.flatMap((t: { recentHeadlines: string[] }) => t.recentHeadlines)).not.toContain(
      TRADINGVIEW.title,
    );
  });
});

describe('off-topic articles', () => {
  it('are rejected from the general feed', async () => {
    const result = titles(await getLatestNews(50));
    for (const { title } of [NFL, GUARDIAN_AI, DW_CONCERT]) expect(result).not.toContain(title);
    expect(result).toContain('Bitcoin ETFs see $282 million rebound on Christmas Eve');
  });

  it('are rejected from the DeFi feed even when they mention DeFi', async () => {
    expect(titles(await getDefiNews(10))).toEqual([
      'Aave votes to expand lending markets on new chain',
    ]);
  });

  it('are rejected from the Bitcoin feed even from a Bitcoin source', async () => {
    serve('bitcoincom', [
      { title: 'Why nobody uses the new office chatbots anymore' },
      { title: 'Bitcoin whitepaper PDF yields a new clue' },
    ]);
    const result = titles(await getBitcoinNews(10));
    expect(result).toContain('Bitcoin whitepaper PDF yields a new clue');
    expect(result).not.toContain('Why nobody uses the new office chatbots anymore');
    expect(result).not.toContain(GUARDIAN_AI.title);
  });

  it('are not rescued by the publisher name in a WordPress footer', async () => {
    const title = 'Chip maker shares jump after strong quarter';
    serve('bitcoinmagazine', [
      { title, description: `Profit doubled.\nThe post ${title} appeared first on Bitcoin Magazine.` },
    ]);
    expect(titles(await getBitcoinNews(20))).not.toContain(title);
  });

  it('do not take genuine crypto coverage by the same outlets with them', async () => {
    serve('guardian_tech', [
      { title: 'Bitcoin falls to its lowest level this year' },
      { title: 'New cryptography standard protects your messages' },
    ]);
    const result = titles(await getLatestNews(50));
    expect(result).toContain('Bitcoin falls to its lowest level this year');
    expect(result).not.toContain('New cryptography standard protects your messages');
  });

  it('keep macro coverage in the macro category only', async () => {
    const title = 'Federal Reserve holds interest rates steady for third meeting';
    serve('federal_reserve_notes', [{ title }]);
    expect(titles(await getLatestNews(50))).not.toContain(title);
    expect(titles(await getLatestNews(50, undefined, { category: 'macro' }))).toContain(title);
  });
});

describe('limit', () => {
  it('is met after filtering when enough articles exist', async () => {
    serve(
      'tradingview_crypto',
      Array.from({ length: 30 }, (_, i) => ({ ...TRADINGVIEW, title: `BTC setup number ${i} looks bullish` })),
    );
    serve(
      'cointelegraph',
      Array.from({ length: 25 }, (_, i) => ({
        title: `Exchange ${i} lists a new token for customers`,
        minutesAgo: HOUR + i,
      })),
    );
    expect((await getLatestNews(20)).articles).toHaveLength(20);
  });

  it('is met from other sources when a category runs short of its own', async () => {
    serve(
      'cointelegraph',
      Array.from({ length: 25 }, (_, i) => ({ title: `Uniswap proposal ${i} passes the vote today` })),
    );
    expect((await getDefiNews(20)).articles).toHaveLength(20);
    const viaNews = await getLatestNews(20, undefined, { category: 'defi' });
    expect(viaNews.articles).toHaveLength(20);
  });
});

describe('feed parsing', () => {
  it('reads Atom entries', async () => {
    feeds.set(urlOf('blockworks'), () =>
      xml(`<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>B</title><entry>
        <title type="html"><![CDATA[Stablecoins move into everyday business payments]]></title>
        <link rel="enclosure" href="https://img.example/a.png"/>
        <link href="https://blockworks.com/news/stablecoins?a=1&amp;b=2"/>
        <published>${new Date(Date.now() - 60_000).toISOString()}</published>
        <summary type="html"><![CDATA[A <b>short</b> summary]]></summary>
      </entry></feed>`),
    );
    const { articles } = await getLatestNews(5, 'blockworks');
    expect(articles).toHaveLength(1);
    expect(articles[0]).toMatchObject({
      title: 'Stablecoins move into everyday business payments',
      link: 'https://blockworks.com/news/stablecoins?a=1&b=2',
      description: 'A short summary',
    });
    expect(articles[0].dateEstimated).toBeUndefined();
  });

  it('records a web page served in place of a feed as a failure', async () => {
    feeds.set(urlOf('coindesk'), () => new Response('<!doctype html><html></html>'));
    await getLatestNews(5, 'coindesk');
    expect(getFeedHealthByUrl(urlOf('coindesk'))).toMatchObject({
      lastStatus: 'fail',
      lastError: 'response is not a feed',
    });
  });
});

describe('quarantine', () => {
  const url = 'https://dead.example/rss';
  const outcome = (status: 'ok' | 'fail', at = url) =>
    recordFeedOutcome({ url: at, name: 'Dead', category: 'general', status, latencyMs: 1 });

  it('starts at the third consecutive failure, lasts 30 minutes, then doubles', () => {
    vi.useFakeTimers();
    outcome('fail');
    outcome('fail');
    expect(isFeedQuarantined(url)).toBe(false);
    outcome('fail');
    expect(isFeedQuarantined(url)).toBe(true);
    expect(summarizeFeedHealth()).toMatchObject({ failing: 1, quarantined: 1, healthyRatio: 0 });

    vi.advanceTimersByTime(30 * 60_000);
    expect(isFeedQuarantined(url)).toBe(false);
    outcome('fail');
    vi.advanceTimersByTime(59 * 60_000);
    expect(isFeedQuarantined(url)).toBe(true);
  });

  it('is cleared by one success', () => {
    for (let i = 0; i < 3; i++) outcome('fail');
    outcome('ok');
    expect(isFeedQuarantined(url)).toBe(false);
    outcome('fail');
    expect(isFeedQuarantined(url)).toBe(false);
  });

  it('stops the feed from being fetched', async () => {
    const coindesk = urlOf('coindesk');
    for (let i = 0; i < 3; i++) outcome('fail', coindesk);
    await getLatestNews(10);
    expect(fetched).not.toContain(coindesk);
    expect(fetched).toContain(urlOf('cointelegraph'));
  });

  it('never fetches disabled sources', async () => {
    await getLatestNews(10);
    const disabled = catalog.filter((s) => s.enabled === false).map((s) => s.url);
    expect(disabled.length).toBeGreaterThan(0);
    expect(fetched.filter((u) => disabled.includes(u))).toEqual([]);
  });
});

describe('/api/regulatory', () => {
  const events = async (items: Item[]) => {
    serve('coindesk', items);
    const body = await (await getRegulatory(request('/api/regulatory?days=7'))).json();
    return body.data.events as Array<{ title: string; agency: string }>;
  };

  it('ignores chart posts, shopping advice and "seconds"', async () => {
    const found = await events([
      { title: 'Traders have 30 seconds to approve the new exchange license' },
      { title: 'Withdrawals take 30 SEC under new exchange rules and guidance' },
      { title: 'New ASIC miners approved for sale under exchange license rules' },
      { title: 'The SEC is mentioned often in bitcoin trading chat rooms' },
    ]);
    expect(found).toEqual([]);
  });

  it('keeps genuine actions under the agency that took them', async () => {
    const found = await events([
      { title: 'SEC sues crypto exchange over unregistered token sales' },
      { title: 'FCA fines crypto exchange for breaching marketing rules' },
      { title: 'CFTC and SEC propose joint guidance on crypto exchange custody' },
    ]);
    expect(Object.fromEntries(found.map((e) => [e.title.split(' ')[0], e.agency]))).toEqual({
      SEC: 'sec',
      FCA: 'fca',
      CFTC: 'cftc',
    });
  });

  it('ignores an agency mentioned in passing', async () => {
    const found = await events([
      {
        title: 'Lab releases exchange trading model despite risk warning',
        description: 'The company filed no SEC form for the token at launch.',
      },
      {
        title: 'Ether drops 4% on exchange outflows',
        description: 'Futures price in two Federal Reserve rate hikes. A crypto ban is not expected.',
      },
      {
        title: 'Exchange pays $30 million penalty over token listings',
        description: 'The company was fined by the FCA after a two-year review.',
      },
    ]);
    expect(found.map((e) => e.agency)).toEqual(['fca']);
  });

  it('applies the same test to action=analyze', async () => {
    const analyze = async (title: string) =>
      (await (
        await getRegulatory(
          request(`/api/regulatory?action=analyze&title=${encodeURIComponent(title)}`),
        )
      ).json()).data;
    expect(await analyze('BTC scalp: exit in seconds, trading rule of the day')).toMatchObject({
      isRegulatory: false,
      analysis: { agency: null },
    });
    expect(await analyze('SEC approves spot ETF rule change for exchange')).toMatchObject({
      isRegulatory: true,
      analysis: { agency: { code: 'sec' } },
    });
  });
});

describe('/api/sources', () => {
  const list = async (query = '') => {
    const response = await getSourcesRoute(request(`/api/sources${query}`));
    return { status: response.status, body: await response.json() };
  };

  it('pages through a category without gaps or repeats', async () => {
    const total = catalog.filter((s) => s.category === 'defi').length;
    const first = (await list('?limit=20&category=defi')).body;
    const second = (await list('?limit=20&category=defi&page=2')).body;
    expect(first.sources).toHaveLength(Math.min(20, total));
    expect(first.pagination).toMatchObject({ page: 1, limit: 20, hasMore: total > 20 });
    expect(first.total).toBe(total);
    const keys = [...first.sources, ...second.sources].map((s: { key: string }) => s.key);
    expect(new Set(keys).size).toBe(Math.min(40, total));
  });

  it('reports the status each feed had when it was last fetched', async () => {
    expect((await list()).body.statusChecked).toBe(false);

    feeds.set(urlOf('defiant'), () => new Response('gone', { status: 404 }));
    await getLatestNews(10);

    const { body } = await list('?category=defi');
    const status = (key: string) =>
      body.sources.find((s: { key: string }) => s.key === key).status as string;
    expect(status('defiant')).toBe('unavailable');
    expect(status('defirate')).toBe('active');
    expect(body.statusChecked).toBe(true);
    const enabled = body.sources.filter((s: { enabled: boolean }) => s.enabled);
    expect(enabled.every((s: { status: string }) => s.status !== 'unknown')).toBe(true);
  });

  it('filters by tier, status and search text', async () => {
    const tier = (await list('?tier=1')).body.sources as Array<{ tier: string }>;
    expect(tier.length).toBeGreaterThan(0);
    expect(tier.every((s) => s.tier === 'tier1')).toBe(true);

    const disabled = (await list('?status=disabled')).body.sources as Array<{ enabled: boolean }>;
    expect(disabled.every((s) => s.enabled === false)).toBe(true);

    expect((await list('?search=coindesk')).body.sources.map((s: { key: string }) => s.key)).toContain(
      'coindesk',
    );
    expect((await list('?status=nonsense')).status).toBe(400);
  });

  it('returns the whole catalog when no page is asked for', async () => {
    expect((await list()).body.sources).toHaveLength(catalog.length);
  });
});

describe('/api/rss and /api/atom', () => {
  const parse = (body: string) => {
    const doc = new DOMParser().parseFromString(body, 'application/xml');
    expect(doc.querySelector('parsererror')).toBeNull();
    return doc;
  };

  it('serve the same editorial items as valid XML from one aggregation', async () => {
    serve('coindesk', [
      { title: 'Bitcoin & Ether slide <again> as traders wait', description: 'a & b \u0007 bell' },
    ]);
    const rssDoc = parse(await (await getRss(request('/api/rss'))).text());
    const fetchesForRss = fetched.length;
    const atomDoc = parse(await (await getAtom(request('/api/atom'))).text());

    expect(fetchesForRss).toBeGreaterThan(0);
    expect(fetched.length).toBe(fetchesForRss);

    const text = (doc: Document, item: string) =>
      [...doc.getElementsByTagName(item)].map((e) => e.getElementsByTagName('title')[0].textContent);
    expect(text(rssDoc, 'item')).toEqual(['Bitcoin & Ether slide <again> as traders wait']);
    expect(text(atomDoc, 'entry')).toEqual(text(rssDoc, 'item'));
  });

  it('survive a CDATA terminator in a headline', async () => {
    const { cdata } = await import('@/app/api/_feed-utils');
    const doc = parse(`<t>${cdata('a ]]> b')}</t>`);
    expect(doc.documentElement.textContent).toBe('a ]]> b');
  });

  it('answer from the stale copy while a refresh runs', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await getRss(request('/api/rss'));
    vi.setSystemTime(Date.now() + 6 * 60_000);
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const refreshed = 'Bitcoin closes the year above its opening price';
    vi.stubGlobal('fetch', vi.fn(() => gate.then(() => xml(rss([{ title: refreshed }])))));

    const atom = async () => (await getAtom(request('/api/atom'))).text();
    expect(await atom()).toContain('Bitcoin ETFs see'); // would hang if it waited
    release();
    await vi.waitFor(async () => expect(await atom()).toContain(refreshed));
  });

  it('describe the catalog the way llms.txt does', async () => {
    const body = await (await getRss(request('/api/rss?limit=1'))).text();
    expect(body).toContain('300+ crypto news sources');
    expect(body).not.toContain('200+');
    expect(parse(body).getElementsByTagName('item')).toHaveLength(1);
  });

  it('keep every category slug that could be syndicated before', () => {
    expect(getFeedCategoryIds()).toEqual(
      expect.arrayContaining([...new Set(catalog.map((s) => s.category))]),
    );
  });
});
