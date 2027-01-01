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
import type { OKXFundingRate } from '@/lib/derivatives';
import { EXTERNAL_APIS } from '@/lib/external-apis';
import { resilientFetchResponse } from '@/lib/resilient-fetch';

export const runtime = 'edge';
export const revalidate = 300;

const CACHE_SECONDS = 60;
const CORS = { 'Access-Control-Allow-Origin': '*' };

/** Funding for every swap. OKX answers 400 without an `instId`; `ANY` means all of them. */
async function fetchFundingRates(): Promise<OKXFundingRate[]> {
  const response = await resilientFetchResponse(
    `${EXTERNAL_APIS.OKX}/public/funding-rate?instId=ANY`,
    { service: 'okx', timeoutMs: 4_500, retries: 0 },
  );
  if (!response.ok) throw new Error(`OKX API error: ${response.status}`);
  const body = (await response.json()) as { data?: OKXFundingRate[] };
  return body.data ?? [];
}

/**
 * GET /api/derivatives/okx/funding
 * Returns OKX perpetual funding rates
 *
 * While OKX is failing, data up to an hour old is served as
 * `{ data, stale: true, degraded: true, cachedAt }`; with none, the answer is 503.
 */
export async function GET(_request: NextRequest): Promise<NextResponse> {

  try {
    const entry = await withCache(
      cache,
      'route:okx:funding',
      CACHE_SECONDS,
      async () => {
        const data = await fetchFundingRates();
        // These lists are never empty, so an empty one is an error answered with HTTP 200
        if (data.length === 0) throw new Error('OKX returned an empty list');
        return { data, fetchedAt: Date.now() };
      },
    );

    if (Date.now() - entry.fetchedAt > CACHE_SECONDS * 1000) {
      return NextResponse.json(
        {
          data: entry.data,
          source: 'okx',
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
          ? 'OKX refuses requests from this server\'s region'
          : 'OKX is unavailable, try again shortly',
        code: geoBlocked ? 'UPSTREAM_GEO_BLOCKED' : 'UPSTREAM_UNAVAILABLE',
        unavailable: true,
        upstream: 'okx',
        retryAfter: 60,
      },
      { status: 503, headers: { ...CORS, 'Retry-After': '60', 'Cache-Control': 'no-store' } },
    );
  }
}
