/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

import { NextRequest, NextResponse } from 'next/server';
import { compareCoins } from '@/lib/market-data';
import { validateQuery } from '@/lib/validation-middleware';
import { marketCompareQuerySchema2 } from '@/lib/schemas';
import { ApiError } from '@/lib/api-error';

// Not edge: each edge route keeps its own cache and circuit breaker, which
// multiplies upstream calls and lets routes disagree with each other.
export const runtime = 'nodejs';

/**
 * GET /api/market/compare
 * 
 * Compare multiple cryptocurrencies side by side
 * 
 * Query parameters:
 * - ids: Comma-separated list of coin IDs (required, max 25); `coins` also works
 * 
 * @example
 * GET /api/market/compare?ids=bitcoin,ethereum,solana
 * GET /api/market/compare?ids=bitcoin,ethereum,binancecoin,cardano,ripple
 */
export async function GET(
  request: NextRequest
): Promise<NextResponse> {
  // The MCP tool and /api/prices call this parameter `coins`
  const url = new URL(request.url);
  const alias = url.searchParams.get('coins');
  if (alias && !url.searchParams.has('ids')) url.searchParams.set('ids', alias.toLowerCase());

  // Validate query parameters
  const validation = validateQuery(new NextRequest(url), marketCompareQuerySchema2);
  if (!validation.success) {
    return validation.error;
  }
  
  const { ids: idsParam } = validation.data;
  const coinIds = idsParam
    .split(',')
    .map(id => id.trim().toLowerCase())
    .filter(id => id.length > 0);
  
  if (coinIds.length === 0) {
    return ApiError.badRequest('No valid coin IDs provided');
  }
  
  if (coinIds.length > 25) {
    return ApiError.badRequest('Maximum 25 coins can be compared at once');
  }
  
  try {
    const data = await compareCoins(coinIds);
    
    return NextResponse.json(data, {
      headers: {
        // Empty means unknown ids or an outage; neither should outlive this response
        'Cache-Control':
          data.coins.length > 0 ? 'public, s-maxage=30, stale-while-revalidate=60' : 'no-store',
        'Access-Control-Allow-Origin': '*',
      },
    });
  } catch (error) {
    console.error('Error in compare route:', error);
    return NextResponse.json(
      { error: 'Comparison failed' },
      { status: 500 }
    );
  }
}
