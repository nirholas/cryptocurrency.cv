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
 * Chart Data API Endpoint
 *
 * Fetches historical price and OHLC data for coins
 * Supports multiple time ranges: 1h, 24h, 7d, 30d, 90d, 1y, all
 */

import { type NextRequest, NextResponse } from 'next/server';

import { loadMarketChart, loadOHLC } from '@/lib/market-data';
import { sanitizeCoinId } from '@/lib/sanitize';

// Not edge: each edge route keeps its own cache and circuit breaker, which
// multiplies upstream calls and lets routes disagree with each other.
export const runtime = 'nodejs';

// Map time range to CoinGecko days parameter
const TIME_RANGE_TO_DAYS: Record<string, number | 'max'> = {
  '1h': 1, // Will filter to last hour
  '24h': 1,
  '7d': 7,
  '30d': 30,
  '90d': 90,
  '1y': 365,
  all: 'max',
};

/** `days=7` is accepted as another way to write `range=7d` */
const DAYS_TO_TIME_RANGE: Record<string, string> = {
  '1': '24h',
  '7': '7d',
  '30': '30d',
  '90': '90d',
  '365': '1y',
  max: 'all',
};

// Filter data to specific time range
function filterByTimeRange(data: [number, number][], range: string): [number, number][] {
  if (range !== '1h') return data;

  const oneHourAgo = Date.now() - 60 * 60 * 1000;
  return data.filter(([timestamp]) => timestamp >= oneHourAgo);
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const rawCoin = searchParams.get('coin');
    const coinId = rawCoin ? sanitizeCoinId(rawCoin) : null;
    const daysParam = searchParams.get('days');
    const range =
      searchParams.get('range') ||
      (daysParam ? (DAYS_TO_TIME_RANGE[daysParam] ?? daysParam) : '24h');

    if (!rawCoin) {
      return NextResponse.json({ error: 'Missing coin parameter' }, { status: 400 });
    }
    if (!coinId) {
      return NextResponse.json({ error: 'Invalid coin parameter' }, { status: 400 });
    }

    // Validate time range
    const days = TIME_RANGE_TO_DAYS[range];
    if (days === undefined) {
      return NextResponse.json({ error: 'Invalid time range' }, { status: 400 });
    }

    // Fetch both market chart and OHLC data in parallel
    const [chart, candles] = await Promise.all([
      loadMarketChart(coinId, days, days === 'max' || days > 90 ? 'daily' : undefined),
      typeof days === 'number' ? loadOHLC(coinId, days) : null,
    ]);

    if (chart.status === 'not_found') {
      return NextResponse.json({ error: `Unknown coin: ${coinId}` }, { status: 404 });
    }
    if (chart.status === 'unavailable') {
      return NextResponse.json(
        { error: 'Chart data is temporarily unavailable' },
        { status: 503, headers: { 'Retry-After': '30' } },
      );
    }
    const marketChart = chart.data;

    // Filter and transform data
    const prices = filterByTimeRange(marketChart.prices, range);
    const volumes = filterByTimeRange(marketChart.total_volumes, range);

    // Combine prices with volumes
    const priceData = prices.map((price, i) => ({
      timestamp: price[0],
      price: price[1],
      volume: volumes[i]?.[1] || 0,
    }));

    // Calculate stats
    const allPrices = prices.map((p) => p[1]);
    const stats = {
      high: allPrices.length > 0 ? Math.max(...allPrices) : 0,
      low: allPrices.length > 0 ? Math.min(...allPrices) : 0,
      open: allPrices[0] ?? 0,
      close: allPrices[allPrices.length - 1] ?? 0,
      change: allPrices.length > 0 ? allPrices[allPrices.length - 1] - allPrices[0] : 0,
      changePercent:
        allPrices.length > 0 && allPrices[0] !== 0
          ? ((allPrices[allPrices.length - 1] - allPrices[0]) / allPrices[0]) * 100
          : 0,
    };

    return NextResponse.json({
      coinId,
      range,
      prices: priceData,
      ohlc: candles?.data ?? [],
      stats,
      updatedAt: Date.now(),
      ...(marketChart._stale && { _stale: true }),
    });
  } catch (error) {
    console.error('Chart API error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
