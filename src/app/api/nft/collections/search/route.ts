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
import { searchCollections } from '@/lib/apis/nft-markets';
import { intParam } from '@/lib/query-params';

// Node.js runtime: edge routes run in separate sandboxes, each with its own copy
// of the NFT caches. Dynamic, so nothing is fetched while the site builds.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/nft/collections/search
 * Search NFT collections by query string.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const searchParams = request.nextUrl.searchParams;
  const q = searchParams.get('q') || '';
  const limit = intParam(searchParams, 'limit', { fallback: 20, min: 1, max: 50 });

  if (!q) {
    return NextResponse.json(
      { error: 'Search query is required', message: "Query param 'q' must not be empty" },
      { status: 400 }
    );
  }

  try {
    const data = await searchCollections(q, limit);
    return NextResponse.json(data, {
      headers: {
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
      },
    });
  } catch {
    return NextResponse.json(
      { error: 'Failed to search collections' },
      { status: 500 }
    );
  }
}
