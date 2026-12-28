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
 * GET /api/v1/sentiment
 *
 * Premium API v1 - Market Sentiment Analysis Endpoint
 * Uses AI to analyze crypto news articles for market sentiment.
 * Requires x402 payment or valid API key.
 *
 * @price $0.005 per request
 */

import { type NextRequest, NextResponse } from 'next/server';
import { hybridAuthMiddleware, x402ModeHeaders } from '@/lib/x402';
import { ApiError } from '@/lib/api-error';
import { createRequestLogger } from '@/lib/logger';
import { getLatestNews, type NewsArticle } from '@/lib/crypto-news';
import { promptAIJson, isAIConfigured } from '@/lib/ai-provider';
import { aiCache, generateCacheKey, staleCache, withCache } from '@/lib/cache';
import {
  articleAffectsAsset,
  keywordSentiment,
  normalizeAsset,
  type MarketSentiment,
  type SentimentAnalysis,
  type SentimentArticle,
} from '@/lib/news-sentiment';
import { intParam } from '@/lib/query-params';

export const runtime = 'nodejs';
export const revalidate = 300;

const ENDPOINT = '/api/v1/sentiment';

/** Longest a caller waits, news and AI together. */
const DEADLINE_MS = 12_000;

/** How long one analysis is reused for the same limit and asset. */
const ANALYSIS_TTL_SECONDS = 300;

interface SentimentResponse {
  articles: SentimentArticle[];
  market: MarketSentiment;
}

const SYSTEM_PROMPT = `You are a cryptocurrency market sentiment analyst. Analyze news articles for market sentiment and potential impact.

For each article:
- sentiment: very_bullish, bullish, neutral, bearish, very_bearish
- confidence: 0-100 how confident you are in this assessment
- reasoning: Brief explanation of why this is bullish/bearish
- impactLevel: high (market-moving), medium, low (minor news)
- timeHorizon: immediate (<24h), short_term (1-7 days), long_term (>1 week)
- affectedAssets: Which cryptocurrencies this news affects

Also provide overall market sentiment:
- overall: Aggregated market mood
- score: -100 (extremely bearish) to +100 (extremely bullish)
- confidence: How confident in overall assessment
- summary: 1-2 sentence market summary
- keyDrivers: Top 3 factors driving sentiment

Be objective. Don't overreact to minor news. Consider the source reliability.

Respond with JSON: { "articles": [...], "market": {...} }`;

/** Resolves to null when `promise` has not settled within `ms`; rejects if it rejects first. */
async function settleWithin<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), Math.max(0, ms));
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function analyzeWithAI(
  articles: NewsArticle[],
  asset: string | undefined,
): Promise<SentimentAnalysis> {
  const articlesForAnalysis = articles.map((a) => ({
    title: a.title,
    link: a.link,
    source: a.source,
    description: a.description || '',
    timeAgo: a.timeAgo,
  }));
  const contextNote = asset ? `\nFocus especially on news affecting ${asset}.` : '';
  const userPrompt = `Analyze sentiment for these ${articlesForAnalysis.length} crypto news articles:${contextNote}

${JSON.stringify(articlesForAnalysis, null, 2)}`;

  const result = await promptAIJson<SentimentResponse>(SYSTEM_PROMPT, userPrompt, {
    maxTokens: 4000,
    temperature: 0.3,
  });
  if (!result?.market || !Array.isArray(result.articles)) {
    throw new Error('AI sentiment response is missing articles or market');
  }

  return {
    articles: result.articles,
    market: result.market,
    articlesAnalyzed: articles.length,
    analyzedAt: new Date().toISOString(),
    method: 'ai',
  };
}

interface AnalysisResult {
  analysis: SentimentAnalysis;
  degradedReason?: 'news_unavailable' | 'ai_not_configured' | 'ai_slow' | 'ai_unavailable';
}

/**
 * The AI analysis when it arrives before the deadline, else the last good one
 * from the past hour, else a keyword reading of the same headlines. The caller
 * has already paid, so an AI outage costs quality (marked in `meta`), not the
 * answer. Null only when there is neither news nor an earlier analysis.
 */
async function analyze(limit: number, asset: string | undefined): Promise<AnalysisResult | null> {
  const deadline = Date.now() + DEADLINE_MS;
  const cacheKey = generateCacheKey('v1-sentiment', { limit, asset });
  const lastGood = () => staleCache.get<SentimentAnalysis>(cacheKey);

  const cached = aiCache.get<SentimentAnalysis>(cacheKey);
  if (cached) return { analysis: cached };

  const news = await settleWithin(getLatestNews(limit), DEADLINE_MS).catch((error) => {
    console.warn('[v1/sentiment] news fetch failed:', String(error));
    return null;
  });
  if (!news) {
    const stale = lastGood();
    return stale && { analysis: stale, degradedReason: 'news_unavailable' };
  }

  const { articles } = news;
  const fallback = (degradedReason: AnalysisResult['degradedReason']): AnalysisResult => ({
    analysis: lastGood() ?? keywordSentiment(articles, asset),
    degradedReason,
  });
  if (articles.length === 0) return { analysis: keywordSentiment(articles, asset) };
  if (!isAIConfigured()) return fallback('ai_not_configured');

  // Not cancelled at the deadline: it finishes in the background and fills the
  // cache for the next caller, who would otherwise time out the same way.
  const pending = withCache(
    aiCache,
    cacheKey,
    ANALYSIS_TTL_SECONDS,
    () => analyzeWithAI(articles, asset),
    { serveStaleOnError: false },
  ).catch((error) => {
    console.warn('[v1/sentiment] AI analysis failed:', String(error));
    return 'failed' as const;
  });
  const analysis = await settleWithin(pending, deadline - Date.now());
  if (analysis === 'failed') return fallback('ai_unavailable');
  return analysis ? { analysis } : fallback('ai_slow');
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  // Check authentication (API key or x402 payment) before any other work
  const authResponse = await hybridAuthMiddleware(request, ENDPOINT);
  if (authResponse) return authResponse;

  const logger = createRequestLogger(request);
  const startTime = Date.now();
  const searchParams = request.nextUrl.searchParams;
  const limit = intParam(searchParams, 'limit', { fallback: 20, min: 1, max: 50 });
  const asset = normalizeAsset(searchParams.get('asset'));

  if (asset === null) {
    return NextResponse.json(
      {
        error: 'Invalid asset',
        message: 'asset must be a ticker symbol of 1-15 letters or digits.',
        version: 'v1',
      },
      { status: 400 },
    );
  }

  try {
    logger.info('Fetching sentiment analysis', { limit, asset });

    const result = await analyze(limit, asset);
    if (!result) {
      return NextResponse.json(
        {
          error: 'News temporarily unavailable',
          code: 'NEWS_UNAVAILABLE',
          message: 'The news feed could not be read in time. Please retry shortly.',
          version: 'v1',
        },
        { status: 503, headers: { 'Retry-After': '60', 'Cache-Control': 'no-store' } },
      );
    }

    const { analysis, degradedReason } = result;
    const articles = asset
      ? analysis.articles.filter((a) => articleAffectsAsset(a, asset))
      : analysis.articles;

    const distribution = {
      very_bullish: articles.filter((a) => a.sentiment === 'very_bullish').length,
      bullish: articles.filter((a) => a.sentiment === 'bullish').length,
      neutral: articles.filter((a) => a.sentiment === 'neutral').length,
      bearish: articles.filter((a) => a.sentiment === 'bearish').length,
      very_bearish: articles.filter((a) => a.sentiment === 'very_bearish').length,
    };

    logger.request(request.method, request.nextUrl.pathname, 200, Date.now() - startTime);

    return NextResponse.json(
      {
        articles,
        market: analysis.market,
        distribution,
        highImpactNews: articles.filter((a) => a.impactLevel === 'high'),
        version: 'v1',
        meta: {
          endpoint: ENDPOINT,
          articlesAnalyzed: analysis.articlesAnalyzed,
          asset: asset || 'all',
          analyzedAt: analysis.analyzedAt,
          method: analysis.method,
          ...(degradedReason && { degraded: true, degradedReason }),
        },
      },
      {
        headers: {
          // Paid content: a shared cache would hand it to callers who did not pay.
          'Cache-Control': degradedReason
            ? 'no-store'
            : `private, max-age=${ANALYSIS_TTL_SECONDS}`,
          'Access-Control-Allow-Origin': '*',
          'X-Data-Source': analysis.method === 'ai' ? 'AI' : 'Keyword',
          ...x402ModeHeaders(),
        },
      },
    );
  } catch (error) {
    logger.error('Failed to analyze sentiment', error);
    return ApiError.internal('Failed to analyze sentiment', error);
  }
}
