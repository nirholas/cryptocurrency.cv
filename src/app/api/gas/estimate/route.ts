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
import { getRecommendedFees } from '@/lib/bitcoin-onchain';
import { getEthereumGasSnapshot } from '@/lib/gas-snapshot';

export const dynamic = 'force-dynamic';

/**
 * GET /api/gas/estimate
 * Returns unified gas/fee estimates for Ethereum or Bitcoin.
 * Query params:
 *   - network: 'ethereum' | 'bitcoin' (default 'ethereum')
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const searchParams = request.nextUrl.searchParams;
    const network = (searchParams.get('network') || 'ethereum').toLowerCase();

    if (network !== 'ethereum' && network !== 'bitcoin') {
      return NextResponse.json(
        { error: 'Invalid network', message: "network must be 'ethereum' or 'bitcoin'" },
        { status: 400 },
      );
    }

    if (network === 'bitcoin') {
      const fees = await getRecommendedFees();
      return NextResponse.json(
        {
          network: 'bitcoin',
          unit: 'sat/vB',
          fast: {
            value: fees.fastestFee,
            label: 'Next block (~10 min)',
          },
          standard: {
            value: fees.halfHourFee,
            label: '~30 minutes',
          },
          slow: {
            value: fees.hourFee,
            label: '~1 hour',
          },
          economy: {
            value: fees.economyFee,
            label: 'Economy (no priority)',
          },
          minimum: fees.minimumFee,
          timestamp: new Date().toISOString(),
          source: 'mempool.space',
        },
        {
          headers: {
            'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=60',
            'Access-Control-Allow-Origin': '*',
          },
        },
      );
    }

    const gas = await getEthereumGasSnapshot();
    if (!gas) {
      return NextResponse.json(
        { error: 'Gas prices are temporarily unavailable' },
        { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '15' } },
      );
    }

    return NextResponse.json(
      {
        network: 'ethereum',
        unit: 'gwei',
        baseFee: gas.baseFee,
        fast: { value: gas.high.gwei, label: 'Fast (~15 sec)' },
        standard: { value: gas.medium.gwei, label: 'Standard (~30 sec)' },
        slow: { value: gas.low.gwei, label: 'Safe (~1 min)' },
        lastBlock: gas.lastBlock,
        timestamp: gas.timestamp,
        source: gas.source,
      },
      {
        headers: {
          'Cache-Control': 'public, s-maxage=15, stale-while-revalidate=30',
          'Access-Control-Allow-Origin': '*',
        },
      },
    );
  } catch {
    return NextResponse.json(
      { error: 'Failed to fetch gas estimate' },
      { status: 500 },
    );
  }
}
