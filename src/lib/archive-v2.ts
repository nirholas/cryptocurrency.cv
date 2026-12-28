/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

/**
 * Archive V2 Library
 *
 * Enhanced archive system with full enrichment support.
 * Provides query capabilities for the new JSONL-based archive format.
 */

import { type NewsArticle, getHomepageNews } from './crypto-news';
import { ARCHIVE_BASE_URL } from '@/lib/archive-source';
import type { StoredArticle } from '@/lib/article-store';

// ============================================================================
// SLUG UTILITIES
// ============================================================================

/**
 * Generate a URL-friendly slug from article title and date
 * Format: "bitcoin-hits-new-all-time-high-2026-01-24"
 *
 * This creates human-readable, SEO-friendly URLs for archived articles.
 */
export function generateArticleSlug(title: string, date?: string): string {
  // Clean and slugify the title
  let slug = title
    .toLowerCase()
    .replace(/['\u2019]/g, '') // Remove apostrophes
    .replace(/[^a-z0-9\s-]/g, '') // Remove special chars
    .replace(/\s+/g, '-') // Spaces to dashes
    .replace(/-+/g, '-') // Collapse multiple dashes
    .replace(/^-|-$/g, '') // Trim leading/trailing dashes
    .slice(0, 60); // Limit length

  // Remove trailing dash if we cut mid-word
  slug = slug.replace(/-$/, '');

  // Add date suffix for uniqueness (YYYY-MM-DD)
  if (date) {
    const dateStr = new Date(date).toISOString().split('T')[0];
    slug = `${slug}-${dateStr}`;
  }

  return slug || 'untitled';
}

/**
 * Parse a slug to extract possible date suffix
 * Returns { baseSlug, date } if date found, otherwise just { baseSlug }
 */
export function parseArticleSlug(slug: string): { baseSlug: string; date?: string } {
  // Match date pattern at end: -YYYY-MM-DD
  const dateMatch = slug.match(/^(.+)-(\d{4}-\d{2}-\d{2})$/);
  if (dateMatch) {
    return { baseSlug: dateMatch[1], date: dateMatch[2] };
  }
  return { baseSlug: slug };
}

// Next.js fetch extension type
type NextFetchRequestConfig = RequestInit & {
  next?: { revalidate?: number | false; tags?: string[] };
};

// ============================================================================
// TYPES
// ============================================================================

export interface EnrichedArticle {
  id: string;
  slug?: string; // SEO-friendly URL slug (e.g., "bitcoin-hits-ath-2026-01-24")
  schema_version: string;
  title: string;
  link: string;
  canonical_link: string;
  description: string;
  source: string;
  source_key: string;
  category: string;
  pub_date: string | null;
  first_seen: string;
  last_seen: string;
  fetch_count: number;
  tickers: string[];
  entities: {
    people: string[];
    companies: string[];
    protocols: string[];
  };
  tags: string[];
  sentiment: {
    score: number;
    label: 'very_negative' | 'negative' | 'neutral' | 'positive' | 'very_positive';
    confidence: number;
  };
  market_context: {
    btc_price: number | null;
    eth_price: number | null;
    sol_price?: number | null;
    total_market_cap?: number | null;
    btc_dominance?: number | null;
    fear_greed_index: number | null;
  } | null;
  content_hash: string;
  meta: {
    word_count: number;
    has_numbers: boolean;
    is_breaking: boolean;
    is_opinion: boolean;
  };
}

export interface ArchiveSnapshot {
  timestamp: string;
  hour: number;
  article_count: number;
  top_articles: string[];
  top_tickers: { ticker: string; mention_count: number }[];
  source_counts: Record<string, number>;
  market_state: {
    btc_price: number | null;
    eth_price: number | null;
    fear_greed_index: number | null;
  } | null;
}

/**
 * Archive statistics. The archive's `meta/stats.json` carries article dates,
 * categories and monthly counts; the Postgres summary carries fetch dates and
 * daily counts. Fields only one of them provides are optional.
 */
export interface ArchiveV2Stats {
  version: string;
  total_articles: number;
  total_fetches?: number;
  first_fetch?: string | null;
  last_fetch?: string | null;
  first_article_date?: string | null;
  last_article_date?: string | null;
  sources: Record<string, number>;
  tickers: Record<string, number>;
  categories?: Record<string, number>;
  daily_counts?: Record<string, number>;
  monthly_counts?: Record<string, number>;
}

/**
 * Get all archived article slugs for static page generation
 * Returns slugs from KV archive for SEO
 */
export async function getAllArchivedArticleIds(): Promise<string[]> {
  // Skip during Vercel build to avoid loading large JSON files
  if (process.env.VERCEL_ENV || process.env.CI) {
    return [];
  }
  try {
    const { getAllArticleSlugs } = await import('./archive-service');
    return await getAllArticleSlugs(5000);
  } catch {
    return [];
  }
}

export interface ArchiveV2Index {
  bySource: Record<string, string[]>;
  byTicker: Record<string, string[]>;
  byDate: Record<string, string[]>;
}

export interface ArchiveV2QueryOptions {
  startDate?: string;
  endDate?: string;
  source?: string;
  ticker?: string;
  search?: string;
  sentiment?: 'positive' | 'negative' | 'neutral';
  tags?: string[];
  limit?: number;
  offset?: number;
}

// ============================================================================
// ARCHIVE SOURCE (see lib/archive-source)
// ============================================================================

/**
 * The articles this server saved itself (lib/article-store), or null where there
 * is no disk to read. Bundlers replace NEXT_RUNTIME with a constant, which keeps
 * the file system code out of the edge and browser bundles.
 */
async function articleStore(): Promise<typeof import('@/lib/article-store') | null> {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const store = await import('@/lib/article-store');
    return store.getArticleStoreDir() ? store : null;
  }
  return null;
}

function addCounts(
  a: Record<string, number> | undefined,
  b: Record<string, number> | undefined,
): Record<string, number> {
  const sum = { ...a };
  for (const [key, count] of Object.entries(b ?? {})) sum[key] = (sum[key] ?? 0) + count;
  return sum;
}

/** Totals of the published archive plus the articles saved since. */
export function mergeArchiveStats(
  published: ArchiveV2Stats | null,
  saved: ArchiveV2Stats | null,
): ArchiveV2Stats | null {
  if (!published || !saved) return published ?? saved;
  const dates = (key: 'first_article_date' | 'last_article_date') =>
    [published[key], saved[key]].filter((d): d is string => Boolean(d)).sort();
  return {
    ...published,
    total_articles: published.total_articles + saved.total_articles,
    last_fetch: saved.last_fetch ?? published.last_fetch,
    first_article_date: dates('first_article_date')[0] ?? null,
    last_article_date: dates('last_article_date').at(-1) ?? null,
    sources: addCounts(published.sources, saved.sources),
    tickers: addCounts(published.tickers, saved.tickers),
    categories: addCounts(published.categories, saved.categories),
    monthly_counts: addCounts(published.monthly_counts, saved.monthly_counts),
  };
}

// ============================================================================
// V2 ARCHIVE FUNCTIONS
// ============================================================================

/**
 * Archive stats: the published archive plus what this server has saved
 */
export async function getArchiveV2Stats(): Promise<ArchiveV2Stats | null> {
  const [published, saved] = await Promise.all([
    getPublishedStats(),
    articleStore()
      .then((store) => store?.readStoredStats() ?? null)
      .catch(() => null),
  ]);
  return mergeArchiveStats(published, saved);
}

async function getPublishedStats(): Promise<ArchiveV2Stats | null> {
  try {
    const response = await fetch(`${ARCHIVE_BASE_URL}/meta/stats.json`, {
      next: { revalidate: 300 }, // Cache for 5 minutes
    } as NextFetchRequestConfig);

    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

export const ARCHIVE_INDEX_TYPES = ['by-source', 'by-ticker', 'by-date'] as const;
export type ArchiveIndexType = (typeof ARCHIVE_INDEX_TYPES)[number];

const YEAR_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** True for a `YYYY-MM` string naming a real calendar month. */
export function isArchiveYearMonth(value: string): boolean {
  return YEAR_MONTH_RE.test(value);
}

/** True for one of the index files the archive publishes. */
export function isArchiveIndexType(value: string): value is ArchiveIndexType {
  return (ARCHIVE_INDEX_TYPES as readonly string[]).includes(value);
}

/**
 * Fetch V2 archive index (for fast lookups)
 */
export async function getArchiveV2Index(type: ArchiveIndexType): Promise<Record<string, string[]> | null> {
  if (!isArchiveIndexType(type)) return null;
  try {
    const response = await fetch(`${ARCHIVE_BASE_URL}/indexes/${type}.json`, {
      next: { revalidate: 300 },
    } as NextFetchRequestConfig);

    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

// ============================================================================
// SOURCE ATTRIBUTION
// ============================================================================

/** Display names for hosts whose name is not just the capitalised domain. */
const HOST_SOURCES: Record<string, { name: string; key: string }> = {
  'coindesk.com': { name: 'CoinDesk', key: 'coindesk' },
  'cointelegraph.com': { name: 'Cointelegraph', key: 'cointelegraph' },
  'theblock.co': { name: 'The Block', key: 'theblock' },
  'decrypt.co': { name: 'Decrypt', key: 'decrypt' },
  'bitcoinmagazine.com': { name: 'Bitcoin Magazine', key: 'bitcoinmagazine' },
  'blockworks.co': { name: 'Blockworks', key: 'blockworks' },
  'thedefiant.io': { name: 'The Defiant', key: 'defiant' },
  'beincrypto.com': { name: 'BeInCrypto', key: 'beincrypto' },
  'newsbtc.com': { name: 'NewsBTC', key: 'newsbtc' },
  'ambcrypto.com': { name: 'AMBCrypto', key: 'ambcrypto' },
  'u.today': { name: 'U.Today', key: 'utoday' },
  'cryptodaily.co.uk': { name: 'Crypto Daily', key: 'cryptodaily' },
  'coingape.com': { name: 'CoinGape', key: 'coingape' },
  'dailyhodl.com': { name: 'The Daily Hodl', key: 'dailyhodl' },
  'cryptopotato.com': { name: 'CryptoPotato', key: 'cryptopotato' },
  'cryptonews.com': { name: 'CryptoNews', key: 'cryptonews' },
  'cryptoslate.com': { name: 'CryptoSlate', key: 'cryptoslate' },
  'cryptobriefing.com': { name: 'Crypto Briefing', key: 'cryptobriefing' },
  'odaily.news': { name: 'Odaily', key: 'odaily' },
  'twitter.com': { name: 'Twitter', key: 'twitter' },
  'x.com': { name: 'Twitter', key: 'twitter' },
  'reddit.com': { name: 'Reddit', key: 'reddit' },
};

/** Second-level labels that belong to the public suffix ("co" in example.co.uk). */
const SUFFIX_LABELS = new Set(['co', 'com', 'net', 'org', 'gov', 'ac']);

function isUnknownSource(value: string | null | undefined): boolean {
  return !value || value.trim().toLowerCase() === 'unknown';
}

/**
 * Publisher name and key for an article URL, or null when the value is not an
 * http(s) URL with a real domain.
 */
export function inferSourceFromUrl(
  url: string | null | undefined,
): { name: string; key: string } | null {
  if (!url) return null;
  let host: string;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }

  // Match the host itself, then its parents (markets.coindesk.com -> coindesk.com)
  const labels = host.split('.');
  if (labels.length < 2 || /^\d+$/.test(labels[labels.length - 1])) return null;
  for (let i = 0; i < labels.length - 1; i++) {
    const known = HOST_SOURCES[labels.slice(i).join('.')];
    if (known) return known;
  }

  const hasTwoPartSuffix = labels.length > 2 && SUFFIX_LABELS.has(labels[labels.length - 2]);
  const label = labels[labels.length - (hasTwoPartSuffix ? 3 : 2)];
  return { name: label.charAt(0).toUpperCase() + label.slice(1), key: label.replace(/-/g, '') };
}

/**
 * Attribute an article stored as `source: 'unknown'` to the site its URL points
 * at. Articles with a source, or with no URL to read one from, are returned as is.
 */
export function withInferredSource(article: EnrichedArticle): EnrichedArticle {
  if (!isUnknownSource(article.source) && !isUnknownSource(article.source_key)) return article;
  const inferred = inferSourceFromUrl(article.link || article.canonical_link);
  if (!inferred) return article;
  return {
    ...article,
    source: isUnknownSource(article.source) ? inferred.name : article.source,
    source_key: isUnknownSource(article.source_key) ? inferred.key : article.source_key,
  };
}

// ============================================================================
// DEFAULT DATE WINDOW
// ============================================================================

/** Days covered by a query that leaves out one or both dates. */
export const ARCHIVE_DEFAULT_WINDOW_DAYS = 30;

export interface ArchiveRange {
  earliest: string | null;
  latest: string | null;
}

function toArchiveDay(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
}

function shiftDay(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return day;
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** First and last day the archive has articles for, as `YYYY-MM-DD`. */
export function getArchiveRange(stats: ArchiveV2Stats | null): ArchiveRange {
  return {
    earliest: toArchiveDay(stats?.first_article_date ?? stats?.first_fetch),
    latest: toArchiveDay(stats?.last_article_date ?? stats?.last_fetch),
  };
}

/**
 * Fill in the dates a caller left out. With neither date the window is the last
 * 30 days the archive holds, not the last 30 calendar days: the archive ends in
 * the past, so a window anchored to today matches nothing.
 */
export function resolveArchiveWindow(
  options: { startDate?: string; endDate?: string },
  range: ArchiveRange,
): { startDate: string; endDate: string; defaulted: boolean } {
  const { startDate, endDate } = options;
  if (startDate && endDate) return { startDate, endDate, defaulted: false };
  if (startDate) {
    return {
      startDate,
      endDate: shiftDay(startDate, ARCHIVE_DEFAULT_WINDOW_DAYS),
      defaulted: true,
    };
  }
  const end = endDate ?? range.latest ?? new Date().toISOString().slice(0, 10);
  return {
    startDate: shiftDay(end, -ARCHIVE_DEFAULT_WINDOW_DAYS),
    endDate: end,
    defaulted: true,
  };
}

/**
 * Parse JSONL content into articles
 */
function parseJsonl(content: string): EnrichedArticle[] {
  const articles: EnrichedArticle[] = [];

  // Walk the buffer instead of split('\n'): a month is ~60 MB, and split would
  // hold a second copy of it as ~50k line strings while parsing.
  let start = 0;
  while (start < content.length) {
    let end = content.indexOf('\n', start);
    if (end === -1) end = content.length;
    const line = content.slice(start, end).trim();
    start = end + 1;
    if (!line) continue;
    try {
      articles.push(withInferredSource(JSON.parse(line)));
    } catch {
      // Skip malformed lines
    }
  }

  return articles;
}

/** Parsed months kept in memory. One month is ~200 MB of heap while parsing. */
const MAX_CACHED_MONTHS = 3;
/** The current month is appended to by the archiver; older months are final. */
const CURRENT_MONTH_TTL_MS = 15 * 60_000;
const PAST_MONTH_TTL_MS = 6 * 60 * 60_000;

const monthCache = new Map<string, { articles: EnrichedArticle[]; expiresAt: number }>();
const monthInflight = new Map<string, Promise<EnrichedArticle[]>>();

/** Drop every cached and in-flight month (tests) */
export function clearArchiveV2MonthCache(): void {
  monthCache.clear();
  monthInflight.clear();
}

async function loadArchiveV2Month(
  yearMonth: string,
  stale: EnrichedArticle[] | undefined,
): Promise<EnrichedArticle[]> {
  try {
    // The file is far above the 2 MB Next.js data cache limit, so revalidate only
    // marks the fetch as cacheable for ISR pages; monthCache does the caching.
    const response = await fetch(`${ARCHIVE_BASE_URL}/articles/${yearMonth}.jsonl`, {
      next: { revalidate: 3600 },
    } as NextFetchRequestConfig);

    // A month the archive has not reached yet is a real, cacheable empty result
    if (response.status === 404) return [];
    if (!response.ok) throw new Error(`archive month ${yearMonth}: HTTP ${response.status}`);

    return parseJsonl(await response.text());
  } catch (error) {
    if (stale) return stale;
    throw error;
  }
}

/**
 * Articles for a specific month: those of the published archive plus those this
 * server saved. The returned array is shared: do not mutate it.
 */
export async function getArchiveV2Month(yearMonth: string): Promise<EnrichedArticle[]> {
  if (!isArchiveYearMonth(yearMonth)) return [];
  const [published, saved] = await Promise.all([
    getPublishedMonth(yearMonth),
    articleStore()
      .then((store) => store?.readStoredMonth(yearMonth) ?? [])
      .catch((error): EnrichedArticle[] => {
        console.error('[archive] could not read saved articles:', error);
        return [];
      }),
  ]);
  if (saved.length === 0) return published;
  if (published.length === 0) return saved;
  const links = new Set(published.map((a) => a.link));
  return [...published, ...saved.filter((a) => !links.has(a.link))];
}

/**
 * Fetch a month of the published archive.
 *
 * Concurrent callers share one download, and the parsed result is reused until
 * it expires, so an article page view or archive query no longer downloads and
 * parses the whole month each time. The returned array is shared: do not mutate it.
 */
async function getPublishedMonth(yearMonth: string): Promise<EnrichedArticle[]> {
  const now = Date.now();
  const cached = monthCache.get(yearMonth);
  if (cached && cached.expiresAt > now) return cached.articles;

  const pending = monthInflight.get(yearMonth);
  if (pending) return pending;

  const request = loadArchiveV2Month(yearMonth, cached?.articles)
    .then((articles) => {
      const currentMonth = new Date(now).toISOString().slice(0, 7);
      const ttl = yearMonth >= currentMonth ? CURRENT_MONTH_TTL_MS : PAST_MONTH_TTL_MS;
      monthCache.delete(yearMonth);
      monthCache.set(yearMonth, { articles, expiresAt: Date.now() + ttl });
      while (monthCache.size > MAX_CACHED_MONTHS) {
        monthCache.delete(monthCache.keys().next().value as string);
      }
      return articles;
    })
    .catch(() => [] as EnrichedArticle[])
    .finally(() => monthInflight.delete(yearMonth));

  monthInflight.set(yearMonth, request);
  return request;
}

/**
 * Fetch hourly snapshot
 */
export async function getArchiveV2Snapshot(
  year: string,
  month: string,
  day: string,
  hour: string,
): Promise<ArchiveSnapshot | null> {
  try {
    const response = await fetch(`${ARCHIVE_BASE_URL}/snapshots/${year}/${month}/${day}/${hour}.json`, {
      next: { revalidate: 3600 },
    } as NextFetchRequestConfig);

    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

/**
 * Query V2 archive with filters
 */
export async function queryArchiveV2(options: ArchiveV2QueryOptions): Promise<{
  articles: EnrichedArticle[];
  total: number;
  pagination: {
    limit: number;
    offset: number;
    hasMore: boolean;
  };
}> {
  const {
    source,
    ticker,
    search,
    sentiment,
    tags,
    limit = 50,
    offset = 0,
  } = options;

  // Only a query without any date needs to know where the archive ends
  const needsRange = !options.startDate && !options.endDate;
  const { startDate, endDate } = resolveArchiveWindow(
    options,
    needsRange ? getArchiveRange(await getArchiveV2Stats()) : { earliest: null, latest: null },
  );

  // Determine which months to fetch
  const startMonth = startDate.substring(0, 7);
  const endMonth = endDate.substring(0, 7);

  // Generate list of months to fetch
  const months: string[] = [];
  let current = startMonth;
  while (current <= endMonth) {
    months.push(current);
    // Increment month
    const [year, month] = current.split('-').map(Number);
    if (month === 12) {
      current = `${year + 1}-01`;
    } else {
      current = `${year}-${String(month + 1).padStart(2, '0')}`;
    }
  }

  // Limit to 6 months to avoid too many requests
  const monthsToFetch = months.slice(-6);

  // Fetch articles from each month
  const articlePromises = monthsToFetch.map((m) => getArchiveV2Month(m));
  const articleArrays = await Promise.all(articlePromises);

  let allArticles = articleArrays.flat();

  // Apply filters
  const endOfEndDate = endDate + 'T23:59:59.999Z';
  allArticles = allArticles.filter(
    (a) =>
      (a.first_seen >= startDate || (a.pub_date && a.pub_date >= startDate)) &&
      (a.first_seen <= endOfEndDate || (a.pub_date && a.pub_date <= endOfEndDate)),
  );

  if (source) {
    const sourceLower = source.toLowerCase();
    allArticles = allArticles.filter(
      (a) =>
        a.source.toLowerCase().includes(sourceLower) ||
        a.source_key.toLowerCase().includes(sourceLower),
    );
  }

  if (ticker) {
    const tickerUpper = ticker.toUpperCase();
    allArticles = allArticles.filter((a) => a.tickers?.includes(tickerUpper));
  }

  if (search) {
    const searchLower = search.toLowerCase();
    allArticles = allArticles.filter(
      (a) =>
        a.title.toLowerCase().includes(searchLower) ||
        a.description?.toLowerCase().includes(searchLower),
    );
  }

  if (sentiment) {
    allArticles = allArticles.filter((a) => {
      if (sentiment === 'positive') {
        return a.sentiment.label === 'positive' || a.sentiment.label === 'very_positive';
      } else if (sentiment === 'negative') {
        return a.sentiment.label === 'negative' || a.sentiment.label === 'very_negative';
      } else {
        return a.sentiment.label === 'neutral';
      }
    });
  }

  if (tags && tags.length > 0) {
    allArticles = allArticles.filter((a) => tags.some((tag) => a.tags?.includes(tag)));
  }

  // Sort by first_seen descending
  allArticles.sort((a, b) => new Date(b.first_seen).getTime() - new Date(a.first_seen).getTime());

  const total = allArticles.length;
  const paginatedArticles = allArticles.slice(offset, offset + limit);

  return {
    articles: paginatedArticles,
    total,
    pagination: {
      limit,
      offset,
      hasMore: offset + limit < total,
    },
  };
}

/**
 * Get articles by ticker
 */
export async function getArticlesByTicker(ticker: string, limit = 50): Promise<EnrichedArticle[]> {
  const result = await queryArchiveV2({
    ticker: ticker.toUpperCase(),
    limit,
  });
  return result.articles;
}

/**
 * Get articles by source
 */
export async function getArticlesBySource(source: string, limit = 50): Promise<EnrichedArticle[]> {
  const result = await queryArchiveV2({
    source,
    limit,
  });
  return result.articles;
}

/**
 * Get trending tickers from recent snapshots
 */
export async function getTrendingTickers(hours = 24): Promise<{ ticker: string; count: number }[]> {
  const now = new Date();
  const tickerCounts: Record<string, number> = {};

  // Fetch recent snapshots
  for (let i = 0; i < Math.min(hours, 24); i++) {
    const date = new Date(now.getTime() - i * 60 * 60 * 1000);
    const year = String(date.getUTCFullYear());
    const month = String(date.getUTCMonth() + 1).padStart(2, '0');
    const day = String(date.getUTCDate()).padStart(2, '0');
    const hour = String(date.getUTCHours()).padStart(2, '0');

    const snapshot = await getArchiveV2Snapshot(year, month, day, hour);

    if (snapshot?.top_tickers) {
      for (const { ticker, mention_count } of snapshot.top_tickers) {
        tickerCounts[ticker] = (tickerCounts[ticker] || 0) + mention_count;
      }
    }
  }

  return Object.entries(tickerCounts)
    .map(([ticker, count]) => ({ ticker, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 20);
}

/**
 * Get market context history
 */
export async function getMarketHistory(yearMonth: string): Promise<
  Array<{
    timestamp: string;
    btc_price: number | null;
    eth_price: number | null;
    fear_greed_index: number | null;
  }>
> {
  if (!isArchiveYearMonth(yearMonth)) return [];
  try {
    const response = await fetch(`${ARCHIVE_BASE_URL}/market/${yearMonth}.jsonl`, {
      next: { revalidate: 3600 },
    } as NextFetchRequestConfig);

    if (!response.ok) return [];

    const content = await response.text();
    const lines = content
      .trim()
      .split('\n')
      .filter((l) => l.trim());

    return lines
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Convert EnrichedArticle to NewsArticle for backwards compatibility
 */
export function toNewsArticle(enriched: EnrichedArticle): NewsArticle {
  return {
    title: enriched.title,
    link: enriched.link,
    description: enriched.description,
    pubDate: enriched.pub_date || enriched.first_seen,
    source: enriched.source,
    sourceKey: enriched.source_key,
    category: enriched.category as 'general' | 'bitcoin' | 'defi',
    timeAgo: getTimeAgo(enriched.first_seen),
  };
}

/**
 * Generate article ID from URL (consistent hash)
 * @deprecated Use generateArticleSlug for new articles
 */
export function generateArticleId(url: string): string {
  let hash = 0;
  for (let i = 0; i < url.length; i++) {
    const char = url.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash = hash & hash;
  }
  return Math.abs(hash).toString(16).padStart(16, '0').slice(0, 16);
}

/**
 * Check if an identifier is a legacy hash ID (hex string) or a slug
 */
export function isLegacyId(identifier: string): boolean {
  // Legacy IDs are 16-char hex strings
  return /^[0-9a-f]{16}$/i.test(identifier);
}

/**
 * Get a single article by ID or slug: from the articles saved on this server,
 * then the KV archive, then the live feeds for articles too new to be saved.
 */
export async function getArticleById(idOrSlug: string): Promise<EnrichedArticle | null> {
  // Helper: search articles array for matching slug or ID
  const findInArticles = (articles: NewsArticle[]): EnrichedArticle | null => {
    const seen = new Set<string>();
    for (const rssArticle of articles) {
      if (seen.has(rssArticle.link)) continue;
      seen.add(rssArticle.link);
      const slug = generateArticleSlug(rssArticle.title, rssArticle.pubDate);
      const id = generateArticleId(rssArticle.link);
      if (slug === idOrSlug || id === idOrSlug) {
        return newsArticleToEnriched(rssArticle);
      }
    }
    return null;
  };

  // 1. Articles saved on this server
  try {
    const store = await articleStore();
    const stored = isLegacyId(idOrSlug)
      ? await store?.findStoredById(idOrSlug)
      : await store?.findStoredBySlug(idOrSlug);
    if (stored) return stored;
  } catch (err) {
    console.error('[getArticleById] Could not read saved articles:', err);
  }

  // 2. KV-based archive service
  try {
    const { getArticleById: kvGetById, getArticleBySlug: kvGetBySlug } =
      await import('./archive-service');

    const isLegacy = isLegacyId(idOrSlug);
    const kvArticle = isLegacy ? await kvGetById(idOrSlug) : await kvGetBySlug(idOrSlug);

    if (kvArticle) {
      return {
        id: kvArticle.id,
        slug: kvArticle.slug,
        schema_version: '2.0.0',
        title: kvArticle.title,
        link: kvArticle.link,
        canonical_link: kvArticle.canonicalLink,
        description: kvArticle.description,
        source: kvArticle.source,
        source_key: kvArticle.sourceKey,
        category: kvArticle.category,
        pub_date: kvArticle.pubDate,
        first_seen: kvArticle.archivedAt,
        last_seen: kvArticle.lastSeen,
        fetch_count: kvArticle.fetchCount,
        tickers: kvArticle.tickers,
        entities: kvArticle.entities,
        tags: kvArticle.tags,
        sentiment: kvArticle.sentiment,
        market_context: kvArticle.marketContext
          ? {
              btc_price: kvArticle.marketContext.btcPrice,
              eth_price: kvArticle.marketContext.ethPrice,
              fear_greed_index: kvArticle.marketContext.fearGreedIndex,
            }
          : null,
        content_hash: kvArticle.contentHash,
        meta: {
          word_count: kvArticle.wordCount,
          has_numbers: /\d/.test(kvArticle.title),
          is_breaking: kvArticle.isBreaking,
          is_opinion: kvArticle.isOpinion,
        },
      };
    }
  } catch (err) {
    console.warn('[getArticleById] KV lookup failed:', err instanceof Error ? err.message : err);
  }

  // 3. Fallback: search homepage RSS feeds (same articles the user sees)
  try {
    const homepageData = await getHomepageNews();
    const allArticles = [
      ...homepageData.latest.articles,
      ...homepageData.breaking.articles,
      ...homepageData.trending.articles,
    ];
    const found = findInArticles(allArticles);
    if (found) return found;
  } catch (err) {
    console.warn(
      '[getArticleById] Homepage RSS fallback failed:',
      err instanceof Error ? err.message : err,
    );
  }

  // 4. Last resort: the article is either saved, in KV or in the homepage feeds.
  //    Avoid calling getLatestNews(50) with no source filter here — that
  //    would trigger 200+ parallel RSS fetches and cause 429 storms from
  //    medium.com, mirror.xyz, etc.  If it wasn't found above, it's an
  //    older or niche article that won't appear in live feeds.
  return null;
}

/**
 * Convert a NewsArticle from live RSS to EnrichedArticle format
 */
function newsArticleToEnriched(article: NewsArticle): EnrichedArticle {
  return {
    id: generateArticleId(article.link),
    slug: generateArticleSlug(article.title, article.pubDate),
    schema_version: '2.0',
    title: article.title,
    link: article.link,
    canonical_link: article.link,
    description: article.description || '',
    source: article.source,
    source_key: article.sourceKey,
    category: article.category,
    pub_date: article.pubDate,
    first_seen: article.pubDate,
    last_seen: article.pubDate,
    fetch_count: 1,
    tickers: extractTickers(article.title + ' ' + (article.description || '')),
    entities: {
      people: [],
      companies: [],
      protocols: [],
    },
    tags: [],
    sentiment: {
      score: 0,
      label: 'neutral',
      confidence: 0.5,
    },
    market_context: null,
    content_hash: generateArticleId(article.link),
    meta: {
      word_count: (article.title + ' ' + (article.description || '')).split(/\s+/).length,
      has_numbers: /\d/.test(article.title),
      is_breaking: article.title.toLowerCase().includes('breaking'),
      is_opinion: false,
    },
  };
}

/** A feed article in the form lib/article-store saves. */
export function toStoredArticle(article: NewsArticle): StoredArticle {
  return {
    ...newsArticleToEnriched(article),
    feed_meta: {
      image_url: article.imageUrl,
      author: article.author,
      author_slug: article.authorSlug,
      content_type: article.contentType,
      date_estimated: article.dateEstimated,
      tier: article.tier,
      credibility: article.credibility,
      reputation: article.reputation,
    },
  };
}

/** Tickers that are also English words, so only the capitalised form counts. */
const WORD_TICKERS = new Set(['LINK', 'NEAR', 'DOT', 'OP', 'UNI', 'SEI', 'ATOM', 'APT']);

/**
 * Extract cryptocurrency tickers from text
 */
function extractTickers(text: string): string[] {
  const commonTickers = [
    'BTC',
    'ETH',
    'SOL',
    'XRP',
    'ADA',
    'DOGE',
    'DOT',
    'AVAX',
    'MATIC',
    'LINK',
    'UNI',
    'ATOM',
    'LTC',
    'BCH',
    'NEAR',
    'APT',
    'ARB',
    'OP',
    'SUI',
    'SEI',
  ];
  const found: string[] = [];
  const upperText = text.toUpperCase();

  for (const ticker of commonTickers) {
    // Match ticker as a word boundary
    const regex = new RegExp(`\\b${ticker}\\b`);
    if (regex.test(WORD_TICKERS.has(ticker) ? text : upperText)) {
      found.push(ticker);
    }
  }

  // Also check for full names
  const nameMap: Record<string, string> = {
    BITCOIN: 'BTC',
    ETHEREUM: 'ETH',
    SOLANA: 'SOL',
    RIPPLE: 'XRP',
    CARDANO: 'ADA',
    DOGECOIN: 'DOGE',
    POLKADOT: 'DOT',
    AVALANCHE: 'AVAX',
    POLYGON: 'MATIC',
    CHAINLINK: 'LINK',
    UNISWAP: 'UNI',
  };

  for (const [name, ticker] of Object.entries(nameMap)) {
    if (upperText.includes(name) && !found.includes(ticker)) {
      found.push(ticker);
    }
  }

  return found;
}

/**
 * Get a single article by URL
 */
export async function getArticleByUrl(url: string): Promise<EnrichedArticle | null> {
  try {
    const now = new Date();
    const yearMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const articles = await getArchiveV2Month(yearMonth);

    const article = articles.find((a) => a.link === url || a.canonical_link === url);
    if (article) return article;

    // Try previous month
    const prevMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const prevYearMonth = `${prevMonth.getFullYear()}-${String(prevMonth.getMonth() + 1).padStart(2, '0')}`;
    const prevArticles = await getArchiveV2Month(prevYearMonth);

    return prevArticles.find((a) => a.link === url || a.canonical_link === url) || null;
  } catch {
    return null;
  }
}

/**
 * Get related articles based on tickers, entities, and tags
 */
export async function getRelatedArticles(
  article: EnrichedArticle,
  limit: number = 5,
): Promise<EnrichedArticle[]> {
  try {
    const now = new Date();
    const yearMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const allArticles = await getArchiveV2Month(yearMonth);

    // Score articles by relevance
    const scored = allArticles
      .filter((a) => a.id !== article.id)
      .map((a) => {
        let score = 0;

        // Ticker overlap (highest weight)
        const tickerOverlap = a.tickers.filter((t) => article.tickers.includes(t)).length;
        score += tickerOverlap * 5;

        // Company overlap
        const companyOverlap = a.entities.companies.filter((c) =>
          article.entities.companies.includes(c),
        ).length;
        score += companyOverlap * 3;

        // Protocol overlap
        const protocolOverlap = a.entities.protocols.filter((p) =>
          article.entities.protocols.includes(p),
        ).length;
        score += protocolOverlap * 3;

        // People overlap
        const peopleOverlap = a.entities.people.filter((p) =>
          article.entities.people.includes(p),
        ).length;
        score += peopleOverlap * 4;

        // Tag overlap
        const tagOverlap = a.tags.filter((t) => article.tags.includes(t)).length;
        score += tagOverlap * 2;

        // Same source small bonus
        if (a.source === article.source) score += 1;

        // Recency bonus (within 48h)
        const hoursDiff =
          Math.abs(
            new Date(article.pub_date || article.first_seen).getTime() -
              new Date(a.pub_date || a.first_seen).getTime(),
          ) /
          (1000 * 60 * 60);
        if (hoursDiff < 48) score += 2;

        return { article: a, score };
      })
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((s) => s.article);

    return scored;
  } catch {
    return [];
  }
}

/**
 * Helper to generate timeAgo string
 */
function getTimeAgo(dateString: string): string {
  const date = new Date(dateString);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMins / 60);
  const diffDays = Math.floor(diffHours / 24);

  if (diffDays > 0) return `${diffDays}d ago`;
  if (diffHours > 0) return `${diffHours}h ago`;
  if (diffMins > 0) return `${diffMins}m ago`;
  return 'just now';
}

// ============================================================================
// RE-EXPORTS for backwards compatibility
// ============================================================================

// Note: Import from './archive' directly for v1 functions
