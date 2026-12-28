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
 * Simple price lookup API route
 * GET /api/prices?coins=bitcoin,ethereum,solana
 * GET /api/prices — the large caps in DEFAULT_COINS
 * Returns { bitcoin: { usd: 50000, usd_24h_change: 1.5, usd_market_cap: 1.0e12,
 *            usd_24h_vol: 3.1e10 }, ... }
 *
 * Market cap and 24h volume ride along on the same upstream call at no extra
 * cost. Leaving them out is what made the homepage market tiles read $0: the
 * snapshot widget asked for fields this route never sent and summed undefined.
 *
 * Ids no provider knows are named in `X-Unknown-Coins`. When none of the ids is
 * known the body is { prices: {}, unknownCoins: [...], fetchedAt }. An id that is
 * not shaped like a coin id is a 400.
 *
 * Fallback chain (answers within 3.5 s, never with a 5xx):
 *   1. Short-lived in-memory cache (60 s)
 *   2. CoinGecko via fetchCoinGecko (which falls back to DefiLlama and CoinLore)
 *   3. Stale cache (last-known-good, up to 1 hour old, `_stale: true`)
 *   4. Emergency payload without prices, marked `_fallback: true`
 */

import { type NextRequest, NextResponse } from 'next/server';
import { fetchCoinGecko, withDeadline } from '@/lib/coingecko';
import { COINGECKO_BASE, PREMIUM_URL } from '@/lib/constants';
import { staleCache, cache, generateCacheKey } from '@/lib/cache';
import { getPricesFallback } from '@/lib/fallback';
import { getPipelinePrices } from '@/lib/data-pipeline';
import { instrumented } from '@/lib/telemetry-middleware';
import { ApiError } from '@/lib/api-error';

export const revalidate = 120;

/** Served when `coins` is omitted, as the developer docs promise. */
const DEFAULT_COINS = [
  'bitcoin', 'ethereum', 'tether', 'ripple', 'binancecoin', 'solana', 'usd-coin',
  'dogecoin', 'tron', 'cardano', 'hyperliquid', 'chainlink', 'stellar', 'sui',
  'bitcoin-cash', 'avalanche-2', 'litecoin', 'shiba-inu', 'the-open-network', 'polkadot',
].join(',');

const COIN_ID_PATTERN = /^[a-z0-9-]{1,64}$/;

/** Total time spent waiting for providers, whatever they do */
const UPSTREAM_BUDGET_MS = 3_500;

type PriceMap = Record<string, unknown>;

/** Build the response for a price map, reporting requested ids it lacks */
function priceResponse(
  data: PriceMap,
  coinIds: string[],
  isFreeTier: boolean,
  headers: Record<string, string>,
): NextResponse {
  const unknownCoins = coinIds.filter((id) => !Object.hasOwn(data, id));
  const body =
    unknownCoins.length === coinIds.length
      ? { prices: {}, unknownCoins, fetchedAt: new Date().toISOString() }
      : data;
  return NextResponse.json(
    isFreeTier ? { ...body, free_tier: true, upgrade: PREMIUM_URL } : body,
    {
      headers:
        unknownCoins.length > 0
          ? { ...headers, 'X-Unknown-Coins': unknownCoins.join(',') }
          : headers,
    },
  );
}

export const GET = instrumented(
  async function GET(request: NextRequest) {
    const isFreeTier = request.headers.get('x-free-tier') === '1';
    const coins = request.nextUrl.searchParams.get('coins') || DEFAULT_COINS;

    const requestedIds = [
      ...new Set(
        coins
          .split(',')
          .map((c) => c.trim().toLowerCase())
          .filter(Boolean),
      ),
    ];
    if (!requestedIds.every((id) => COIN_ID_PATTERN.test(id))) {
      return ApiError.badRequest(
        'Invalid coin id. Ids are 1 to 64 letters, digits or hyphens, for example "bitcoin".',
      );
    }
    const coinIds = requestedIds.slice(0, isFreeTier ? 3 : 20); // Free tier capped at 3 coins
    const signal = AbortSignal.timeout(UPSTREAM_BUDGET_MS);

    if (coinIds.length === 0) {
      return NextResponse.json({});
    }

    const cacheKey = generateCacheKey('prices', { coins: coinIds.join(',') });

    // 0. Pipeline cache (Redis / memory — populated by background data pipeline)
    try {
      const pipelineData = await withDeadline(getPipelinePrices(), 500);
      if (pipelineData) {
        // Extract only the requested coins from the bulk pipeline cache
        const filtered = Object.fromEntries(
          coinIds.filter((id) => pipelineData[id]).map((id) => [id, pipelineData[id]]),
        );
        if (Object.keys(filtered).length === coinIds.length) {
          return priceResponse(filtered, coinIds, isFreeTier, {
            'Cache-Control': 'public, s-maxage=120, stale-while-revalidate=300',
            'X-Cache': 'PIPELINE',
          });
        }
      }
    } catch (err) {
      console.warn('[prices] Pipeline miss, falling back to CoinGecko', err);
    }

    // 1. Short-lived in-memory cache
    const cached = cache.get<PriceMap>(cacheKey);
    if (cached) {
      return priceResponse(cached, coinIds, isFreeTier, {
        'Cache-Control': 'public, s-maxage=120, stale-while-revalidate=300',
        'X-Cache': 'HIT',
      });
    }

    // 2. Fetch from CoinGecko (with its built-in DefiLlama/CoinLore fallbacks)
    const data = await fetchCoinGecko<PriceMap>(
      `${COINGECKO_BASE}/simple/price?ids=${coinIds.join(',')}&vs_currencies=usd&include_24hr_change=true&include_market_cap=true&include_24hr_vol=true`,
      { revalidate: 120, signal },
    );

    if (data) {
      if (data._stale) {
        return priceResponse(data, coinIds, isFreeTier, {
          'Cache-Control': 'public, s-maxage=15',
          'X-Stale': '1',
        });
      }
      // Persist into short-lived and stale caches
      cache.set(cacheKey, data, 60);
      if (Object.keys(data).length > 0) staleCache.set(cacheKey, data, 3600);

      return priceResponse(data, coinIds, isFreeTier, {
        'Cache-Control': 'public, s-maxage=120, stale-while-revalidate=300',
      });
    }

    // 3. All upstreams failed — serve stale data if available
    const stale = staleCache.get<PriceMap>(cacheKey);
    if (stale) {
      return priceResponse({ ...stale, _stale: true }, coinIds, isFreeTier, {
        'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=120',
        'X-Stale': '1',
      });
    }

    // 4. Emergency payload: nobody answered, so nothing is said about the ids
    const fallback = getPricesFallback();
    const fallbackData = fallback.data;
    return NextResponse.json(
      isFreeTier ? { ...fallbackData, free_tier: true, upgrade: PREMIUM_URL } : fallbackData,
      {
        headers: {
          'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=120',
          'X-Stale': '1',
          'X-Fallback-Level': fallback.level,
        },
      },
    );
  },
  { name: 'prices' },
);
