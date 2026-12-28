/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

import { type NextRequest, NextResponse } from 'next/server';
import {
  ARCHIVE_DEFAULT_WINDOW_DAYS,
  ARCHIVE_INDEX_TYPES,
  queryArchiveV2,
  getArchiveRange,
  getArchiveV2Stats,
  getArchiveV2Index,
  getTrendingTickers,
  getMarketHistory,
  isArchiveIndexType,
  isArchiveYearMonth,
  resolveArchiveWindow,
  toNewsArticle,
  withInferredSource,
  type ArchiveV2Stats,
} from '@/lib/archive-v2';
import { translateArticles, isLanguageSupported, SUPPORTED_LANGUAGES } from '@/lib/translate';
import {
  isDbAvailable,
  pgQueryArchive,
  pgGetArchiveStats,
  pgGetTrendingTickers,
  pgGetMarketHistory,
} from '@/lib/db/queries';
import { logSafe } from '@/lib/log-safe';

// The articles saved on this server are read from disk (lib/article-store)
export const runtime = 'nodejs';

/** Parse an integer query value, falling back on garbage and clamping to [min, max]. */
function clampInt(raw: string | null, fallback: number, min: number, max: number): number {
  const value = Number.parseInt(raw ?? '', 10);
  if (Number.isNaN(value)) return fallback;
  return Math.min(Math.max(value, min), max);
}

/** Stats for the active backend: Postgres when configured, else the JSON archive. */
async function loadStats(): Promise<ArchiveV2Stats | null> {
  if (isDbAvailable()) {
    const stats = await pgGetArchiveStats();
    if (stats) return stats;
  }
  return getArchiveV2Stats();
}

/** The Postgres summary scans the whole table, so queries reuse it for 5 minutes. */
const RANGE_STATS_TTL_MS = 5 * 60_000;
let rangeStats: { stats: ArchiveV2Stats; expiresAt: number } | null = null;

async function loadRangeStats(): Promise<ArchiveV2Stats | null> {
  // The JSON stats file already goes through the fetch cache
  if (!isDbAvailable()) return getArchiveV2Stats();
  if (rangeStats && rangeStats.expiresAt > Date.now()) return rangeStats.stats;
  const stats = await loadStats();
  if (stats) rangeStats = { stats, expiresAt: Date.now() + RANGE_STATS_TTL_MS };
  return stats;
}

/**
 * GET /api/archive - Query historical news archive
 * 
 * Access 662,000+ crypto news articles from 2017 on, plus those saved since.
 * 
 * Query Parameters:
 * - start_date: Start date (YYYY-MM-DD)
 * - end_date: End date (YYYY-MM-DD)
 *   With neither date, the latest 30 days the archive holds are searched. With
 *   one date, the window runs 30 days from it. The response's `archiveRange`
 *   and `window` say what is indexed and what was searched.
 * - source: Filter by source name
 * - ticker: Filter by cryptocurrency ticker (BTC, ETH, etc.)
 * - q: Search query
 * - sentiment: Filter by sentiment (positive, negative, neutral)
 * - tags: Filter by tags (comma-separated)
 * - limit: Max results (default 50, max 200)
 * - offset: Pagination offset
 * - format: Response format (full, simple, minimal)
 * - lang: Language code for translation
 * - stats: If "true", return archive statistics only
 * - index: If "true", return archive index (by-source, by-ticker, by-date)
 * - trending: If "true", return trending tickers
 * - hours: Hours for trending (default 24, max 72)
 * - market: Get market history for month (YYYY-MM)
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    
    // Check for stats-only request
    if (searchParams.get('stats') === 'true') {
      // Prefer Postgres stats, fall back to JSON archive
      const stats = await loadStats();
      
      if (!stats) {
        // 200, not 404: the endpoint exists and answered, the archive simply
        // has no content yet. A 404 here made every /archive page load print a
        // failed request in the console for a state the UI already handles.
        return NextResponse.json({
          success: false,
          stats: null,
          error: 'Archive not available',
          message: 'Historical archive has not been initialized yet'
        });
      }
      
      return NextResponse.json({
        success: true,
        stats,
        archiveRange: getArchiveRange(stats),
        ...(stats.sources?.unknown
          ? {
              note:
                `${stats.sources.unknown} articles are counted under "unknown" because the imported ` +
                'dataset recorded no source for them. Articles that carry a URL are attributed ' +
                'to its site when they are read.',
            }
          : {}),
      });
    }
    
    // Check for index request
    if (searchParams.get('index') === 'true') {
      const indexType = searchParams.get('type') || 'by-date';
      if (!isArchiveIndexType(indexType)) {
        return NextResponse.json({
          success: false,
          error: 'Invalid index type',
          message: `Use one of: ${ARCHIVE_INDEX_TYPES.join(', ')}`
        }, { status: 400 });
      }
      const index = await getArchiveV2Index(indexType);
      
      if (!index) {
        // 200 for the same reason as the stats branch above.
        return NextResponse.json({
          success: false,
          indexType,
          index: null,
          error: 'Archive index not available',
          message: 'Archive index has not been built yet'
        });
      }
      
      return NextResponse.json({
        success: true,
        indexType,
        index
      });
    }
    
    // Check for trending tickers request
    if (searchParams.get('trending') === 'true') {
      const hours = clampInt(searchParams.get('hours'), 24, 1, 72);
      const trending = isDbAvailable()
        ? await pgGetTrendingTickers(hours)
        : await getTrendingTickers(hours);
      
      return NextResponse.json({
        success: true,
        hours,
        tickers: trending
      });
    }
    
    // Check for market history request
    const marketMonth = searchParams.get('market');
    if (marketMonth) {
      if (!isArchiveYearMonth(marketMonth)) {
        return NextResponse.json({
          success: false,
          error: 'Invalid market month',
          message: 'Use YYYY-MM format'
        }, { status: 400 });
      }
      const history = isDbAvailable()
        ? await pgGetMarketHistory(marketMonth)
        : await getMarketHistory(marketMonth);
      
      return NextResponse.json({
        success: true,
        month: marketMonth,
        data_points: history.length,
        history
      });
    }
    
    // Parse query parameters
    const startDate = searchParams.get('start_date') || undefined;
    const endDate = searchParams.get('end_date') || undefined;
    const source = searchParams.get('source') || undefined;
    const ticker = searchParams.get('ticker') || undefined;
    const search = searchParams.get('q') || undefined;
    const sentiment = searchParams.get('sentiment') as 'positive' | 'negative' | 'neutral' | undefined;
    const tagsParam = searchParams.get('tags');
    const tags = tagsParam ? tagsParam.split(',').map(t => t.trim()) : undefined;
    const limit = clampInt(searchParams.get('limit'), 50, 1, 200);
    const offset = clampInt(searchParams.get('offset'), 0, 0, Number.MAX_SAFE_INTEGER);
    const format = searchParams.get('format') || 'full';
    const lang = searchParams.get('lang') || 'en';
    
    // Validate language parameter
    if (lang !== 'en' && !isLanguageSupported(lang)) {
      return NextResponse.json({
        success: false,
        error: 'Unsupported language',
        message: `Language '${lang}' is not supported`,
        supported: Object.keys(SUPPORTED_LANGUAGES)
      }, { status: 400 });
    }
    
    // Validate date formats
    const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
    if (startDate && !dateRegex.test(startDate)) {
      return NextResponse.json({
        success: false,
        error: 'Invalid start_date format',
        message: 'Use YYYY-MM-DD format'
      }, { status: 400 });
    }
    if (endDate && !dateRegex.test(endDate)) {
      return NextResponse.json({
        success: false,
        error: 'Invalid end_date format',
        message: 'Use YYYY-MM-DD format'
      }, { status: 400 });
    }
    
    // Validate sentiment
    if (sentiment && !['positive', 'negative', 'neutral'].includes(sentiment)) {
      return NextResponse.json({
        success: false,
        error: 'Invalid sentiment value',
        message: 'Use positive, negative, or neutral'
      }, { status: 400 });
    }
    
    const usePostgres = isDbAvailable();
    const archiveRange = getArchiveRange(await loadRangeStats());
    // Postgres searches its full history when dates are left out. The JSON
    // archive is read a month at a time, so it needs a bounded window.
    const window = usePostgres
      ? { startDate, endDate, defaulted: false }
      : resolveArchiveWindow({ startDate, endDate }, archiveRange);

    // Query archive — prefer Postgres, fall back to JSON/GitHub
    const result = usePostgres
      ? await pgQueryArchive({
          startDate,
          endDate,
          source,
          ticker,
          search,
          sentiment,
          tags,
          limit,
          offset
        })
      : await queryArchiveV2({
          startDate: window.startDate,
          endDate: window.endDate,
          source,
          ticker,
          search,
          sentiment,
          tags,
          limit,
          offset
        });
    
    const found = result.articles.map(withInferredSource);

    const notes: string[] = [];
    if (archiveRange.earliest && archiveRange.latest) {
      notes.push(`The archive covers ${archiveRange.earliest} to ${archiveRange.latest}.`);
    }
    if (window.defaulted) {
      notes.push(
        `Searched ${window.startDate} to ${window.endDate}: a missing start_date or end_date ` +
          `defaults to a ${ARCHIVE_DEFAULT_WINDOW_DAYS}-day window. Set both to search other dates.`,
      );
    }

    // Format response based on requested format
    let articles: unknown[];
    
    switch (format) {
      case 'minimal':
        // Just IDs and titles
        articles = found.map(a => ({
          id: a.id,
          title: a.title,
          source: a.source,
          first_seen: a.first_seen,
          tickers: a.tickers,
          sentiment: a.sentiment.label
        }));
        break;
        
      case 'simple':
        // Backwards-compatible format
        articles = found.map(a => toNewsArticle(a));
        break;
        
      case 'full':
      default:
        // Full enriched articles
        articles = found;
        break;
    }
    
    // Translate articles if language is not English
    let translatedLang = 'en';
    
    if (lang !== 'en' && articles.length > 0) {
      try {
        articles = await translateArticles(articles as any, lang);
        translatedLang = lang;
      } catch (translateError) {
        console.error('Translation failed:', logSafe(translateError));
        // Continue with original articles on translation failure
      }
    }
    
    return NextResponse.json({
      success: true,
      count: articles.length,
      total: result.total,
      pagination: result.pagination,
      archiveRange,
      window: { start_date: window.startDate ?? null, end_date: window.endDate ?? null },
      note: notes.join(' ') || null,
      lang: translatedLang,
      availableLanguages: Object.keys(SUPPORTED_LANGUAGES),
      filters: {
        start_date: startDate || null,
        end_date: endDate || null,
        source: source || null,
        ticker: ticker || null,
        search: search || null,
        sentiment: sentiment || null,
        tags: tags || null
      },
      format,
      articles
    });
    
  } catch (error) {
    console.error('Archive API error:', error);
    return NextResponse.json({
      success: false,
      error: 'Failed to query archive',
    }, { status: 500 });
  }
}
