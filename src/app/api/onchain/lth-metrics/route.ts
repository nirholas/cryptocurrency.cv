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

export const runtime = 'edge';
export const revalidate = 3600;

const CORS = { 'Access-Control-Allow-Origin': '*' };

/**
 * GET /api/onchain/lth-metrics
 * Returns Long-Term Holder (LTH) supply and SOPR for BTC or ETH. Needs GLASSNODE_API_KEY
 *
 * A figure no source publishes is null. Answers 503 when there is no data at all.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const asset = (request.nextUrl.searchParams.get('asset') || 'BTC').trim().toUpperCase();
  if (asset !== 'BTC' && asset !== 'ETH') {
    return NextResponse.json(
      { error: 'Invalid asset', message: "asset must be 'BTC' or 'ETH'" },
      { status: 400, headers: CORS },
    );
  }

  const data = await getLongTermHolderMetrics(asset).catch(() => null);
  if (!data) {
    const message = isGlassnodeConfigured()
      ? 'Long-term holder metrics are temporarily unavailable'
      : 'Long-term holder metrics need a Glassnode API key, which this server does not have';
    return NextResponse.json(
      { error: message, asset },
      { status: 503, headers: { ...CORS, 'Cache-Control': 'no-store' } },
    );
  }

  return NextResponse.json(data, {
    headers: { ...CORS, 'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=7200' },
  });
}
