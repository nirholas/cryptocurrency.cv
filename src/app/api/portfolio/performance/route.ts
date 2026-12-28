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
 * @fileoverview Portfolio Performance Charts API
 * Generates chart data for portfolio performance visualization
 */

import { type NextRequest, NextResponse } from 'next/server';

import { loadMarketChart } from '@/lib/market-data';
import { readJsonBody } from '@/lib/json-body';

interface Holding {
  coinId: string;
  symbol: string;
  amount: number;
  buyPrice: number;
  buyDate: string;
}

interface PerformancePoint {
  date: string;
  value: number;
  change: number;
  changePercent: number;
}

interface AssetAllocation {
  symbol: string;
  value: number;
  percentage: number;
  color: string;
}

interface PerformanceData {
  timeframe: string;
  startDate: string;
  endDate: string;
  startValue: number;
  endValue: number;
  totalChange: number;
  totalChangePercent: number;
  highValue: number;
  lowValue: number;
  volatility: number;
  sharpeRatio: number;
  points: PerformancePoint[];
  allocation: AssetAllocation[];
  topPerformers: { symbol: string; change: number }[];
  worstPerformers: { symbol: string; change: number }[];
}

type PriceHistory = Record<string, Record<string, number>>;

/** Some holdings have no price. A total without them would read as a loss. */
class MissingPricesError extends Error {
  constructor(
    readonly unknown: string[],
    readonly unavailable: string[],
  ) {
    super(`No price history for ${[...unknown, ...unavailable].join(', ')}`);
  }
}

// Color palette for allocation chart
const COLORS = [
  '#f59e0b', // amber
  '#3b82f6', // blue
  '#10b981', // emerald
  '#8b5cf6', // violet
  '#ef4444', // red
  '#ec4899', // pink
  '#06b6d4', // cyan
  '#84cc16', // lime
  '#f97316', // orange
  '#6366f1', // indigo
];

export async function POST(request: NextRequest) {
  try {
    const jsonBody = await readJsonBody(request);
    if (!jsonBody.ok) return jsonBody.response;
    const body = jsonBody.body;
    const { holdings, timeframe = '30d' } = body;

    if (!holdings || !Array.isArray(holdings) || holdings.length === 0) {
      return NextResponse.json({ error: 'Holdings array required' }, { status: 400 });
    }

    const performance = await calculatePerformance(holdings as Holding[], timeframe);

    return NextResponse.json(performance);
  } catch (error) {
    if (error instanceof MissingPricesError) {
      return error.unknown.length > 0
        ? NextResponse.json({ error: 'Unknown coinId', coins: error.unknown }, { status: 400 })
        : NextResponse.json(
            { error: 'Price history is temporarily unavailable', coins: error.unavailable },
            { status: 503, headers: { 'Retry-After': '60' } },
          );
    }
    console.error('portfolio/performance route error:', error);
    return NextResponse.json(
      {
        error: 'Failed to calculate performance',
      },
      { status: 500 },
    );
  }
}

async function calculatePerformance(
  holdings: Holding[],
  timeframe: string,
): Promise<PerformanceData> {
  // Calculate date range
  const endDate = new Date();
  const startDate = new Date();

  switch (timeframe) {
    case '7d':
      startDate.setDate(endDate.getDate() - 7);
      break;
    case '30d':
      startDate.setDate(endDate.getDate() - 30);
      break;
    case '90d':
      startDate.setDate(endDate.getDate() - 90);
      break;
    case '1y':
      startDate.setFullYear(endDate.getFullYear() - 1);
      break;
    case 'ytd':
      startDate.setMonth(0, 1);
      break;
    case 'all':
      // Find earliest buy date
      const earliest = holdings.reduce((min, h) => {
        const d = new Date(h.buyDate);
        return d < min ? d : min;
      }, new Date());
      startDate.setTime(earliest.getTime());
      break;
    default:
      startDate.setDate(endDate.getDate() - 30);
  }

  // Fetch historical prices for all coins
  const coinIds = [...new Set(holdings.map((h) => h.coinId))];
  const { history: priceHistory, latest: currentPrices } = await fetchPriceHistory(
    coinIds,
    startDate,
    endDate,
  );

  // Generate daily portfolio values
  const points: PerformancePoint[] = [];
  let prevValue = 0;

  const days = Math.ceil((endDate.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24));
  const interval = days > 90 ? 7 : days > 30 ? 3 : 1;

  for (let i = 0; i <= days; i += interval) {
    const date = new Date(startDate);
    date.setDate(startDate.getDate() + i);
    const dateStr = date.toISOString().split('T')[0];

    let totalValue = 0;
    for (const holding of holdings) {
      const price = getPriceForDate(priceHistory, holding.coinId, dateStr);
      totalValue += holding.amount * price;
    }

    const change = prevValue > 0 ? totalValue - prevValue : 0;
    const changePercent = prevValue > 0 ? (change / prevValue) * 100 : 0;

    points.push({
      date: dateStr,
      value: Math.round(totalValue * 100) / 100,
      change: Math.round(change * 100) / 100,
      changePercent: Math.round(changePercent * 100) / 100,
    });

    prevValue = totalValue;
  }

  // Calculate stats
  const values = points.map((p) => p.value);
  const startValue = values[0] || 0;
  const endValue = values[values.length - 1] || 0;
  const highValue = Math.max(...values);
  const lowValue = Math.min(...values);
  const totalChange = endValue - startValue;
  const totalChangePercent = startValue > 0 ? (totalChange / startValue) * 100 : 0;

  // Calculate volatility (standard deviation of daily returns)
  const returns = points
    .slice(1)
    .map((p, i) => (points[i].value > 0 ? (p.value - points[i].value) / points[i].value : 0));
  const avgReturn = returns.reduce((a, b) => a + b, 0) / returns.length;
  const variance = returns.reduce((sum, r) => sum + Math.pow(r - avgReturn, 2), 0) / returns.length;
  const volatility = Math.sqrt(variance) * Math.sqrt(365) * 100;

  // Simple Sharpe ratio (assuming risk-free rate of 4%)
  const riskFreeRate = 0.04;
  const annualizedReturn = totalChangePercent * (365 / days);
  const sharpeRatio = volatility > 0 ? (annualizedReturn - riskFreeRate) / volatility : 0;

  // Calculate current allocation
  const allocation: AssetAllocation[] = [];
  let totalPortfolioValue = 0;

  for (const holding of holdings) {
    const price = currentPrices[holding.coinId];
    const value = holding.amount * price;
    totalPortfolioValue += value;

    const existing = allocation.find((a) => a.symbol === holding.symbol);
    if (existing) {
      existing.value += value;
    } else {
      allocation.push({
        symbol: holding.symbol,
        value,
        percentage: 0,
        color: COLORS[allocation.length % COLORS.length],
      });
    }
  }

  // Calculate percentages
  allocation.forEach((a) => {
    a.percentage = totalPortfolioValue > 0 ? (a.value / totalPortfolioValue) * 100 : 0;
    a.value = Math.round(a.value * 100) / 100;
    a.percentage = Math.round(a.percentage * 10) / 10;
  });

  // Sort by value
  allocation.sort((a, b) => b.value - a.value);

  // Calculate individual coin performance
  const coinPerformance: { symbol: string; change: number }[] = [];
  for (const holding of holdings) {
    const currentPrice = currentPrices[holding.coinId];
    const change = ((currentPrice - holding.buyPrice) / holding.buyPrice) * 100;

    const existing = coinPerformance.find((c) => c.symbol === holding.symbol);
    if (!existing) {
      coinPerformance.push({
        symbol: holding.symbol,
        change: Math.round(change * 100) / 100,
      });
    }
  }

  coinPerformance.sort((a, b) => b.change - a.change);

  return {
    timeframe,
    startDate: startDate.toISOString().split('T')[0],
    endDate: endDate.toISOString().split('T')[0],
    startValue: Math.round(startValue * 100) / 100,
    endValue: Math.round(endValue * 100) / 100,
    totalChange: Math.round(totalChange * 100) / 100,
    totalChangePercent: Math.round(totalChangePercent * 100) / 100,
    highValue: Math.round(highValue * 100) / 100,
    lowValue: Math.round(lowValue * 100) / 100,
    volatility: Math.round(volatility * 100) / 100,
    sharpeRatio: Math.round(sharpeRatio * 100) / 100,
    points,
    allocation,
    topPerformers: coinPerformance.slice(0, 3),
    worstPerformers: coinPerformance.slice(-3).reverse(),
  };
}

/** Daily prices and the latest price per coin. Throws when any coin has none. */
async function fetchPriceHistory(
  coinIds: string[],
  startDate: Date,
  endDate: Date,
): Promise<{ history: PriceHistory; latest: Record<string, number> }> {
  const days = Math.max(
    1,
    Math.ceil((endDate.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24)),
  );
  const charts = await Promise.all(
    coinIds.map((coinId) => loadMarketChart(coinId, days, 'daily')),
  );

  const history: PriceHistory = {};
  const latest: Record<string, number> = {};
  const unknown: string[] = [];
  const unavailable: string[] = [];

  charts.forEach(({ status, data }, i) => {
    const coinId = coinIds[i];
    const last = data.prices.at(-1);
    if (status === 'not_found') {
      unknown.push(coinId);
    } else if (!last) {
      unavailable.push(coinId);
    } else {
      latest[coinId] = last[1];
      history[coinId] = Object.fromEntries(
        data.prices.map(([time, price]) => [new Date(time).toISOString().split('T')[0], price]),
      );
    }
  });

  if (unknown.length > 0 || unavailable.length > 0) {
    throw new MissingPricesError(unknown, unavailable);
  }
  return { history, latest };
}

function getPriceForDate(
  priceHistory: PriceHistory,
  coinId: string,
  date: string,
): number {
  const coinHistory = priceHistory[coinId];
  if (!coinHistory) return 0;

  if (coinHistory[date]) return coinHistory[date];

  // Find closest date
  const dates = Object.keys(coinHistory).sort();
  for (let i = dates.length - 1; i >= 0; i--) {
    if (dates[i] <= date) {
      return coinHistory[dates[i]];
    }
  }

  return Object.values(coinHistory)[0] || 0;
}
