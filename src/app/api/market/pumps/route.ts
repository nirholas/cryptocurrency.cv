/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 */

import { NextResponse } from 'next/server';
import { getPumpScreenerData } from '@/lib/pump-detection';

export const dynamic = 'force-dynamic'; // live data: never answer with a prerendered copy

const CORS = { 'Access-Control-Allow-Origin': '*' };

/**
 * GET /api/market/pumps
 *
 * Binance pairs whose price and volume stand out from their own last 24 hours.
 * Answers 503 when the market cannot be read.
 */
export async function GET(): Promise<NextResponse> {
  try {
    return NextResponse.json(await getPumpScreenerData(), {
      headers: { ...CORS, 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=120' },
    });
  } catch (error) {
    console.error('[pumps] scan failed:', (error as Error).message);
    return NextResponse.json(
      { error: 'Pump data temporarily unavailable' },
      { status: 503, headers: { ...CORS, 'Cache-Control': 'no-store', 'Retry-After': '60' } },
    );
  }
}
