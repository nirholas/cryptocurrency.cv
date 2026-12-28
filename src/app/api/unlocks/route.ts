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
import {
  getTokenUnlockSchedule,
  getUnlockFeed,
  isNotableUnlock,
  unlockImpact,
  type UnlockEvent,
  type UnlockProject,
  type UnlockSource,
} from '@/lib/apis/tokenunlocks';
import { intParam, optionalIntParam, optionalNumParam } from '@/lib/query-params';

export const runtime = 'edge';
export const revalidate = 3600; // 1 hour

const NOTES: Partial<Record<UnlockSource, string>> = {
  defillama:
    'Cliff unlocks from DefiLlama. Monthly schedules are modelled there with an average ' +
    'month length, so a date can differ from the official one by a day or two.',
  schedule_fallback:
    'Live unlock data is unavailable. These are recurring calendar schedules, so amounts ' +
    'and values are not included.',
};

/** Matches "arbitrum", "ARB" or DefiLlama's own slug ("arbitrum-foundation"). */
function findProject(projects: UnlockProject[], query: string): UnlockProject | undefined {
  const q = query.trim().toLowerCase();
  return (
    projects.find((p) => p.id.toLowerCase() === q || p.geckoId?.toLowerCase() === q) ??
    projects.find((p) => p.name.toLowerCase() === q || p.symbol.toLowerCase() === q)
  );
}

/**
 * GET /api/unlocks
 *
 * Get upcoming token unlock schedules. Dates are calendar days at midnight UTC.
 * Data comes from DefiLlama, then Token Unlocks when TOKEN_UNLOCKS_API_KEY is
 * set, then fixed monthly schedules (`source: 'schedule_fallback'`).
 *
 * Query params:
 *   ?project=arbitrum  — get the unlock schedule for a project (id, name or symbol)
 *   ?calendar=true     — return calendar view of upcoming unlocks
 *   ?days=30           — only unlocks within this many days (1-365)
 *   ?minValueUsd=1e6   — skip unlocks worth less than this
 *   ?limit=10          — number of results (default 10, max 50); days with calendar=true
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const limit = intParam(searchParams, 'limit', { fallback: 10, min: 1, max: 50 });
  const days = optionalIntParam(searchParams, 'days', { min: 1, max: 365 });
  const minValueUsd = optionalNumParam(searchParams, 'minValueUsd', { min: 0, max: 1e12 });
  const project = searchParams.get('project');
  const calendar = searchParams.get('calendar') === 'true';

  try {
    const { source, projects } = await getUnlockFeed();
    const timestamp = new Date().toISOString();
    const note = NOTES[source];

    const headers = {
      // Keep the fallback briefly so live data shows up as soon as it is back
      'Cache-Control':
        source === 'schedule_fallback'
          ? 'public, s-maxage=60, stale-while-revalidate=60'
          : 'public, s-maxage=3600, stale-while-revalidate=7200',
      'Access-Control-Allow-Origin': '*',
    };

    // Project-specific schedule
    if (project) {
      const match = findProject(projects, project);
      if (match) {
        return NextResponse.json(
          {
            projectId: match.id,
            name: match.name,
            symbol: match.symbol,
            price: match.price,
            marketCap: match.marketCap,
            totalLocked: match.totalLocked,
            maxSupply: match.maxSupply,
            schedule: match.events,
            source,
            note,
            timestamp,
          },
          { headers },
        );
      }
      const schedule = await getTokenUnlockSchedule(project);
      if (schedule) {
        return NextResponse.json({ ...schedule, source: 'tokenunlocks', timestamp }, { headers });
      }
      return NextResponse.json(
        { error: `No unlock schedule found for project: ${project}` },
        { status: 404 },
      );
    }

    const lastDay = new Date();
    lastDay.setUTCHours(0, 0, 0, 0);
    lastDay.setUTCDate(lastDay.getUTCDate() + (days ?? 365));
    const matches = (event: UnlockEvent) =>
      Date.parse(event.date) <= lastDay.getTime() &&
      (minValueUsd === undefined || isNotableUnlock(event, source, minValueUsd));

    // Calendar view
    if (calendar) {
      const byDate = new Map<string, Array<Record<string, unknown> & { valueUsd: number | null }>>();
      for (const p of projects) {
        for (const event of p.events) {
          if (!matches(event)) continue;
          const entries = byDate.get(event.date) ?? [];
          entries.push({
            name: p.name,
            symbol: p.symbol,
            amount: event.amount,
            valueUsd: event.valueUsd,
            percentCirculating: event.percentOfCirculating,
          });
          byDate.set(event.date, entries);
        }
      }
      const entries = [...byDate]
        .sort(([a], [b]) => a.localeCompare(b))
        .slice(0, limit)
        .map(([date, list]) => ({
          date,
          projects: list,
          totalValueUsd: list.some((p) => p.valueUsd !== null)
            ? list.reduce((sum, p) => sum + (p.valueUsd ?? 0), 0)
            : null,
        }));
      return NextResponse.json(
        { count: entries.length, calendar: entries, source, note, timestamp },
        { headers },
      );
    }

    const unlocks = projects
      .flatMap((p) => {
        const next = p.events.find(matches);
        return next ? [{ p, next }] : [];
      })
      // A value filter can skip a project's first unlock, so order again
      .sort(
        (a, b) =>
          a.next.date.localeCompare(b.next.date) || (b.next.valueUsd ?? 0) - (a.next.valueUsd ?? 0),
      )
      .slice(0, limit)
      .map(({ p, next }) => {
        const { date, amount, valueUsd, percentOfCirculating } = next;
        return {
          id: p.id,
          name: p.name,
          symbol: p.symbol,
          nextUnlock: { date, amount, valueUsd, percentOfCirculating },
          totalLocked: p.totalLocked,
          marketCap: p.marketCap,
          impact: unlockImpact(percentOfCirculating),
        };
      });

    return NextResponse.json({ count: unlocks.length, unlocks, source, note, timestamp }, { headers });
  } catch (error) {
    console.error('Unlocks API error:', error);
    return NextResponse.json({ error: 'Failed to fetch token unlocks' }, { status: 500 });
  }
}
