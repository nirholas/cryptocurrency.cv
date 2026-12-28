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
import { getGlobalMarketData } from '@/lib/market-data';

// Not edge: each edge route keeps its own cache and circuit breaker, which
// multiplies upstream calls and lets routes disagree with each other.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/market/dominance
 * Returns crypto market cap dominance percentages
 */
export async function GET(_request: NextRequest): Promise<NextResponse> {
  try {
    const data = await getGlobalMarketData();
    if (!data) {
      // Null means every provider is down and nothing is cached. Degrade to a
      // 200 empty payload so the dominance widget renders an empty state
      // instead of a 5xx, but never let a cache keep it.
      return NextResponse.json(
        { dominance: {}, totalMarketCap: 0, timestamp: Date.now() },
        {
          headers: {
            'Cache-Control': 'no-store',
            'Access-Control-Allow-Origin': '*',
          },
        }
      );
    }

    const { market_cap_percentage, total_market_cap } = data;
    const totalMarketCapUsd = total_market_cap?.usd ?? 0;

    return NextResponse.json(
      {
        dominance: market_cap_percentage,
        totalMarketCap: totalMarketCapUsd,
        timestamp: Date.now(),
        ...(data._stale && { _stale: true }),
      },
      {
        headers: {
          'Cache-Control': data._stale
            ? 'public, s-maxage=15'
            : 'public, s-maxage=300, stale-while-revalidate=600',
          'Access-Control-Allow-Origin': '*',
        },
      }
    );
  } catch {
    return NextResponse.json(
      { error: 'Failed to fetch dominance data' },
      { status: 500 }
    );
  }
}
