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
import { getAaveLendingRates } from '@/lib/apis/thegraph';

export const runtime = 'edge';
export const revalidate = 300;

const AAVE_CHAINS = ['ethereum', 'arbitrum', 'optimism', 'polygon'] as const;
type AaveChain = (typeof AAVE_CHAINS)[number];

function isAaveChain(value: string): value is AaveChain {
  return (AAVE_CHAINS as readonly string[]).includes(value);
}

/**
 * GET /api/onchain/aave/rates
 * Returns Aave V3 lending and borrowing rates from The Graph
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const searchParams = request.nextUrl.searchParams;
  const chain = searchParams.get('chain') || 'ethereum';

  if (!isAaveChain(chain)) {
    return NextResponse.json(
      { error: `Unsupported chain. Use one of: ${AAVE_CHAINS.join(', ')}` },
      { status: 400 }
    );
  }

  try {
    const data = await getAaveLendingRates(chain);
    return NextResponse.json(data, {
      headers: {
        'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
        'Access-Control-Allow-Origin': '*',
      },
    });
  } catch {
    return NextResponse.json(
      { error: 'Failed to fetch Aave lending rates' },
      { status: 500 }
    );
  }
}
