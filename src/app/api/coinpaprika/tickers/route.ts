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
import { getTickers, MAX_QUOTES, parseQuotes } from '@/lib/coinpaprika';
import { paginateArray, paginationHeaders, parsePagination } from '@/lib/pagination';

export const runtime = 'edge';
export const revalidate = 300;

/**
 * GET /api/coinpaprika/tickers
 * Returns price/volume/market cap by coin.
 * Query params:
 *   - quotes: comma-separated quote currencies (default: 'USD', e.g. 'USD,BTC,ETH')
 *   - limit (or per_page): coins per page (default: 50, max: 250)
 *   - offset, or a 1-indexed page: where to start
 *
 * The body is a plain array; X-Pagination and X-Total-Count describe the page.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const quotes = parseQuotes(request.nextUrl.searchParams.get('quotes'));
  if (!quotes) {
    return NextResponse.json(
      { error: `quotes must be up to ${MAX_QUOTES} comma-separated currency codes (e.g. USD,BTC)` },
      { status: 400 }
    );
  }

  try {
    const { items, pagination } = paginateArray(
      await getTickers(quotes),
      parsePagination(request.nextUrl.searchParams),
    );
    return NextResponse.json(items, {
      headers: {
        'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
        'Access-Control-Allow-Origin': '*',
        ...paginationHeaders(pagination),
      },
    });
  } catch (error) {
    console.error('coinpaprika tickers route error:', error);
    return NextResponse.json(
      { error: 'Failed to fetch CoinPaprika tickers' },
      { status: 502 }
    );
  }
}
