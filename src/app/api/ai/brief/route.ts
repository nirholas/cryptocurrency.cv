/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

import { after, type NextRequest, NextResponse } from 'next/server';
import { generateDailyBrief, type BriefFormat, type DailyBrief } from '@/lib/ai-brief';
import {
  answerWithin,
  articleText,
  assetsIn,
  firstSentence,
  headlineThemes,
  headlineTone,
  mean,
  newsWithinBudget,
  ROUTE_BUDGET_MS,
  settleWithin,
  toneLabel,
} from '@/lib/ai-provider';
import { getLatestNews, isSyntheticArticle } from '@/lib/crypto-news';
import { getFearGreedIndex, getGlobalMarketData, getSimplePrices } from '@/lib/market-data';

// Node.js, not edge: each edge route bundles its own copy of the caches and of
// the provider cooldowns, so none of them would learn from the others.
export const runtime = 'nodejs';

/**
 * Time kept back from the AI for the headline brief. Its news and prices are
 * usually cached by then, because the AI brief asks for the same ones first.
 */
const FALLBACK_RESERVE_MS = 2_000;
const MARKET_WAIT_MS = 1_500;

type Metrics = DailyBrief['marketOverview']['keyMetrics'];
/** A brief made without the AI. Market figures are null when they could not be read. */
type HeadlineBrief = Omit<DailyBrief, 'marketOverview'> & {
  marketOverview: Omit<DailyBrief['marketOverview'], 'keyMetrics'> & {
    keyMetrics: { [K in keyof Metrics]: Metrics[K] | null };
  };
};

function describeTrend(change: number | undefined): string {
  if (change === undefined) return 'unknown';
  if (change > 2) return 'upward';
  if (change < -2) return 'downward';
  return change >= 0 ? 'slightly bullish' : 'slightly bearish';
}

/** A brief put together from the day's headlines and market figures, for when no AI provider answers. */
async function headlineBrief(date: string, format: BriefFormat): Promise<HeadlineBrief> {
  const soon = <T,>(promise: Promise<T>) => settleWithin(promise, MARKET_WAIT_MS).catch(() => null);
  // Today's brief covers the last 24 hours, as the AI one does: just after
  // midnight UTC the calendar day holds almost nothing.
  const isToday = date === new Date().toISOString().split('T')[0];
  const range = isToday
    ? { from: new Date(Date.now() - 24 * 60 * 60 * 1000), perPage: 100 }
    : { from: `${date}T00:00:00.000Z`, to: `${date}T23:59:59.999Z`, perPage: 100 };
  const period = isToday ? 'in the last 24 hours' : `on ${date}`;
  const [news, fearGreed, global, prices] = await Promise.all([
    newsWithinBudget(
      () => getLatestNews(50, undefined, range),
      () => getLatestNews(50, undefined, { ...range, homepageOnly: true }),
      500,
    ),
    soon(getFearGreedIndex()),
    soon(getGlobalMarketData()),
    soon(getSimplePrices()),
  ]);

  const articles = news.articles.filter((a) => !isSyntheticArticle(a));
  const toned = articles.map((article) => ({ article, tone: headlineTone(articleText(article)) }));
  const themes = headlineThemes(articles);
  const btc = prices?.bitcoin;
  const marketCap = global?.total_market_cap?.usd;
  const dominance = global?.market_cap_percentage?.btc;
  const stories = [...toned].sort((a, b) => Math.abs(b.tone) - Math.abs(a.tone)).slice(0, format === 'summary' ? 3 : 5);

  const parts = [
    articles.length > 0
      ? `${articles.length} crypto articles were published ${period}, ${toneLabel(mean(toned.map((t) => t.tone)))} in wording on balance.`
      : `The live feed has no crypto articles published ${period}.`,
    ...(btc?.usd ? [`Bitcoin is at $${Math.round(btc.usd).toLocaleString('en-US')} (${(btc.usd_24h_change ?? 0).toFixed(1)}% in 24 hours).`] : []),
    ...(themes.length > 0 ? [`Most covered: ${themes.slice(0, 3).map((t) => t.name).join(', ')}.`] : []),
  ];

  return {
    date,
    executiveSummary: parts.join(' '),
    marketOverview: {
      sentiment: toneLabel(mean(toned.map((t) => t.tone))),
      btcTrend: describeTrend(btc?.usd ? btc.usd_24h_change : undefined),
      keyMetrics: {
        // The upstream API sends the value as a string.
        fearGreedIndex: fearGreed ? Number(fearGreed.value) : null,
        btcDominance: dominance ? Math.round(dominance * 10) / 10 : null,
        totalMarketCap: marketCap ? `$${(marketCap / 1e12).toFixed(2)}T` : null,
      },
    },
    topStories: stories.map(({ article, tone }) => ({
      headline: article.title,
      summary: firstSentence(article) ?? article.title,
      impact: Math.abs(tone) >= 0.6 ? 'high' : Math.abs(tone) > 0.1 ? 'medium' : 'low',
      relatedTickers: assetsIn(articleText(article)),
    })),
    sectorsInFocus: themes.slice(0, 4).map((theme) => ({
      sector: theme.name,
      trend: theme.velocity > 0.3 ? 'up' : theme.velocity < -0.3 ? 'down' : 'stable',
      reason: `${theme.articles.length} articles, ${toneLabel(theme.tone)} wording on balance.`,
    })),
    upcomingEvents: [],
    riskAlerts: toned.filter((t) => t.tone <= -0.6).slice(0, 3).map((t) => t.article.title),
    generatedAt: new Date().toISOString(),
  };
}

/**
 * GET /api/ai/brief
 * Generate a daily crypto news brief
 * 
 * Query Parameters:
 * - date: Optional date in YYYY-MM-DD format (defaults to today)
 * - format: 'full' | 'summary' (defaults to 'full')
 */
export async function GET(request: NextRequest) {
  try {
    const deadline = Date.now() + ROUTE_BUDGET_MS - FALLBACK_RESERVE_MS;
    const { searchParams } = new URL(request.url);
    const date = searchParams.get('date') || undefined;
    const format = (searchParams.get('format') || 'full') as BriefFormat;

    // Validate date format if provided
    if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)))) {
      return NextResponse.json(
        { error: 'Invalid date format. Use YYYY-MM-DD' },
        { status: 400 }
      );
    }

    // Validate format
    if (!['full', 'summary'].includes(format)) {
      return NextResponse.json(
        { error: 'Invalid format. Use "full" or "summary"' },
        { status: 400 }
      );
    }

    const day = date ?? new Date().toISOString().split('T')[0];
    const outcome = await answerWithin(
      `brief:${day}:${format}`,
      deadline,
      () => generateDailyBrief(day, format),
      (work) => after(() => work),
    );

    return NextResponse.json({
      success: true,
      brief: outcome.value ?? (await headlineBrief(day, format)),
      ...(outcome.reason && { _fallback: 'heuristic', degradedReason: outcome.reason }),
    });
  } catch (error) {
    console.error('Brief generation error:', error);
    return NextResponse.json(
      {
        error: 'Failed to generate brief',
      },
      { status: 500 }
    );
  }
}
