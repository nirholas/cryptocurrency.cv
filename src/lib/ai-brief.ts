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
 * AI Daily Brief Generator
 * Generates comprehensive daily digest of crypto news
 */

import { aiCache, withCache } from './cache';
import {
  aiComplete,
  isAnyAIProviderConfigured,
  mean,
  newsWithinBudget,
  promptLines,
  readingOf,
  settleWithin,
  toneLabel,
} from './ai-provider';
import { getLatestNews, isSyntheticArticle, type NewsArticle } from './crypto-news';
import { getFearGreedIndex, getGlobalMarketData, getSimplePrices } from './market-data';

// Types
export interface DailyBrief {
  date: string;
  executiveSummary: string;
  marketOverview: {
    sentiment: 'bullish' | 'bearish' | 'neutral';
    btcTrend: string;
    keyMetrics: {
      /** Null when the source could not be read, or the brief is for an earlier day. */
      fearGreedIndex: number | null;
      btcDominance: number | null;
      totalMarketCap: string | null;
    };
  };
  topStories: {
    headline: string;
    summary: string;
    impact: 'high' | 'medium' | 'low';
    relatedTickers: string[];
  }[];
  sectorsInFocus: {
    sector: string;
    trend: 'up' | 'down' | 'stable';
    reason: string;
  }[];
  upcomingEvents: {
    event: string;
    date: string;
    potentialImpact: string;
  }[];
  riskAlerts: string[];
  generatedAt: string;
}

export type BriefFormat = 'full' | 'summary';

/**
 * Format market cap to human readable string
 */
function formatMarketCap(value: number): string {
  if (value >= 1e12) {
    return `$${(value / 1e12).toFixed(2)}T`;
  }
  if (value >= 1e9) {
    return `$${(value / 1e9).toFixed(2)}B`;
  }
  return `$${(value / 1e6).toFixed(2)}M`;
}

/**
 * Determine market sentiment from price change
 */
function determineSentiment(btcChange24h: number, fearGreedValue: number): 'bullish' | 'bearish' | 'neutral' {
  if (btcChange24h > 3 && fearGreedValue > 55) return 'bullish';
  if (btcChange24h < -3 && fearGreedValue < 45) return 'bearish';
  if (btcChange24h > 1 || fearGreedValue > 55) return 'bullish';
  if (btcChange24h < -1 || fearGreedValue < 45) return 'bearish';
  return 'neutral';
}

interface BriefMarket {
  btcPrice: number | null;
  btcChange24h: number | null;
  fearGreedIndex: number | null;
  btcDominance: number | null;
  totalMarketCap: string | null;
}

/** A market source, or null when it fails or takes longer than `waitMs`. */
function soon<T>(source: Promise<T>, waitMs: number): Promise<T | null> {
  return settleWithin(source, waitMs).catch(() => null);
}

/** Current market figures; null for each one that could not be read in time. */
async function readMarket(waitMs: number): Promise<BriefMarket> {
  const [fearGreed, globalData, prices] = await Promise.all([
    soon(getFearGreedIndex(), waitMs),
    soon(getGlobalMarketData(), waitMs),
    soon(getSimplePrices(), waitMs),
  ]);
  const dominance = globalData?.market_cap_percentage?.btc;
  const marketCap = globalData?.total_market_cap?.usd;
  const btc = prices?.bitcoin;
  return {
    btcPrice: btc?.usd || null,
    btcChange24h: btc?.usd ? (btc.usd_24h_change ?? null) : null,
    // The upstream API sends the value as a string.
    fearGreedIndex: fearGreed ? Number(fearGreed.value) : null,
    btcDominance: dominance ? Math.round(dominance * 10) / 10 : null,
    totalMarketCap: marketCap ? formatMarketCap(marketCap) : null,
  };
}

/**
 * The news and market figures a brief for `date` is written from. Today's brief
 * covers the last 24 hours, because just after midnight UTC the calendar day
 * holds almost nothing. For an earlier day `market` is null: the sources only
 * give current figures.
 */
export async function briefMaterial(
  date: string,
  marketWaitMs = 3_000,
): Promise<{ articles: NewsArticle[]; market: BriefMarket | null; isToday: boolean }> {
  const isToday = date === new Date().toISOString().split('T')[0];
  const range = isToday
    ? { from: new Date(Date.now() - 24 * 60 * 60 * 1000), perPage: 100 }
    : { from: `${date}T00:00:00.000Z`, to: `${date}T23:59:59.999Z`, perPage: 100 };
  const [news, market] = await Promise.all([
    newsWithinBudget(
      () => getLatestNews(50, undefined, range),
      () => getLatestNews(50, undefined, { ...range, homepageOnly: true }),
      500,
    ),
    isToday ? readMarket(marketWaitMs) : null,
  ]);
  return { articles: news.articles.filter((a) => !isSyntheticArticle(a)), market, isToday };
}

/** Market figures as published in a brief; null where a source could not be read. */
export function marketOverview(articles: NewsArticle[], market: BriefMarket | null): DailyBrief['marketOverview'] {
  const change = market?.btcChange24h ?? null;
  const fearGreed = market?.fearGreedIndex ?? null;
  return {
    sentiment:
      change === null && fearGreed === null
        ? toneLabel(mean(articles.map((a) => readingOf(a).tone)))
        : determineSentiment(change ?? 0, fearGreed ?? 50),
    btcTrend: describeTrend(change),
    keyMetrics: {
      fearGreedIndex: fearGreed,
      btcDominance: market?.btcDominance ?? null,
      totalMarketCap: market?.totalMarketCap ?? null,
    },
  };
}

function describeTrend(change: number | null): string {
  if (change === null) return 'unknown';
  if (change > 5) return 'strong rally';
  if (change > 2) return 'upward';
  if (change > 0) return 'slightly bullish';
  if (change > -2) return 'slightly bearish';
  return change > -5 ? 'downward' : 'sharp decline';
}

/**
 * Generate the daily brief.
 *
 * Throws when no provider answers, the answer cannot be read or the day has no
 * news; /api/ai/brief then writes the brief from the headlines.
 */
export async function generateDailyBrief(
  date?: string,
  format: BriefFormat = 'full'
): Promise<DailyBrief> {
  const targetDate = date || new Date().toISOString().split('T')[0];
  const cacheKey = `ai:brief:${targetDate}:${format}`;
  
  // Cache briefs for 1 hour
  return withCache(aiCache, cacheKey, 3600, async () => {
    const { articles, market } = await briefMaterial(targetDate);
    if (articles.length === 0) throw new Error(`no news published on ${targetDate}`);

    const marketContext = market
      ? `Market Data:
- BTC Price: ${market.btcPrice === null ? 'unknown' : `$${market.btcPrice.toLocaleString('en-US')}`}
- BTC 24h Change: ${market.btcChange24h === null ? 'unknown' : `${market.btcChange24h.toFixed(2)}%`}
- Fear & Greed Index: ${market.fearGreedIndex ?? 'unknown'}
- BTC Dominance: ${market.btcDominance === null ? 'unknown' : `${market.btcDominance}%`}
- Total Market Cap: ${market.totalMarketCap ?? 'unknown'}`
      : 'Market data for that day is not available; do not state prices or index values unless a headline does.';

    const systemPrompt = `You are a professional crypto market analyst creating a daily brief. 
Be objective, data-driven, and concise. Focus on actionable insights.
Always respond with valid JSON matching the exact schema provided.`;

    const userPrompt = `Generate a daily crypto brief for ${targetDate}.

${marketContext}

Recent News Headlines:
${promptLines(articles)}

Return a JSON object with this exact structure:
{
  "executiveSummary": "2-3 sentences summarizing the day",
  "topStories": [
    {
      "headline": "story headline",
      "summary": "brief summary",
      "impact": "high|medium|low",
      "relatedTickers": ["BTC", "ETH", etc]
    }
  ],
  "sectorsInFocus": [
    {
      "sector": "DeFi|NFTs|L2|etc",
      "trend": "up|down|stable",
      "reason": "brief reason"
    }
  ],
  "upcomingEvents": [
    {
      "event": "event name",
      "date": "date string",
      "potentialImpact": "brief impact description"
    }
  ],
  "riskAlerts": ["alert 1", "alert 2"]
}

Include 3-5 top stories, 2-4 sectors, 0-3 upcoming events, and 0-3 risk alerts based on the news.
${format === 'summary' ? 'Keep responses brief and focus on executive summary.' : 'Provide comprehensive analysis.'}`;

    const response = await aiComplete(systemPrompt, userPrompt, { 
      maxTokens: format === 'summary' ? 800 : 2000,
      temperature: 0.3 
    });

    const json = response.match(/\{[\s\S]*\}/);
    if (!json) throw new Error('AI brief contains no JSON');
    const aiData = JSON.parse(json[0]);
    if (typeof aiData.executiveSummary !== 'string') throw new Error('AI brief has no summary');

    return {
      date: targetDate,
      executiveSummary: aiData.executiveSummary,
      marketOverview: marketOverview(articles, market),
      topStories: aiData.topStories || [],
      sectorsInFocus: aiData.sectorsInFocus || [],
      upcomingEvents: aiData.upcomingEvents || [],
      riskAlerts: aiData.riskAlerts || [],
      generatedAt: new Date().toISOString(),
    };
  });
}

/**
 * Check if AI is configured
 */
export function isAIConfigured(): boolean {
  return isAnyAIProviderConfigured();
}
