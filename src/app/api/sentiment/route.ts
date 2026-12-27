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
import { instrumented } from '@/lib/telemetry-middleware';

export const runtime = 'edge';
export const revalidate = 300;

/**
 * How long one AI analysis of the latest news is reused. Every `?asset=` and
 * every poll shares it: the analysis covers the whole feed and the asset
 * filter runs on the result. Before this, each request re-ran a ~7k-token
 * prompt, and one client polling a single asset spent the AI provider's whole
 * daily token budget on its own.
 */
const ANALYSIS_TTL_SECONDS = 300;

/** Edge cache lifetime for a keyword answer, kept short so AI output returns as soon as it can. */
const DEGRADED_CACHE_SECONDS = 60;

/**
 * How long a request waits for the AI before answering without it. The provider
 * chain tries every rung in turn, up to 6 s each, so with most of them out of
 * quota an uncached request took 20-80 s to reach the keyword fallback. The
 * analysis keeps running after the response and fills the cache for later ones.
 */
const AI_WAIT_MS = 4_000;

/**
 * Articles sent to the AI. A longer list needs a longer answer than the free
 * tiers finish in time; the rest are read from their headline keywords.
 */
const AI_ARTICLES = 10;
const MAX_PROMPT_DESCRIPTION_CHARS = 240;

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

interface AISentimentResponse {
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
- affectedAssets: Uppercase ticker symbols of the cryptocurrencies this news affects

Also provide overall market sentiment:
- overall: Aggregated market mood
- score: -100 (extremely bearish) to +100 (extremely bullish)
- confidence: How confident in overall assessment
- summary: 1-2 sentence market summary
- keyDrivers: Top 3 factors driving sentiment

Be objective. Don't overreact to minor news. Consider the source reliability.

Respond with JSON: { "articles": [...], "market": {...} }`;

function parseLimit(raw: string | null): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  if (!Number.isFinite(parsed)) return DEFAULT_LIMIT;
  return Math.min(Math.max(parsed, 1), MAX_LIMIT);
}

async function analyzeWithAI(articles: NewsArticle[]): Promise<SentimentAnalysis> {
  const articlesForAnalysis = articles.slice(0, AI_ARTICLES).map((a) => ({
    title: a.title,
    link: a.link,
    source: a.source,
    description: (a.description || '').slice(0, MAX_PROMPT_DESCRIPTION_CHARS),
    timeAgo: a.timeAgo,
  }));

  const userPrompt = `Analyze sentiment for these ${articlesForAnalysis.length} crypto news articles:

${JSON.stringify(articlesForAnalysis)}`;

  const result = await promptAIJson<AISentimentResponse>(SYSTEM_PROMPT, userPrompt, {
    maxTokens: 2500,
    temperature: 0.3,
  });

  if (!result?.market || !Array.isArray(result.articles)) {
    throw new Error('AI sentiment response is missing articles or market');
  }

  return {
    articles: result.articles,
    market: result.market,
    articlesAnalyzed: articlesForAnalysis.length,
    analyzedAt: new Date().toISOString(),
    method: 'ai',
  };
}

/** An AI analysis plus a keyword reading of the requested articles it did not cover. */
function withRemainingArticles(
  analysis: SentimentAnalysis,
  articles: NewsArticle[],
  asset: string | undefined,
): SentimentAnalysis {
  const covered = new Set(analysis.articles.map((a) => a.link));
  const rest = articles.slice(AI_ARTICLES).filter((a) => !covered.has(a.link));
  if (rest.length === 0) return analysis;
  return {
    ...analysis,
    articles: [...analysis.articles, ...keywordSentiment(rest, asset).articles],
    articlesAnalyzed: analysis.articlesAnalyzed + rest.length,
  };
}

/** Resolves to null when `promise` has not settled within `ms`; rejects if it rejects first. */
async function settleWithin<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The AI analysis when a provider gives one within AI_WAIT_MS, else the last
 * good one from the past hour, else the keyword reading of the same articles.
 */
async function analyze(
  articles: NewsArticle[],
  limit: number,
  asset: string | undefined,
): Promise<{ analysis: SentimentAnalysis; degradedReason?: string }> {
  if (!isAIConfigured()) {
    return { analysis: keywordSentiment(articles, asset), degradedReason: 'ai_not_configured' };
  }
  const cacheKey = generateCacheKey('sentiment-analysis', { limit });
  try {
    const pending = withCache(aiCache, cacheKey, ANALYSIS_TTL_SECONDS, () =>
      analyzeWithAI(articles),
    );
    const analysis = await settleWithin(pending, AI_WAIT_MS);
    if (analysis) return { analysis: withRemainingArticles(analysis, articles, asset) };

    after(() =>
      pending.then(
        () => undefined,
        (error) => console.warn('[sentiment] background AI analysis failed:', String(error)),
      ),
    );
    const lastGood = staleCache.get<SentimentAnalysis>(cacheKey);
    return {
      analysis: lastGood ? withRemainingArticles(lastGood, articles, asset) : keywordSentiment(articles, asset),
      degradedReason: 'ai_slow',
    };
  } catch (error) {
    console.warn('[sentiment] AI analysis unavailable, answering from headline keywords:', String(error));
    return { analysis: keywordSentiment(articles, asset), degradedReason: 'ai_unavailable' };
  }
}

export const GET = instrumented(
  async function GET(request: NextRequest) {
    const searchParams = request.nextUrl.searchParams;
    const limit = parseLimit(searchParams.get('limit'));
    const asset = normalizeAsset(searchParams.get('asset'));

    if (asset === null) {
      return NextResponse.json(
        {
          error: 'Invalid asset',
          message: 'asset must be a ticker symbol of 1-15 letters or digits.',
        },
        { status: 400 },
      );
    }

    let news;
    try {
      news = await getLatestNews(limit);
    } catch (error) {
      console.error('[sentiment] news fetch failed:', error);
      return NextResponse.json(
        {
          error: 'News temporarily unavailable',
          message: 'The news feed could not be read. Please retry shortly.',
        },
        { status: 503, headers: { 'Retry-After': '60' } },
      );
    }

    if (news.articles.length === 0) {
      return NextResponse.json({
        articles: [],
        market: {
          overall: 'neutral',
          score: 0,
          confidence: 0,
          summary: 'No articles to analyze',
          keyDrivers: [],
        },
      });
    }

    const { analysis, degradedReason } = await analyze(news.articles, limit, asset);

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

    const maxAge = degradedReason ? DEGRADED_CACHE_SECONDS : ANALYSIS_TTL_SECONDS;

    return NextResponse.json(
      {
        articles,
        market: analysis.market,
        distribution,
        ...(analysis.method === 'keyword' && { _fallback: 'heuristic' }),
        highImpactNews: articles.filter((a) => a.impactLevel === 'high'),
        meta: {
          articlesAnalyzed: analysis.articlesAnalyzed,
          asset: asset || 'all',
          analyzedAt: analysis.analyzedAt,
          method: analysis.method,
          ...(degradedReason && { degraded: true, degradedReason }),
        },
      },
      {
        headers: {
          'Cache-Control': `public, s-maxage=${maxAge}, stale-while-revalidate=${maxAge * 2}`,
          'Access-Control-Allow-Origin': '*',
        },
      },
    );
  },
  { name: 'sentiment' },
);
