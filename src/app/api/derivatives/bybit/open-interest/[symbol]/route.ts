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
import { cache, withCache } from '@/lib/cache';
import { getBybitOpenInterest } from '@/lib/derivatives';
import { intParam } from '@/lib/query-params';

export const runtime = 'edge';
export const revalidate = 300;

const CACHE_SECONDS = 60;
const CORS = { 'Access-Control-Allow-Origin': '*' };

const VALID_INTERVALS = ['5min', '15min', '30min', '1h', '4h', '1d'] as const;

/** Fail fast: the client library would otherwise retry for up to 16 seconds. */
function withinDeadline<T>(work: Promise<T>): Promise<T> {
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error('Upstream timed out')), 4_500);
    }),
  ]);
}

/**
 * GET /api/derivatives/bybit/open-interest/[symbol]
 * Returns Bybit open interest data for a symbol
 *
 * While Bybit is failing, data up to an hour old is served as
 * `{ data, stale: true, degraded: true, cachedAt }`; with none, the answer is 503.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ symbol: string }> },
): Promise<NextResponse> {
  const { symbol: rawSymbol } = await params;
  if (!rawSymbol) {
    return NextResponse.json({ error: 'Symbol is required' }, { status: 400 });
  }
  const symbol = rawSymbol.toUpperCase();
  const searchParams = request.nextUrl.searchParams;
  const requested = searchParams.get('interval');
  const interval = VALID_INTERVALS.find((i) => i === requested) ?? '1h';
  const limit = intParam(searchParams, 'limit', { fallback: 50, min: 1, max: 200 });

  try {
    const entry = await withCache(
      cache,
      `route:bybit:oi:${symbol}:${interval}:${limit}`,
      CACHE_SECONDS,
      async () => {
        const data = await withinDeadline(getBybitOpenInterest(symbol, interval, limit));
        return { data, fetchedAt: Date.now() };
      },
      { shouldCache: ({ data }) => data.length > 0 },
    );

    if (Date.now() - entry.fetchedAt > CACHE_SECONDS * 1000) {
      return NextResponse.json(
        {
          data: entry.data,
          source: 'bybit',
          degraded: true,
          stale: true,
          cachedAt: new Date(entry.fetchedAt).toISOString(),
        },
        { headers: { ...CORS, 'Cache-Control': 'public, s-maxage=30' } },
      );
    }

    return NextResponse.json(entry.data, {
      headers: {
        ...CORS,
        'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
      },
    });
  } catch (error) {
    const geoBlocked = /\b(403|451)\b/.test(String(error));
    return NextResponse.json(
      {
        error: geoBlocked
          ? 'Bybit refuses requests from this server\'s region'
          : 'Bybit is unavailable, try again shortly',
        code: geoBlocked ? 'UPSTREAM_GEO_BLOCKED' : 'UPSTREAM_UNAVAILABLE',
        unavailable: true,
        upstream: 'bybit',
        retryAfter: 60,
      },
      { status: 503, headers: { ...CORS, 'Retry-After': '60', 'Cache-Control': 'no-store' } },
    );
  }
}
