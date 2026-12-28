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
import { getNFTMarketOverview } from '@/lib/apis/nft-markets';

// Node.js runtime: edge routes run in separate sandboxes, each with its own copy
// of the NFT caches. Dynamic, so nothing is fetched while the site builds.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/nft/market
 * Returns overall NFT market stats (total volume, total sales, active collections, etc.).
 */
export async function GET(_request: NextRequest): Promise<NextResponse> {
  try {
    const data = await getNFTMarketOverview({ includeSales: true });
    return NextResponse.json(data, {
      headers: {
        'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
        'Access-Control-Allow-Origin': '*',
      },
    });
  } catch {
    return NextResponse.json(
      { error: 'Failed to fetch NFT market overview' },
      { status: 500 }
    );
  }
}
