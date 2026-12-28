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
import { getCoinSentiment, getMarketSentiment, SENTIMENT_COINS } from '@/lib/apis/lunarcrush';

// Node.js runtime: the sentiment is built from the news feeds, and an edge route
// would keep its own copy of the feed cache.
export const runtime = 'nodejs';
export const revalidate = 300;

const CORS = { 'Access-Control-Allow-Origin': '*' };

/**
 * GET /api/social/sentiment
 * Crypto market sentiment derived from social data and headlines.
 *
 * @param coin - ticker, name or id (`btc`, `bitcoin`); `asset` is accepted too.
 *   The same fields then describe that coin, and `market` holds the overall mood.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const params = request.nextUrl.searchParams;
  const coin = (params.get('coin') ?? params.get('asset') ?? '').trim();

  if (coin && !/^\$?[\w .-]{1,40}$/.test(coin)) {
    return NextResponse.json({ error: 'Invalid coin' }, { status: 400, headers: CORS });
  }

  try {
    const data = coin ? await getCoinSentiment(coin) : await getMarketSentiment();
    if (!data) {
      return NextResponse.json(
        { error: `No social sentiment for "${coin}"`, supportedCoins: SENTIMENT_COINS },
        { status: 404, headers: CORS },
      );
    }

    return NextResponse.json(data, {
      headers: { ...CORS, 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600' },
    });
  } catch (error) {
    console.error('Social sentiment unavailable:', error);
    return NextResponse.json(
      { error: 'Social sentiment is temporarily unavailable' },
      { status: 503, headers: { ...CORS, 'Cache-Control': 'no-store', 'Retry-After': '60' } },
    );
  }
}
