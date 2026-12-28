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
 * GET /api/v1/news
 *
 * Premium API v1 - Crypto News Endpoint
 * Returns latest cryptocurrency news with optional filtering, translation, and AI enrichment.
 * Requires x402 payment or valid API key.
 *
 * @price $0.001 per request
 */

import { type NextRequest, NextResponse } from 'next/server';
import { hybridAuthMiddleware, x402ModeHeaders } from '@/lib/x402';
import { ApiError } from '@/lib/api-error';
import { createRequestLogger } from '@/lib/logger';
import { getLatestNews } from '@/lib/crypto-news';
import { translateArticles, isLanguageSupported, SUPPORTED_LANGUAGES } from '@/lib/translate';
import { getBulkEnrichment } from '@/lib/article-enrichment';
import { intParam } from '@/lib/query-params';

export const runtime = 'nodejs';
export const revalidate = 60;

const ENDPOINT = '/api/v1/news';

const VALID_CATEGORIES = [
  'general', 'bitcoin', 'defi', 'nft', 'research', 'institutional',
  'etf', 'derivatives', 'onchain', 'fintech', 'macro', 'quant',
  'journalism', 'ethereum', 'asia', 'tradfi', 'mainstream', 'mining',
  'gaming', 'altl1', 'stablecoin', 'geopolitical', 'security', 'developer',
  'layer2', 'solana', 'trading',
];

export async function GET(request: NextRequest): Promise<NextResponse> {
  // Check authentication (API key or x402 payment) before any other work
  const authResponse = await hybridAuthMiddleware(request, ENDPOINT);
  if (authResponse) return authResponse;

  const logger = createRequestLogger(request);
  const startTime = Date.now();

  const searchParams = request.nextUrl.searchParams;
  const limit = intParam(searchParams, 'limit', { fallback: 20, min: 1, max: 100 });
  const source = searchParams.get('source') || undefined;
  const category = searchParams.get('category') || undefined;
  const from = searchParams.get('from') || undefined;
  const to = searchParams.get('to') || undefined;
  const page = intParam(searchParams, 'page', { fallback: 1, min: 1, max: 1000 });
  const per_page = intParam(searchParams, 'per_page', { fallback: 20, min: 1, max: 100 });
  const lang = searchParams.get('lang') || 'en';
  const sort = searchParams.get('sort');

  // Validate language
  if (lang !== 'en' && !isLanguageSupported(lang)) {
    return NextResponse.json(
      {
        error: 'Unsupported language',
        message: `Language '${lang}' is not supported. Supported: ${Object.keys(SUPPORTED_LANGUAGES).join(', ')}`,
        version: 'v1',
      },
      { status: 400 }
    );
  }

  try {
    logger.info('Fetching news', { limit, source, category, page });

    const data = await getLatestNews(limit, source, { from, to, page, perPage: per_page, category });

    let articles = data.articles;
    let translatedLang = 'en';

    // Attach AI enrichment (non-blocking)
    try {
      const enrichmentMap = await getBulkEnrichment(articles.map(a => a.link));
      articles = articles.map(a => {
        const ai = enrichmentMap.get(a.link);
        return ai ? { ...a, ai } : a;
      });

      if (sort === 'impact') {
        articles = [...articles].sort((a, b) => {
          const sa = (a as { ai?: { impactScore?: number } }).ai?.impactScore ?? -1;
          const sb = (b as { ai?: { impactScore?: number } }).ai?.impactScore ?? -1;
          return sb - sa;
        });
      }
    } catch {
      // Enrichment is best-effort
    }

    // Translate if needed
    if (lang !== 'en' && articles.length > 0) {
      try {
        articles = await translateArticles(articles, lang);
        translatedLang = lang;
      } catch (translateError) {
        logger.error('Translation failed', translateError);
      }
    }

    logger.request(request.method, request.nextUrl.pathname, 200, Date.now() - startTime);

    return NextResponse.json(
      {
        ...data,
        articles,
        lang: translatedLang,
        availableLanguages: Object.keys(SUPPORTED_LANGUAGES),
        availableCategories: VALID_CATEGORIES,
        version: 'v1',
        meta: {
          endpoint: ENDPOINT,
          count: articles.length,
          page,
          perPage: per_page,
          timestamp: new Date().toISOString(),
        },
      },
      {
        headers: {
          // Paid content: a shared cache would hand it to callers who did not pay.
          'Cache-Control': 'private, max-age=60',
          'Access-Control-Allow-Origin': '*',
          'X-Data-Source': 'CryptoNews',
          ...x402ModeHeaders(),
        },
      }
    );
  } catch (error) {
    logger.error('Failed to fetch news', error);
    return ApiError.internal('Failed to fetch news', error);
  }
}
