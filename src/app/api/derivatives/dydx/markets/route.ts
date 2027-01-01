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
import type { DydxMarket } from '@/lib/external-apis';
import { resilientFetchResponse } from '@/lib/resilient-fetch';

export const runtime = 'edge';
export const revalidate = 60;

const CACHE_SECONDS = 30;
const CORS = { 'Access-Control-Allow-Origin': '*' };

const INDEXER_URL = 'https://indexer.dydx.trade/v4/perpetualMarkets';

interface IndexerMarket {
  ticker: string;
  status: string;
  oraclePrice: string;
  priceChange24H: string;
  volume24H: string;
  trades24H: number;
  nextFundingRate: string;
  initialMarginFraction: string;
  maintenanceMarginFraction: string;
  openInterest: string;
  tickSize: string;
  stepSize: string;
}

/**
 * Markets from the dYdX v4 indexer, under the v3 field names this route has
 * always used. The v3 API is shut down; fields v4 no longer has are left out.
 */
async function fetchMarkets(): Promise<Record<string, Partial<DydxMarket>>> {
  const response = await resilientFetchResponse(INDEXER_URL, {
    service: 'dydx-v4',
    timeoutMs: 4_500,
    retries: 0,
  });
  if (!response.ok) throw new Error(`dYdX API error: ${response.status}`);
  const body = (await response.json()) as { markets?: Record<string, IndexerMarket> };

  return Object.fromEntries(
    Object.entries(body.markets ?? {}).map(([name, m]) => {
      const dash = m.ticker.lastIndexOf('-');
      return [
        name,
        {
          market: m.ticker,
          status: m.status,
          baseAsset: m.ticker.slice(0, dash),
          quoteAsset: m.ticker.slice(dash + 1),
          stepSize: m.stepSize,
          tickSize: m.tickSize,
          oraclePrice: m.oraclePrice,
          priceChange24H: m.priceChange24H,
          nextFundingRate: m.nextFundingRate,
          type: 'PERPETUAL',
          initialMarginFraction: m.initialMarginFraction,
          maintenanceMarginFraction: m.maintenanceMarginFraction,
          volume24H: m.volume24H,
          trades24H: String(m.trades24H),
          openInterest: m.openInterest,
        },
      ];
    }),
  );
}

/**
 * GET /api/derivatives/dydx/markets
 * Returns dYdX perpetual markets, keyed by market name
 *
 * While dYdX is failing, data up to an hour old is served as
 * `{ data, stale: true, degraded: true, cachedAt }`; with none, the answer is 503.
 */
export async function GET(_request: NextRequest): Promise<NextResponse> {

  try {
    const entry = await withCache(
      cache,
      'route:dydx:markets',
      CACHE_SECONDS,
      async () => {
        const data = await fetchMarkets();
        if (Object.keys(data).length === 0) throw new Error('dYdX returned no markets');
        return { data, fetchedAt: Date.now() };
      },
    );

    if (Date.now() - entry.fetchedAt > CACHE_SECONDS * 1000) {
      return NextResponse.json(
        {
          data: entry.data,
          source: 'dydx',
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
        'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=120',
      },
    });
  } catch (error) {
    const geoBlocked = /\b(403|451)\b/.test(String(error));
    return NextResponse.json(
      {
        error: geoBlocked
          ? 'dYdX refuses requests from this server\'s region'
          : 'dYdX is unavailable, try again shortly',
        code: geoBlocked ? 'UPSTREAM_GEO_BLOCKED' : 'UPSTREAM_UNAVAILABLE',
        unavailable: true,
        upstream: 'dydx',
        retryAfter: 60,
      },
      { status: 503, headers: { ...CORS, 'Retry-After': '60', 'Cache-Control': 'no-store' } },
    );
  }
}
