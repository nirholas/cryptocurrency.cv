/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * Permanent storage for collected articles, on the server's own disk.
 *
 * News feeds only list their newest items, so an article is gone from the site
 * once its feed moves on unless it was saved first. `/api/cron/archive` saves
 * every new article here; the archive, the article pages and the news lists read
 * them back.
 *
 * Layout under ARTICLE_STORE_DIR, the same as the published archive:
 *   articles/YYYY-MM.jsonl   one article per line, filed by publication month
 *   meta/stats.json          running totals
 *
 * The files are only ever appended to, so readers remember how far they got and
 * parse just the new lines. All replicas on a server share one directory.
 *
 * Node.js only. Code that is also bundled for the edge or the browser has to
 * import this module dynamically behind `process.env.NEXT_RUNTIME === 'nodejs'`.
 *
 * @module lib/article-store
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { ArchiveV2Stats, EnrichedArticle } from '@/lib/archive-v2';

/** Feed fields that the archive format has no place for but the site displays. */
export interface StoredFeedMeta {
  image_url?: string;
  author?: string;
  author_slug?: string;
  content_type?: 'news' | 'opinion' | 'analysis' | 'press-release';
  date_estimated?: boolean;
  tier?: string;
  credibility?: number;
  reputation?: number;
}

export type StoredArticle = EnrichedArticle & { feed_meta?: StoredFeedMeta };

interface MonthState {
  articles: StoredArticle[];
  /** Position in `articles` by link, and by every slug the article has had */
  byLink: Map<string, number>;
  bySlug: Map<string, number>;
  /** Bytes parsed so far, always ending on a line break */
  offset: number;
  /** Changes when the file is replaced instead of appended to */
  inode: number;
}

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
/** Months kept in memory; the current one is by far the largest. */
const MAX_CACHED_MONTHS = 6;

const months = new Map<string, MonthState>();
const reading = new Map<string, Promise<MonthState>>();
let writing: Promise<unknown> = Promise.resolve();

/** Forget everything held in memory (tests) */
export function clearArticleStoreCache(): void {
  months.clear();
  reading.clear();
}

export function getArticleStoreDir(): string | null {
  return process.env.ARTICLE_STORE_DIR || null;
}

function monthPath(dir: string, month: string): string {
  return path.join(/* turbopackIgnore: true */ dir, 'articles', `${month}.jsonl`);
}

function statsPath(dir: string): string {
  return path.join(/* turbopackIgnore: true */ dir, 'meta', 'stats.json');
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException)?.code === 'ENOENT';
}

/** The month an article is filed under, from its publication date (UTC). */
export function storedMonthOf(article: Pick<EnrichedArticle, 'pub_date' | 'first_seen'>): string {
  return (article.pub_date ?? article.first_seen).slice(0, 7);
}

function emptyMonth(inode = 0): MonthState {
  return { articles: [], byLink: new Map(), bySlug: new Map(), offset: 0, inode };
}

/**
 * Add a parsed line. A second line for the same link is a later version of the
 * article (publishers edit headlines): it replaces the first one, and the slug
 * of the earlier headline keeps leading to the article.
 */
function addLine(state: MonthState, article: StoredArticle): void {
  if (!article.link) return;
  let index = state.byLink.get(article.link);
  if (index === undefined) {
    index = state.articles.push(article) - 1;
    state.byLink.set(article.link, index);
  } else {
    state.articles[index] = article;
  }
  if (article.slug && !state.bySlug.has(article.slug)) state.bySlug.set(article.slug, index);
}

async function refreshMonth(dir: string, month: string): Promise<MonthState> {
  let file: fs.FileHandle;
  try {
    file = await fs.open(monthPath(dir, month), 'r');
  } catch (error) {
    if (isMissing(error)) return emptyMonth();
    throw error;
  }

  try {
    const { size, ino } = await file.stat();
    const known = months.get(month);
    const state = known && known.inode === ino && known.offset <= size ? known : emptyMonth(ino);

    if (size > state.offset) {
      const buffer = Buffer.alloc(size - state.offset);
      const { bytesRead } = await file.read(buffer, 0, buffer.length, state.offset);
      // A line still being written has no line break yet; it is read next time
      const end = buffer.lastIndexOf(0x0a, bytesRead - 1) + 1;
      for (const line of buffer.toString('utf8', 0, end).split('\n')) {
        if (!line.trim()) continue;
        try {
          addLine(state, JSON.parse(line) as StoredArticle);
        } catch {
          // A line cut short by a crash; the rest of the file is intact
        }
      }
      state.offset += end;
    }

    months.delete(month);
    months.set(month, state);
    while (months.size > MAX_CACHED_MONTHS) {
      months.delete(months.keys().next().value as string);
    }
    return state;
  } finally {
    await file.close();
  }
}

function loadMonth(dir: string, month: string): Promise<MonthState> {
  const pending = reading.get(month);
  if (pending) return pending;
  const request = refreshMonth(dir, month).finally(() => reading.delete(month));
  reading.set(month, request);
  return request;
}

/**
 * Articles saved for a month (`YYYY-MM`), in the order they were saved. The
 * array is shared with other callers: do not change it.
 */
export async function readStoredMonth(month: string): Promise<StoredArticle[]> {
  const dir = getArticleStoreDir();
  if (!dir || !MONTH_RE.test(month)) return [];
  return (await loadMonth(dir, month)).articles;
}

/** Articles published in the last `days` days. */
export async function readRecentStored(days: number, now = Date.now()): Promise<StoredArticle[]> {
  if (!getArticleStoreDir()) return [];
  const since = new Date(now - days * 86_400_000).toISOString();
  const last = new Date(now).toISOString().slice(0, 7);
  const wanted: string[] = [];
  for (let month = since.slice(0, 7); month <= last; ) {
    wanted.push(month);
    const [year, number] = month.split('-').map(Number);
    month = new Date(Date.UTC(year, number, 1)).toISOString().slice(0, 7);
  }
  const loaded = await Promise.all(wanted.map(readStoredMonth));
  return loaded.flat().filter((a) => (a.pub_date ?? a.first_seen) >= since);
}

/**
 * The article with this slug (`some-headline-2026-12-28`). The date at the end
 * is the publication date, so only that month has to be searched.
 */
export async function findStoredBySlug(slug: string): Promise<StoredArticle | null> {
  const dir = getArticleStoreDir();
  const month = /-(\d{4}-\d{2})-\d{2}$/.exec(slug)?.[1];
  if (!dir || !month || !MONTH_RE.test(month)) return null;
  const { articles, bySlug } = await loadMonth(dir, month);
  const index = bySlug.get(slug);
  return index === undefined ? null : articles[index];
}

/** The article with this id, among those published in the last 60 days. */
export async function findStoredById(id: string): Promise<StoredArticle | null> {
  return (await readRecentStored(60)).find((a) => a.id === id) ?? null;
}

export async function readStoredStats(): Promise<ArchiveV2Stats | null> {
  const dir = getArticleStoreDir();
  if (!dir) return null;
  try {
    return JSON.parse(await fs.readFile(statsPath(dir), 'utf8')) as ArchiveV2Stats;
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}

function count(counts: Record<string, number>, key: string): void {
  counts[key] = (counts[key] ?? 0) + 1;
}

async function addToStats(dir: string, saved: StoredArticle[], at: string): Promise<void> {
  const stats: ArchiveV2Stats = (await readStoredStats()) ?? {
    version: '2.0.0',
    total_articles: 0,
    total_fetches: 0,
    first_fetch: at,
    sources: {},
    tickers: {},
    categories: {},
    monthly_counts: {},
  };

  stats.total_articles += saved.length;
  stats.total_fetches = (stats.total_fetches ?? 0) + 1;
  stats.last_fetch = at;
  for (const article of saved) {
    const day = article.pub_date ?? article.first_seen;
    if (!stats.first_article_date || day < stats.first_article_date) stats.first_article_date = day;
    if (!stats.last_article_date || day > stats.last_article_date) stats.last_article_date = day;
    count(stats.sources, article.source_key || 'unknown');
    count((stats.categories ??= {}), article.category || 'general');
    count((stats.monthly_counts ??= {}), storedMonthOf(article));
    for (const ticker of article.tickers) count(stats.tickers, ticker);
  }

  // Readers see either the old totals or the new ones, never half a file
  const temporary = `${statsPath(dir)}.${process.pid}.tmp`;
  await fs.mkdir(path.dirname(temporary), { recursive: true });
  await fs.writeFile(temporary, JSON.stringify(stats));
  await fs.rename(temporary, statsPath(dir));
}

export interface StoreResult {
  saved: StoredArticle[];
  /** Articles already stored whose headline has changed since */
  updated: number;
}

function previousMonth(month: string): string {
  const [year, number] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number - 2, 1)).toISOString().slice(0, 7);
}

async function append(articles: StoredArticle[]): Promise<StoreResult> {
  const dir = getArticleStoreDir();
  if (!dir) throw new Error('ARTICLE_STORE_DIR is not set');
  await fs.mkdir(path.join(/* turbopackIgnore: true */ dir, 'articles'), { recursive: true });

  const byMonth = new Map<string, StoredArticle[]>();
  for (const article of articles) {
    const month = storedMonthOf(article);
    if (!article.link || !MONTH_RE.test(month)) continue;
    byMonth.set(month, [...(byMonth.get(month) ?? []), article]);
  }

  const saved: StoredArticle[] = [];
  let updated = 0;
  for (const [month, candidates] of byMonth) {
    const { byLink, bySlug, offset } = await loadMonth(dir, month);
    // An undated item carries the fetch time, so on the 1st it would look new
    const before = candidates.some((a) => a.feed_meta?.date_estimated)
      ? (await loadMonth(dir, previousMonth(month))).byLink
      : null;
    const batch = new Set<string>();
    const lines = candidates.filter((a) => {
      if (batch.has(a.link)) return false;
      batch.add(a.link);
      const undated = a.feed_meta?.date_estimated;
      if (undated && before?.has(a.link)) return false;
      if (!byLink.has(a.link)) {
        saved.push(a);
        return true;
      }
      if (undated || !a.slug || bySlug.has(a.slug)) return false;
      updated++;
      return true;
    });
    if (lines.length === 0) continue;

    const file = await fs.open(monthPath(dir, month), 'a');
    try {
      // Bytes past the last line break are a write that a crash cut short.
      // Closing that line keeps it from swallowing the first new article.
      const { size } = await file.stat();
      const prefix = size > offset ? '\n' : '';
      await file.appendFile(prefix + lines.map((a) => `${JSON.stringify(a)}\n`).join(''));
      await file.sync();
    } finally {
      await file.close();
    }
  }

  await addToStats(dir, saved, new Date().toISOString());
  return { saved, updated };
}

/**
 * Save the articles that are not stored yet, matched by link within the month
 * they were published. Calls in one process run one after another.
 */
export function storeArticles(articles: StoredArticle[]): Promise<StoreResult> {
  const run = writing.then(() => append(articles));
  writing = run.catch(() => undefined);
  return run;
}
