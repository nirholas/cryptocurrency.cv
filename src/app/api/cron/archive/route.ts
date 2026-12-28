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
 * Cron Job: Archive News
 *
 * GET /api/cron/archive - Save every article the feeds list that is not saved yet
 *
 * Feeds only list their newest items, so whatever is not saved while it is listed
 * is lost. Articles go to the first storage that is configured:
 *
 * 1. ARTICLE_STORE_DIR: a directory on the server (lib/article-store). The
 *    archive, the article pages and the news lists read from it.
 * 2. KV_REST_API_URL and KV_REST_API_TOKEN: Vercel KV, kept for 90 days.
 *
 * With neither, nothing can be saved and the job answers 503, so that the
 * scheduler reports it instead of counting it as a success.
 *
 * Security:
 * - CRON_SECRET is required in production, as `Authorization: Bearer <secret>`
 *
 * @example
 * curl -H "Authorization: Bearer YOUR_SECRET" "https://cryptocurrency.cv/api/cron/archive"
 */

import { type NextRequest, NextResponse } from 'next/server';
import { toStoredArticle } from '@/lib/archive-v2';
import { getArticleStoreDir, storeArticles } from '@/lib/article-store';
import { getArticlesToArchive, type NewsArticle } from '@/lib/crypto-news';
import { logger } from '@/lib/logger';
import { parseDate } from '@/lib/query-params';

export const runtime = 'nodejs';
export const maxDuration = 60;

interface ArchiveEntry {
  id: string;
  slug: string;
  title: string;
  link: string;
  source: string;
  pubDate: string;
  description?: string;
  category?: string;
  archivedAt: string;
}

/**
 * Verify cron request authorization
 * If CRON_SECRET is not set, endpoint is PUBLIC (zero-config mode)
 */
function verifyCronAuth(request: NextRequest): boolean {
  const cronSecret = process.env.CRON_SECRET;

  if (!cronSecret) {
    // In production, require CRON_SECRET to be set
    return process.env.NODE_ENV !== 'production';
  }

  // Check Authorization header (query param intentionally not supported — secrets in URLs leak via logs and referrer headers)
  const authHeader = request.headers.get('Authorization');
  if (authHeader === `Bearer ${cronSecret}`) {
    return true;
  }

  // Check Vercel Cron header
  const vercelCron = request.headers.get('x-vercel-cron');
  if (vercelCron === cronSecret) {
    return true;
  }

  return false;
}

/**
 * Generate SEO-friendly slug from article title and date
 */
function generateArticleSlug(title: string, date?: string): string {
  let slug = title
    .toLowerCase()
    .replace(/'/g, '')
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60)
    .replace(/-$/, '');
  
  const parsed = date ? parseDate(date) : undefined;
  if (parsed) {
    slug = `${slug}-${parsed.toISOString().split('T')[0]}`;
  }
  
  return slug || 'untitled';
}

/**
 * Generate a unique ID for an article (legacy, for backwards compatibility)
 */
function generateArticleId(article: NewsArticle): string {
  const normalizedUrl = article.link
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '')
    .toLowerCase();

  // Simple hash function
  let hash = 0;
  for (let i = 0; i < normalizedUrl.length; i++) {
    const char = normalizedUrl.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash;
  }
  return Math.abs(hash).toString(16).padStart(16, '0');
}

/**
 * Save articles to Vercel KV
 */
async function archiveToKv(articles: NewsArticle[]): Promise<{
  archived: number;
  duplicates: number;
}> {
  const now = new Date().toISOString();
  const entries: ArchiveEntry[] = [];
  const seenIds = new Set<string>();
  let duplicates = 0;

  for (const article of articles) {
    const id = generateArticleId(article);
    const slug = generateArticleSlug(article.title, article.pubDate);

    if (seenIds.has(id)) {
      duplicates++;
      continue;
    }
    seenIds.add(id);

    entries.push({
      id,
      slug,
      title: article.title,
      link: article.link,
      source: article.source,
      pubDate: article.pubDate,
      description: article.description,
      category: article.category,
      archivedAt: now,
    });
  }

  // Dynamic import to avoid build errors if not installed
  const { kv } = await import('@vercel/kv');

  // Get existing archive for today
  const today = now.split('T')[0];
  const key = `archive:${today}`;

  const existing = (await kv.get<ArchiveEntry[]>(key)) || [];
  const existingIds = new Set(existing.map((e) => e.id));

  // Filter out duplicates
  const newEntries = entries.filter((e) => !existingIds.has(e.id));

  if (newEntries.length > 0) {
    // Append to today's archive
    await kv.set(key, [...existing, ...newEntries], {
      ex: 60 * 60 * 24 * 90, // Expire after 90 days
    });

    // Update index
    const indexKey = 'archive:index';
    const index = (await kv.get<string[]>(indexKey)) || [];
    if (!index.includes(today)) {
      await kv.set(indexKey, [...index, today].sort());
    }
  }

  return {
    archived: newEntries.length,
    duplicates: duplicates + (entries.length - newEntries.length),
  };
}

/**
 * GET /api/cron/archive
 */
export async function GET(request: NextRequest) {
  // Verify authorization
  if (!verifyCronAuth(request)) {
    return NextResponse.json(
      { error: 'Unauthorized. Provide CRON_SECRET via Authorization: Bearer header.' },
      { status: 401 }
    );
  }

  const startTime = Date.now();

  const storage = getArticleStoreDir()
    ? 'disk'
    : process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN
      ? 'vercel-kv'
      : null;
  if (!storage) {
    logger.error('Archive cron: no storage is configured, so no articles are being saved');
    return NextResponse.json(
      {
        success: false,
        storage: 'none',
        error: 'No storage configured. Set ARTICLE_STORE_DIR to a directory that is kept.',
        timestamp: new Date().toISOString(),
      },
      { status: 503 },
    );
  }

  try {
    const articles = await getArticlesToArchive();

    let archived = 0;
    let updated = 0;
    if (storage === 'disk') {
      const result = await storeArticles(articles.map(toStoredArticle));
      archived = result.saved.length;
      updated = result.updated;
    } else {
      archived = (await archiveToKv(articles)).archived;
    }

    const duration = Date.now() - startTime;
    logger.info(`Archived ${archived} new articles of ${articles.length} in ${duration}ms`);

    return NextResponse.json({
      success: true,
      timestamp: new Date().toISOString(),
      storage,
      stats: { fetched: articles.length, archived, updated },
      duration,
    });
  } catch (error) {
    logger.error({ err: error instanceof Error ? error : undefined }, 'Archive cron failed');

    return NextResponse.json(
      {
        success: false,
        error: 'Archive run failed',
        timestamp: new Date().toISOString(),
        duration: Date.now() - startTime,
      },
      { status: 500 }
    );
  }
}

/**
 * POST /api/cron/archive
 * Same as GET but allows webhook-style triggers
 */
export async function POST(request: NextRequest) {
  return GET(request);
}
