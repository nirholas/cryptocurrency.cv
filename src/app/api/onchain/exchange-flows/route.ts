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
import { getExchangeFlows } from '@/lib/apis/glassnode';

export const runtime = 'edge';
export const revalidate = 300;

const CORS = { 'Access-Control-Allow-Origin': '*' };

/**
 * GET /api/onchain/exchange-flows
 * Returns daily Bitcoin or Ethereum exchange inflow, outflow and balance from Glassnode or CoinMetrics
 *
 * The asset comes from `asset` or its alias `coin` (sent by the hosted MCP
 * server). Answers 503 when no source has data.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const searchParams = request.nextUrl.searchParams;
  const assetParam = searchParams.get('asset') || searchParams.get('coin') || 'BTC';
  const asset = assetParam.trim().toUpperCase();
  if (asset !== 'BTC' && asset !== 'ETH') {
    return NextResponse.json(
      { error: 'Invalid asset', message: "asset must be 'BTC' or 'ETH'" },
      { status: 400, headers: CORS },
    );
  }

  const data = await getExchangeFlows(asset).catch(() => null);
  if (!data) {
    return NextResponse.json(
      { error: 'Exchange flow data temporarily unavailable', asset },
      { status: 503, headers: { ...CORS, 'Cache-Control': 'no-store', 'Retry-After': '60' } },
    );
  }

  return NextResponse.json(data, {
    headers: { ...CORS, 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600' },
  });
}
