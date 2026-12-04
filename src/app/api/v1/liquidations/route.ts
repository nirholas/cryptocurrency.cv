/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

/**
 * GET /api/v1/liquidations
 *
 * Premium API v1 - Liquidations Endpoint
 * Liquidated notional per symbol, summed from forced liquidations on Binance USD-M futures
 * (the `!forceOrder@arr` stream) and OKX perpetual swaps (public REST).
 * Requires x402 payment or valid API key.
 *
 * `window` gives the time span the totals cover. It is not a fixed 24 hours: the Binance
 * buffer starts when this server process connects, and OKX serves the latest 100 fills per
 * instrument family.
 *
 * @price $0.003 per request
 */

import { type NextRequest, NextResponse } from 'next/server';
import { hybridAuthMiddleware } from '@/lib/x402';
import { ApiError } from '@/lib/api-error';
import { createRequestLogger } from '@/lib/logger';

import { getLiquidationSnapshot } from '@/lib/liquidations/snapshot';
import { intParam, numParam } from '@/lib/query-params';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ENDPOINT = '/api/v1/liquidations';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const logger = createRequestLogger(request);
  const startTime = Date.now();

  const authResponse = await hybridAuthMiddleware(request, ENDPOINT);
  if (authResponse) return authResponse;

  const searchParams = request.nextUrl.searchParams;
  const symbol = searchParams.get('symbol')?.toUpperCase();
  const limit = intParam(searchParams, 'limit', { fallback: 20, min: 1, max: 100 });
  const minValue = numParam(searchParams, 'min_value', { fallback: 0, min: 0, max: 1e12 });

  try {
    logger.info('Fetching liquidations', { symbol, limit });

    const snapshot = await getLiquidationSnapshot();
    let liquidations = snapshot.bySymbol;

    if (symbol) {
      liquidations = liquidations.filter((l) => l.symbol === symbol);
    }

    if (minValue > 0) {
      liquidations = liquidations.filter((l) => l.totalLiquidationUsd >= minValue);
    }

    liquidations = liquidations
      .sort((a, b) => b.totalLiquidationUsd - a.totalLiquidationUsd)
      .slice(0, limit);

    const totalLongs = liquidations.reduce((s, l) => s + l.longLiquidationUsd, 0);
    const totalShorts = liquidations.reduce((s, l) => s + l.shortLiquidationUsd, 0);

    return NextResponse.json(
      {
        liquidations,
        summary: {
          totalLongsUsd: totalLongs,
          totalShortsUsd: totalShorts,
          totalUsd: totalLongs + totalShorts,
          longShortRatio: totalShorts > 0 ? Math.round((totalLongs / totalShorts) * 100) / 100 : 0,
          dominantSide: totalLongs > totalShorts ? 'longs' : 'shorts',
        },
        window: snapshot.window,
        source: snapshot.sources.length > 0 ? snapshot.sources.join(', ') : 'none',
        count: liquidations.length,
        version: 'v1',
        duration: Date.now() - startTime,
      },
      {
        headers: {
          'Cache-Control': 'public, s-maxage=5, stale-while-revalidate=15',
        },
      },
    );
  } catch (error) {
    logger.error('Liquidations error', { error });
    const apiError = ApiError.from(error);
    return NextResponse.json(
      { error: apiError.message, code: apiError.code, version: 'v1' },
      { status: apiError.statusCode },
    );
  }
}
