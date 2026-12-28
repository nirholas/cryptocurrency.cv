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
import { getOnChainHealthAssessment } from '@/lib/apis/glassnode';

export const runtime = 'edge';
export const revalidate = 300;

const CORS = { 'Access-Control-Allow-Origin': '*' };

/**
 * GET /api/onchain/health
 * Returns an on-chain health score for BTC or ETH, built only from the signals that have data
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

  const data = await getOnChainHealthAssessment(asset).catch(() => null);
  if (!data) {
    return NextResponse.json(
      { error: 'On-chain health is temporarily unavailable' },
      { status: 503, headers: { ...CORS, 'Cache-Control': 'no-store', 'Retry-After': '60' } },
    );
  }

  return NextResponse.json({ asset, score: data.overallScore, signals: data.signals, summary: data.summary }, {
    headers: { ...CORS, 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600' },
  });
}
