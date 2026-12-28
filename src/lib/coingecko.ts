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
 * Centralized CoinGecko API fetch wrapper with rate limiting,
 * in-process caching, and a keyless DefiLlama/CoinLore fallback.
 * 
 * Prevents 429 errors during SSR builds by serializing requests
 * and respecting CoinGecko's free-tier rate limits (~10-30 calls/min).
 * 
 * Features:
 * - In-process stale-while-revalidate cache (shared by SSR + API routes);
 *   last-known-good data is kept for 30 minutes and marked `_stale: true`
 *   when every live provider has failed
 * - Circuit breaker: a 429, a 5xx or a timeout sends every caller straight to
 *   the fallbacks for at least 60 s
 * - Every request is capped at 3.5 s, queueing and fallback included
 * - Keyless fallback (DefiLlama prices, CoinLore market lists) for
 *   /simple/price and /coins/markets when CoinGecko is rate-limited
 * - Build-time short-circuit (returns null immediately during CI/build)
 * 
 * All CoinGecko fetch calls from page-level server components should
 * use `fetchCoinGecko()` instead of raw `fetch()`.
 */

import { resilientFetchResponse } from '@/lib/resilient-fetch';
import { backOffCoinGecko, coinGeckoBackoffRemaining } from '@/lib/coingecko-backoff';
import {
  getKeylessMarketCoins,
  getKeylessSimplePrice,
  type KeylessMarketCoin,
} from '@/lib/keyless-market';
import { logSafe } from '@/lib/log-safe';

// ---------------------------------------------------------------------------
// Build-time detection
// ---------------------------------------------------------------------------
const IS_BUILD =
  process.env.NEXT_PHASE === 'phase-production-build' ||
  process.env.npm_lifecycle_event === 'build' ||
  (process.env.CI === 'true' && process.env.VERCEL_ENV === undefined);

// ---------------------------------------------------------------------------
// Circuit breaker
// ---------------------------------------------------------------------------

/** Hard cap on any CoinGecko request, response body included. */
export const COINGECKO_TIMEOUT_MS = 3_500;

/** How long last-known-good data may be served once it has expired. */
export const STALE_TTL_MS = 30 * 60_000;

/**
 * Stop calling CoinGecko for at least 60 s. A longer Retry-After is honoured
 * (up to 2 minutes); a shorter one is not, because CoinGecko sends values of a
 * few seconds and then throttles again. The deadline lives in
 * `coingecko-backoff`, so every module sees it. Returns the wait in ms.
 */
export function openCoinGeckoBreaker(retryAfter?: string | null): number {
  if (retryAfter) backOffCoinGecko(retryAfter);
  backOffCoinGecko(null);
  return coinGeckoBackoffRemaining();
}

/** True while CoinGecko must be skipped in favour of the fallbacks. */
export function isCoinGeckoBreakerOpen(): boolean {
  return coinGeckoBackoffRemaining() > 0;
}

// ---------------------------------------------------------------------------
// Provider chains
// ---------------------------------------------------------------------------

/** Resolve to null when `work` rejects or takes longer than `ms`. */
export function withDeadline<T>(work: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

export interface ChainOptions {
  /** Start the next provider if the current one has not answered by then */
  hedgeMs?: number;
  /** Give up on the whole chain after this long */
  deadlineMs?: number;
}

/**
 * Ask providers in order and return the first non-null answer.
 *
 * The next provider starts as soon as the previous one fails, or after
 * `hedgeMs` when it is merely slow, so one hanging upstream cannot use up the
 * whole budget. Resolves to null when every provider failed or `deadlineMs`
 * passed. `index` says which provider answered.
 */
export function firstAvailable<T>(
  providers: Array<() => Promise<T | null>>,
  { hedgeMs = 1_200, deadlineMs = COINGECKO_TIMEOUT_MS }: ChainOptions = {},
): Promise<{ value: T; index: number } | null> {
  return new Promise((resolve) => {
    let next = 0;
    let pending = 0;
    let settled = false;
    let hedge: ReturnType<typeof setTimeout> | undefined;
    const deadline = setTimeout(() => finish(null), deadlineMs);

    function finish(result: { value: T; index: number } | null): void {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      clearTimeout(hedge);
      resolve(result);
    }

    function startNext(): void {
      clearTimeout(hedge);
      if (settled) return;
      if (next >= providers.length) {
        if (pending === 0) finish(null);
        return;
      }
      const index = next++;
      pending++;
      if (next < providers.length) hedge = setTimeout(startNext, hedgeMs);
      providers[index]()
        .catch((err: unknown) => {
          console.warn(`[market] Provider ${index} failed:`, (err as Error).message);
          return null;
        })
        .then((value) => {
          pending--;
          if (value !== null) finish({ value, index });
          else startNext();
        });
    }

    startNext();
  });
}

// ---------------------------------------------------------------------------
// Stale markers
// ---------------------------------------------------------------------------

const staleValues = new WeakSet<object>();

/**
 * Copy `data` and mark the copy as stale. Objects also get `_stale: true` so
 * the flag survives JSON; arrays cannot carry it, so callers check `isStale`.
 */
export function markStale<T>(data: T): T {
  if (typeof data !== 'object' || data === null) return data;
  const copy = (Array.isArray(data) ? [...data] : { ...data, _stale: true }) as T & object;
  staleValues.add(copy);
  return copy;
}

/** True when `markStale` produced this value. */
export function isStale(data: unknown): boolean {
  return typeof data === 'object' && data !== null && staleValues.has(data);
}

// ---------------------------------------------------------------------------
// In-process cache (stale-while-revalidate)
// ---------------------------------------------------------------------------
interface CacheEntry<T> {
  data: T;
  timestamp: number;
  /** Data is fresh until timestamp + freshMs */
  freshMs: number;
  /** Set when a refresh failed: serve marked-stale data until then, then retry */
  retryAt?: number;
}

const dataCache = new Map<string, CacheEntry<unknown>>();
const MAX_CACHE_ENTRIES = 200;

/** Wait this long after a failed refresh before trying the providers again. */
const REFRESH_RETRY_MS = 15_000;

function getEntry<T>(key: string): CacheEntry<T> | null {
  const entry = dataCache.get(key) as CacheEntry<T> | undefined;
  if (!entry) return null;
  if (Date.now() - entry.timestamp > entry.freshMs + STALE_TTL_MS) {
    dataCache.delete(key);
    return null;
  }
  return entry;
}

function setCache<T>(key: string, data: T, freshSec: number): void {
  // Evict the oldest entry if the cache is full
  if (dataCache.size >= MAX_CACHE_ENTRIES && !dataCache.has(key)) {
    const oldest = dataCache.keys().next().value;
    if (oldest) dataCache.delete(oldest);
  }
  dataCache.set(key, { data, timestamp: Date.now(), freshMs: freshSec * 1000 });
}

// ---------------------------------------------------------------------------
// Rate-limit state (module-scoped singleton, per-process)
// ---------------------------------------------------------------------------

/** Timestamps (ms) of recent requests inside the current window */
let recentRequests: number[] = [];

/** Sliding window size in ms */
const WINDOW_MS = 60_000;

/**
 * Max requests per window.  CoinGecko free tier allows ~10-30/min.
 * During SSR builds many pages render in parallel so keep this conservative.
 */
const MAX_REQUESTS = 10;

/** Minimum delay between consecutive requests (ms) */
const MIN_DELAY_MS = 250;

/** Last request timestamp */
let lastRequestTime = 0;

/** Sleep helper */
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// Serialization queue – ensures only one in-flight CG request at a time
let queue: Promise<void> = Promise.resolve();

function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  // Chain onto the queue so requests are serialized
  const p = queue.then(fn, fn);
  // Update queue tail (swallow errors so the chain never breaks)
  queue = p.then(() => {}, () => {});
  return p;
}

// ---------------------------------------------------------------------------
// Keyless fallback for /simple/price and /coins/markets
// ---------------------------------------------------------------------------

function flag(params: URLSearchParams, name: string): boolean {
  return params.get(name) === 'true';
}

function idList(params: URLSearchParams): string[] {
  return (params.get('ids') ?? '')
    .split(',')
    .map((id) => id.trim().toLowerCase())
    .filter(Boolean);
}

function toSimplePrice(
  coins: KeylessMarketCoin[],
  options: { include24hChange: boolean; includeMarketCap: boolean; include24hVol: boolean },
): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  for (const coin of coins) {
    if (!(coin.current_price > 0)) continue;
    const entry: Record<string, number> = { usd: coin.current_price };
    if (options.include24hChange && coin.price_change_percentage_24h !== undefined) {
      entry.usd_24h_change = coin.price_change_percentage_24h;
    }
    if (options.includeMarketCap && coin.market_cap !== undefined) {
      entry.usd_market_cap = coin.market_cap;
    }
    if (options.include24hVol && coin.total_volume !== undefined) {
      entry.usd_24h_vol = coin.total_volume;
    }
    out[coin.id] = entry;
  }
  return out;
}

/**
 * Answer a failed CoinGecko request from the keyless sources (DefiLlama and
 * CoinLore, see `keyless-market.ts`) in CoinGecko's own response shape.
 *
 * Covers `/simple/price` and `/coins/markets` in USD. Any other endpoint or
 * quote currency returns null, as does a total upstream failure, so the
 * caller's own degradation path runs instead of serving wrong data. An empty
 * `/simple/price` object means the sources answered and know none of the ids,
 * which is also how CoinGecko reports unknown ids.
 */
async function tryKeylessFallback<T>(url: string): Promise<T | null> {
  try {
    const parsed = new URL(url);
    const params = parsed.searchParams;

    if (parsed.pathname.endsWith('/simple/price')) {
      const currencies = (params.get('vs_currencies') ?? '').toLowerCase().split(',');
      if (!currencies.includes('usd')) return null;
      const ids = idList(params);
      if (ids.length === 0) return null;
      const options = {
        include24hChange: flag(params, 'include_24hr_change'),
        includeMarketCap: flag(params, 'include_market_cap'),
        include24hVol: flag(params, 'include_24hr_vol'),
        includeLastUpdatedAt: flag(params, 'include_last_updated_at'),
      };
      const data =
        (await getKeylessSimplePrice(ids, options)) ??
        // DefiLlama may be the part that is down; CoinLore alone still prices ranked coins
        toSimplePrice(await getKeylessMarketCoins({ ids }), options);
      console.info(`[CoinGecko] Served ${Object.keys(data).length} prices from keyless fallback`);
      return data as unknown as T;
    }

    if (parsed.pathname.endsWith('/coins/markets')) {
      if ((params.get('vs_currency') ?? 'usd').toLowerCase() !== 'usd') return null;
      const ids = idList(params);
      const coins = await getKeylessMarketCoins({
        ids: ids.length > 0 ? ids : undefined,
        perPage: parseInt(params.get('per_page') ?? '100', 10) || 100,
        page: parseInt(params.get('page') ?? '1', 10) || 1,
      });
      if (coins.length === 0) return null;
      console.info(`[CoinGecko] Served ${coins.length} coins from keyless fallback`);
      return coins as unknown as T;
    }

    return null;
  } catch (err) {
    console.warn('[CoinGecko] Keyless fallback failed:', (err as Error).message);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export interface CoinGeckoFetchOptions {
  /** Next.js revalidate seconds (default 120) */
  revalidate?: number;
  /** CoinGecko timeout in ms (default and maximum 3 500) */
  timeout?: number;
  /** In-process cache TTL in seconds (default = revalidate value) */
  cacheTtl?: number;
  /** Skip in-process cache (e.g. for one-off requests) */
  skipCache?: boolean;
  /** Stop waiting when this aborts; cached data is still served if there is any */
  signal?: AbortSignal;
}

/** Live requests by URL, so concurrent callers share one upstream call */
const inFlight = new Map<string, Promise<unknown>>();

/**
 * Rate-limited fetch for CoinGecko endpoints.
 *
 * - In-process stale-while-revalidate cache (shared across SSR + API)
 * - Serializes requests so only one is in flight at a time
 * - Enforces a sliding-window rate limit
 * - Skips CoinGecko while the circuit breaker is open
 * - Falls back to DefiLlama/CoinLore for /simple/price and /coins/markets
 * - Serves last-known-good data marked `_stale: true` when all of that fails
 * - Returns `null` within 3.5 s otherwise, so pages can render without data
 */
export async function fetchCoinGecko<T = unknown>(
  url: string,
  options: CoinGeckoFetchOptions = {},
): Promise<T | null> {
  const { revalidate = 120, skipCache = false, signal } = options;
  const timeout = Math.min(options.timeout ?? COINGECKO_TIMEOUT_MS, COINGECKO_TIMEOUT_MS);
  const cacheTtl = options.cacheTtl ?? revalidate;

  // Short-circuit during build to avoid rate-limiting
  if (IS_BUILD) return null;

  const entry = skipCache ? null : getEntry<T>(url);
  if (entry) {
    const age = Date.now() - entry.timestamp;
    if (age <= entry.freshMs) return entry.data;
    if (entry.retryAt === undefined) {
      // Revalidate in the background; `retryAt` is set if that fails
      void loadLive<T>(url, revalidate, timeout, cacheTtl, false);
      return entry.data;
    }
    if (Date.now() < entry.retryAt) return markStale(entry.data);
  }

  const data = await untilAborted(loadLive<T>(url, revalidate, timeout, cacheTtl, skipCache), signal);
  if (data !== null) return data;
  if (!entry) return null;
  console.warn(`[CoinGecko] Serving stale cache for ${logSafe(url)}`);
  return markStale(entry.data);
}

/** Resolve to null as soon as `signal` aborts */
function untilAborted<T>(work: Promise<T | null>, signal?: AbortSignal): Promise<T | null> {
  if (!signal) return work;
  if (signal.aborted) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const onAbort = () => resolve(null);
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

/** Ask CoinGecko, then the keyless sources, and cache whichever answers. */
function loadLive<T>(
  url: string,
  revalidate: number,
  timeout: number,
  cacheTtl: number,
  skipCache: boolean,
): Promise<T | null> {
  const running = inFlight.get(url) as Promise<T | null> | undefined;
  if (running) return running;

  const load = firstAvailable<T>([
    () => fetchFromCoinGecko<T>(url, revalidate, timeout),
    () => tryKeylessFallback<T>(url),
  ])
    .then((result) => {
      if (result === null) {
        const entry = dataCache.get(url);
        if (entry) entry.retryAt = Date.now() + REFRESH_RETRY_MS;
        return null;
      }
      // Fallback data gets a shorter TTL so CoinGecko takes over again soon
      if (!skipCache) {
        setCache(url, result.value, result.index === 0 ? cacheTtl : Math.min(cacheTtl, 60));
      }
      return result.value;
    })
    .finally(() => inFlight.delete(url));
  inFlight.set(url, load);
  return load;
}

// ---------------------------------------------------------------------------
// Internal: raw CoinGecko fetch (no cache, no fallback)
// ---------------------------------------------------------------------------
async function fetchFromCoinGecko<T>(
  url: string,
  revalidate: number,
  timeout: number,
): Promise<T | null> {
  // Checked before queueing too, so an open breaker answers without waiting
  if (isCoinGeckoBreakerOpen()) return null;
  const giveUpAt = Date.now() + timeout;

  return enqueue(async () => {
    if (isCoinGeckoBreakerOpen()) return null;

    recentRequests = recentRequests.filter((t) => t > Date.now() - WINDOW_MS);
    if (recentRequests.length >= MAX_REQUESTS) {
      console.warn('[CoinGecko] Local rate limit reached, skipping');
      return null;
    }

    const gap = lastRequestTime + MIN_DELAY_MS - Date.now();
    if (gap > 0) await sleep(gap);

    const remaining = giveUpAt - Date.now();
    if (remaining < 500) return null;

    lastRequestTime = Date.now();
    recentRequests.push(lastRequestTime);
    return withDeadline(requestCoinGecko<T>(url, revalidate, remaining), remaining);
  });
}

async function requestCoinGecko<T>(
  url: string,
  revalidate: number,
  timeout: number,
): Promise<T | null> {
  try {
    // Include CoinGecko demo key if available
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'User-Agent': 'FreeCryptoNews/2.0',
    };
    if (process.env.COINGECKO_API_KEY) {
      headers['x-cg-demo-api-key'] = process.env.COINGECKO_API_KEY;
    }

    // retries: 0 because a failure opens the breaker and the fallbacks answer
    const res = await resilientFetchResponse(url, {
      service: 'coingecko',
      timeoutMs: timeout,
      retries: 0,
      headers,
      next: { revalidate },
    });

    if (res.status === 429 || res.status >= 500) {
      const waitMs = openCoinGeckoBreaker(res.headers.get('retry-after'));
      console.warn(`[CoinGecko] ${res.status} received, skipping it for ${waitMs / 1000}s`);
      return null;
    }

    if (!res.ok) {
      console.warn(`[CoinGecko] ${res.status} from ${logSafe(url)}`);
      return null;
    }

    return (await res.json()) as T;
  } catch (err) {
    if ((err as Error).name === 'AbortError') {
      // A request that queued for most of its budget says nothing about CoinGecko
      if (timeout > COINGECKO_TIMEOUT_MS / 2) openCoinGeckoBreaker();
      console.warn(`[CoinGecko] Timeout after ${timeout}ms for ${logSafe(url)}`);
    } else {
      console.warn(`[CoinGecko] Fetch error:`, (err as Error).message);
    }
    return null;
  }
}
