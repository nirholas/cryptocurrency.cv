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
import { getLongTermHolderMetrics, isGlassnodeConfigured } from '@/lib/apis/glassnode';
import { cache, withCache } from '@/lib/cache';
import { withDeadline } from '@/lib/coingecko';

export const runtime = 'edge';
export const revalidate = 3600;

const CACHE_SECONDS = 300;
const CORS = { 'Access-Control-Allow-Origin': '*' };

/**
 * GET /api/onchain/lth-metrics
 * Returns Long-Term Holder (LTH) supply and SOPR for BTC or ETH. Needs GLASSNODE_API_KEY
 *
 * A figure no source publishes is null. While Glassnode is failing, data up to
 * an hour old is served with `stale: true`; with none, the answer is 503.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const asset = (request.nextUrl.searchParams.get('asset') || 'BTC').trim().toUpperCase();
  if (asset !== 'BTC' && asset !== 'ETH') {
    return NextResponse.json(
      { error: 'Invalid asset', message: "asset must be 'BTC' or 'ETH'" },
      { status: 400, headers: CORS },
    );
  }

  try {
    const entry = await withCache(cache, `route:lth-metrics:${asset}`, CACHE_SECONDS, async () => {
      const data = await withDeadline(getLongTermHolderMetrics(asset), 8_000);
      if (!data) throw new Error('Glassnode returned no data');
      return { data, fetchedAt: Date.now() };
    });

    const stale = Date.now() - entry.fetchedAt > CACHE_SECONDS * 1000;
    return NextResponse.json(stale ? { ...entry.data, degraded: true, stale: true } : entry.data, {
      headers: {
        ...CORS,
        'Cache-Control': stale
          ? 'public, s-maxage=30'
          : 'public, s-maxage=3600, stale-while-revalidate=7200',
      },
    });
  } catch {
    return NextResponse.json(
      {
        error: isGlassnodeConfigured()
          ? 'Long-term holder metrics are temporarily unavailable'
          : 'Long-term holder metrics need a Glassnode API key, which this server does not have',
        code: 'UPSTREAM_UNAVAILABLE',
        unavailable: true,
        upstream: 'glassnode',
        retryAfter: 60,
        asset,
      },
      { status: 503, headers: { ...CORS, 'Retry-After': '60', 'Cache-Control': 'no-store' } },
    );
  }
}
