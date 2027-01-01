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
import {
  type CoinCapAsset,
  type CoinCapMarket,
  getAsset,
  getAssetMarkets,
  normalizeAsset,
} from '@/lib/coincap';
import { withDeadline } from '@/lib/coingecko';
import { getTickers, normalizeTicker } from '@/lib/coinpaprika';
import type { CoinPaprikaTicker } from '@/lib/external-apis';
import { getKeylessCoinDetails, getKeylessCoinMarkets } from '@/lib/keyless-market';
import { intParam } from '@/lib/query-params';

export const runtime = 'edge';
export const revalidate = 60;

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
  /** Null when the providers that answered do not know the id */
  asset: Asset | null;
  /** CoinCap's own record, when it supplied the asset */
  raw?: CoinCapAsset;
  source: 'coincap' | 'coinpaprika' | 'coinlore' | 'defillama';
  /** Null when no provider could list them */
  markets?: Array<Partial<CoinCapMarket>> | null;
  marketsSource?: 'coincap' | 'coinlore';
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

async function fallbackAsset(id: string): Promise<Pick<Entry, 'asset' | 'source'>> {
  const wanted = id.toLowerCase();
  const tickers = await withDeadline(getTickers(), 6_000);
  const asset = tickers?.map(fromPaprika).find((a) => a.id === wanted);
  if (asset) return { asset, source: 'coinpaprika' };

  // Also knows CoinGecko ids, which differ for some coins
  const coin = await getKeylessCoinDetails(wanted);
  if (!coin) {
    // "Unknown" can only be trusted when the full ranking was searched
    if (!tickers) throw new Error('CoinPaprika is unavailable');
    return { asset: null, source: 'coinpaprika' };
  }
  return {
    asset: {
      id: coin.id,
      symbol: coin.symbol.toLowerCase(),
      name: coin.name,
      current_price: coin.priceUsd,
      market_cap: coin.marketCapUsd ?? null,
      market_cap_rank: coin.rank,
      total_volume: coin.volume24hUsd ?? null,
      price_change_percentage_24h: coin.change24h ?? null,
      circulating_supply: coin.circulatingSupply ?? null,
      max_supply: coin.maxSupply ?? null,
      total_supply: coin.totalSupply ?? null,
    },
    source: coin.source,
  };
}

async function loadMarkets(
  id: string,
  limit: number,
): Promise<Pick<Entry, 'markets' | 'marketsSource'>> {
  const primary = await withDeadline(getAssetMarkets(id, limit), 4_500);
  if (primary) return { markets: primary, marketsSource: 'coincap' };

  const pairs = await withDeadline(getKeylessCoinMarkets(id, limit), 6_000);
  if (!pairs) return { markets: null };
  return {
    markets: pairs.map((p) => ({
      exchangeId: p.exchange.toLowerCase(),
      baseId: id,
      baseSymbol: p.base,
      quoteSymbol: p.quote,
      volumeUsd24Hr: String(p.volumeUsd24h),
      priceUsd: String(p.priceUsd),
      ...(p.volumePercent !== undefined && { volumePercent: String(p.volumePercent) }),
    })),
    marketsSource: 'coinlore',
  };
}

async function loadEntry(id: string, marketsLimit: number | null): Promise<Entry> {
  let found: Pick<Entry, 'asset' | 'raw' | 'source'>;
  try {
    const raw = await Promise.race([
      getAsset(id),
      new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error('CoinCap timed out')), 4_500);
      }),
    ]);
    found = { asset: normalizeAsset(raw), raw, source: 'coincap' };
  } catch (error) {
    found = /CoinCap API error: 404/.test(String(error))
      ? { asset: null, source: 'coincap' }
      : await fallbackAsset(id);
  }
  const markets = found.asset && marketsLimit ? await loadMarkets(id, marketsLimit) : {};
  return { ...found, ...markets, fetchedAt: Date.now() };
}

/**
 * GET /api/coincap/assets/[id]
 * Returns asset details from CoinCap including price, supply, and market cap.
 * When CoinCap fails: CoinPaprika, then CoinLore or DefiLlama, then data up to
 * an hour old. `source` names the provider and `degraded: true` marks anything
 * but CoinCap; `raw` is only present for CoinCap.
 * Query params:
 *   - include_markets: 'true' to include trading pair markets (default false)
 *   - markets_limit: number of markets to return (default 10, max 50)
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const { id } = await params;

  if (!id || !/^[a-z0-9][a-z0-9._-]{0,99}$/i.test(id)) {
    return NextResponse.json(
      { error: 'A valid asset ID is required (e.g. bitcoin)' },
      { status: 400 },
    );
  }

  const searchParams = request.nextUrl.searchParams;
  const marketsLimit =
    searchParams.get('include_markets') === 'true'
      ? intParam(searchParams, 'markets_limit', { fallback: 10, min: 1, max: 50 })
      : null;

  try {
    const entry = await withCache(
      cache,
      `route:coincap:asset:${id}:${marketsLimit}`,
      CACHE_SECONDS,
      () => loadEntry(id, marketsLimit),
      { shouldCache: ({ asset }) => asset !== null },
    );
    if (!entry.asset) {
      return NextResponse.json({ error: 'Asset not found' }, { status: 404, headers: CORS });
    }

    const stale = Date.now() - entry.fetchedAt > CACHE_SECONDS * 1000;
    const degraded =
      stale ||
      entry.source !== 'coincap' ||
      (marketsLimit !== null && entry.marketsSource !== 'coincap');

    return NextResponse.json(
      {
        ...entry.asset,
        ...(entry.raw && { raw: entry.raw }),
        source: entry.source,
        ...(marketsLimit !== null && {
          markets: entry.markets,
          marketsSource: entry.marketsSource ?? null,
        }),
        ...(degraded && { degraded: true }),
        ...(stale && { stale: true }),
        timestamp: entry.fetchedAt,
      },
      {
        headers: {
          ...CORS,
          'Cache-Control': stale
            ? 'public, s-maxage=30'
            : 'public, s-maxage=60, stale-while-revalidate=120',
        },
      },
    );
  } catch (error) {
    console.error('coincap/assets route error:', error);
    return NextResponse.json(
      {
        error: 'Failed to fetch CoinCap asset',
        code: 'UPSTREAM_UNAVAILABLE',
        unavailable: true,
        upstream: 'coincap',
        retryAfter: 60,
      },
      { status: 503, headers: { ...CORS, 'Retry-After': '60', 'Cache-Control': 'no-store' } },
    );
  }
}
