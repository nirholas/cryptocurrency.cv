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
import { validateQuery } from '@/lib/validation-middleware';
import { marketCoinsQuerySchema } from '@/lib/schemas';

// Not edge: each edge route keeps its own cache and circuit breaker, which
// multiplies upstream calls and lets routes disagree with each other.
export const runtime = 'nodejs';

interface CoinsListResponse {
  coins: CoinListItem[];
  total: number;
  _stale?: true;
}

interface TopCoinsResponse {
  coins: TokenPrice[];
  total: number;
  _stale?: true;
}

/**
 * GET /api/market/coins
 * 
 * Get list of all coins or top coins by market cap
 * 
 * Query parameters:
 * - type: 'list' for all coins (autocomplete), 'top' for top coins by market cap
 * - limit: Number of coins for 'top' type (default: 100, max: 250)
 * 
 * @example
 * GET /api/market/coins?type=list        # All coins (for autocomplete)
 * GET /api/market/coins?type=top         # Top 100 by market cap
 * GET /api/market/coins?type=top&limit=50
 */
export async function GET(
  request: NextRequest
): Promise<NextResponse<CoinsListResponse | TopCoinsResponse> | NextResponse<ApiErrorResponse>> {
  const logger = createRequestLogger(request);
  const startTime = Date.now();
  
  // Validate query parameters
  const validation = validateQuery(request, marketCoinsQuerySchema);
  if (!validation.success) {
    return validation.error;
  }
  
  const { type, limit: validatedLimit } = validation.data;
  
  try {
    if (type === 'list') {
      // Return full coins list for autocomplete
      logger.info('Fetching coins list for autocomplete');
      const coins = await getCoinsList();
      if (coins.length === 0) {
        return ApiError.serviceUnavailable('Coin list is temporarily unavailable');
      }
      
      logger.request(request.method, request.nextUrl.pathname, 200, Date.now() - startTime);
      return NextResponse.json(
        { coins, total: coins.length, ...(isStale(coins) && { _stale: true as const }) },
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
    const limit = validatedLimit;
    
    logger.info('Fetching top coins', { limit });
    const coins = await getTopCoins(limit);
    if (coins.length === 0) {
      return ApiError.serviceUnavailable('Market data is temporarily unavailable');
    }
    
    logger.request(request.method, request.nextUrl.pathname, 200, Date.now() - startTime);
    return NextResponse.json(
      { coins, total: coins.length, ...(isStale(coins) && { _stale: true as const }) },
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
