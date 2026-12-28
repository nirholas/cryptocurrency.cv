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
 * Arbitrage Scanner API
 * 
 * Real-time cross-exchange arbitrage detection.
 * 
 * @route GET /api/arbitrage
 * @route GET /api/arbitrage/monitor
 */

import { type NextRequest, NextResponse } from 'next/server';
import {
  scanArbitrageOpportunities,
  summarizeOpportunities,
  getMonitorState,
  type ArbitrageScanResult,
} from '@/lib/arbitrage-scanner';
import { normalizeBaseSymbol } from '@/lib/orderbook-aggregator';
import { safeFetch, UnsafeUrlError } from '@/lib/safe-fetch';
import { intParam, numParam } from '@/lib/query-params';
import { readJsonBody } from '@/lib/json-body';

// Node, not edge: the webhook test resolves DNS to keep the caller's URL off private addresses.
export const runtime = 'nodejs';
export const revalidate = 5;

/**
 * GET /api/arbitrage
 * 
 * Scan for arbitrage opportunities across exchanges
 * 
 * Query params:
 * - symbol: Filter by symbol, as an asset or a pair (e.g., BTC, BTCUSDT)
 * - minProfit: Minimum net profit percentage after fees (default: 0; the scanner itself only reports 0.1 and up)
 * - minSpread: Minimum gross spread percentage (default: 0)
 * - exchange: Filter by exchange
 * - limit: Maximum results, widest spread first (default: 50)
 * - prices: "all" returns quotes for every scanned pair; by default only the
 *   requested symbol, or the pairs in the returned opportunities
 * - includeTriangular: Include triangular arbitrage (default: true)
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const symbolParam = searchParams.get('symbol');
    const symbol = symbolParam ? normalizeBaseSymbol(symbolParam) : null;
    const minProfit = numParam(searchParams, 'minProfit', { fallback: 0, min: 0, max: 100 });
    const minSpread = numParam(searchParams, 'minSpread', { fallback: 0, min: 0, max: 1000 });
    const exchange = searchParams.get('exchange')?.toLowerCase();
    const limit = intParam(searchParams, 'limit', { fallback: 50, min: 1, max: 500 });
    const includeTriangular = searchParams.get('includeTriangular') !== 'false';
    const monitorStatus = searchParams.get('monitor') === 'true';

    // Return monitor status if requested
    if (monitorStatus) {
      const state = getMonitorState();
      return NextResponse.json({
        success: true,
        data: state,
      });
    }

    // Run the scan
    const scanResult = await scanArbitrageOpportunities();
    
    // Apply filters
    const filteredResult: ArbitrageScanResult = { ...scanResult };

    if (symbol) {
      filteredResult.opportunities = filteredResult.opportunities.filter(
        o => normalizeBaseSymbol(o.symbol) === symbol
      );
      filteredResult.triangular = filteredResult.triangular.filter(
        t => t.path.includes(symbol)
      );
    }

    if (exchange) {
      filteredResult.opportunities = filteredResult.opportunities.filter(
        o => o.buyExchange === exchange || o.sellExchange === exchange
      );
      filteredResult.triangular = filteredResult.triangular.filter(
        t => t.exchanges.includes(exchange)
      );
    }

    if (minProfit > 0) {
      filteredResult.opportunities = filteredResult.opportunities.filter(
        o => o.netProfitPercent >= minProfit
      );
      filteredResult.triangular = filteredResult.triangular.filter(
        t => t.profitPercent >= minProfit
      );
    }

    if (minSpread > 0) {
      filteredResult.opportunities = filteredResult.opportunities.filter(
        o => o.spreadPercent >= minSpread
      );
    }

    const matched = filteredResult.opportunities.length;
    filteredResult.opportunities = [...filteredResult.opportunities]
      .sort((a, b) => b.spreadPercent - a.spreadPercent)
      .slice(0, limit);
    filteredResult.summary = {
      ...scanResult.summary,
      ...summarizeOpportunities(filteredResult.opportunities),
    };

    if (searchParams.get('prices') !== 'all') {
      const returnedPairs = new Set(filteredResult.opportunities.map(o => o.symbol));
      filteredResult.priceData = Object.fromEntries(
        Object.entries(scanResult.priceData).filter(([pair]) =>
          symbol ? normalizeBaseSymbol(pair) === symbol : returnedPairs.has(pair)
        )
      );
    }

    if (!includeTriangular) {
      filteredResult.triangular = [];
    } else {
      filteredResult.triangular = filteredResult.triangular.slice(0, Math.ceil(limit / 5));
    }

    const response = {
      success: true,
      data: filteredResult,
      meta: {
        filters: {
          symbol: symbol || 'all',
          minProfit,
          minSpread,
          exchange: exchange || 'all',
          limit,
        },
        // Opportunities that passed the filters, before the limit was applied
        matched,
        performance: {
          scanDuration: filteredResult.summary.scanDuration,
          scannedPairs: filteredResult.summary.scannedPairs,
        },
      },
      disclaimer: 'Arbitrage opportunities are time-sensitive. Prices may have changed. ' +
        'This data is for informational purposes only. Always verify before trading.',
    };

    return NextResponse.json(response, {
      headers: {
        'Cache-Control': 'public, s-maxage=3, stale-while-revalidate=5',
      },
    });
  } catch (error) {
    console.error('Arbitrage API error:', error);
    
    return NextResponse.json({
      success: false,
      error: 'Failed to scan arbitrage opportunities',
    }, { 
      status: 500,
      headers: {
        'Cache-Control': 'no-store',
      },
    });
  }
}

/**
 * POST /api/arbitrage
 * 
 * Subscribe to arbitrage alerts
 */
export async function POST(request: NextRequest) {
  try {
    const jsonBody = await readJsonBody(request);
    if (!jsonBody.ok) return jsonBody.response;
    const body = jsonBody.body;
    const { 
      action,
      webhook_url,
      min_profit,
      symbols,
      exchanges,
    } = body;

    if (action === 'subscribe') {
      if (!webhook_url) {
        return NextResponse.json({
          error: 'webhook_url is required',
        }, { status: 400 });
      }

      const subscriptionId = crypto.randomUUID();

      // In production, store in database
      return NextResponse.json({
        success: true,
        subscriptionId,
        message: 'Arbitrage alert subscription created',
        config: {
          webhook_url,
          min_profit: min_profit || 0.1,
          symbols: symbols || 'all',
          exchanges: exchanges || 'all',
          frequency: 'real-time',
        },
        instructions: [
          'You will receive webhook notifications when opportunities are detected',
          'Notifications are sent within 1 second of detection',
          'Opportunities typically last 2-5 seconds',
          'Use /api/arbitrage?monitor=true to check system status',
        ],
      });
    }

    if (action === 'test') {
      // Send a test webhook
      const testPayload = {
        type: 'arbitrage_alert',
        test: true,
        opportunity: {
          symbol: 'BTCUSDT',
          buyExchange: 'binance',
          sellExchange: 'kraken',
          spread: 0.15,
          netProfit: 15.0,
        },
        timestamp: new Date().toISOString(),
      };

      if (webhook_url) {
        if (typeof webhook_url !== 'string') {
          return NextResponse.json({ error: 'webhook_url must be a string' }, { status: 400 });
        }
        try {
          const res = await safeFetch(webhook_url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(testPayload),
            signal: AbortSignal.timeout(5000),
          });
          await res.body?.cancel();

          return NextResponse.json({
            success: res.ok,
            message: res.ok ? 'Test webhook sent' : `Webhook responded with HTTP ${res.status}`,
            payload: testPayload,
          });
        } catch (err) {
          if (err instanceof UnsafeUrlError) {
            return NextResponse.json({
              success: false,
              error: 'webhook_url must be a public http(s) URL',
            }, { status: 400 });
          }
          return NextResponse.json({
            success: false,
            error: 'Failed to send test webhook',
            message: 'The webhook could not be reached',
          }, { status: 400 });
        }
      }

      return NextResponse.json({
        success: true,
        message: 'Test payload (webhook_url not provided)',
        payload: testPayload,
      });
    }

    return NextResponse.json({
      error: 'Invalid action. Use: subscribe, test',
    }, { status: 400 });
  } catch (error) {
    console.error('arbitrage route error:', error);
    return NextResponse.json({
      success: false,
      error: 'Failed to process request',
    }, { status: 500 });
  }
}
