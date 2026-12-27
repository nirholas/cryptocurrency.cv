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
import { generateDailyBrief, isAIConfigured, type BriefFormat, type DailyBrief } from '@/lib/ai-brief';
import { aiOrFallback, editorialArticles, plainText, settleWithin } from '@/lib/ai-provider';
import { getLatestNews } from '@/lib/crypto-news';
import { getFearGreedIndex, getGlobalMarketData, getSimplePrices } from '@/lib/market-data';
import { keywordNarratives } from '@/lib/keyword-narratives';
import { keywordSentiment } from '@/lib/news-sentiment';

export const runtime = 'edge';

/** Wait for the AI, leaving time to build the fallback inside the 7.5 s route budget. */
const AI_WAIT_MS = 5_500;
/** Wait for each market figure in the fallback; a missing one is left out of the summary. */
const MARKET_WAIT_MS = 1_800;

const orNull = <T,>(work: Promise<T>): Promise<T | null> => settleWithin(work, MARKET_WAIT_MS).catch(() => null);

function describeBtcMove(change: number | undefined): string {
  if (change === undefined) return 'unavailable';
  if (Math.abs(change) < 0.5) return 'flat';
  const size = Math.abs(change) > 5 ? 'sharply ' : '';
  return `${size}${change > 0 ? 'up' : 'down'}`;
}

/** A brief computed from the last day's headlines and market data, with no AI involved. */
async function heuristicBrief(date: string, format: BriefFormat): Promise<DailyBrief> {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const [news, fearGreed, global, prices] = await Promise.all([
    getLatestNews(50, undefined, { from: since }),
    orNull(getFearGreedIndex()),
    orNull(getGlobalMarketData()),
    orNull(getSimplePrices()),
  ]);
  const articles = editorialArticles(news.articles);
  const reading = keywordSentiment(articles);
  const themes = keywordNarratives(articles).slice(0, 4);

  const btc = prices?.bitcoin;
  const btcChange = btc?.usd_24h_change ?? undefined;
  const fearGreedValue = fearGreed ? Number(fearGreed.value) : undefined;
  const marketCap = global?.total_market_cap?.usd;

  // Headlines with the strongest wording first; ties keep the feed's own order.
  const ranked = reading.articles
    .map((a, i) => ({ ...a, description: articles[i].description }))
    .sort((a, b) => b.confidence - a.confidence);

  const summary = [
    `${articles.length} articles from the last 24 hours: ${reading.articles.filter((a) => a.sentiment.includes('bullish')).length} read positive and ${reading.articles.filter((a) => a.sentiment.includes('bearish')).length} negative by keyword.`,
    themes.length > 0 && `Most covered: ${themes.map((t) => t.name).join(', ')}.`,
    btc && btcChange !== undefined && `Bitcoin trades at $${btc.usd.toLocaleString('en-US')} (${btcChange >= 0 ? '+' : ''}${btcChange.toFixed(2)}% in 24 hours).`,
    fearGreedValue !== undefined && `The Fear & Greed Index is at ${fearGreedValue}.`,
  ].filter(Boolean);

  return {
    date,
    executiveSummary: summary.join(' '),
    marketOverview: {
      sentiment: reading.market.score > 10 ? 'bullish' : reading.market.score < -10 ? 'bearish' : 'neutral',
      btcTrend: describeBtcMove(btcChange),
      keyMetrics: {
        // Same defaults as the AI brief uses when a figure is missing.
        fearGreedIndex: fearGreedValue ?? 50,
        btcDominance: Math.round((global?.market_cap_percentage?.btc ?? 0) * 10) / 10,
        totalMarketCap: marketCap ? `$${(marketCap / 1e12).toFixed(2)}T` : 'unavailable',
      },
    },
    topStories: ranked.slice(0, format === 'summary' ? 3 : 5).map((a) => ({
      headline: a.title,
      summary: plainText(a.description, 280) || a.title,
      impact: a.impactLevel,
      relatedTickers: a.affectedAssets,
    })),
    sectorsInFocus: themes.map((t) => ({
      sector: t.name,
      trend: t.sentiment === 'bullish' ? 'up' : t.sentiment === 'bearish' ? 'down' : 'stable',
      reason: t.description,
    })),
    upcomingEvents: [],
    riskAlerts: ranked
      .filter((a) => a.sentiment.includes('bearish'))
      .slice(0, 3)
      .map((a) => a.title),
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
    // Check if AI is configured
    if (!isAIConfigured()) {
      return NextResponse.json(
        {
          error: 'AI not configured',
          message: 'No AI provider API key found. Set OPENAI_API_KEY, ANTHROPIC_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY',
        },
        { status: 503 }
      );
    }

    const { searchParams } = new URL(request.url);
    const date = searchParams.get('date') || undefined;
    const format = (searchParams.get('format') || 'full') as BriefFormat;

    // Validate date format if provided
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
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
    const { value: brief, source, reason } = await aiOrFallback<DailyBrief>({
      key: `ai-brief-route:${day}:${format}`,
      budgetMs: AI_WAIT_MS,
      compute: () => generateDailyBrief(day, format),
      fallback: () => heuristicBrief(day, format),
    });

    return NextResponse.json({
      success: true,
      brief,
      ...(source === 'heuristic' && { _fallback: 'heuristic', fallbackReason: reason }),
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
