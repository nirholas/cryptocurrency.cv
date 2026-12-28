// @vitest-environment node
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  clearArchiveV2MonthCache,
  getArchiveV2Month,
  getArchiveV2Stats,
  getArticleById,
  queryArchiveV2,
  toStoredArticle,
} from '@/lib/archive-v2';
import {
  clearArticleStoreCache,
  findStoredById,
  findStoredBySlug,
  readRecentStored,
  readStoredMonth,
  readStoredStats,
  storeArticles,
} from '@/lib/article-store';
import type { NewsArticle } from '@/lib/crypto-news';

let dir: string;

function article(n: number | string, overrides: Partial<NewsArticle> = {}) {
  return toStoredArticle({
    title: `Bitcoin story number ${n} of the day`,
    link: `https://example.com/${n}`,
    pubDate: '2026-12-28T05:00:00.000Z',
    source: 'Example',
    sourceKey: 'example',
    category: 'bitcoin',
    timeAgo: '1h ago',
    ...overrides,
  });
}

const file = (month: string) => path.join(dir, 'articles', `${month}.jsonl`);

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'article-store-'));
  vi.stubEnv('ARTICLE_STORE_DIR', dir);
  vi.stubEnv('NEXT_RUNTIME', 'nodejs');
  clearArticleStoreCache();
  clearArchiveV2MonthCache();
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await fs.rm(dir, { recursive: true, force: true });
});

describe('article store', () => {
  it('saves each article once and files it under its publication month', async () => {
    const first = await storeArticles([
      article(1),
      article(1),
      article(2, { pubDate: '2026-11-30T23:59:00.000Z' }),
    ]);
    const second = await storeArticles([article(1), article(3)]);

    expect(first.saved).toHaveLength(2);
    expect(second.saved.map((a) => a.link)).toEqual(['https://example.com/3']);
    expect((await readStoredMonth('2026-12')).map((a) => a.link)).toEqual([
      'https://example.com/1',
      'https://example.com/3',
    ]);
    expect(await readStoredMonth('2026-11')).toHaveLength(1);
  });

  it('still knows its articles after a restart', async () => {
    await storeArticles([article(1)]);
    clearArticleStoreCache();

    expect((await storeArticles([article(1)])).saved).toHaveLength(0);
    expect(await readStoredMonth('2026-12')).toHaveLength(1);
  });

  it('does not save twice when calls overlap', async () => {
    await Promise.all([storeArticles([article(1)]), storeArticles([article(1), article(2)])]);

    const lines = (await fs.readFile(file('2026-12'), 'utf8')).trim().split('\n');
    expect(lines).toHaveLength(2);
  });

  it('picks up lines another replica appended', async () => {
    await storeArticles([article(1)]);
    await fs.appendFile(file('2026-12'), `${JSON.stringify(article(2))}\n`);

    expect(await readStoredMonth('2026-12')).toHaveLength(2);
    expect((await storeArticles([article(2)])).saved).toHaveLength(0);
  });

  it('loses only the unfinished line when a write was cut short', async () => {
    await storeArticles([article(1)]);
    await fs.appendFile(file('2026-12'), '{"title":"cut sho');
    clearArticleStoreCache();

    await storeArticles([article(2)]);

    expect((await readStoredMonth('2026-12')).map((a) => a.link)).toEqual([
      'https://example.com/1',
      'https://example.com/2',
    ]);
  });

  it('shows an edited headline and keeps the old address working', async () => {
    await storeArticles([article(1)]);
    const result = await storeArticles([article(1, { title: 'A corrected Bitcoin headline today' })]);

    expect(result).toMatchObject({ saved: [], updated: 1 });
    expect(await readStoredMonth('2026-12')).toHaveLength(1);
    const old = await findStoredBySlug('bitcoin-story-number-1-of-the-day-2026-12-28');
    expect(old?.title).toBe('A corrected Bitcoin headline today');
    expect(await findStoredBySlug('a-corrected-bitcoin-headline-today-2026-12-28')).toBe(old);
    expect((await readStoredStats())?.total_articles).toBe(1);
  });

  it('does not save an undated article again each day or month', async () => {
    const undated = (pubDate: string) => article(1, { pubDate, dateEstimated: true });
    await storeArticles([undated('2026-11-29T05:00:00.000Z')]);

    expect(await storeArticles([undated('2026-11-30T05:00:00.000Z')])).toEqual({
      saved: [],
      updated: 0,
    });
    expect(await storeArticles([undated('2026-12-01T05:00:00.000Z')])).toEqual({
      saved: [],
      updated: 0,
    });
  });

  it('returns recent articles across a month boundary', async () => {
    await storeArticles([
      article(1, { pubDate: '2026-12-20T00:00:00.000Z' }),
      article(2, { pubDate: '2026-12-30T00:00:00.000Z' }),
      article(3, { pubDate: '2027-01-02T00:00:00.000Z' }),
    ]);

    const recent = await readRecentStored(7, Date.parse('2027-01-03T00:00:00.000Z'));
    expect(recent.map((a) => a.link)).toEqual(['https://example.com/2', 'https://example.com/3']);
  });

  it('refuses to save, and reads nothing, without a directory', async () => {
    vi.stubEnv('ARTICLE_STORE_DIR', '');

    await expect(storeArticles([article(1)])).rejects.toThrow('ARTICLE_STORE_DIR');
    expect(await readStoredMonth('2026-12')).toEqual([]);
    expect(await findStoredBySlug('x-2026-12-28')).toBeNull();
    expect(await readStoredStats()).toBeNull();
  });

  it('never reads outside the directory', async () => {
    expect(await readStoredMonth('../../etc/passwd')).toEqual([]);
    expect(await findStoredBySlug('../../x-2026-13-01')).toBeNull();
  });
});

describe('archive with saved articles', () => {
  const published = (body: string, status = 200) =>
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(body, { status }));

  it('adds saved articles to a published month without repeating any', async () => {
    published(`${JSON.stringify(article(1))}\n`);
    await storeArticles([article(1), article(2)]);

    expect((await getArchiveV2Month('2026-12')).map((a) => a.link)).toEqual([
      'https://example.com/1',
      'https://example.com/2',
    ]);
  });

  it('adds the totals and searches up to the newest saved article by default', async () => {
    published(
      JSON.stringify({
        version: '2.0.0',
        total_articles: 100,
        first_article_date: '2017-09-23T10:00:42.000Z',
        last_article_date: '2025-12-03T10:28:51.000Z',
        sources: { example: 5 },
        tickers: {},
        monthly_counts: { '2025-12': 100 },
      }),
    );
    await storeArticles([article(1), article(2)]);

    expect(await getArchiveV2Stats()).toMatchObject({
      total_articles: 102,
      first_article_date: '2017-09-23T10:00:42.000Z',
      last_article_date: '2026-12-28T05:00:00.000Z',
      sources: { example: 7 },
      monthly_counts: { '2025-12': 100, '2026-12': 2 },
    });
    expect((await queryArchiveV2({})).articles.map((a) => a.link)).toContain('https://example.com/2');
  });

  it('opens an article page after the feed has dropped the story', async () => {
    const saved = article(1);
    await storeArticles([saved]);

    expect((await getArticleById(saved.slug as string))?.link).toBe('https://example.com/1');
    expect(await findStoredById('ffffffffffffffff')).toBeNull();
  });
});

describe('toStoredArticle', () => {
  it('reads tickers that are also words only when capitalised', () => {
    expect(article(1, { title: 'Click the link near the dot to buy btc' }).tickers).toEqual(['BTC']);
    expect(article(1, { title: 'NEAR and LINK gain five percent today' }).tickers).toEqual([
      'LINK',
      'NEAR',
    ]);
  });
});
