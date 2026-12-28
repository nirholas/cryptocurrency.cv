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
 * Options Flow API
 * 
 * Real-time crypto options data from Deribit, OKX, and Bybit.
 * All data from free public APIs - no authentication required.
 * 
 * @route GET /api/options
 * @route GET /api/options/flow
 * @route GET /api/options/surface
 * @route GET /api/options/maxpain
 * @route GET /api/options/gamma
 */

import { type NextRequest, NextResponse } from 'next/server';
import {
  getOptionsFlow,
  getVolatilitySurface,
  getMaxPain,
  getGammaExposure,
  getOptionsDashboard,
  getOptionsSummary,
} from '@/lib/options-flow';
import { normalizeBaseSymbol } from '@/lib/orderbook-aggregator';
import { intParam } from '@/lib/query-params';

export const runtime = 'edge';
export const revalidate = 10;

/**
 * GET /api/options
 * 
 * Returns a compact options summary, or more specific data based on query params
 * 
 * Query params:
 * - coin or underlying: BTC, ETH (default: BTC)
 * - view: summary, full, flow, surface, maxpain, gamma (default: summary).
 *   full is every trade, strike and the whole IV matrix, over 60 KB;
 *   dashboard is its older name.
 * - expiry: Specific expiry date for max pain (format: YYYY-MM-DD)
 * - limit: Rows per list in summary and flow (default: 25, max: 100). Totals
 *   always cover the last 100 trades.
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const underlying = normalizeBaseSymbol(
      searchParams.get('underlying') || searchParams.get('coin') || 'BTC'
    );
    const view = searchParams.get('view') || 'summary';
    const expiry = searchParams.get('expiry') || undefined;
    const limit = intParam(searchParams, 'limit', { fallback: 25, min: 1, max: 100 });

    let data: unknown;
    const meta: Record<string, unknown> = {
      underlying,
      view,
    };

    switch (view) {
      case 'flow': {
        const flow = await getOptionsFlow(underlying, 100);
        data = { ...flow, trades: flow.trades.slice(0, limit) };
        meta.tradesReturned = Math.min(flow.trades.length, limit);
        break;
      }
        
      case 'surface':
        data = await getVolatilitySurface(underlying);
        meta.expiries = (data as { expiries: string[] }).expiries.length;
        meta.strikes = (data as { strikes: number[] }).strikes.length;
        break;
        
      case 'maxpain':
        data = await getMaxPain(underlying, expiry);
        meta.expiry = (data as { expiry: string }).expiry;
        break;
        
      case 'gamma':
        data = await getGammaExposure(underlying);
        break;
        
      case 'full':
      case 'dashboard':
        data = await getOptionsDashboard(underlying);
        meta.alertCount = (data as { alerts: unknown[] }).alerts.length;
        break;

      case 'summary':
      default:
        data = await getOptionsSummary(underlying, limit);
        meta.view = 'summary';
        meta.limit = limit;
        break;
    }

    return NextResponse.json({
      success: true,
      data,
      meta: {
        ...meta,
        source: 'Deribit Public API',
        disclaimer: 'Options data for informational purposes only. Not financial advice.',
      },
    }, {
      headers: {
        'Cache-Control': 'public, s-maxage=10, stale-while-revalidate=30',
      },
    });
  } catch (error) {
    console.error('Options API error:', error);
    
    return NextResponse.json({
      success: false,
      error: 'Failed to fetch options data',
    }, { 
      status: 500,
      headers: {
        'Cache-Control': 'no-store',
      },
    });
  }
}
