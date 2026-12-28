/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

/**
 * OHLC API Route - Multi-timeframe OHLC data for charts
 * GET /api/ohlc?coinId=bitcoin&days=30 (`coin` works too, as the docs say)
 * `days=max` returns the whole history in weekly candles
 */

import { type NextRequest, NextResponse } from 'next/server';
import { isStale } from '@/lib/coingecko';
import { loadOHLC } from '@/lib/market-data';
import { ApiError } from '@/lib/api-error';

const VALID_DAYS = [1, 7, 14, 30, 90, 180, 365];
const COIN_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const coinId = (searchParams.get('coinId') ?? searchParams.get('coin'))?.trim().toLowerCase();
  const daysParam = searchParams.get('days');

  if (!coinId) {
    return ApiError.badRequest('coinId is required');
  }

  if (!COIN_ID_PATTERN.test(coinId)) {
    return ApiError.badRequest('Invalid coinId format');
  }

  const days = daysParam === 'max' ? 'max' : daysParam ? parseInt(daysParam, 10) : 30;
  if (days !== 'max' && !VALID_DAYS.includes(days)) {
    return ApiError.badRequest(`Invalid days. Must be one of: ${VALID_DAYS.join(', ')}, max`);
  }

  try {
    const { status, data } = await loadOHLC(coinId, days);
    if (status === 'not_found') {
      return ApiError.notFound(`Unknown coin: ${coinId}`);
    }
    if (status === 'unavailable') {
      return ApiError.serviceUnavailable('OHLC data is temporarily unavailable');
    }
    const stale = isStale(data);
    return NextResponse.json(data, {
      headers: {
        'Cache-Control': stale
          ? 'public, s-maxage=15'
          : 'public, s-maxage=120, stale-while-revalidate=300',
        ...(stale && { 'X-Stale': '1' }),
      },
    });
  } catch (error) {
    console.error('OHLC API error:', error);
    return ApiError.internal('Failed to fetch OHLC data');
  }
}
