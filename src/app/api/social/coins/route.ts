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
import { getTopSocialCoins, getBulkSocialMetrics } from '@/lib/apis/lunarcrush';
import { intParam } from '@/lib/query-params';

// Node.js runtime: edge routes run in separate sandboxes, each with its own copy
// of the news and social caches. Dynamic, so nothing is fetched while the site builds.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/social/coins
 * Returns top social coins or bulk metrics for specific symbols.
 * Query params:
 *   - limit: number (default 50, max 100) — used when no symbols provided
 *   - symbols: comma-separated (e.g. "BTC,ETH,SOL") — triggers bulk fetch
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const searchParams = request.nextUrl.searchParams;
  const symbolsParam = searchParams.get('symbols');

  try {
    let data;

    if (symbolsParam) {
      // Symbols go into the upstream URL, so only plain tickers are passed on.
      const symbols: string[] = [];
      for (const raw of symbolsParam.split(',')) {
        const s = raw.trim().toUpperCase();
        if (/^[A-Z0-9]{1,15}$/.test(s)) symbols.push(s);
      }
      data = await getBulkSocialMetrics(symbols);
    } else {
      const limit = intParam(searchParams, 'limit', { fallback: 50, min: 1, max: 100 });
      data = await getTopSocialCoins(limit);
    }

    return NextResponse.json(data, {
      headers: {
        'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
        'Access-Control-Allow-Origin': '*',
      },
    });
  } catch {
    return NextResponse.json(
      { error: 'Failed to fetch social coins' },
      { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '60' } }
    );
  }
}
