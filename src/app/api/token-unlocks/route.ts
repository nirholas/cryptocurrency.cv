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
 * Token Unlocks API
 * GET /api/token-unlocks — returns token vesting/unlock schedule data
 *
 * The same data as /api/unlocks (DefiLlama, then Token Unlocks when
 * TOKEN_UNLOCKS_API_KEY is set, then recurring calendar schedules), one row per
 * unlock with the figures formatted for display. Upcoming unlocks only, soonest
 * first and largest first within a day. Figures the source does not have are null.
 * Unlocks worth under $1M are listed only when asking for one token.
 *
 * Query params:
 *   ?symbol=ARB    — one token
 *   ?impact=high   — high, medium, low or unknown (share of circulating supply)
 *   ?days=30       — only unlocks within this many days (1-365)
 *   ?limit=50      — number of results (default 50, max 200)
 */

import { type NextRequest, NextResponse } from 'next/server';
import {
  getUnlockFeed,
  NOTABLE_UNLOCK_USD,
  unlockImpact,
  type UnlockEvent,
  type UnlockProject,
} from '@/lib/apis/tokenunlocks';
import { intParam, optionalIntParam } from '@/lib/query-params';

interface UnlockEntry {
  id: string;
  token: string;
  symbol: string;
  unlockDate: string;
  unlockAmount: string | null;
  unlockValue: string | null;
  percentOfSupply: string | null;
  recipient: string;
  vestingType: string;
  impact: 'low' | 'medium' | 'high' | 'unknown';
}

const compactUsd = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  notation: 'compact',
  maximumFractionDigits: 1,
});
const compactNumber = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 });

function toEntry(project: UnlockProject, event: UnlockEvent): UnlockEntry {
  const date = event.date.slice(0, 10);
  return {
    id: `${project.id}-${date}`,
    token: project.name,
    symbol: project.symbol,
    unlockDate: date,
    unlockAmount: event.amount === null ? null : `${compactNumber.format(event.amount)} ${project.symbol}`,
    unlockValue: event.valueUsd === null ? null : `~${compactUsd.format(event.valueUsd)}`,
    percentOfSupply: event.percentOfCirculating === null ? null : `${event.percentOfCirculating.toFixed(2)}%`,
    recipient: event.allocations?.map((a) => a.recipient).join(', ') || 'Scheduled vesting',
    vestingType: 'scheduled',
    impact: unlockImpact(event.percentOfCirculating),
  };
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const impact = searchParams.get('impact')?.toLowerCase();
  const symbol = searchParams.get('symbol')?.trim().toUpperCase();
  const days = optionalIntParam(searchParams, 'days', { min: 1, max: 365 }) ?? 365;
  const limit = intParam(searchParams, 'limit', { fallback: 50, min: 1, max: 200 });

  try {
    const { source, projects } = await getUnlockFeed();

    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const lastDay = today.getTime() + days * 86_400_000;

    const unlocks = projects
      .filter((p) => !symbol || p.symbol.toUpperCase() === symbol)
      .flatMap((p) => p.events.map((e) => ({ valueUsd: e.valueUsd, entry: toEntry(p, e) })))
      .filter((u) => symbol || u.valueUsd === null || u.valueUsd >= NOTABLE_UNLOCK_USD)
      .filter(({ entry }) => Date.parse(entry.unlockDate) <= lastDay)
      .filter(({ entry }) => !impact || entry.impact === impact)
      .sort(
        (a, b) =>
          a.entry.unlockDate.localeCompare(b.entry.unlockDate) ||
          (b.valueUsd ?? 0) - (a.valueUsd ?? 0),
      )
      .slice(0, limit)
      .map(({ entry }) => entry);

    return NextResponse.json(
      {
        unlocks,
        total: unlocks.length,
        highImpact: unlocks.filter((u) => u.impact === 'high').length,
        source,
        generatedAt: new Date().toISOString(),
      },
      {
        headers: {
          'Cache-Control':
            source === 'schedule_fallback'
              ? 'public, s-maxage=60, stale-while-revalidate=60'
              : 'public, s-maxage=3600, stale-while-revalidate=7200',
          'Access-Control-Allow-Origin': '*',
        },
      },
    );
  } catch (error) {
    console.error('[token-unlocks] failed:', error);
    return NextResponse.json({ error: 'Failed to fetch token unlocks' }, { status: 500 });
  }
}
