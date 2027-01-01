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
import { getAssets, normalizeAsset } from '@/lib/coincap';
import { withDeadline } from '@/lib/coingecko';
import { getTickers, normalizeTicker } from '@/lib/coinpaprika';
import type { CoinPaprikaTicker } from '@/lib/external-apis';
import { getKeylessMarketCoins } from '@/lib/keyless-market';
import { intParam } from '@/lib/query-params';

export const runtime = 'edge';
export const revalidate = 300;

const CACHE_SECONDS = 60;
const CORS = { 'Access-Control-Allow-Origin': '*' };

/** An asset under CoinCap's normalised names; null where a fallback has no figure. */
interface Asset {
  id: string;
  symbol: string;
  name: string;
  current_price: number;
  market_cap: number | null;
  market_cap_rank: number | null;
  total_volume: number | null;
  price_change_percentage_24h: number | null;
  circulating_supply: number | null;
  max_supply: number | null;
  total_supply: number | null;
}

interface Entry {
  assets: Asset[];
  source: 'coincap' | 'coinpaprika' | 'coinlore';
  fetchedAt: number;
}

/** CoinPaprika's ids are CoinCap's with the ticker in front: `btc-bitcoin`. */
function fromPaprika(ticker: CoinPaprikaTicker): Asset {
  const t = normalizeTicker(ticker);
  return {
    id: t.id.startsWith(`${t.symbol}-`) ? t.id.slice(t.symbol.length + 1) : t.id,
    symbol: t.symbol,
    name: t.name,
    current_price: t.current_price,
    market_cap: t.market_cap,
    market_cap_rank: t.market_cap_rank,
    total_volume: t.total_volume,
    price_change_percentage_24h: t.price_change_percentage_24h,
    circulating_supply: t.circulating_supply || null,
    max_supply: t.max_supply || null,
    total_supply: t.total_supply || null,
  };
}

/** CoinLore's top 500, for when CoinPaprika is down too. */
async function coinloreAssets(): Promise<Asset[]> {
  const pages = await Promise.all(
    [1, 2].map((page) => getKeylessMarketCoins({ perPage: 250, page })),
  );
  return pages.flat().map((c) => ({
    id: c.id,
    symbol: c.symbol,
    name: c.name,
    current_price: c.current_price,
    market_cap: c.market_cap ?? null,
    market_cap_rank: c.market_cap_rank ?? null,
    total_volume: c.total_volume ?? null,
    price_change_percentage_24h: c.price_change_percentage_24h ?? null,
    circulating_supply: c.circulating_supply ?? null,
    max_supply: c.max_supply ?? null,
    total_supply: c.total_supply ?? null,
  }));
}

async function loadAssets(
  limit: number,
  offset: number,
  search: string | undefined,
): Promise<Entry> {
  const primary = await withDeadline(getAssets({ limit, search, offset }), 4_500);
  if (primary) {
    return { assets: primary.map(normalizeAsset), source: 'coincap', fetchedAt: Date.now() };
  }

  const tickers = await withDeadline(getTickers(), 6_000);
  const ranking = tickers?.length ? tickers.map(fromPaprika) : await coinloreAssets();
  const term = search?.trim().toLowerCase();
  const matches = term
    ? ranking.filter((a) => [a.id, a.symbol, a.name].some((v) => v.toLowerCase().includes(term)))
    : ranking;
  return {
    assets: matches.slice(offset, offset + limit),
    source: tickers?.length ? 'coinpaprika' : 'coinlore',
    fetchedAt: Date.now(),
  };
}

/**
 * GET /api/coincap
 * Returns top assets from CoinCap API (alternative data source to CoinGecko).
 * When CoinCap fails: CoinPaprika, then CoinLore, then data up to an hour old.
 * `source` names the provider and `degraded: true` marks anything but CoinCap.
 * Query params:
 *   - limit: number of assets to return (default 100, max 2000)
 *   - search: search query to filter assets
 *   - offset: pagination offset (default 0)
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const searchParams = request.nextUrl.searchParams;
  const limit = intParam(searchParams, 'limit', { fallback: 100, min: 1, max: 2000 });
  const search = searchParams.get('search') || undefined;
  const offset = intParam(searchParams, 'offset', { fallback: 0, min: 0, max: 10000 });

  try {
    const entry = await withCache(
      cache,
      `route:coincap:${JSON.stringify([limit, offset, search])}`,
      CACHE_SECONDS,
      () => loadAssets(limit, offset, search),
      { shouldCache: ({ assets }) => assets.length > 0 },
    );
    const stale = Date.now() - entry.fetchedAt > CACHE_SECONDS * 1000;
    const degraded = stale || entry.source !== 'coincap';

    return NextResponse.json(
      {
        data: entry.assets,
        count: entry.assets.length,
        source: entry.source,
        ...(degraded && { degraded: true }),
        ...(stale && { stale: true }),
        timestamp: entry.fetchedAt,
      },
      {
        headers: {
          ...CORS,
          'Cache-Control': stale
            ? 'public, s-maxage=30'
            : 'public, s-maxage=300, stale-while-revalidate=600',
        },
      },
    );
  } catch {
    return NextResponse.json(
      {
        error: 'CoinCap assets are unavailable, try again shortly',
        code: 'UPSTREAM_UNAVAILABLE',
        unavailable: true,
        upstream: 'coincap',
        retryAfter: 60,
      },
      { status: 503, headers: { ...CORS, 'Retry-After': '60', 'Cache-Control': 'no-store' } },
    );
  }
}
