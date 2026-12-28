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
import { getTopInfluencers } from '@/lib/apis/lunarcrush';
import { intParam } from '@/lib/query-params';

// Node.js runtime: edge routes run in separate sandboxes, each with its own copy
// of the news and social caches. Dynamic, so nothing is fetched while the site builds.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/social/influencers
 * Returns top crypto influencers ranked by social impact.
 * Query params:
 *   - limit: number (default 50, max 100)
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const searchParams = request.nextUrl.searchParams;
  const limit = intParam(searchParams, 'limit', { fallback: 50, min: 1, max: 100 });

  try {
    const data = await getTopInfluencers(limit);

    return NextResponse.json(data, {
      headers: {
        'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
        'Access-Control-Allow-Origin': '*',
      },
    });
  } catch {
    return NextResponse.json(
      { error: 'Failed to fetch influencers' },
      { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '60' } }
    );
  }
}
