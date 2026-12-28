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
import { isStale } from '@/lib/coingecko';
import { loadOHLC, type OHLCData } from '@/lib/market-data';

// Not edge: each edge route keeps its own cache and circuit breaker, which
// multiplies upstream calls and lets routes disagree with each other.
export const runtime = 'nodejs';

interface RouteParams {
  params: Promise<{ coinId: string }>;
}

/**
 * GET /api/market/ohlc/[coinId]
 * 
 * Get OHLC candlestick data for a cryptocurrency
 * 
 * Query parameters:
 * - days: Number of days (1, 7, 14, 30, 90, 180, 365)
 * 
 * @example
 * GET /api/market/ohlc/bitcoin?days=30
 * GET /api/market/ohlc/ethereum?days=7
 */
export async function GET(
  request: NextRequest,
  { params }: RouteParams
): Promise<NextResponse<OHLCData[] | { error: string; message: string }>> {
  const { coinId } = await params;
  const searchParams = request.nextUrl.searchParams;
  
  // Parse days parameter
  const daysParam = searchParams.get('days') || '30';
  const days = parseInt(daysParam, 10);
  
  // Validate days
  if (isNaN(days) || days < 1 || days > 365) {
    return NextResponse.json(
      { error: 'Invalid days parameter', message: 'Days must be between 1 and 365' },
      { status: 400 }
    );
  }
  
  try {
    const { status, data } = await loadOHLC(coinId.trim().toLowerCase(), days);
    if (status === 'not_found') {
      return NextResponse.json(
        { error: 'Coin not found', message: 'No coin with this id. Use a CoinGecko id such as "bitcoin".' },
        { status: 404 }
      );
    }
    if (status === 'unavailable') {
      return NextResponse.json(
        { error: 'OHLC data unavailable', message: 'No data provider answered. Try again shortly.' },
        { status: 503, headers: { 'Retry-After': '30' } }
      );
    }
    
    // Calculate appropriate cache duration based on days
    const stale = isStale(data);
    const maxAge = stale ? 15 : days <= 1 ? 60 : days <= 7 ? 300 : 900;
    
    return NextResponse.json(data, {
      headers: {
        'Cache-Control': `public, s-maxage=${maxAge}, stale-while-revalidate=${maxAge * 2}`,
        'Access-Control-Allow-Origin': '*',
        ...(stale && { 'X-Stale': '1' }),
      },
    });
  } catch (error) {
    console.error('Error in OHLC route:', error);
    return NextResponse.json(
      { error: 'Failed to fetch OHLC data', message: 'Failed to fetch OHLC data' },
      { status: 500 }
    );
  }
}
