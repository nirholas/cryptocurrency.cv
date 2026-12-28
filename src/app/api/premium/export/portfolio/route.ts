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
 * Premium API - Export Portfolio
 *
 * GET /api/premium/export/portfolio
 *
 * Export portfolio data as JSON or CSV with full transaction history.
 *
 * Price: $0.10 per export
 *
 * @module api/premium/export/portfolio
 */

import { type NextRequest, NextResponse } from 'next/server';
import { withX402 } from '@/lib/x402';
import { ApiError } from '@/lib/api-error';
import { createRequestLogger } from '@/lib/logger';

export const runtime = 'nodejs';

interface PortfolioExport {
  format: 'json' | 'csv';
  exportedAt: string;
  portfolio: {
    totalValue: number;
    totalCost: number;
    totalPnL: number;
    totalPnLPercent: number;
    holdings: Array<{
      coinId: string;
      symbol: string;
      name: string;
      quantity: number;
      avgBuyPrice: number;
      currentPrice: number;
      value: number;
      pnl: number;
      pnlPercent: number;
      allocation: number;
    }>;
    transactions: Array<{
      id: string;
      coinId: string;
      type: 'buy' | 'sell';
      quantity: number;
      price: number;
      total: number;
      date: string;
    }>;
  };
  meta: {
    premium: true;
    generatedBy: string;
    version: string;
    portfolio?: string;
  };
}

/**
 * Handler for portfolio export
 */
async function handler(
  request: NextRequest
): Promise<NextResponse<PortfolioExport | string | { error: string; message?: string }>> {
  const logger = createRequestLogger(request);
  const startTime = Date.now();
  
  try {
    logger.info('Processing portfolio export request');
    const searchParams = request.nextUrl.searchParams;
    const format = (searchParams.get('format') || 'json') as 'json' | 'csv';
    const portfolioId = searchParams.get('portfolio_id');

    // Require a portfolio ID to export real data
    if (!portfolioId) {
      return ApiError.badRequest('Portfolio ID required. Provide portfolio_id parameter to export your portfolio data');
    }

    // Fetch portfolio data from KV storage
    let holdings: PortfolioExport['portfolio']['holdings'] = [];
    let transactions: PortfolioExport['portfolio']['transactions'] = [];

    try {
      const { db, isKVAvailable } = await import('@/lib/database');
      if (isKVAvailable()) {
        const portfolioData = await db.get<{
          holdings: PortfolioExport['portfolio']['holdings'];
          transactions: PortfolioExport['portfolio']['transactions'];
        }>(`portfolio:${portfolioId}`);
        if (portfolioData) {
          holdings = portfolioData.holdings || [];
          transactions = portfolioData.transactions || [];
        }
      }
    } catch (dbErr) {
      logger.warn('Could not fetch portfolio from database, returning empty', { error: dbErr instanceof Error ? dbErr.message : String(dbErr) });
    }

    // If no data found, return 404 instead of empty data
    if (holdings.length === 0 && transactions.length === 0) {
      return NextResponse.json(
        {
          error: 'Portfolio not found',
          message: `No portfolio data found for ID: ${portfolioId}.`,
        },
        { status: 404 },
      );
    }

    // Calculate totals from holdings
    const totalValue = holdings.reduce((sum, h) => sum + h.value, 0);
    const totalCost = holdings.reduce((sum, h) => sum + (h.avgBuyPrice * h.quantity), 0);
    const totalPnL = totalValue - totalCost;
    const totalPnLPercent = totalCost > 0 ? (totalPnL / totalCost) * 100 : 0;

    // Calculate allocation percentages
    const holdingsWithAllocation = holdings.map(h => ({
      ...h,
      allocation: totalValue > 0 ? (h.value / totalValue) * 100 : 0,
    }));

    const exportData: PortfolioExport = {
      format,
      exportedAt: new Date().toISOString(),
      portfolio: {
        totalValue,
        totalCost,
        totalPnL,
        totalPnLPercent,
        holdings: holdingsWithAllocation,
        transactions,
      },
      meta: {
        premium: true,
        generatedBy: 'Crypto Data Aggregator',
        version: '1.0.0',
        portfolio: portfolioId,
      },
    };

    if (format === 'csv') {
      // Convert to CSV format
      const headers = [
        'coinId',
        'symbol',
        'name',
        'quantity',
        'avgBuyPrice',
        'currentPrice',
        'value',
        'pnl',
        'pnlPercent',
        'allocation',
      ];
      const rows = exportData.portfolio.holdings.map((h) =>
        [
          h.coinId,
          h.symbol,
          h.name,
          h.quantity,
          h.avgBuyPrice,
          h.currentPrice,
          h.value,
          h.pnl,
          h.pnlPercent,
          h.allocation,
        ].join(',')
      );
      const csv = [headers.join(','), ...rows].join('\n');

      logger.request(request.method, request.nextUrl.pathname, 200, Date.now() - startTime);
      
      return new NextResponse(csv, {
        headers: {
          'Content-Type': 'text/csv',
          'Content-Disposition': `attachment; filename="portfolio-${Date.now()}.csv"`,
        },
      });
    }

    logger.request(request.method, request.nextUrl.pathname, 200, Date.now() - startTime);
    
    return NextResponse.json(exportData, {
      headers: {
        'Content-Type': 'application/json',
        'Content-Disposition': `attachment; filename="portfolio-${Date.now()}.json"`,
      },
    });
  } catch (error) {
    logger.error('Portfolio export failed', error);
    return ApiError.internal('Failed to export portfolio', error);
  }
}

/**
 * GET /api/premium/export/portfolio
 *
 * Premium endpoint - requires x402 payment ($0.10)
 *
 * Query parameters:
 * - format: 'json' | 'csv' (default: 'json')
 */
export const GET = withX402('/api/premium/export/portfolio', handler);
