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
 * Events API
 * GET /api/events — returns crypto events calendar data
 *
 * Curated conferences, upgrades and macro dates (each linked to where the date
 * was published) merged with upcoming token unlocks. Only upcoming events are
 * returned by default, soonest first.
 *
 * Query params:
 *   ?days=30              — events between today and this many days ahead
 *   ?category=conference  — conference, upgrade, macro, halving or unlock
 *                           ("hardfork" means upgrade, "all" means no filter)
 *   ?importance=high      — critical, high, medium or low
 *   ?includePast=true     — include curated events that are over
 *   ?limit=100            — number of results (default 100, max 200)
 */

import { type NextRequest, NextResponse } from 'next/server';
import { getUnlockFeed, type UnlockSource } from '@/lib/apis/tokenunlocks';
import { intParam, optionalIntParam } from '@/lib/query-params';

type Importance = 'critical' | 'high' | 'medium' | 'low';

interface CalendarEvent {
  id: string;
  title: string;
  /** First day, YYYY-MM-DD */
  date: string;
  /** Last day, for events longer than one day */
  endDate?: string;
  category: 'conference' | 'upgrade' | 'macro' | 'halving' | 'unlock';
  location?: string;
  importance: Importance;
  tags: string[];
  link?: string;
  estimated?: boolean;
}

const FOMC_LINK = 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm';
/** Two-day meetings; the rate decision comes on the second day. `true` = with projections. */
const FOMC_MEETINGS: Array<[start: string, end: string, projections: boolean]> = [
  ['2027-01-26', '2027-01-27', false],
  ['2027-03-16', '2027-03-17', true],
  ['2027-04-27', '2027-04-28', false],
  ['2027-06-08', '2027-06-09', true],
  ['2027-07-27', '2027-07-28', false],
  ['2027-09-14', '2027-09-15', true],
  ['2027-10-26', '2027-10-27', false],
  ['2027-11-16', '2027-11-17', true],
  ['2028-01-25', '2028-01-26', false],
];

const CPI_LINK = 'https://www.bls.gov/schedule/news_release/cpi.htm';
const CPI_RELEASES = [
  '2027-01-13', '2027-02-11', '2027-03-10', '2027-04-13', '2027-05-12', '2027-06-10',
  '2027-07-14', '2027-08-11', '2027-09-14', '2027-10-14', '2027-11-10', '2027-12-10',
];

/** Checked against the linked pages on 2026-12-27. */
const CURATED_EVENTS: CalendarEvent[] = [
  { id: 'glamsterdam', title: 'Ethereum Glamsterdam Upgrade', date: '2027-01-26', category: 'upgrade', importance: 'critical', tags: ['ethereum', 'upgrade', 'hardfork'], link: 'https://www.rocklogic.at/blog/glamsterdam-mainnet-date' },
  { id: 'ethdenver-2027', title: 'ETHDenver 2027', date: '2027-03-24', endDate: '2027-03-25', category: 'conference', location: 'Denver, CO', importance: 'high', tags: ['ethereum', 'hackathon'], link: 'https://www.ethdenver.com' },
  { id: 'ethcc-2027', title: 'EthCC 10', date: '2027-04-12', endDate: '2027-04-15', category: 'conference', location: 'Cannes, France', importance: 'medium', tags: ['ethereum', 'europe'], link: 'https://ethcc.io' },
  { id: 'token2049-dubai-2027', title: 'TOKEN2049 Dubai 2027', date: '2027-04-21', endDate: '2027-04-22', category: 'conference', location: 'Dubai, UAE', importance: 'high', tags: ['industry', 'middle-east'], link: 'https://www.token2049.com/dubai' },
  { id: 'consensus-2027', title: 'Consensus 2027', date: '2027-05-04', endDate: '2027-05-06', category: 'conference', location: 'Miami Beach, FL', importance: 'critical', tags: ['industry', 'institutional'], link: 'https://consensus.coindesk.com' },
  { id: 'signal-week-2027', title: 'Signal Week 2027 (formerly Paris Blockchain Week)', date: '2027-07-06', endDate: '2027-07-07', category: 'conference', location: 'Paris, France', importance: 'medium', tags: ['europe', 'institutional'], link: 'https://www.parisblockchainweek.com' },
  { id: 'bitcoin-2027', title: 'Bitcoin 2027', date: '2027-07-15', endDate: '2027-07-17', category: 'conference', location: 'Nashville, TN', importance: 'high', tags: ['bitcoin'], link: 'https://conference.b.tc' },
  { id: 'breakpoint-2027', title: 'Solana Breakpoint 2027', date: '2027-09-08', endDate: '2027-09-10', category: 'conference', location: 'San Francisco, CA', importance: 'high', tags: ['solana'], link: 'https://solana.com/breakpoint' },
  { id: 'token2049-singapore-2027', title: 'TOKEN2049 Singapore 2027', date: '2027-10-06', endDate: '2027-10-07', category: 'conference', location: 'Singapore', importance: 'critical', tags: ['asia', 'industry'], link: 'https://www.token2049.com/singapore' },
  { id: 'devcon-9', title: 'Devcon IX', date: '2027-10-12', endDate: '2027-10-14', category: 'conference', location: 'Lisbon, Portugal', importance: 'high', tags: ['ethereum', 'developers'], link: 'https://devcon.org' },
  // Block 1,050,000, projected at ten minutes a block
  { id: 'bitcoin-halving-2028', title: 'Bitcoin Halving (Est.)', date: '2028-04-15', category: 'halving', importance: 'critical', tags: ['bitcoin', 'halving'], estimated: true },
  ...FOMC_MEETINGS.map(([date, endDate, projections]): CalendarEvent => ({
    id: `fomc-${date}`,
    title: projections ? 'FOMC Meeting and Economic Projections' : 'FOMC Meeting',
    date,
    endDate,
    category: 'macro',
    location: 'Washington, DC',
    importance: 'high',
    tags: ['macro', 'fed', 'interest-rates'],
    link: FOMC_LINK,
  })),
  ...CPI_RELEASES.map((date): CalendarEvent => ({
    id: `us-cpi-${date}`,
    title: 'US CPI Release',
    date,
    category: 'macro',
    importance: 'medium',
    tags: ['macro', 'inflation'],
    link: CPI_LINK,
  })),
];

const CATEGORIES = ['conference', 'upgrade', 'macro', 'halving', 'unlock'];
const CATEGORY_ALIASES: Record<string, string> = {
  hardfork: 'upgrade',
  'hard-fork': 'upgrade',
  unlocks: 'unlock',
  regulatory: 'macro',
};

/** How far ahead unlocks are listed when the caller sets no window. */
const DEFAULT_UNLOCK_DAYS = 30;
/** Smaller unlocks stay on /api/unlocks so they do not bury the calendar. */
const MIN_UNLOCK_USD = 1_000_000;

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

function unlockImportance(valueUsd: number | null, percent: number | null): Importance {
  if ((valueUsd ?? 0) >= 50_000_000 || (percent ?? 0) > 5) return 'high';
  if (valueUsd === null || valueUsd >= 10_000_000 || (percent ?? 0) > 2) return 'medium';
  return 'low';
}

async function loadUnlockEvents(
  until: number,
): Promise<{ events: CalendarEvent[]; source: UnlockSource | null }> {
  try {
    const { projects, source } = await getUnlockFeed();
    const events = projects.flatMap((p) =>
      p.events
        // Fallback schedules carry no value and list only major tokens
        .filter((e) => Date.parse(e.date) <= until)
        .filter((e) => source === 'schedule_fallback' || (e.valueUsd ?? 0) >= MIN_UNLOCK_USD)
        .map((e): CalendarEvent => {
          const date = e.date.slice(0, 10);
          const size = e.amount === null ? '' : `: ${compact.format(e.amount)} ${p.symbol}`;
          const value = e.valueUsd === null ? '' : ` (~$${compact.format(e.valueUsd)})`;
          return {
            id: `unlock-${p.id}-${date}`,
            title: `${p.name} Token Unlock${size}${value}`,
            date,
            category: 'unlock',
            importance: unlockImportance(e.valueUsd, e.percentOfCirculating),
            tags: ['unlock', p.symbol.toLowerCase()],
          };
        }),
    );
    return { events, source };
  } catch (error) {
    console.warn('[events] token unlocks unavailable:', error);
    return { events: [], source: null };
  }
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const requested = searchParams.get('category')?.trim().toLowerCase();
  const category =
    !requested || requested === 'all' ? null : (CATEGORY_ALIASES[requested] ?? requested);
  const importance = searchParams.get('importance')?.trim().toLowerCase();
  const includePast = searchParams.get('includePast') === 'true';
  const days = optionalIntParam(searchParams, 'days', { min: 1, max: 1095 });
  const limit = intParam(searchParams, 'limit', { fallback: 100, min: 1, max: 200 });

  const startOfToday = new Date();
  startOfToday.setUTCHours(0, 0, 0, 0);
  const today = startOfToday.getTime();
  const windowEnd = days === undefined ? Infinity : today + days * 86_400_000;

  const wantsUnlocks = !category || category === 'unlock';
  const unlocks = wantsUnlocks
    ? await loadUnlockEvents(today + (days ?? DEFAULT_UNLOCK_DAYS) * 86_400_000)
    : { events: [], source: null };

  const filtered = [...CURATED_EVENTS, ...unlocks.events]
    // An event is upcoming until the end of its last day
    .filter((e) => includePast || Date.parse(e.endDate ?? e.date) >= today)
    .filter((e) => Date.parse(e.date) <= windowEnd)
    .filter((e) => !category || e.category === category)
    .filter((e) => !importance || e.importance === importance)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, limit);

  return NextResponse.json({
    events: filtered,
    total: filtered.length,
    days: days ?? null,
    categories: CATEGORIES,
    source: unlocks.source ? `curated+${unlocks.source}` : 'curated',
    generatedAt: new Date().toISOString(),
  }, {
    headers: {
      'Cache-Control':
        unlocks.source === 'schedule_fallback'
          ? 'public, s-maxage=60, stale-while-revalidate=60'
          : 'public, s-maxage=3600, stale-while-revalidate=7200',
      'Access-Control-Allow-Origin': '*',
    },
  });
}
