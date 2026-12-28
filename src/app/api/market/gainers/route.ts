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
import { ApiError } from '@/lib/api-error';
import { isStale } from '@/lib/coingecko';
import { getTopCoins } from '@/lib/market-data';
import { intParam } from '@/lib/query-params';

// Not edge: each edge route keeps its own cache and circuit breaker, which
// multiplies upstream calls and lets routes disagree with each other.
export const runtime = 'nodejs';

/** Largest list getTopCoins returns; it is loaded and cached whole anyway */
const MOVER_POOL = 250;

/**
 * GET /api/market/gainers
 * Returns top gaining coins by price change percentage
 *
 * Query params:
 * - limit: number of results (default 10, max 50)
 * - timeframe: '1h' | '24h' | '7d' (default '24h')
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const searchParams = request.nextUrl.searchParams;
  const limit = intParam(searchParams, 'limit', { fallback: 10, min: 1, max: 50 });
  const timeframe = searchParams.get('timeframe') || '24h';

  const sortField = timeframe === '1h'
    ? 'price_change_percentage_1h_in_currency'
    : timeframe === '7d'
    ? 'price_change_percentage_7d_in_currency'
    : 'price_change_percentage_24h';

  try {
    // Rank every loaded coin: a pool sized from `limit` misses the real movers
    const coins = await getTopCoins(MOVER_POOL);
    if (coins.length === 0) {
      return ApiError.serviceUnavailable('Market data is temporarily unavailable');
    }
    const stale = isStale(coins);
    const gainers = coins
      .filter(c => (c[sortField as keyof typeof c] as number | undefined) != null)
      .sort((a, b) =>
        ((b[sortField as keyof typeof b] as number) || 0) -
        ((a[sortField as keyof typeof a] as number) || 0)
      )
      .slice(0, limit);

    return NextResponse.json(
      { gainers, timeframe, count: gainers.length, timestamp: Date.now(), ...(stale && { _stale: true }) },
      {
        headers: {
          'Cache-Control': stale
            ? 'public, s-maxage=15'
            : 'public, s-maxage=300, stale-while-revalidate=600',
          'Access-Control-Allow-Origin': '*',
        },
      }
    );
  } catch {
    return NextResponse.json(
      { error: 'Failed to fetch gainers' },
      { status: 500 }
    );
  }
}
