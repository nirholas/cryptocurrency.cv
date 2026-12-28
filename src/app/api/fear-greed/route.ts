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
 * @fileoverview Crypto Fear & Greed Index API
 * Fetches real-time market sentiment data from Alternative.me API
 * and provides historical trend analysis
 */

import { type NextRequest, NextResponse } from 'next/server';
import { getFearGreed } from '@/lib/fear-greed';
import { resilientFetchResponse } from '@/lib/resilient-fetch';
import { instrumented } from '@/lib/telemetry-middleware';

type Breakdown = Record<
  'volatility' | 'marketMomentum' | 'socialMedia' | 'surveys' | 'dominance' | 'trends',
  { value: number; weight: number }
>;

/** The index publishes one number. Its parts are not public, so the breakdown is ours. */
const BREAKDOWN_NOTE =
  'Estimated by this site from Bitcoin and total market moves, not published by the index. Surveys has no source and is fixed at 50.';

export const GET = instrumented(
  async function GET(request: NextRequest) {
    try {
      const daysRaw = parseInt(request.nextUrl.searchParams.get('days') || '30', 10);
      const days = Number.isFinite(daysRaw) ? Math.max(1, Math.min(daysRaw, 365)) : 30;

      const [{ current, historical, trend, source }, breakdown] = await Promise.all([
        getFearGreed(days),
        calculateBreakdown(),
      ]);
      return NextResponse.json({
        current,
        historical,
        trend,
        breakdown,
        breakdownNote: BREAKDOWN_NOTE,
        lastUpdated: new Date().toISOString(),
        _source: source,
      });
    } catch (error) {
      console.error('Fear & Greed API error:', error);
      return NextResponse.json(
        {
          error: 'Failed to fetch Fear & Greed index',
        },
        { status: 500 },
      );
    }
  },
  { name: 'fear-greed' },
);

async function calculateBreakdown(): Promise<Breakdown> {
  try {
    // Fetch real market data to estimate breakdown
    const [btcData, marketData] = await Promise.all([
      resilientFetchResponse(
        'https://api.coingecko.com/api/v3/coins/bitcoin?localization=false&tickers=false&community_data=false&developer_data=false',
        { service: 'coingecko', timeoutMs: 8000, retries: 1, next: { revalidate: 300 } },
      ),
      resilientFetchResponse('https://api.coingecko.com/api/v3/global', {
        service: 'coingecko',
        timeoutMs: 8000,
        retries: 1,
        next: { revalidate: 300 },
      }),
    ]);

    const btc = btcData.ok ? await btcData.json() : null;
    const market = marketData.ok ? await marketData.json() : null;

    // Calculate volatility component (based on 24h change)
    const priceChange24h = btc?.market_data?.price_change_percentage_24h || 0;
    const volatilityValue = Math.max(0, Math.min(100, 50 + priceChange24h * 2));

    // Calculate momentum (based on 7d and 30d price changes)
    const priceChange7d = btc?.market_data?.price_change_percentage_7d || 0;
    const momentumValue = Math.max(0, Math.min(100, 50 + priceChange7d * 3));

    // Calculate dominance component
    const btcDominance = market?.data?.market_cap_percentage?.btc || 50;
    const dominanceValue = btcDominance > 50 ? 40 + (btcDominance - 50) : 60 - (50 - btcDominance);

    // Market cap change as proxy for social/trends
    const marketCapChange = market?.data?.market_cap_change_percentage_24h_usd || 0;
    const socialValue = Math.max(0, Math.min(100, 50 + marketCapChange * 5));
    const trendsValue = Math.max(0, Math.min(100, 50 + marketCapChange * 3));

    return {
      volatility: { value: Math.round(volatilityValue), weight: 25 },
      marketMomentum: { value: Math.round(momentumValue), weight: 25 },
      socialMedia: { value: Math.round(socialValue), weight: 15 },
      // Surveys: Set to neutral (50) as proprietary survey data is not publicly available.
      // The neutral value ensures this component doesn't skew the index while maintaining
      // the weighted calculation structure. Weight of 15% reflects reduced confidence.
      surveys: { value: 50, weight: 15 },
      dominance: { value: Math.round(dominanceValue), weight: 10 },
      trends: { value: Math.round(trendsValue), weight: 10 },
    };
  } catch {
    // Return neutral values on error
    return {
      volatility: { value: 50, weight: 25 },
      marketMomentum: { value: 50, weight: 25 },
      socialMedia: { value: 50, weight: 15 },
      surveys: { value: 50, weight: 15 },
      dominance: { value: 50, weight: 10 },
      trends: { value: 50, weight: 10 },
    };
  }
}
