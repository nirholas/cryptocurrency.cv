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
 * GET /api/v1/whale-alerts
 *
 * Premium API v1 - Whale Alerts Endpoint
 * Monitors large cryptocurrency transactions across multiple blockchains.
 * Requires x402 payment or valid API key.
 *
 * @price $0.003 per request
 */

import { type NextRequest, NextResponse } from 'next/server';
import { hybridAuthMiddleware } from '@/lib/x402';
import { ApiError } from '@/lib/api-error';
import { createRequestLogger } from '@/lib/logger';
import { intParam } from '@/lib/query-params';
import {
  chainsFromParam,
  getWhaleTransfers,
  MIN_WHALE_USD,
  summarizeWhaleAlerts,
  toWhaleAlert,
} from '@/lib/whale-transfers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ENDPOINT = '/api/v1/whale-alerts';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const logger = createRequestLogger(request);
  const startTime = Date.now();

  // Check authentication
  const authResponse = await hybridAuthMiddleware(request, ENDPOINT);
  if (authResponse) return authResponse;

  const { searchParams } = new URL(request.url);
  const blockchain = searchParams.get('blockchain') || 'all';
  const chains = chainsFromParam(blockchain);
  const minValue = intParam(searchParams, 'minValue', {
    fallback: MIN_WHALE_USD,
    min: 0,
    max: Number.MAX_SAFE_INTEGER,
  });
  const limit = intParam(searchParams, 'limit', { fallback: 50, min: 1, max: 200 });

  if (chains.length === 0) {
    return ApiError.badRequest('Unknown blockchain. Use bitcoin, ethereum or all.');
  }

  try {
    logger.info('Fetching whale alerts', { blockchain, minValue, limit });
    const { transfers, coverage } = await getWhaleTransfers({ minUsd: minValue, chains });
    const alerts = transfers.slice(0, limit).map(toWhaleAlert);

    logger.request(request.method, request.nextUrl.pathname, 200, Date.now() - startTime);

    return NextResponse.json(
      {
        alerts,
        summary: summarizeWhaleAlerts(alerts),
        coverage,
        lastUpdated: new Date().toISOString(),
        version: 'v1',
        meta: {
          endpoint: ENDPOINT,
          blockchain,
          minValue,
          timestamp: new Date().toISOString(),
        },
      },
      {
        headers: {
          'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=120',
          'Access-Control-Allow-Origin': '*',
          'X-Data-Source': 'Ethereum RPC, mempool.space',
        },
      },
    );
  } catch (error) {
    logger.error('Failed to fetch whale alerts', error);
    return ApiError.serviceUnavailable('Whale alert sources are temporarily unavailable');
  }
}
