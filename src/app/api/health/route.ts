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
 * Health Check Endpoint
 *
 * Provides system health status including:
 * - News feed freshness
 * - Market data providers (CoinGecko and its fallbacks)
 * - Cache mode (Redis/KV or in-memory)
 *
 * The top-level status is `degraded` only when the news feeds are stale or
 * failing, or when no market provider answers. A single throttled provider or
 * a missing Redis shows up in `checks` without changing it.
 */

import { NextResponse } from 'next/server';
import { readFileSync } from 'fs';
import { join } from 'path';
import { getRedisClient, isRedisAvailable } from '@/lib/redis';
import {
  COINGECKO_BASE,
  COINLORE_BASE,
  COINPAPRIKA_BASE,
  DEFILLAMA_COINS_BASE,
} from '@/lib/constants';
import { instrumented } from '@/lib/telemetry-middleware';
import { getFeedFreshness } from '@/lib/crypto-news';
import { summarizeFeedHealth } from '@/lib/source-health';
import { BUILD_INFO } from '@/lib/build-info';

export const runtime = 'nodejs';
export const revalidate = 0; // Always fresh

// Read version from package.json at module load time
let APP_VERSION = '1.0.0';
try {
  const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf-8'));
  APP_VERSION = pkg.version || APP_VERSION;
} catch {
  // fallback to default
}

interface HealthCheck {
  status: 'healthy' | 'degraded' | 'unhealthy';
  message?: string;
  responseTime?: number;
}

interface HealthResponse {
  status: 'healthy' | 'degraded';
  timestamp: string;
  version: string;
  build: typeof BUILD_INFO;
  uptime: number;
  checks: Record<string, HealthCheck>;
}

type FeedState = 'fresh' | 'stale' | 'failing' | 'warming';

const MAX_ARTICLE_AGE_MINUTES = 180;

/**
 * Freshness of the news aggregate already in memory.
 *
 * `warming` means this instance holds no aggregate: it has just started, or
 * nobody has asked for news in the last hour. The next /api/news call fills
 * it, so it is not a fault and does not count towards the overall status.
 */
function checkFeeds(): HealthCheck & {
  state: FeedState;
  articleCount: number;
  newestPublishedAt: string | null;
  newestAgeMinutes: number | null;
} {
  const start = Date.now();
  const f = getFeedFreshness();
  const sources = summarizeFeedHealth();
  const base = {
    articleCount: f.articleCount,
    newestPublishedAt: f.newestPublishedAt,
    newestAgeMinutes: f.newestAgeMinutes,
    responseTime: Date.now() - start,
  };
  // Checked first: API tickers in the aggregate are stamped with the current
  // time, so it can look fresh while every news feed is down.
  if (sources.totalSources > 0 && sources.healthy === 0) {
    return {
      status: 'degraded',
      state: 'failing',
      message: `All ${sources.totalSources} news feeds failed their last fetch`,
      ...base,
    };
  }
  if (!f.cached) {
    return {
      status: 'healthy',
      state: 'warming',
      message: 'No news aggregate cached yet on this instance',
      ...base,
    };
  }
  if (f.newestAgeMinutes === null || f.newestAgeMinutes > MAX_ARTICLE_AGE_MINUTES) {
    return {
      status: 'degraded',
      state: 'stale',
      message: 'Newest cached article is older than 3 hours',
      ...base,
    };
  }
  return { status: 'healthy', state: 'fresh', ...base };
}

interface CacheCheck extends HealthCheck {
  /** What is serving the shared cache right now. */
  cacheMode: 'redis' | 'memory';
  /** Whether this deployment is meant to have Redis or KV at all. */
  redisConfigured: boolean;
}

const CACHE_PROBE_TIMEOUT_MS = 2_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Report the cache in use: Redis (REDIS_URL), a KV/Upstash REST store, or
 * process memory. Memory is a supported mode, so running without Redis is
 * healthy. Redis being configured but unreachable is reported as degraded
 * here, but requests still work from memory.
 */
async function checkCache(): Promise<CacheCheck> {
  const start = Date.now();
  const kvUrl = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
  const kvToken = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;

  if (!process.env.REDIS_URL && !kvUrl) {
    return {
      status: 'healthy',
      message: 'In-memory cache (no Redis or KV configured)',
      cacheMode: 'memory',
      redisConfigured: false,
      responseTime: Date.now() - start,
    };
  }

  const name = process.env.REDIS_URL ? 'Redis' : 'KV';
  try {
    if (process.env.REDIS_URL) {
      // PING, not redisSet/redisGet: those fall back to memory when Redis is
      // down, so a round trip through them always succeeds.
      if (!isRedisAvailable()) throw new Error('not connected');
      await withTimeout(getRedisClient().ping(), CACHE_PROBE_TIMEOUT_MS);
    } else {
      if (!kvUrl || !kvToken) throw new Error('REST token is not set');
      const { createClient } = await import('@vercel/kv');
      const kv = createClient({ url: kvUrl, token: kvToken });
      await withTimeout(kv.ping(), CACHE_PROBE_TIMEOUT_MS);
    }
    return {
      status: 'healthy',
      message: `${name} connected`,
      cacheMode: 'redis',
      redisConfigured: true,
      responseTime: Date.now() - start,
    };
  } catch (error) {
    console.error(`health: ${name} check failed:`, error);
    return {
      status: 'degraded',
      message: `${name} is configured but unavailable; using the in-memory cache`,
      cacheMode: 'memory',
      redisConfigured: true,
      responseTime: Date.now() - start,
    };
  }
}

interface ProviderResult {
  reachable: boolean;
  httpStatus: number | null;
  responseTime: number;
}

interface MarketCheck extends HealthCheck {
  providers: Record<string, ProviderResult>;
  checkedAt: string;
}

const PROVIDER_PROBE_TTL_MS = 60_000;
/** Two rounds of this stay inside the 5 s the status page waits for us. */
const PROVIDER_PROBE_TIMEOUT_MS = 2_000;

const MARKET_PROVIDERS: Record<string, string> = {
  coingecko: `${COINGECKO_BASE}/ping`,
  defillama: `${DEFILLAMA_COINS_BASE}/prices/current/coingecko:bitcoin`,
  coinlore: `${COINLORE_BASE}/global/`,
};

/**
 * Asked only when every provider above is down. Its free quota is 60 requests
 * an hour, which a probe every minute would take entirely from the market
 * routes that fall back to it.
 */
const LAST_RESORT_PROVIDERS: Record<string, string> = {
  coinpaprika: `${COINPAPRIKA_BASE}/global`,
};

async function probeProviders(
  targets: Record<string, string>,
): Promise<Record<string, ProviderResult>> {
  const results = await Promise.all(
    Object.entries(targets).map(async ([name, url]): Promise<[string, ProviderResult]> => {
      const start = Date.now();
      try {
        const response = await fetch(url, {
          method: 'GET',
          cache: 'no-store',
          signal: AbortSignal.timeout(PROVIDER_PROBE_TIMEOUT_MS),
        });
        return [
          name,
          {
            reachable: response.ok,
            httpStatus: response.status,
            responseTime: Date.now() - start,
          },
        ];
      } catch {
        return [name, { reachable: false, httpStatus: null, responseTime: Date.now() - start }];
      }
    }),
  );
  return Object.fromEntries(results);
}

async function probeMarketData(): Promise<MarketCheck> {
  const start = Date.now();
  const anyReachable = (r: Record<string, ProviderResult>) =>
    Object.values(r).some((p) => p.reachable);

  let providers = await probeProviders(MARKET_PROVIDERS);
  if (!anyReachable(providers)) {
    providers = { ...providers, ...(await probeProviders(LAST_RESORT_PROVIDERS)) };
  }

  const names = Object.keys(providers);
  const up = names.filter((n) => providers[n].reachable);
  const down = names.filter((n) => !providers[n].reachable);

  let message: string | undefined;
  if (up.length === 0) message = 'No market data provider is reachable';
  else if (down.length > 0) message = `${down.join(', ')} unavailable; ${up.join(', ')} reachable`;

  return {
    status: up.length > 0 ? 'healthy' : 'degraded',
    message,
    responseTime: Date.now() - start,
    providers,
    checkedAt: new Date().toISOString(),
  };
}

let marketProbe: { startedAt: number; result: Promise<MarketCheck> } | null = null;

/**
 * Market provider status, probed at most once a minute. The promise itself is
 * cached so that concurrent health checks share one round of probes.
 */
function checkExternalAPIs(): Promise<MarketCheck> {
  const now = Date.now();
  if (!marketProbe || now - marketProbe.startedAt >= PROVIDER_PROBE_TTL_MS) {
    marketProbe = { startedAt: now, result: probeMarketData() };
  }
  return marketProbe.result;
}

/**
 * GET /api/health
 */
export const GET = instrumented(
  async function GET() {
    const startTime = Date.now();

    const [cache, externalAPIs] = await Promise.all([checkCache(), checkExternalAPIs()]);
    const feeds = checkFeeds();

    const checks: Record<string, HealthCheck> = {
      api: {
        status: 'healthy' as const,
        responseTime: Date.now() - startTime,
      },
      cache,
      externalAPIs,
      feeds,
    };

    // Check x402 only if configured
    if (process.env.X402_FACILITATOR_URL || process.env.X402_PAYMENT_ADDRESS) {
      const url = process.env.X402_FACILITATOR_URL || 'https://x402.org/facilitator';
      const start = Date.now();
      try {
        const response = await fetch(`${url}/health`, {
          method: 'GET',
          signal: AbortSignal.timeout(5000),
        });
        checks.x402Facilitator = {
          status: response.ok ? 'healthy' : 'degraded',
          message: response.ok ? undefined : `Facilitator returned ${response.status}`,
          responseTime: Date.now() - start,
        };
      } catch (error) {
        console.error('health: x402 facilitator check failed:', error);
        checks.x402Facilitator = {
          status: 'unhealthy',
          message: 'Facilitator unreachable',
          responseTime: Date.now() - start,
        };
      }
    }

    // Only the two things callers depend on decide the overall status. The
    // cache and x402 checks are informational.
    const overallStatus =
      feeds.status === 'healthy' && externalAPIs.status === 'healthy' ? 'healthy' : 'degraded';

    const response: HealthResponse = {
      status: overallStatus,
      timestamp: new Date().toISOString(),
      version: APP_VERSION,
      build: BUILD_INFO,
      uptime: Math.floor(process.uptime()),
      checks,
    };

    return NextResponse.json(response, {
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
    });
  },
  { name: 'health' },
);
