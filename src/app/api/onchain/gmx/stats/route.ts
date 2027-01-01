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
import { getGMXStats } from '@/lib/apis/thegraph';
import { cache, staleCache, withCache } from '@/lib/cache';
import { withDeadline } from '@/lib/coingecko';
import { resilientFetch } from '@/lib/resilient-fetch';

export const runtime = 'edge';
export const revalidate = 300;

const CACHE_SECONDS = 300;
const CACHE_KEY = 'route:gmx:stats';
const CORS = { 'Access-Control-Allow-Origin': '*' };

interface Entry {
  chain: string;
  data: object;
  source: 'thegraph' | 'defillama';
  fetchedAt: number;
}

async function llama<T>(url: string): Promise<T> {
  const { data } = await resilientFetch<T>(url, {
    service: 'defillama',
    timeoutMs: 4_500,
    retries: 0,
  });
  return data;
}

/**
 * TVL, fees and open interest from DefiLlama, summed over every chain GMX runs
 * on. Figures DefiLlama does not publish for free are null.
 */
async function loadFallback(): Promise<Entry> {
  const noCharts = 'excludeTotalDataChart=true&excludeTotalDataChartBreakdown=true';
  const [tvl, fees, openInterest] = await Promise.all([
    llama<number>('https://api.llama.fi/tvl/gmx'),
    llama<{ total24h?: number | null }>(
      `https://api.llama.fi/summary/fees/gmx?dataType=dailyFees&${noCharts}`,
    ).catch(() => null),
    llama<{ total24h?: number | null }>(
      `https://api.llama.fi/summary/open-interest/gmx?${noCharts}`,
    ).catch(() => null),
  ]);
  if (!(tvl > 0)) throw new Error('DefiLlama has no TVL for GMX');

  return {
    chain: 'all',
    data: {
      totalTvl: tvl,
      volume24h: null,
      fees24h: fees?.total24h ?? null,
      users24h: null,
      openInterest: openInterest?.total24h ?? null,
      markets: [],
    },
    source: 'defillama',
    fetchedAt: Date.now(),
  };
}

async function loadStats(): Promise<Entry> {
  const primary = await withDeadline(getGMXStats(), 4_500);
  if (primary) {
    return { chain: 'arbitrum', data: primary, source: 'thegraph', fetchedAt: Date.now() };
  }
  // Full figures from the last hour say more than the fallback's partial ones
  if (staleCache.get<Entry>(CACHE_KEY)?.source === 'thegraph') {
    throw new Error('The Graph is unavailable');
  }
  return loadFallback();
}

/**
 * GET /api/onchain/gmx/stats
 * Returns GMX perpetual DEX statistics from The Graph (Arbitrum)
 *
 * When The Graph fails: its figures from the last hour (`stale: true`), then
 * DefiLlama's (`source: 'defillama'`, unknown figures null), then 503.
 */
export async function GET(_request: NextRequest): Promise<NextResponse> {
  try {
    const entry = await withCache(cache, CACHE_KEY, CACHE_SECONDS, loadStats);
    const stale = Date.now() - entry.fetchedAt > CACHE_SECONDS * 1000;
    const degraded = stale || entry.source !== 'thegraph';

    return NextResponse.json(
      {
        protocol: 'GMX',
        chain: entry.chain,
        data: entry.data,
        source: entry.source,
        ...(degraded && { degraded: true }),
        ...(stale && { stale: true }),
        timestamp: new Date(entry.fetchedAt).toISOString(),
      },
      {
        headers: {
          ...CORS,
          'Cache-Control': stale
            ? 'public, s-maxage=30'
            : 'public, s-maxage=300, stale-while-revalidate=600',
        },
      },
    );
  } catch {
    return NextResponse.json(
      {
        error: 'GMX stats are unavailable, try again shortly',
        code: 'UPSTREAM_UNAVAILABLE',
        unavailable: true,
        upstream: 'thegraph',
        retryAfter: 60,
      },
      { status: 503, headers: { ...CORS, 'Retry-After': '60', 'Cache-Control': 'no-store' } },
    );
  }
}
