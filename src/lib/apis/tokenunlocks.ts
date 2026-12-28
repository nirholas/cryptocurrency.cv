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
 *
 * Track upcoming token unlock schedules, vesting cliffs,
 * and emission calendars for major crypto projects.
 *
 * `getUnlockFeed` is the entry point for routes. It reads DefiLlama's free
 * emissions index, then Token Unlocks when TOKEN_UNLOCKS_API_KEY is set, then
 * the recurring calendar schedules at the end of this file.
 *
 * @see https://defillama.com/unlocks
 * @see https://token.unlocks.app/api
 * @module lib/apis/tokenunlocks
 */

import { resilientFetch } from '@/lib/resilient-fetch';
import { staleCache } from '@/lib/cache';
import { logSafe } from '@/lib/log-safe';

const BASE_URL = 'https://token.unlocks.app/api';
const API_KEY = process.env.TOKEN_UNLOCKS_API_KEY || '';

// =============================================================================
// Types
// =============================================================================

export interface TokenUnlock {
  id: string;
  name: string;
  symbol: string;
  icon?: string;
  nextUnlockDate: string;
  nextUnlockAmount: number;
  nextUnlockValueUsd: number;
  nextUnlockPercentCirculating: number;
  totalLocked: number;
  totalLockedUsd: number;
  circulatingSupply: number;
  maxSupply: number;
  price: number;
  impact: 'low' | 'medium' | 'high';
}

export interface UnlockScheduleEntry {
  date: string;
  amount: number;
  valueUsd: number;
  percentOfTotal: number;
  category: string;
  description?: string;
}

export interface TokenUnlockSchedule {
  projectId: string;
  name: string;
  symbol: string;
  totalAllocation: number;
  totalLocked: number;
  totalUnlocked: number;
  percentUnlocked: number;
  schedule: UnlockScheduleEntry[];
  categories: Array<{
    name: string;
    allocation: number;
    unlocked: number;
    remaining: number;
  }>;
}

export interface UnlockCalendarEntry {
  date: string;
  projects: Array<{
    name: string;
    symbol: string;
    amount: number;
    valueUsd: number;
    percentCirculating: number;
  }>;
  totalValueUsd: number;
}

// =============================================================================
// API Functions
// =============================================================================

/**
 * Fetch from Token Unlocks API with bearer auth.
 */
async function unlocksFetch<T>(path: string): Promise<T | null> {
  if (!API_KEY) {
    console.warn('Token Unlocks: TOKEN_UNLOCKS_API_KEY not set — skipping request');
    return null;
  }

  try {
    const { data, stale } = await resilientFetch<T>(`${BASE_URL}${path}`, {
      service: 'tokenunlocks',
      timeoutMs: 10_000,
      retries: 1,
      staleCache,
      staleCacheKey: `tokenunlocks:${path}`,
      headers: {
        Authorization: `Bearer ${API_KEY}`,
        Accept: 'application/json',
      },
      next: { revalidate: 3600 }, // 1 hour cache
    });
    if (stale) console.warn(`Token Unlocks API: upstream failed, serving last known good payload for ${logSafe(path)}`);
    return data;
  } catch (error) {
    console.error('Token Unlocks API request failed:', logSafe(error));
    return null;
  }
}

// ---------------------------------------------------------------------------
// Unlock Data
// ---------------------------------------------------------------------------

/**
 * Get upcoming token unlocks sorted by date.
 *
 * Returns the soonest unlocks first, with impact scoring based on
 * unlock size relative to circulating supply.
 */
export async function getUpcomingUnlocks(): Promise<TokenUnlock[]> {
  const data = await unlocksFetch<
    Array<{
      id: string;
      name: string;
      symbol: string;
      icon?: string;
      next_event?: {
        date: string;
        amount: number;
        value_usd: number;
        percent_circulating: number;
      };
      total_locked: number;
      total_locked_usd: number;
      circulating_supply: number;
      max_supply: number;
      price: number;
    }>
  >('/upcoming');

  if (!data) return [];

  return data
    .filter((p) => p.next_event)
    .map((p) => {
      const pct = p.next_event!.percent_circulating || 0;
      return {
        id: p.id,
        name: p.name,
        symbol: p.symbol,
        icon: p.icon,
        nextUnlockDate: p.next_event!.date,
        nextUnlockAmount: p.next_event!.amount || 0,
        nextUnlockValueUsd: p.next_event!.value_usd || 0,
        nextUnlockPercentCirculating: pct,
        totalLocked: p.total_locked || 0,
        totalLockedUsd: p.total_locked_usd || 0,
        circulatingSupply: p.circulating_supply || 0,
        maxSupply: p.max_supply || 0,
        price: p.price || 0,
        impact: (pct > 5 ? 'high' : pct > 2 ? 'medium' : 'low') as 'low' | 'medium' | 'high',
      };
    })
    .sort(
      (a, b) =>
        new Date(a.nextUnlockDate).getTime() - new Date(b.nextUnlockDate).getTime(),
    );
}

/**
 * Get the full unlock/vesting schedule for a project.
 *
 * @param projectId - Project slug or ID (e.g. "arbitrum", "optimism")
 */
export async function getTokenUnlockSchedule(
  projectId: string,
): Promise<TokenUnlockSchedule | null> {
  const data = await unlocksFetch<{
    project_id: string;
    name: string;
    symbol: string;
    total_allocation: number;
    total_locked: number;
    total_unlocked: number;
    percent_unlocked: number;
    schedule: Array<{
      date: string;
      amount: number;
      value_usd: number;
      percent_of_total: number;
      category: string;
      description?: string;
    }>;
    categories: Array<{
      name: string;
      allocation: number;
      unlocked: number;
      remaining: number;
    }>;
  }>(`/project/${encodeURIComponent(projectId)}`);

  if (!data) return null;

  return {
    projectId: data.project_id || projectId,
    name: data.name,
    symbol: data.symbol,
    totalAllocation: data.total_allocation || 0,
    totalLocked: data.total_locked || 0,
    totalUnlocked: data.total_unlocked || 0,
    percentUnlocked: data.percent_unlocked || 0,
    schedule: (data.schedule || []).map((e) => ({
      date: e.date,
      amount: e.amount || 0,
      valueUsd: e.value_usd || 0,
      percentOfTotal: e.percent_of_total || 0,
      category: e.category || 'Unknown',
      description: e.description,
    })),
    categories: (data.categories || []).map((c) => ({
      name: c.name,
      allocation: c.allocation || 0,
      unlocked: c.unlocked || 0,
      remaining: c.remaining || 0,
    })),
  };
}

/**
 * Get unlock calendar — aggregated unlock events by date.
 *
 * Returns a day-by-day calendar of all scheduled unlocks,
 * useful for identifying high-impact dates.
 */
export async function getUnlockCalendar(): Promise<UnlockCalendarEntry[]> {
  const data = await unlocksFetch<
    Array<{
      date: string;
      projects: Array<{
        name: string;
        symbol: string;
        amount: number;
        value_usd: number;
        percent_circulating: number;
      }>;
      total_value_usd: number;
    }>
  >('/calendar');

  if (!data) return [];

  return data.map((entry) => ({
    date: entry.date,
    projects: (entry.projects || []).map((p) => ({
      name: p.name,
      symbol: p.symbol,
      amount: p.amount || 0,
      valueUsd: p.value_usd || 0,
      percentCirculating: p.percent_circulating || 0,
    })),
    totalValueUsd: entry.total_value_usd || 0,
  }));
}

// =============================================================================
// DefiLlama emissions index (free, no key)
// =============================================================================

/**
 * api.llama.fi/emissions answers 402 (Pro plan only) and /unlocks is gone. This
 * is the dataset behind the public defillama.com/unlocks page. It is about 2 MB
 * compressed and 24 MB parsed, so only the fields used here are kept.
 */
const EMISSIONS_INDEX_URL = 'https://defillama-datasets.llama.fi/emissionsIndex';
/** How long a request waits. A slower download still finishes and fills the cache. */
const INDEX_WAIT_MS = 3_500;
const INDEX_TIMEOUT_MS = 20_000;
const INDEX_TTL_MS = 60 * 60_000;
/** After a failed download, wait this long before trying again. */
const INDEX_RETRY_MS = 60_000;
/** Vesting schedules run for years; responses only look one year ahead. */
const INDEX_HORIZON_DAYS = 366;
const DAY_MS = 86_400_000;

export type UnlockSource = 'defillama' | 'tokenunlocks' | 'schedule_fallback';

export interface UnlockEvent {
  /** Midnight UTC of the unlock day, `YYYY-MM-DDT00:00:00.000Z` */
  date: string;
  amount: number | null;
  valueUsd: number | null;
  percentOfCirculating: number | null;
  allocations?: Array<{ recipient: string; amount: number }>;
}

export interface UnlockProject {
  id: string;
  name: string;
  symbol: string;
  geckoId: string | null;
  price: number | null;
  marketCap: number | null;
  totalLocked: number | null;
  maxSupply: number | null;
  /** Upcoming unlocks, soonest first. Never empty. */
  events: UnlockEvent[];
}

export interface UnlockFeed {
  source: UnlockSource;
  projects: UnlockProject[];
}

interface EmissionsIndexEntry {
  protocolSlug?: string;
  name?: string;
  gecko_id?: string | null;
  circSupply?: number | null;
  totalLocked?: number | null;
  maxSupply?: number | null;
  mcap?: number | null;
  tokenPrice?: Array<{ price?: number; symbol?: string }>;
  unlockEvents?: Array<{
    timestamp?: number;
    cliffAllocations?: Array<{ recipient?: string; amount?: number }>;
  }>;
}

/** Midnight UTC of the day `value` falls on. */
function utcDay(value: number | Date): Date {
  const date = new Date(value);
  date.setUTCHours(0, 0, 0, 0);
  return date;
}

function positiveOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

/** Market impact of an unlock from its share of circulating supply. */
export function unlockImpact(percent: number | null): 'low' | 'medium' | 'high' | 'unknown' {
  if (percent === null) return 'unknown';
  return percent > 5 ? 'high' : percent > 2 ? 'medium' : 'low';
}

/** Below this an unlock is routine vesting that would bury the ones that matter. */
export const NOTABLE_UNLOCK_USD = 1_000_000;

/** Whether an unlock is worth at least `minUsd`. The fallback schedules carry no value, only major tokens. */
export function isNotableUnlock(
  event: Pick<UnlockEvent, 'valueUsd'>,
  source: UnlockSource,
  minUsd = NOTABLE_UNLOCK_USD,
): boolean {
  return source === 'schedule_fallback' || (event.valueUsd ?? 0) >= minUsd;
}

function parseEmissionsIndex(entries: EmissionsIndexEntry[], now: Date): UnlockProject[] {
  const from = utcDay(now).getTime();
  const until = from + INDEX_HORIZON_DAYS * DAY_MS;
  const projects: UnlockProject[] = [];

  for (const entry of entries) {
    const symbol = entry.tokenPrice?.[0]?.symbol?.trim();
    if (!entry.name || !symbol) continue;
    const price = positiveOrNull(entry.tokenPrice?.[0]?.price);
    const circulating = positiveOrNull(entry.circSupply);

    // Several allocations can vest on one day at slightly different timestamps
    const byDay = new Map<number, Map<string, number>>();
    for (const event of entry.unlockEvents ?? []) {
      if (typeof event.timestamp !== 'number') continue;
      const day = utcDay(event.timestamp * 1000).getTime();
      if (!(day >= from && day <= until)) continue;
      for (const { recipient = 'Unspecified', amount } of event.cliffAllocations ?? []) {
        if (!positiveOrNull(amount)) continue;
        const allocations = byDay.get(day) ?? new Map<string, number>();
        allocations.set(recipient, (allocations.get(recipient) ?? 0) + (amount as number));
        byDay.set(day, allocations);
      }
    }
    if (byDay.size === 0) continue;

    projects.push({
      id: entry.protocolSlug ?? entry.name.toLowerCase().replace(/\s+/g, '-'),
      name: entry.name.replace(/ (Foundation|Bridge)$/, ''),
      symbol: symbol.toUpperCase(),
      geckoId: entry.gecko_id ?? null,
      price,
      marketCap: positiveOrNull(entry.mcap),
      totalLocked: positiveOrNull(entry.totalLocked),
      maxSupply: positiveOrNull(entry.maxSupply),
      events: [...byDay.entries()]
        .sort(([a], [b]) => a - b)
        .map(([day, allocations]) => {
          const amount = [...allocations.values()].reduce((sum, value) => sum + value, 0);
          return {
            date: new Date(day).toISOString(),
            amount,
            valueUsd: price === null ? null : amount * price,
            percentOfCirculating: circulating === null ? null : (amount / circulating) * 100,
            allocations: [...allocations].map(([recipient, value]) => ({
              recipient,
              amount: value,
            })),
          };
        }),
    });
  }

  return projects;
}

let indexCache: { projects: UnlockProject[]; expiresAt: number } | null = null;
let indexInflight: Promise<UnlockProject[]> | null = null;
let indexRetryAt = 0;

/** Forget the downloaded index (tests) */
export function clearUnlockFeedCache(): void {
  indexCache = null;
  indexInflight = null;
  indexRetryAt = 0;
}

function refreshIndex(): Promise<UnlockProject[]> {
  indexInflight ??= (async () => {
    try {
      const response = await fetch(EMISSIONS_INDEX_URL, {
        headers: { Accept: 'application/json' },
        // Far above the 2 MB fetch cache limit; indexCache does the caching
        cache: 'no-store',
        signal: AbortSignal.timeout(INDEX_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body = (await response.json()) as { data?: EmissionsIndexEntry[] };
      const projects = parseEmissionsIndex(body.data ?? [], new Date());
      if (projects.length === 0) throw new Error('no upcoming unlocks in the index');
      indexCache = { projects, expiresAt: Date.now() + INDEX_TTL_MS };
      return projects;
    } catch (error) {
      indexRetryAt = Date.now() + INDEX_RETRY_MS;
      console.warn('DefiLlama emissions index unavailable:', logSafe(error));
      // The last good copy still holds real dates; past ones are dropped on read
      return indexCache?.projects ?? [];
    } finally {
      indexInflight = null;
    }
  })();
  return indexInflight;
}

async function getDefiLlamaProjects(): Promise<UnlockProject[]> {
  if (indexCache && indexCache.expiresAt > Date.now()) return indexCache.projects;
  if (!indexInflight && Date.now() < indexRetryAt) return indexCache?.projects ?? [];

  let timer: ReturnType<typeof setTimeout> | undefined;
  const giveUp = new Promise<UnlockProject[]>((resolve) => {
    timer = setTimeout(() => resolve(indexCache?.projects ?? []), INDEX_WAIT_MS);
  });
  try {
    return await Promise.race([refreshIndex(), giveUp]);
  } finally {
    clearTimeout(timer);
  }
}

// =============================================================================
// Calendar fallback
// =============================================================================

/**
 * Tokens whose monthly unlock falls on a fixed day of the month. Used only when
 * no live source answers. Amounts are left out because they change over the life
 * of a schedule. `until` is the last unlock of schedules that end soon. Optimism
 * is not listed: its unlocks are no longer monthly.
 */
const RECURRING_UNLOCKS: Array<{
  id: string;
  name: string;
  symbol: string;
  day: number;
  until?: string;
}> = [
  { id: 'arbitrum', name: 'Arbitrum', symbol: 'ARB', day: 16, until: '2027-03-16' },
  { id: 'aptos', name: 'Aptos', symbol: 'APT', day: 12 },
  { id: 'sui', name: 'Sui', symbol: 'SUI', day: 1 },
  { id: 'starknet', name: 'Starknet', symbol: 'STRK', day: 15 },
];

/** The next `months` occurrences of each recurring schedule, from today on. */
export function getScheduledUnlocks(now: Date = new Date(), months = 12): UnlockProject[] {
  const today = utcDay(now).getTime();

  return RECURRING_UNLOCKS.map(({ id, name, symbol, day, until }) => {
    const events: UnlockEvent[] = [];
    for (let offset = 0; events.length < months && offset <= months; offset++) {
      const year = now.getUTCFullYear();
      const month = now.getUTCMonth() + offset;
      const date = new Date(Date.UTC(year, month, day));
      if (date.getTime() < today) continue;
      if (until && date.getTime() > Date.parse(until)) break;
      events.push({
        date: date.toISOString(),
        amount: null,
        valueUsd: null,
        percentOfCirculating: null,
      });
    }
    return {
      id,
      name,
      symbol,
      geckoId: id,
      price: null,
      marketCap: null,
      totalLocked: null,
      maxSupply: null,
      events,
    };
  }).filter((project) => project.events.length > 0);
}

// =============================================================================
// Unified feed
// =============================================================================

function dropPastEvents(projects: UnlockProject[], now: Date): UnlockProject[] {
  const today = utcDay(now).getTime();
  return projects
    .map((p) => ({ ...p, events: p.events.filter((e) => Date.parse(e.date) >= today) }))
    .filter((p) => p.events.length > 0)
    .sort(
      (a, b) =>
        a.events[0].date.localeCompare(b.events[0].date) ||
        (b.events[0].valueUsd ?? 0) - (a.events[0].valueUsd ?? 0),
    );
}

/**
 * Upcoming unlocks per project, soonest first and largest first within a day,
 * from the best source available.
 * Every date is a real calendar day at midnight UTC.
 */
export async function getUnlockFeed(): Promise<UnlockFeed> {
  const now = new Date();

  const llama = dropPastEvents(await getDefiLlamaProjects(), now);
  if (llama.length > 0) return { source: 'defillama', projects: llama };

  if (API_KEY) {
    const upcoming = await getUpcomingUnlocks();
    const projects = upcoming
      .filter((u) => !Number.isNaN(Date.parse(u.nextUnlockDate)))
      .map((u) => ({
        id: u.id,
        name: u.name,
        symbol: u.symbol,
        geckoId: null,
        price: positiveOrNull(u.price),
        marketCap: null,
        totalLocked: positiveOrNull(u.totalLocked),
        maxSupply: positiveOrNull(u.maxSupply),
        events: [
          {
            date: utcDay(Date.parse(u.nextUnlockDate)).toISOString(),
            amount: positiveOrNull(u.nextUnlockAmount),
            valueUsd: positiveOrNull(u.nextUnlockValueUsd),
            percentOfCirculating: positiveOrNull(u.nextUnlockPercentCirculating),
          },
        ],
      }));
    const current = dropPastEvents(projects, now);
    if (current.length > 0) return { source: 'tokenunlocks', projects: current };
  }

  return { source: 'schedule_fallback', projects: dropPastEvents(getScheduledUnlocks(now), now) };
}
