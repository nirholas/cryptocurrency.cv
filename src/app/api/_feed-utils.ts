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
 * Shared utilities for RSS/Atom feed generation.
 */

import {
  getLatestNews,
  getDefiNews,
  getBitcoinNews,
  getNewsByCategory,
  getFeedCategoryIds,
  getCategories,
} from '@/lib/crypto-news';
import { newsCache } from '@/lib/cache';

const BASE_URL = 'https://cryptocurrency.cv';

export function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Wrap text in CDATA. A literal `]]>` would end the section early, and control
 * characters are not allowed in XML at all; both occur in publisher headlines.
 */
export function cdata(str: string): string {
  const clean = str.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '');
  return `<![CDATA[${clean.replace(/]]>/g, ']]]]><![CDATA[>')}]]>`;
}

type FeedArticles = Awaited<ReturnType<typeof getLatestNews>>['articles'];

/** Largest feed served; every cached entry holds this many. */
export const FEED_MAX_ITEMS = 50;

// Same windows as the Cache-Control header on both routes.
const FEED_FRESH_MS = 300_000;
const FEED_STALE_MS = 600_000;

const refreshing = new Map<string, Promise<FeedArticles>>();

/**
 * Articles for one feed slug, shared by RSS and Atom.
 *
 * After five minutes the cached list is still answered at once while a refresh
 * runs behind it, so only the first request on a cold instance waits for the
 * aggregation.
 */
async function feedArticles(
  slug: string,
  load: () => Promise<{ articles: FeedArticles }>,
): Promise<FeedArticles> {
  const key = `syndication:${slug}`;
  const hit = newsCache.get<{ at: number; articles: FeedArticles }>(key);
  if (hit && Date.now() - hit.at < FEED_FRESH_MS) return hit.articles;

  let refresh = refreshing.get(key);
  if (!refresh) {
    refresh = load()
      .then(({ articles }) => {
        // An empty list means the upstreams failed; keep the last good one.
        if (articles.length > 0) {
          newsCache.set(key, { at: Date.now(), articles }, (FEED_FRESH_MS + FEED_STALE_MS) / 1000);
        }
        return articles;
      })
      .finally(() => refreshing.delete(key));
    refreshing.set(key, refresh);
  }
  if (!hit) return refresh;
  refresh.catch(() => {}); // the stale list below is the answer
  return hit.articles;
}

export interface FeedMeta {
  title: string;
  description: string;
  feedUrl: string;
}

/**
 * Every feed slug this endpoint serves: the two hand-written variants plus one
 * per category the source registry actually carries. The registry is the source
 * of truth, so a category added to RSS_SOURCES gets a syndicatable feed with no
 * change here.
 */
export function feedSlugs(): string[] {
  return [...new Set(['all', 'defi', 'bitcoin', ...getFeedCategoryIds()])];
}

/** Human-readable name and blurb for a category slug, for the feed's channel. */
function categoryMeta(slug: string): { name: string; description: string } {
  const hit = getCategories().categories.find((c) => c.id === slug);
  if (hit) return { name: hit.name, description: hit.description };
  const name = slug.replace(/[-_]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  return { name, description: `${name} news aggregated from top crypto sources` };
}

/**
 * Fetch articles and return metadata for the requested feed variant.
 *
 * Only `all`, `defi` and `bitcoin` used to resolve, so the other categories the
 * aggregator already indexes had no syndicatable feed even though /api/news
 * accepted them as a filter. Any slug in `feedSlugs()` now resolves; an unknown
 * slug returns null so the caller can answer 400 rather than silently serving
 * the firehose under the wrong title.
 *
 * @param feed  a slug from `feedSlugs()`
 * @param format  "rss" | "atom", controls the feedUrl API path
 * @param limit  max articles to return, up to FEED_MAX_ITEMS
 */
export async function resolveFeed(
  feed: string,
  format: 'rss' | 'atom',
  limit: number,
): Promise<{
  articles: FeedArticles;
  meta: FeedMeta;
} | null> {
  const path = `/api/${format}`;
  switch (feed) {
    case 'defi': {
      const articles = await feedArticles('defi', () => getDefiNews(FEED_MAX_ITEMS));
      return {
        articles: articles.slice(0, limit),
        meta: {
          title: 'Crypto Vision News - DeFi Feed',
          description: 'DeFi news aggregated from top crypto sources',
          feedUrl: `${BASE_URL}${path}?feed=defi`,
        },
      };
    }
    case 'bitcoin': {
      const articles = await feedArticles('bitcoin', () => getBitcoinNews(FEED_MAX_ITEMS));
      return {
        articles: articles.slice(0, limit),
        meta: {
          title: 'Crypto Vision News - Bitcoin Feed',
          description: 'Bitcoin news aggregated from top crypto sources',
          feedUrl: `${BASE_URL}${path}?feed=bitcoin`,
        },
      };
    }
    case '':
    case 'all': {
      const articles = await feedArticles('all', () => getLatestNews(FEED_MAX_ITEMS));
      return {
        articles: articles.slice(0, limit),
        meta: {
          title: 'Crypto Vision News - All Sources',
          description: 'News aggregated from 300+ crypto news sources - 100% FREE',
          feedUrl: `${BASE_URL}${path}`,
        },
      };
    }
    default: {
      if (!getFeedCategoryIds().includes(feed)) return null;
      const { name, description } = categoryMeta(feed);
      const articles = await feedArticles(feed, () => getNewsByCategory(feed, FEED_MAX_ITEMS));
      return {
        articles: articles.slice(0, limit),
        meta: {
          title: `Crypto Vision News - ${name} Feed`,
          description,
          feedUrl: `${BASE_URL}${path}?feed=${encodeURIComponent(feed)}`,
        },
      };
    }
  }
}
