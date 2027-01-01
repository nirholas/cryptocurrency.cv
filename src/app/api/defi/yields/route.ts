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
import { getAllPools, getTopYields } from '@/lib/defi-yields';
import { paginateArray, paginationHeaders, parsePagination } from '@/lib/pagination';
import { optionalNumParam } from '@/lib/query-params';

export const runtime = 'edge';
export const revalidate = 300;

/**
 * GET /api/defi/yields
 * Returns top DeFi yield pools with optional filtering.
 * Use ?type=all to page through every pool instead of filtered top yields.
 *
 * limit (or per_page) is 20 by default and at most 100; with ?type=all it is
 * 50 and at most 250. offset, or a 1-indexed page, says where to start.
 * The body is a plain array; X-Pagination and X-Total-Count describe the page.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const searchParams = request.nextUrl.searchParams;
  const type = searchParams.get('type');
  const chain = searchParams.get('chain') || undefined;
  const project = searchParams.get('project') || undefined;
  const stableParam = searchParams.get('stable');
  const stable = stableParam !== null ? stableParam === 'true' : undefined;
  const minTvl = optionalNumParam(searchParams, 'min_tvl', { min: 0, max: 1e13 });
  const minApy = optionalNumParam(searchParams, 'min_apy', { min: 0, max: 10000 });
  const maxApy = optionalNumParam(searchParams, 'max_apy', { min: 0, max: 10000 });

  try {
    const all = type === 'all';
    const pools = all
      ? await getAllPools()
      : // Every match, so that the total is known before the page is cut
        await getTopYields({ limit: Infinity, chain, project, stablecoin: stable, minTvl, minApy, maxApy });
    const { items, pagination } = paginateArray(
      pools,
      parsePagination(searchParams, all ? {} : { defaultLimit: 20, maxLimit: 100 }),
    );

    return NextResponse.json(items, {
      headers: {
        'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
        'Access-Control-Allow-Origin': '*',
        ...paginationHeaders(pagination),
      },
    });
  } catch {
    return NextResponse.json(
      { error: 'Failed to fetch DeFi yields' },
      { status: 500 }
    );
  }
}
