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
import { getMarketSentiment } from '@/lib/apis/lunarcrush';

// Node.js runtime: edge routes run in separate sandboxes, each with its own copy
// of the news and social caches. Dynamic, so nothing is fetched while the site builds.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/social/sentiment/market
 * Returns overall crypto market sentiment derived from social data.
 * Includes sentiment score, top bullish/bearish coins, social dominance, and trending topics.
 */
export async function GET(_request: NextRequest): Promise<NextResponse> {
  try {
    const data = await getMarketSentiment();

    return NextResponse.json(data, {
      headers: {
        'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
        'Access-Control-Allow-Origin': '*',
      },
    });
  } catch {
    return NextResponse.json(
      { error: 'Failed to fetch market sentiment' },
      { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '60' } }
    );
  }
}
