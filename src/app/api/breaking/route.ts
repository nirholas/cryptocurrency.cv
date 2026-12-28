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
import { getBreakingNews } from '@/lib/crypto-news';
import { translateArticles, isLanguageSupported, SUPPORTED_LANGUAGES } from '@/lib/translate';
import { validateQuery } from '@/lib/validation-middleware';
import { breakingNewsQuerySchema } from '@/lib/schemas';
import { ApiError } from '@/lib/api-error';
import { createRequestLogger } from '@/lib/logger';
import { staleCache, generateCacheKey } from '@/lib/cache';

// Node.js runtime: every edge route runs in its own sandbox with its own copy of
// the feed cache, so each would repeat the whole aggregation.
export const runtime = 'nodejs';
export const revalidate = 60; // 1 minute for breaking news

export async function GET(request: NextRequest) {
  const logger = createRequestLogger(request);
  const startTime = Date.now();
  
  logger.info('Fetching breaking news');
  
  // Validate query parameters using Zod schema
  const validation = validateQuery(request, breakingNewsQuerySchema);
  if (!validation.success) {
    return validation.error;
  }
  
  const { limit } = validation.data;
  
  // Note: lang parameter support could be added to schema if needed
  const lang = request.nextUrl.searchParams.get('lang') || 'en';
  const includeSynthetic = request.nextUrl.searchParams.get('includeSynthetic') === 'true';
  
  // Validate language parameter
  if (lang !== 'en' && !isLanguageSupported(lang)) {
    return NextResponse.json(
      { 
        error: 'Unsupported language', 
        message: `Language '${lang}' is not supported`,
        supported: Object.keys(SUPPORTED_LANGUAGES),
      },
      { status: 400 }
    );
  }
  
  try {
    const data = await getBreakingNews(limit, { includeSynthetic });
    
    // Translate articles if language is not English
    let articles = data.articles;
    let translatedLang = 'en';
    
    if (lang !== 'en' && articles.length > 0) {
      try {
        articles = await translateArticles(articles, lang);
        translatedLang = lang;
      } catch (translateError) {
        logger.error('Translation failed', translateError);
      }
    }
    
    const responseData = {
      ...data,
      articles,
      lang: translatedLang,
      availableLanguages: Object.keys(SUPPORTED_LANGUAGES),
      _timing: { durationMs: Date.now() - startTime },
    };

    // Persist into stale cache for fallback on future errors
    const staleCacheKey = generateCacheKey('breaking', { limit, lang, includeSynthetic });
    staleCache.set(staleCacheKey, responseData, 3600);

    return NextResponse.json(responseData, {
      headers: {
        'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=120',
        'Access-Control-Allow-Origin': '*',
      },
    });
  } catch (error) {
    logger.error('Failed to fetch breaking news', error);

    // Stale-on-error: serve last-known-good data
    const staleCacheKey = generateCacheKey('breaking', { limit, lang, includeSynthetic });
    const stale = staleCache.get<Record<string, unknown>>(staleCacheKey);
    if (stale) {
      logger.info('Serving stale breaking news after upstream failure');
      return NextResponse.json(
        { ...stale, _stale: true },
        {
          headers: {
            'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=60',
            'Access-Control-Allow-Origin': '*',
          },
        }
      );
    }

    return ApiError.internal('Failed to fetch breaking news', error);
  }
}
