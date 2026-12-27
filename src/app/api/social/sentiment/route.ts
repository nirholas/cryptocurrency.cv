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
import { getCoinSentiment, getMarketSentiment } from '@/lib/apis/lunarcrush';

export const runtime = 'edge';
export const revalidate = 300;

const CORS = { 'Access-Control-Allow-Origin': '*' };

/**
 * GET /api/social/sentiment?coin=bitcoin
 * Returns overall crypto market sentiment derived from social data.
 *
 * With `coin` (a symbol or name), `coin` holds that coin's own sentiment and
 * the rest of the response stays market-wide, for comparison.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const coinQuery = request.nextUrl.searchParams.get('coin')?.trim();

  try {
    const [market, coin] = await Promise.all([
      getMarketSentiment(),
      coinQuery ? getCoinSentiment(coinQuery) : null,
    ]);

    if (coinQuery && !coin) {
      return NextResponse.json(
        { error: `No social sentiment is tracked for "${coinQuery.slice(0, 40)}"` },
        { status: 404, headers: CORS }
      );
    }

    return NextResponse.json(coin ? { coin, ...market } : market, {
      headers: {
        'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
        ...CORS,
      },
    });
  } catch {
    return NextResponse.json(
      { error: 'Failed to fetch sentiment' },
      { status: 500, headers: CORS }
    );
  }
}
