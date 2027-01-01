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
import { getEthereumNews } from '@/lib/crypto-news';
import { translateArticles, isLanguageSupported, SUPPORTED_LANGUAGES } from '@/lib/translate';
import { instrumented } from '@/lib/telemetry-middleware';
import { intParam } from '@/lib/query-params';

// Node.js runtime: every edge route runs in its own sandbox with its own copy of
// the feed cache, so each would repeat the whole aggregation.
export const runtime = 'nodejs';
export const revalidate = 300;

export const GET = instrumented(
  async function GET(request: NextRequest) {
    const searchParams = request.nextUrl.searchParams;
    const limit = intParam(searchParams, 'limit', { fallback: 10, min: 1, max: 100 });
    const lang = searchParams.get('lang') || 'en';
    const includeSynthetic = searchParams.get('includeSynthetic') === 'true';

    // Validate language parameter
    if (lang !== 'en' && !isLanguageSupported(lang)) {
      return NextResponse.json(
        {
          error: 'Unsupported language',
          message: `Language '${lang}' is not supported`,
          supported: Object.keys(SUPPORTED_LANGUAGES),
        },
        { status: 400 },
      );
    }

    try {
      const data = await getEthereumNews(limit, { includeSynthetic });

      // Translate articles if language is not English
      let articles = data.articles;
      let translatedLang = 'en';

      if (lang !== 'en' && articles.length > 0) {
        try {
          articles = await translateArticles(articles, lang);
          translatedLang = lang;
        } catch (translateError) {
          console.error('Translation failed:', translateError);
        }
      }

      return NextResponse.json(
        {
          ...data,
          category: 'ethereum',
          articles,
          lang: translatedLang,
          availableLanguages: Object.keys(SUPPORTED_LANGUAGES),
        },
        {
          headers: {
            'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
            'Access-Control-Allow-Origin': '*',
          },
        },
      );
    } catch {
      return NextResponse.json({ error: 'Failed to fetch Ethereum news' }, { status: 500 });
    }
  },
  { name: 'ethereum' },
);
