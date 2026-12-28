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
import { getCollectionStats } from '@/lib/apis/nft-markets';

// Node.js runtime: edge routes run in separate sandboxes, each with its own copy
// of the NFT caches. Dynamic, so nothing is fetched while the site builds.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/nft/collections/[slug]/stats
 * Returns stats for a specific NFT collection (floor price, volume, owners, etc.).
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
): Promise<NextResponse> {
  const { slug } = await params;
  if (!slug) {
    return NextResponse.json({ error: 'Slug is required' }, { status: 400 });
  }

  try {
    const data = await getCollectionStats(slug);
    if (!data) {
      return NextResponse.json({ error: 'Collection stats not found' }, { status: 404 });
    }
    return NextResponse.json(data, {
      headers: {
        'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=120',
        'Access-Control-Allow-Origin': '*',
      },
    });
  } catch {
    return NextResponse.json(
      { error: 'Failed to fetch collection stats' },
      { status: 500 }
    );
  }
}
