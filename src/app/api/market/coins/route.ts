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
import { getCoinsList, getTopCoins, type CoinListItem, type TokenPrice } from '@/lib/market-data';
import { isStale } from '@/lib/coingecko';
import { ApiError, type ApiErrorResponse } from '@/lib/api-error';
import { createRequestLogger } from '@/lib/logger';
import {
  MAX_PAGE_LIMIT,
  paginateArray,
  parsePagination,
  type PaginationMeta,
} from '@/lib/pagination';
import { validateQuery } from '@/lib/validation-middleware';
import { marketCoinsQuerySchema } from '@/lib/schemas';

// Page sizes are clamped by parsePagination, not refused
const querySchema = marketCoinsQuerySchema.pick({ type: true });

// Not edge: each edge route keeps its own cache and circuit breaker, which
// multiplies upstream calls and lets routes disagree with each other.
export const runtime = 'nodejs';

interface CoinsListResponse {
  coins: CoinListItem[];
  /** Coins in the whole list */
  total: number;
  pagination: PaginationMeta;
  _stale?: true;
}

interface TopCoinsResponse {
  coins: TokenPrice[];
  /** Coins in this response, as it always was; pagination.total counts them all */
  total: number;
  pagination: PaginationMeta;
  _stale?: true;
}

/**
 * GET /api/market/coins
 * 
 * Get a page of all coins or of the top 250 by market cap
 * 
 * Query parameters:
 * - type: 'list' for all coins (autocomplete), 'top' for top coins by market cap
 * - limit (or per_page): Coins per page (default: 50, max: 250)
 * - offset, or a 1-indexed page: Where to start
 * 
 * @example
 * GET /api/market/coins?type=list&limit=250&page=2  # All coins, second page
 * GET /api/market/coins?type=top         # Top 50 by market cap
 * GET /api/market/coins?type=top&limit=100
 */
export async function GET(
  request: NextRequest
): Promise<NextResponse<CoinsListResponse | TopCoinsResponse> | NextResponse<ApiErrorResponse>> {
  const logger = createRequestLogger(request);
  const startTime = Date.now();
  
  // Validate query parameters
  const validation = validateQuery(request, querySchema);
  if (!validation.success) {
    return validation.error;
  }
  
  const { type } = validation.data;
  const page = parsePagination(request.nextUrl.searchParams);
  
  try {
    if (type === 'list') {
      logger.info('Fetching coins list', { ...page });
      const coins = await getCoinsList();
      if (coins.length === 0) {
        return ApiError.serviceUnavailable('Coin list is temporarily unavailable');
      }

      const { items, pagination } = paginateArray(coins, page);
      logger.request(request.method, request.nextUrl.pathname, 200, Date.now() - startTime);
      return NextResponse.json(
        { coins: items, total: coins.length, pagination, ...(isStale(coins) && { _stale: true as const }) },
        {
          headers: {
            // The full list has thousands of rows; a short one is the fallback
            'Cache-Control':
              coins.length > 250
                ? 'public, s-maxage=3600, stale-while-revalidate=7200'
                : 'public, s-maxage=60',
            'Access-Control-Allow-Origin': '*',
          },
        }
      );
    }
    
    // Default: return top coins by market cap
    logger.info('Fetching top coins', { ...page });
    const coins = await getTopCoins(MAX_PAGE_LIMIT);
    if (coins.length === 0) {
      return ApiError.serviceUnavailable('Market data is temporarily unavailable');
    }

    const { items, pagination } = paginateArray(coins, page);
    logger.request(request.method, request.nextUrl.pathname, 200, Date.now() - startTime);
    return NextResponse.json(
      { coins: items, total: items.length, pagination, ...(isStale(coins) && { _stale: true as const }) },
      {
        headers: {
          'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=60',
          'Access-Control-Allow-Origin': '*',
        },
      }
    );
  } catch (error) {
    logger.error('Failed to fetch coins', error);
    return ApiError.internal('Failed to fetch coins', error);
  }
}
