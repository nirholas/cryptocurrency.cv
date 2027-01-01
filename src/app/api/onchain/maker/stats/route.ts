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
import { getMakerStats } from '@/lib/apis/thegraph';
import { cache, staleCache, withCache } from '@/lib/cache';
import { withDeadline } from '@/lib/coingecko';
import { resilientFetch } from '@/lib/resilient-fetch';

export const runtime = 'edge';
export const revalidate = 300;

const CACHE_SECONDS = 300;
const CACHE_KEY = 'route:maker:stats';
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
 * TVL and DAI supply from DefiLlama, which does not list individual vaults.
 */
async function loadFallback(): Promise<Entry> {
  const [tvl, daiHistory] = await Promise.all([
    llama<number>('https://api.llama.fi/tvl/makerdao'),
    // 5 is DefiLlama's id for DAI
    llama<Array<{ totalCirculating?: { peggedUSD?: number } }>>(
      'https://stablecoins.llama.fi/stablecoincharts/all?stablecoin=5',
    ).catch(() => []),
  ]);
  if (!(tvl > 0)) throw new Error('DefiLlama has no TVL for Maker');

  return {
    chain: 'ethereum',
    data: {
      totalTvl: tvl,
      daiSupply: daiHistory.at(-1)?.totalCirculating?.peggedUSD ?? null,
      vaults: [],
    },
    source: 'defillama',
    fetchedAt: Date.now(),
  };
}

async function loadStats(): Promise<Entry> {
  const primary = await withDeadline(getMakerStats(), 4_500);
  if (primary) {
    return { chain: 'ethereum', data: primary, source: 'thegraph', fetchedAt: Date.now() };
  }
  // Full figures from the last hour say more than the fallback's partial ones
  if (staleCache.get<Entry>(CACHE_KEY)?.source === 'thegraph') {
    throw new Error('The Graph is unavailable');
  }
  return loadFallback();
}

/**
 * GET /api/onchain/maker/stats
 * Returns Maker protocol stats (DAI supply, vaults) from The Graph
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
        protocol: 'Maker',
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
        error: 'Maker stats are unavailable, try again shortly',
        code: 'UPSTREAM_UNAVAILABLE',
        unavailable: true,
        upstream: 'thegraph',
        retryAfter: 60,
      },
      { status: 503, headers: { ...CORS, 'Retry-After': '60', 'Cache-Control': 'no-store' } },
    );
  }
}
