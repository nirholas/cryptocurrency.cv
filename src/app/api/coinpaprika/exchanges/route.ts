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
import { getExchanges } from '@/lib/coinpaprika';
import { paginateArray, paginationHeaders, parsePagination } from '@/lib/pagination';

export const runtime = 'edge';
export const revalidate = 3600;

/**
 * GET /api/coinpaprika/exchanges
 * Returns exchanges with trading pairs and volume data.
 * Query params:
 *   - limit (or per_page): exchanges per page (default: 50, max: 250)
 *   - offset, or a 1-indexed page: where to start
 *
 * The body is a plain array; X-Pagination and X-Total-Count describe the page.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const { items, pagination } = paginateArray(
      await getExchanges(),
      parsePagination(request.nextUrl.searchParams),
    );
    return NextResponse.json(items, {
      headers: {
        'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=7200',
        'Access-Control-Allow-Origin': '*',
        ...paginationHeaders(pagination),
      },
    });
  } catch {
    return NextResponse.json(
      { error: 'Failed to fetch CoinPaprika exchanges' },
      { status: 500 }
    );
  }
}
