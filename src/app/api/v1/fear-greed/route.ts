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
 * GET /api/v1/fear-greed
 *
 * Premium API v1 - Crypto Fear & Greed Index Endpoint
 * Returns real-time market sentiment data with historical trend analysis
 * from the Alternative.me Fear & Greed API.
 * Requires x402 payment or valid API key.
 *
 * @price $0.002 per request
 */

import { type NextRequest, NextResponse } from 'next/server';
import { hybridAuthMiddleware } from '@/lib/x402';
import { ApiError } from '@/lib/api-error';
import { getFearGreed } from '@/lib/fear-greed';
import { createRequestLogger } from '@/lib/logger';

export const runtime = 'nodejs';
export const revalidate = 300;

const ENDPOINT = '/api/v1/fear-greed';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const logger = createRequestLogger(request);
  const startTime = Date.now();

  // Check authentication
  const authResponse = await hybridAuthMiddleware(request, ENDPOINT);
  if (authResponse) return authResponse;

  const { searchParams } = new URL(request.url);
  const daysRaw = Number.parseInt(searchParams.get('days') ?? '', 10);
  const days = Number.isFinite(daysRaw) ? Math.min(Math.max(daysRaw, 1), 365) : 30;

  try {
    logger.info('Fetching Fear & Greed index', { days });

    const { current, historical, trend, source } = await getFearGreed(days);

    logger.request(request.method, request.nextUrl.pathname, 200, Date.now() - startTime);

    return NextResponse.json(
      {
        current,
        historical,
        trend,
        lastUpdated: new Date().toISOString(),
        version: 'v1',
        meta: {
          endpoint: ENDPOINT,
          days,
          dataPoints: historical.length,
          timestamp: new Date().toISOString(),
        },
      },
      {
        headers: {
          'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
          'Access-Control-Allow-Origin': '*',
          'X-Data-Source': source,
        },
      },
    );
  } catch (error) {
    logger.error('Failed to fetch Fear & Greed index', error);
    return ApiError.internal('Failed to fetch Fear & Greed index', error);
  }
}
