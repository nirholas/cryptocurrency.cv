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
 * Archive Status & Health Check
 *
 * GET /api/archive/status - Check archive health and statistics
 *
 * No authentication required for status check.
 */

import { NextResponse } from 'next/server';
import { ARCHIVE_BASE_URL } from '@/lib/archive-source';
import { readStoredStats } from '@/lib/article-store';

export const runtime = 'nodejs';
// The answer is whether articles are being saved right now
export const dynamic = 'force-dynamic';

interface ArchiveStats {
  healthy: boolean;
  storage: 'disk' | 'vercel-kv' | 'bucket' | 'none';
  lastArchived?: string;
  totalDays?: number;
  totalArticles?: number;
  dateRange?: {
    earliest: string;
    latest: string;
  };
  recentDays?: string[];
}

/**
 * Check the articles saved on this server. `lastArchived` is the time of the last
 * run, so it goes stale when the archive job stops working.
 */
async function checkArticleStore(): Promise<Partial<ArchiveStats> | null> {
  const stats = await readStoredStats().catch((error) => {
    console.error('Article store check failed:', error);
    return null;
  });
  if (!stats) return null;
  return {
    storage: 'disk',
    lastArchived: stats.last_fetch ?? undefined,
    totalArticles: stats.total_articles,
    ...(stats.first_article_date && stats.last_article_date
      ? { dateRange: { earliest: stats.first_article_date, latest: stats.last_article_date } }
      : {}),
  };
}

/**
 * Check KV store for archive data
 */
async function checkKvArchive(): Promise<Partial<ArchiveStats> | null> {
  if (!process.env.KV_REST_API_URL || !process.env.KV_REST_API_TOKEN) {
    return null;
  }

  try {
    const { kv } = await import('@vercel/kv');

    // Get index of archived dates
    const index = await kv.get<string[]>('archive:index');

    if (!index || index.length === 0) {
      return {
        storage: 'vercel-kv',
        totalDays: 0,
        totalArticles: 0,
      };
    }

    // Get latest archive to count articles
    const latestDate = index[index.length - 1];
    const latestArchive = await kv.get<{ id: string }[]>(`archive:${latestDate}`);

    return {
      storage: 'vercel-kv',
      lastArchived: latestDate,
      totalDays: index.length,
      dateRange: {
        earliest: index[0],
        latest: latestDate,
      },
      recentDays: index.slice(-7),
      totalArticles: latestArchive?.length,
    };
  } catch (error) {
    console.error('KV check failed:', error);
    return null;
  }
}

/**
 * Check the public archive bucket (see lib/archive-source)
 */
async function checkArchiveBucket(): Promise<Partial<ArchiveStats> | null> {
  try {
    const response = await fetch(
      `${ARCHIVE_BASE_URL}/index.json`,
      { next: { revalidate: 300 } } // Cache for 5 minutes
    );

    if (!response.ok) {
      return null;
    }

    const index = await response.json();

    return {
      storage: 'bucket',
      lastArchived: index.dateRange?.latest,
      totalDays: index.availableDates?.length || 0,
      totalArticles: index.totalArticles,
      dateRange: index.dateRange,
      recentDays: index.availableDates?.slice(-7),
    };
  } catch {
    return null;
  }
}

/**
 * GET /api/archive/status
 */
export async function GET() {
  const stats: ArchiveStats = {
    healthy: false,
    storage: 'none',
  };

  // Storage that is written to comes first; the bucket is read-only
  const liveStats = (await checkArticleStore()) ?? (await checkKvArchive());
  if (liveStats) {
    Object.assign(stats, liveStats);
    stats.healthy = true;
  } else {
    // Fall back to the archive bucket
    const bucketStats = await checkArchiveBucket();
    if (bucketStats) {
      Object.assign(stats, bucketStats);
      stats.healthy = true;
    }
  }

  // Check if archive is stale (>24 hours old)
  if (stats.lastArchived) {
    const lastDate = new Date(stats.lastArchived);
    const now = new Date();
    const hoursSince = (now.getTime() - lastDate.getTime()) / (1000 * 60 * 60);

    if (hoursSince > 24) {
      stats.healthy = false;
    }
  }

  return NextResponse.json({
    ...stats,
    timestamp: new Date().toISOString(),
    endpoints: {
      archive: '/api/cron/archive',
      webhook: '/api/archive/webhook',
      query: '/api/archive',
      status: '/api/archive/status',
    },
    setup:
      'Set ARTICLE_STORE_DIR to a directory that is kept, then call /api/cron/archive every ten minutes with "Authorization: Bearer <CRON_SECRET>".',
  });
}
