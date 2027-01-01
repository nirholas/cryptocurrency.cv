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
 * Premium API v1 - Historical Price Data Endpoint
 *
 * Returns historical OHLCV data for a cryptocurrency
 * Requires x402 payment or valid API key
 *
 * When CoinGecko fails: candles from Binance or CryptoCompare, DefiLlama
 * prices, then the last good data, all marked `degraded: true`, which the
 * payment gate does not charge for. With none of them the answer is 503.
 */

import { type NextRequest, NextResponse } from 'next/server';
import { hybridAuthMiddleware } from '@/lib/x402';
import { ApiError } from '@/lib/api-error';
import { createRequestLogger } from '@/lib/logger';
import { loadMarketChart } from '@/lib/market-data';
import { intParam } from '@/lib/query-params';

const ENDPOINT = '/api/v1/historical';
const DAY_MS = 86_400_000;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ coinId: string }> }
) {
  const logger = createRequestLogger(request);
  const startTime = Date.now();

  // Check authentication
  const authResponse = await hybridAuthMiddleware(request, ENDPOINT);
  if (authResponse) return authResponse;

  const { coinId } = await params;
  const searchParams = request.nextUrl.searchParams;
  const days = intParam(searchParams, 'days', { fallback: 30, min: 1, max: 365 });
  const interval = searchParams.get('interval') || (days > 90 ? 'daily' : 'hourly');

  if (!coinId) {
    return ApiError.badRequest('Coin ID is required');
  }

  try {
    logger.info('Fetching historical data', { coinId, days, interval });

    // Beyond 41 days the hourly fallback candles would not reach back far enough
    const { status, data } = await loadMarketChart(
      coinId,
      days,
      interval === 'daily' ? 'daily' : days > 1 && days <= 41 ? 'hourly' : undefined,
    );
    if (status === 'not_found') return ApiError.notFound(`Coin not found: ${coinId}`);
    if (status === 'unavailable') throw new Error('Every historical price provider failed');

    const stale = data._stale === true;
    // Only CoinGecko reports market caps
    const isFallback = data.market_caps.length === 0;
    const degraded = stale || isFallback;
    const source = !isFallback
      ? 'coingecko'
      : data.total_volumes.length > 0
        ? 'exchange-candles'
        : 'defillama';

    // Transform to OHLCV-like structure
    const prices = data.prices.map(([timestamp, price]) => ({
      timestamp,
      date: new Date(timestamp).toISOString(),
      price,
    }));
    // A fallback may have wider candles than were asked for
    const spacing = (prices[prices.length - 1].timestamp - prices[0].timestamp) / prices.length;

    // Combine into unified structure
    const combined = prices.map((p, i) => ({
      ...p,
      volume: data.total_volumes[i]?.[1] || null,
      market_cap: data.market_caps[i]?.[1] || null,
    }));

    // Calculate statistics
    const priceValues = prices.map((p) => p.price);
    const stats = {
      high: Math.max(...priceValues),
      low: Math.min(...priceValues),
      average: priceValues.reduce((a, b) => a + b, 0) / priceValues.length,
      start: priceValues[0],
      end: priceValues[priceValues.length - 1],
      change: ((priceValues[priceValues.length - 1] - priceValues[0]) / priceValues[0]) * 100,
    };

    logger.request(request.method, request.nextUrl.pathname, 200, Date.now() - startTime);

    return NextResponse.json(
      {
        success: true,
        ...(degraded && { degraded: true }),
        ...(stale && { stale: true }),
        data: {
          coinId,
          currency: 'usd',
          days,
          interval: isFallback && spacing > DAY_MS / 2 ? 'daily' : interval,
          prices: combined,
          statistics: stats,
        },
        meta: {
          endpoint: ENDPOINT,
          coinId,
          source,
          dataPoints: combined.length,
          timestamp: new Date().toISOString(),
        },
      },
      {
        headers: {
          'Cache-Control': degraded
            ? 'public, s-maxage=60'
            : 'public, s-maxage=300, stale-while-revalidate=3600',
          'X-Data-Source': isFallback ? source : 'CoinGecko',
        },
      }
    );
  } catch (error) {
    logger.error('Failed to fetch historical data', error, { coinId });
    return NextResponse.json(
      {
        error: 'Historical prices are unavailable, try again shortly',
        code: 'UPSTREAM_UNAVAILABLE',
        unavailable: true,
        upstream: 'coingecko',
        retryAfter: 60,
      },
      {
        status: 503,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-store',
          'Retry-After': '60',
        },
      },
    );
  }
}
