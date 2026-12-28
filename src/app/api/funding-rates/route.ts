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
import { getPipelineFundingRates } from '@/lib/data-pipeline';
import { registry } from '@/lib/providers/registry';
import type { FundingRate } from '@/lib/providers/adapters/funding-rate';
import { getFundingRates } from '@/lib/funding-rates';
import { normalizeBaseSymbol } from '@/lib/orderbook-aggregator';
import { intParam } from '@/lib/query-params';
import { ApiError } from '@/lib/api-error';
import { BINANCE_FUTURES_BASE } from '@/lib/constants';

/** Rates from every venue that answers, as decimals (0.0001 = 0.01%), largest open interest first. */
async function fetchVenueRates() {
  const rates = await getFundingRates();
  return rates.map(r => ({
    symbol: r.symbol,
    baseAsset: r.baseAsset,
    exchange: r.exchange,
    fundingRate: r.fundingRate / 100,
    annualizedRate: r.fundingRateAnnualized / 100,
    fundingIntervalHours: r.fundingInterval,
    nextFundingTime: r.nextFundingTime ? new Date(r.nextFundingTime).toISOString() : '',
    markPrice: r.markPrice,
    indexPrice: r.indexPrice,
    openInterestUsd: r.openInterest,
    timestamp: new Date(r.lastUpdated).toISOString(),
  }));
}

/**
 * Funding Rates API Proxy
 *
 * Serves live rates merged from every venue (Binance, Bybit, OKX, Bitget,
 * Hyperliquid, dYdX). If none answers it falls back to pipeline-cached rates,
 * then the provider framework, then Binance's premiumIndex endpoint.
 *
 * Query params:
 * - symbol: an asset or a pair, e.g. BTC, BTCUSDT
 * - exchange: one venue
 * - limit: maximum rows (default: 200)
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const symbol = searchParams.get('symbol');
    const exchange = searchParams.get('exchange')?.toLowerCase() || null;
    const limit = intParam(searchParams, 'limit', { fallback: 200, min: 1, max: 1000 });

    // The fallback layers return every symbol of whichever venue they reached
    const base = symbol ? normalizeBaseSymbol(symbol) : null;
    const select = (rows: unknown[]) =>
      (rows as Array<{ symbol?: string; exchange?: string }>)
        .filter(row => !base || normalizeBaseSymbol(row.symbol ?? '') === base)
        .filter(row => !exchange || (row.exchange ?? 'binance') === exchange)
        .slice(0, limit);

    // Layer 1: live rates from all venues
    const venueRates = await fetchVenueRates();
    if (venueRates.length > 0) {
      return NextResponse.json(select(venueRates), {
        headers: {
          'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=60',
          'Access-Control-Allow-Origin': '*',
          'X-Cache': 'VENUES',
        },
      });
    }

    // Layer 2: Pipeline cache
    try {
      const pipelineData = await getPipelineFundingRates();
      if (pipelineData && Array.isArray(pipelineData) && pipelineData.length > 0) {
        return NextResponse.json(select(pipelineData), {
          headers: {
            'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=60',
            'Access-Control-Allow-Origin': '*',
            'X-Cache': 'PIPELINE',
          },
        });
      }
    } catch (pipelineErr) {
      // Logged rather than swallowed: a silent catch here is why a total
      // upstream outage surfaced only as an opaque 502 from layer 4.
      console.warn('Funding rates: pipeline cache miss:', (pipelineErr as Error).message);
    }

    // Layer 3: Provider framework (broadcast across Binance, Bybit, OKX,
    // dYdX, Hyperliquid and Coinglass)
    try {
      const result = await registry.fetch<FundingRate[]>('funding-rate');
      return NextResponse.json(select(result.data), {
        headers: {
          'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=60',
          'Access-Control-Allow-Origin': '*',
          'X-Cache': 'PROVIDER',
          'X-Provider': result.lineage.provider,
          'X-Confidence': String(result.lineage.confidence),
        },
      });
    } catch (chainErr) {
      console.warn('Funding rates: provider chain exhausted:', (chainErr as Error).message);
    }

    // Layer 4: Direct Binance fallback, for the case where the provider
    // registry has not been initialised (no instrumentation hook ran).
    const response = await fetch(`${BINANCE_FUTURES_BASE}/fapi/v1/premiumIndex`, {
      next: { revalidate: 30 },
    });

    if (!response.ok) {
      // Every layer is out. That is an upstream availability problem, not a
      // malformed upstream reply, so it gets a 503 the client can retry rather
      // than a 502 that reads like a permanent gateway fault. Binance answers
      // 451 to requests from restricted regions, which is exactly the case the
      // other exchanges in the chain exist to cover.
      console.error(`Funding rates: direct Binance fallback failed (${response.status})`);
      return NextResponse.json(
        {
          error: 'Funding rate providers are temporarily unavailable',
          rates: [],
        },
        { status: 503, headers: { 'Retry-After': '30' } }
      );
    }

    const data = await response.json();

    return NextResponse.json(Array.isArray(data) ? select(data) : data, {
      headers: {
        'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=60',
        'Access-Control-Allow-Origin': '*',
        'X-Cache': 'DIRECT',
      },
    });
  } catch (error) {
    console.error('Funding rates proxy error:', error);
    return ApiError.internal('Failed to fetch funding rates');
  }
}
