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
import { getDexVolumes, getDexVolumeByChain, getTopDexes } from '@/lib/apis/dexes';
import { paginateArray, parsePagination } from '@/lib/pagination';

export const runtime = 'edge';
export const revalidate = 300;

/**
 * GET /api/dex-volumes
 *
 * DEX trading volume data from DefiLlama.
 *
 * Query params:
 *   ?chain=ethereum   — volume for a specific chain
 *   ?top=20           — top N DEXes ranked by 24h volume (max 250)
 *   ?limit=50         — protocols per page without ?top (default 50, max 250; alias per_page)
 *   ?offset=50        — where to start, or a 1-indexed ?page=2
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const { searchParams } = new URL(request.url);
    const chain = searchParams.get('chain');
    const top = searchParams.get('top');

    if (chain) {
      const data = await getDexVolumeByChain(chain);
      if (!data) {
        return NextResponse.json(
          { error: `No DEX volume data found for chain: ${chain}` },
          { status: 404 },
        );
      }
      return NextResponse.json(data, {
        headers: {
          'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
          'Access-Control-Allow-Origin': '*',
        },
      });
    }

    if (top) {
      // `top` is this view's page size
      const params = new URLSearchParams(searchParams);
      params.set('limit', top);
      const { items, pagination } = paginateArray(
        await getTopDexes(Infinity),
        parsePagination(params, { defaultLimit: 20 }),
      );
      return NextResponse.json(
        { count: items.length, dexes: items, pagination, timestamp: new Date().toISOString() },
        {
          headers: {
            'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
            'Access-Control-Allow-Origin': '*',
          },
        },
      );
    }

    const summary = await getDexVolumes();
    const { items, pagination } = paginateArray(summary.protocols, parsePagination(searchParams));
    return NextResponse.json({ ...summary, protocols: items, pagination }, {
      headers: {
        'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
        'Access-Control-Allow-Origin': '*',
      },
    });
  } catch {
    return NextResponse.json(
      { error: 'Failed to fetch DEX volume data' },
      { status: 500 },
    );
  }
}
