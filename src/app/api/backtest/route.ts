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
 * Trading strategy backtester API
 *
 * GET  /api/backtest                      Run a backtest
 * GET  /api/backtest?action=strategies    List strategies and whether they can be backtested
 * GET  /api/backtest?action=performance   Results over the last year
 * POST /api/backtest                      Run a backtest from a JSON body
 *
 * Results come only from replaying published history. A strategy whose signal has
 * no published history is listed as unavailable and answers 422.
 */

import { type NextRequest, NextResponse } from 'next/server';
import {
  BacktestInputError,
  FEAR_GREED_RULES,
  FEE,
  runFearGreedBacktest,
} from '@/lib/fear-greed-backtest';
import { intParam, parseDate } from '@/lib/query-params';

const NO_HISTORY = 'No historical record of this signal exists, so it cannot be backtested.';

const STRATEGIES = {
  fear_greed_contrarian: {
    name: 'Fear & Greed Contrarian',
    description: 'Buy extreme fear, sell extreme greed',
    entryCondition: `fear_greed < ${FEAR_GREED_RULES.enterBelow}`,
    exitCondition: `fear_greed > ${FEAR_GREED_RULES.exitAbove} OR take_profit OR stop_loss`,
    takeProfit: FEAR_GREED_RULES.takeProfit,
    stopLoss: FEAR_GREED_RULES.stopLoss,
    available: true,
  },
  sentiment_momentum: {
    name: 'Sentiment Momentum',
    description: 'Buy when sentiment turns bullish, sell when bearish',
    available: false,
    reason: NO_HISTORY,
  },
  breaking_news_scalp: {
    name: 'Breaking News Scalp',
    description: 'Quick trades on breaking news with high impact',
    available: false,
    reason: NO_HISTORY,
  },
  whale_follow: {
    name: 'Whale Follow',
    description: 'Follow large transactions and whale movements',
    available: false,
    reason: NO_HISTORY,
  },
  narrative_momentum: {
    name: 'Narrative Momentum',
    description: 'Ride emerging narratives detected in news',
    available: false,
    reason: NO_HISTORY,
  },
} as const;

type StrategyId = keyof typeof STRATEGIES;
const DEFAULT_STRATEGY: StrategyId = 'fear_greed_contrarian';
const AVAILABLE = Object.entries(STRATEGIES).flatMap(([id, s]) => (s.available ? [id] : []));
const DAY_MS = 86_400_000;

const isStrategy = (id: string): id is StrategyId => Object.hasOwn(STRATEGIES, id);
const percent = (value: number | null) => (value === null ? null : `${(value * 100).toFixed(1)}%`);
const round = (value: number, digits = 2) => Number(value.toFixed(digits));

interface BacktestRequest {
  strategy: string;
  asset: string;
  startDate?: string | null;
  endDate?: string | null;
  initialCapital: number;
}

async function runBacktest({ strategy, asset, startDate, endDate, initialCapital }: BacktestRequest) {
  // Defaults to the last 365 days.
  const end = endDate ? parseDate(endDate)?.getTime() : Date.now();
  const start = startDate ? parseDate(startDate)?.getTime() : (end ?? 0) - 365 * DAY_MS;
  if (start === undefined || end === undefined || end <= start) {
    throw new BacktestInputError('start and end must be valid dates with start before end');
  }
  const ticker = asset.trim().toUpperCase();
  const result = await runFearGreedBacktest(ticker, start, end, initialCapital);
  const wins = result.trades.filter((t) => t.return > 0).length;

  return {
    success: true,
    backtest: {
      strategy: STRATEGIES[DEFAULT_STRATEGY].name,
      strategyId: strategy,
      asset: ticker,
      period: { start: result.start, end: result.end },
      initialCapital,
      finalCapital: round(result.finalCapital),
      totalReturn: round(result.totalReturn, 4),
      totalReturnPercent: percent(result.totalReturn),
      annualizedReturn: percent(result.annualizedReturn),
      metrics: {
        totalTrades: result.trades.length,
        winningTrades: wins,
        losingTrades: result.trades.length - wins,
        winRate: percent(result.winRate),
        avgWin: percent(result.avgWin),
        avgLoss: percent(result.avgLoss),
        profitFactor: result.profitFactor === null ? null : round(result.profitFactor),
        maxDrawdown: percent(result.maxDrawdown),
        sharpeRatio: result.sharpeRatio === null ? null : round(result.sharpeRatio),
      },
      recentTrades: result.trades.slice(-10),
      equityCurve: result.equityCurve.map(({ date, value }) => ({ date, value: round(value) })),
      comparison: {
        vsBuyHold: {
          strategyReturn: percent(result.totalReturn),
          buyHoldReturn: percent(result.buyHoldReturn),
          outperformance: percent(result.totalReturn - result.buyHoldReturn),
        },
      },
    },
    assumptions: `All capital in one long position, daily candles, ${FEE * 100}% fee per side, no slippage. If a day touches both the stop and the target, the stop is taken.`,
    sources: ['alternative.me Fear & Greed Index', 'Binance daily candles'],
    disclaimer: 'Past performance does not guarantee future results. Not financial advice.',
  };
}

async function respond(params: BacktestRequest): Promise<NextResponse> {
  const { strategy } = params;
  if (!isStrategy(strategy)) {
    return NextResponse.json({ error: `Unknown strategy: ${strategy}`, availableStrategies: AVAILABLE }, { status: 400 });
  }
  if (!STRATEGIES[strategy].available) {
    return NextResponse.json({ error: NO_HISTORY, strategy, availableStrategies: AVAILABLE }, { status: 422 });
  }
  try {
    return NextResponse.json(await runBacktest(params), {
      headers: { 'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=7200' },
    });
  } catch (error) {
    if (error instanceof BacktestInputError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error('[backtest] failed:', (error as Error).message);
    return NextResponse.json(
      { error: 'Historical data temporarily unavailable' },
      { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '60' } },
    );
  }
}

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const action = searchParams.get('action') || 'backtest';

  if (action === 'strategies') {
    return NextResponse.json({
      success: true,
      strategies: Object.entries(STRATEGIES).map(([id, config]) => ({ id, ...config })),
    });
  }

  return respond({
    strategy: searchParams.get('strategy') || DEFAULT_STRATEGY,
    asset: searchParams.get('asset') || 'BTC',
    // "performance" is the same replay over the default period
    startDate: action === 'performance' ? null : searchParams.get('start'),
    endDate: action === 'performance' ? null : searchParams.get('end'),
    initialCapital: intParam(searchParams, 'capital', { fallback: 10000, min: 1, max: 1000000000 }),
  });
}

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Request body must be a JSON object' }, { status: 400 });
  }
  const text = (value: unknown) => (typeof value === 'string' && value ? value : null);
  const capital = Number(body.initialCapital ?? 10000);
  if (!(capital >= 1 && capital <= 1000000000)) {
    return NextResponse.json({ error: 'initialCapital must be between 1 and 1000000000' }, { status: 400 });
  }
  return respond({
    strategy: text(body.strategy) ?? DEFAULT_STRATEGY,
    asset: text(body.asset) ?? 'BTC',
    startDate: text(body.startDate),
    endDate: text(body.endDate),
    initialCapital: capital,
  });
}
