/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

/**
 * GET /api/gaming
 *
 * Returns blockchain gaming market data: top games, totals and games per
 * chain. Games are ranked by daily active users when Footprint is keyed and
 * by value locked otherwise (see `rankedBy`). Unreported metrics are null.
 */

import { NextResponse } from 'next/server';
import { gamingDataChain } from '@/lib/providers/adapters/gaming-data';

export const dynamic = 'force-dynamic'; // live data: never answer with a prerendered copy

export async function GET() {
  try {
    const result = await gamingDataChain.fetch({});

    return NextResponse.json(
      {
        ...result.data,
        _lineage: result.lineage,
        _cached: result.cached,
      },
      {
        headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600' },
      },
    );
  } catch (error) {
    console.error('[Gaming] Error:', error);
    return NextResponse.json(
      { error: 'Failed to fetch gaming data' },
      { status: 502 },
    );
  }
}
