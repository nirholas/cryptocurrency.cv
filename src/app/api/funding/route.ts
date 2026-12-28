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
 * Funding Rate Dashboard API
 * 
 * Real-time funding rate aggregation with arbitrage detection.
 * 
 * @route GET /api/funding
 * @route GET /api/funding/history
 * @route GET /api/funding/alerts
 */

import { type NextRequest, NextResponse } from 'next/server';
import {
  getFundingDashboard,
  getFundingRates,
  getFundingHistory,
  generateFundingAlerts,
  type FundingDashboard,
  type FundingRateData,
} from '@/lib/funding-rates';
import { intParam, numParam } from '@/lib/query-params';
import { readJsonBody } from '@/lib/json-body';

export const runtime = 'edge';
export const revalidate = 30;

// In-memory subscription storage (process-scoped)
const fundingSubscriptions = new Map<string, {
  webhookUrl: string;
  symbols: string | string[];
  threshold: number;
  exchange: string;
  createdAt: string;
}>();

/**
 * GET /api/funding
 * 
 * Returns comprehensive funding rate dashboard
 * 
 * Query params:
 * - exchange: Filter by exchange (binance, bybit, okx, bitget, hyperliquid, dydx)
 * - symbol: Filter by symbol, as an asset or a pair (e.g., BTC, BTCUSDT)
 * - minSpread: Minimum arbitrage spread (percentage per 8 hours)
 * - limit: Maximum rows in rates, crossExchange and arbitrageOpportunities
 *   (default: 100 rates, and 20 of each of the others, which stop at 40)
 * - alerts: Include alert generation (true/false)
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const exchange = searchParams.get('exchange')?.toLowerCase() || null;
    const symbol = searchParams.get('symbol');
    const minSpread = numParam(searchParams, 'minSpread', { fallback: 0, min: 0, max: 1000 });
    const includeAlerts = searchParams.get('alerts') === 'true';
    const historySymbol = searchParams.get('history');
    const historyExchange = searchParams.get('historyExchange') || 'binance';
    const limit = intParam(searchParams, 'limit', { fallback: 100, min: 1, max: 1000 });
    const pairLimit = intParam(searchParams, 'limit', { fallback: 20, min: 1, max: 40 });

    // If requesting history for a specific symbol
    if (historySymbol) {
      const history = await getFundingHistory(historySymbol, historyExchange, limit);
      
      return NextResponse.json({
        success: true,
        data: history,
        meta: {
          symbol: historySymbol,
          exchange: historyExchange,
          dataPoints: history.history.length,
        },
      }, {
        headers: {
          'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300',
        },
      });
    }

    const filter = { symbol, exchange };
    const dashboard = await getFundingDashboard(filter);
    let result: FundingDashboard & {
      rates?: FundingRateData[];
      alerts?: ReturnType<typeof generateFundingAlerts>;
    } = { ...dashboard };

    // Every venue's current rate, including the unremarkable ones that never
    // reach the top lists. Left out of the unfiltered view: over 2,000 rows.
    const rates = symbol || exchange ? await getFundingRates(filter) : null;
    if (rates) result = { rates: rates.slice(0, limit), ...result };

    if (minSpread > 0) {
      result = {
        ...result,
        crossExchange: result.crossExchange.filter(c => Math.abs(c.spread) >= minSpread),
        arbitrageOpportunities: result.arbitrageOpportunities.filter(a => Math.abs(a.spread) >= minSpread),
      };
    }

    result.crossExchange = result.crossExchange.slice(0, pairLimit);
    result.arbitrageOpportunities = result.arbitrageOpportunities.slice(0, pairLimit);

    // Generate alerts if requested
    if (includeAlerts) {
      result.alerts = generateFundingAlerts(dashboard);
    }

    const response = {
      success: true,
      data: result,
      meta: {
        exchanges: Object.keys(result.marketSummary.exchangeBreakdown),
        totalRates: rates?.length ?? result.topPositive.length + result.topNegative.length,
        arbitrageCount: result.arbitrageOpportunities.length,
        filters: {
          exchange: exchange || 'all',
          symbol: symbol || 'all',
          minSpread,
        },
      },
    };

    return NextResponse.json(response, {
      headers: {
        'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=60',
      },
    });
  } catch (error) {
    console.error('Funding API error:', error);
    
    return NextResponse.json({
      success: false,
      error: 'Failed to fetch funding rate data',
    }, { 
      status: 500,
      headers: {
        'Cache-Control': 'no-store',
      },
    });
  }
}

/**
 * POST /api/funding
 * 
 * Webhook for funding rate alerts subscription
 */
export async function POST(request: NextRequest) {
  try {
    const jsonBody = await readJsonBody(request);
    if (!jsonBody.ok) return jsonBody.response;
    const body = jsonBody.body;
    const { 
      action, 
      webhook_url, 
      symbols, 
      threshold,
      exchange,
    } = body;

    if (action === 'subscribe') {
      if (!webhook_url) {
        return NextResponse.json({
          error: 'webhook_url is required for subscription',
        }, { status: 400 });
      }

      // Store subscription in memory for this process
      const subscriptionId = crypto.randomUUID();
      fundingSubscriptions.set(subscriptionId, {
        webhookUrl: webhook_url,
        symbols: symbols || 'all',
        threshold: threshold || 0.1,
        exchange: exchange || 'all',
        createdAt: new Date().toISOString(),
      });

      return NextResponse.json({
        success: true,
        subscriptionId,
        message: 'Funding rate alert subscription created',
        config: {
          webhook_url,
          symbols: symbols || 'all',
          threshold: threshold || 0.1,
          exchange: exchange || 'all',
        },
      });
    }

    if (action === 'unsubscribe') {
      const { subscriptionId } = body;
      
      if (!subscriptionId) {
        return NextResponse.json({
          error: 'subscriptionId is required for unsubscription',
        }, { status: 400 });
      }

      const deleted = fundingSubscriptions.delete(subscriptionId);
      if (!deleted) {
        return NextResponse.json({
          error: 'Subscription not found',
          subscriptionId,
        }, { status: 404 });
      }

      return NextResponse.json({
        success: true,
        message: 'Subscription cancelled',
        subscriptionId,
      });
    }

    return NextResponse.json({
      error: 'Invalid action. Use: subscribe, unsubscribe',
    }, { status: 400 });
  } catch (error) {
    console.error('funding route error:', error);
    return NextResponse.json({
      success: false,
      error: 'Failed to process subscription',
    }, { status: 500 });
  }
}
