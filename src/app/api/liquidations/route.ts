/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

/**
 * GET /api/liquidations
 *
 * Recent forced liquidations on Binance USD-M futures (collected from the `!forceOrder@arr`
 * stream) and OKX perpetual swaps (public REST), with per-symbol and overall totals summed
 * from those same events. Liquidations under $1,000 are omitted.
 *
 * `window` gives the time span the totals cover. It is not a fixed 24 hours: the Binance
 * buffer starts when this server process connects, and OKX serves the latest 100 fills per
 * instrument family.
 */

import { NextResponse } from 'next/server';

import { getLiquidationSnapshot } from '@/lib/liquidations/snapshot';

// The Binance collector holds a WebSocket open, which needs the long-lived Node runtime.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_RECENT_EVENTS = 100;

export async function GET() {
  try {
    const snapshot = await getLiquidationSnapshot();

    return NextResponse.json(
      {
        bySymbol: snapshot.bySymbol,
        recentEvents: snapshot.events.slice(0, MAX_RECENT_EVENTS),
        totals: snapshot.totals,
        window: snapshot.window,
        source: snapshot.sources.length > 0 ? snapshot.sources.join(', ') : 'none',
        timestamp: Date.now(),
      },
      { headers: { 'Cache-Control': 'public, s-maxage=5, stale-while-revalidate=15' } },
    );
  } catch (error) {
    console.error('Liquidations API error:', error);
    return NextResponse.json({ error: 'Failed to fetch liquidation data' }, { status: 500 });
  }
}
