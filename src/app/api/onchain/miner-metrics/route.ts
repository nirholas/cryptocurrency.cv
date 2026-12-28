/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

import { NextResponse } from 'next/server';
import { getMinerMetrics } from '@/lib/apis/glassnode';

// It reads nothing from the request, so without this Next would prerender it at build time.
export const dynamic = 'force-dynamic';

const CORS = { 'Access-Control-Allow-Origin': '*' };

/**
 * GET /api/onchain/miner-metrics
 * Returns Bitcoin miner revenue, hashrate and Puell multiple from Glassnode or CoinMetrics
 *
 * A figure no source publishes is null. Answers 503 when there is no data at all.
 */
export async function GET(): Promise<NextResponse> {
  const data = await getMinerMetrics().catch(() => null);
  if (!data) {
    return NextResponse.json(
      { error: 'Miner metrics are temporarily unavailable' },
      { status: 503, headers: { ...CORS, 'Cache-Control': 'no-store', 'Retry-After': '60' } },
    );
  }

  return NextResponse.json(data, {
    headers: { ...CORS, 'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=7200' },
  });
}
