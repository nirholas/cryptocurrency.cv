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
import { cache, withCache } from '@/lib/cache';
import { withDeadline } from '@/lib/coingecko';
import { COINGECKO_BASE } from '@/lib/constants';
import { getKeylessSimplePrice } from '@/lib/keyless-market';
import { resilientFetch } from '@/lib/resilient-fetch';

export const runtime = 'edge';
export const revalidate = 60;

const CACHE_SECONDS = 60;
const CORS = { 'Access-Control-Allow-Origin': '*' };

/** CoinGecko's `/simple/price` answer, which the fallback also produces */
type SimplePrices = Record<string, Record<string, number>>;

interface Entry {
  prices: SimplePrices;
  source: 'coingecko' | 'defillama';
  fetchedAt: number;
}

async function loadPrices(assets: string[], currency: string): Promise<Entry> {
  const query = new URLSearchParams({
    ids: assets.join(','),
    vs_currencies: currency,
    include_last_updated_at: 'true',
    include_24hr_change: 'true',
    include_24hr_vol: 'true',
    include_market_cap: 'true',
  });
  try {
    const { data } = await resilientFetch<SimplePrices>(`${COINGECKO_BASE}/simple/price?${query}`, {
      service: 'coingecko',
      timeoutMs: 4_500,
      retries: 0,
    });
    return { prices: data, source: 'coingecko', fetchedAt: Date.now() };
  } catch (error) {
    // The keyless sources quote US dollars only
    if (currency !== 'usd') throw error;
    const prices = await withDeadline(
      getKeylessSimplePrice(assets, {
        include24hChange: true,
        includeMarketCap: true,
        include24hVol: true,
        includeLastUpdatedAt: true,
      }),
      6_000,
    );
    if (!prices) throw error;
    return { prices, source: 'defillama', fetchedAt: Date.now() };
  }
}

/**
 * GET /api/oracle/prices
 * Returns oracle-verified price feeds for major crypto assets.
 * Aggregates data from CoinGecko (reliable price source) in a format
 * suitable for on-chain oracle consumption or verification.
 *
 * When CoinGecko fails, US dollar prices come from DefiLlama (`degraded: true`;
 * an asset it does not know is left out), then from data up to an hour old
 * (`stale: true`, with the original `timestamp`), then the answer is 503.
 * Query params:
 *   - assets: comma-separated coin IDs (default 'bitcoin,ethereum,binancecoin,solana,ripple')
 *   - currency: vs_currency (default 'usd')
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const searchParams = request.nextUrl.searchParams;
  const assetsParam =
    searchParams.get('assets') || 'bitcoin,ethereum,binancecoin,solana,ripple';
  const currency = (searchParams.get('currency') || 'usd').toLowerCase();
  const assets = assetsParam
    .split(',')
    .map((a) => a.trim().toLowerCase())
    .filter(Boolean)
    .slice(0, 50);

  if (assets.length === 0) {
    return NextResponse.json(
      { error: 'No assets specified', message: "Provide 'assets' as comma-separated coin IDs" },
      { status: 400 },
    );
  }

  try {
    const entry = await withCache(
      cache,
      `route:oracle:${currency}:${assets.join(',')}`,
      CACHE_SECONDS,
      () => loadPrices(assets, currency),
      { shouldCache: (e) => Object.keys(e.prices).length > 0 },
    );
    const stale = Date.now() - entry.fetchedAt > CACHE_SECONDS * 1000;
    const degraded = stale || entry.source !== 'coingecko';
    const timestamp = Math.floor(entry.fetchedAt / 1000);

    // Format into oracle-friendly structure
    const prices: Record<
      string,
      {
        price: number;
        change24h: number | null;
        volume24h: number | null;
        marketCap: number | null;
        lastUpdated: number;
        currency: string;
      }
    > = {};

    for (const [coinId, v] of Object.entries(entry.prices)) {
      // CoinGecko lists a coin it cannot quote in this currency without a price
      if (typeof v[currency] !== 'number') continue;
      prices[coinId] = {
        price: v[currency],
        change24h: v[`${currency}_24h_change`] ?? null,
        volume24h: v[`${currency}_24h_vol`] ?? null,
        marketCap: v[`${currency}_market_cap`] ?? null,
        lastUpdated: v.last_updated_at ?? timestamp,
        currency,
      };
    }

    return NextResponse.json(
      {
        oracle: 'free-crypto-news',
        version: '1.0',
        timestamp,
        currency,
        source: entry.source,
        ...(degraded && { degraded: true }),
        ...(stale && { stale: true }),
        prices,
        assetsRequested: assets.length,
        assetsReturned: Object.keys(prices).length,
      },
      {
        headers: {
          ...CORS,
          'Cache-Control': stale
            ? 'public, s-maxage=15'
            : 'public, s-maxage=60, stale-while-revalidate=120',
        },
      },
    );
  } catch {
    return NextResponse.json(
      {
        error: 'Oracle prices are unavailable, try again shortly',
        code: 'UPSTREAM_UNAVAILABLE',
        unavailable: true,
        upstream: 'coingecko',
        retryAfter: 60,
      },
      { status: 503, headers: { ...CORS, 'Retry-After': '60', 'Cache-Control': 'no-store' } },
    );
  }
}
