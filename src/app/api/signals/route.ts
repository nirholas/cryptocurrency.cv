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
import { getLatestNews, type NewsArticle } from '@/lib/crypto-news';
import {
  aiOrFallback,
  editorialArticles,
  isAIConfigured,
  plainText,
  promptAIJson,
  remainingBudgetMs,
} from '@/lib/ai-provider';
import { articleAffectsAsset, KEYWORD_CONFIDENCE_CAP, keywordSentiment } from '@/lib/news-sentiment';
import { aiNotConfiguredResponse } from '@/app/api/_utils';
import { createRequestLogger } from '@/lib/logger';

export const runtime = 'edge';
export const revalidate = 300;

interface TradingSignal {
  ticker: string;
  signal: 'strong_buy' | 'buy' | 'hold' | 'sell' | 'strong_sell';
  confidence: number; // 0-100
  timeframe: '24h' | '1w' | '1m';
  reasoning: string;
  newsEvents: string[];
  riskLevel: 'low' | 'medium' | 'high';
  catalysts: string[];
}

interface SignalsResponse {
  signals: TradingSignal[];
  disclaimer: string;
}

const SYSTEM_PROMPT = `You are a crypto news-based trading signal generator. Analyze news for potential trading opportunities.

IMPORTANT DISCLAIMER: This is for educational purposes only. Not financial advice. Always DYOR.

Based on news sentiment and events, generate signals:
- ticker: Cryptocurrency symbol
- signal: strong_buy, buy, hold, sell, strong_sell
- confidence: 0-100 based on news clarity and reliability
- timeframe: Expected relevance period
- reasoning: Brief explanation
- newsEvents: Key news driving this signal
- riskLevel: Based on volatility and uncertainty
- catalysts: Upcoming events that could affect this

Be CONSERVATIVE. Only give strong signals when news is very clear.
Default to "hold" when uncertain.
Consider: news reliability, market impact, timing.

Respond with JSON: { "signals": [...], "disclaimer": "..." }`;

/** Articles sent to the AI; more would not be answered inside the time budget. */
const AI_ARTICLES = 10;
const MAX_PROMPT_DESCRIPTION_CHARS = 240;
/** Signals returned by the keyword reading, most covered assets first. */
const MAX_HEURISTIC_SIGNALS = 8;
/** Fewest articles before a keyword reading may say anything but "hold". */
const MIN_ARTICLES_FOR_DIRECTION = 2;
/** Mean keyword score (-1 to 1) from which the reading leans buy or sell. */
const DIRECTION_THRESHOLD = 0.2;

const DISCLAIMER =
  'NOT FINANCIAL ADVICE. For educational purposes only. Always do your own research before trading.';

/**
 * Signals from headline tone and coverage alone. Never "strong", and never
 * above the keyword confidence cap: a lexicon match is weak evidence.
 */
function heuristicSignals(articles: NewsArticle[], ticker: string | undefined): SignalsResponse {
  const readings = keywordSentiment(articles, ticker).articles;
  const assets = ticker ? [ticker] : [...new Set(readings.flatMap((r) => r.affectedAssets))];
  const signals = assets
    .map((asset) => ({ asset, about: readings.filter((r) => articleAffectsAsset(r, asset)) }))
    .filter(({ about }) => about.length > 0)
    .sort((a, b) => b.about.length - a.about.length)
    .slice(0, MAX_HEURISTIC_SIGNALS)
    .map(({ asset, about }): TradingSignal => {
      const positive = about.filter((r) => r.sentiment.includes('bullish'));
      const negative = about.filter((r) => r.sentiment.includes('bearish'));
      const score = (positive.length - negative.length) / about.length;
      const directional = about.length >= MIN_ARTICLES_FOR_DIRECTION && Math.abs(score) >= DIRECTION_THRESHOLD;
      const signal = !directional ? 'hold' : score > 0 ? 'buy' : 'sell';
      const drivers = signal === 'buy' ? positive : signal === 'sell' ? negative : about;
      return {
        ticker: asset,
        signal,
        confidence: Math.round(KEYWORD_CONFIDENCE_CAP * (directional ? Math.abs(score) : 0.25)),
        timeframe: '24h',
        reasoning: `Keyword reading of ${about.length} recent articles: ${positive.length} positive, ${negative.length} negative.`,
        newsEvents: [...drivers].sort((a, b) => b.confidence - a.confidence).slice(0, 3).map((r) => r.title),
        riskLevel: 'high',
        catalysts: [],
      };
    });
  return { signals, disclaimer: DISCLAIMER };
}

export async function GET(request: NextRequest) {
  const startedAt = Date.now();
  const searchParams = request.nextUrl.searchParams;
  const limitRaw = parseInt(searchParams.get('limit') || '30');
  const minConfidenceRaw = parseInt(searchParams.get('min_confidence') || '50');
  const limit = Math.min(Number.isNaN(limitRaw) ? 30 : Math.max(1, limitRaw), 50);
  const minConfidence = Number.isNaN(minConfidenceRaw) ? 50 : Math.max(0, Math.min(minConfidenceRaw, 100));
  const ticker = searchParams.get('ticker')?.toUpperCase();

  if (!isAIConfigured()) return aiNotConfiguredResponse();

  try {
    let data;
    try {
      data = await getLatestNews(limit);
    } catch (fetchErr) {
      const logger = createRequestLogger(request);
      logger.error('Failed to fetch latest news for signals', { error: fetchErr });
      return NextResponse.json(
        { error: 'News fetch temporarily unavailable', signals: [], disclaimer: 'Service temporarily unavailable' },
        { status: 503, headers: { 'Retry-After': '60' } }
      );
    }
    
    if (data.articles.length === 0) {
      return NextResponse.json({
        signals: [],
        disclaimer: 'No articles to analyze',
      });
    }

    // Articles about the requested ticker first, so they are the ones the AI reads.
    const editorial = editorialArticles(data.articles);
    const aboutTicker = ticker
      ? new Set(keywordSentiment(editorial, ticker).articles.filter((r) => articleAffectsAsset(r, ticker)).map((r) => r.link))
      : new Set<string>();
    const articles = [
      ...editorial.filter((a) => aboutTicker.has(a.link)),
      ...editorial.filter((a) => !aboutTicker.has(a.link)),
    ];
    const articlesForAnalysis = articles.slice(0, AI_ARTICLES).map(a => ({
      title: a.title,
      source: a.source,
      description: plainText(a.description, MAX_PROMPT_DESCRIPTION_CHARS),
      timeAgo: a.timeAgo,
    }));

    let tickerNote = '';
    if (ticker) {
      tickerNote = `\nFocus especially on ${ticker} but include other relevant signals.`;
    }

    const userPrompt = `Generate news-based trading signals from these ${articlesForAnalysis.length} articles:${tickerNote}

${JSON.stringify(articlesForAnalysis)}`;

    const { value: result, source, reason } = await aiOrFallback<SignalsResponse>({
      key: `signals:${ticker ?? 'all'}:${limit}`,
      budgetMs: remainingBudgetMs(startedAt),
      compute: async () => {
        const answer = await promptAIJson<SignalsResponse>(
          SYSTEM_PROMPT,
          userPrompt,
          { maxTokens: 2000, temperature: 0.3 },
          true,
        );
        if (!Array.isArray(answer?.signals)) throw new Error('AI signals response has no signals');
        return answer;
      },
      fallback: () => heuristicSignals(articles, ticker),
    });
    const heuristic = source === 'heuristic';

    // Filter by confidence. Keyword signals sit below the default threshold by
    // design, so only a threshold the caller asked for applies to them.
    const threshold = heuristic && !searchParams.has('min_confidence') ? 0 : minConfidence;
    let signals = result.signals.filter(s => s.confidence >= threshold);
    
    // Filter by ticker if specified
    if (ticker) {
      signals = signals.filter(s => s.ticker?.toUpperCase() === ticker);
    }
    
    // Sort by confidence
    signals.sort((a, b) => b.confidence - a.confidence);

    // Stats
    const signalCounts = {
      strong_buy: signals.filter(s => s.signal === 'strong_buy').length,
      buy: signals.filter(s => s.signal === 'buy').length,
      hold: signals.filter(s => s.signal === 'hold').length,
      sell: signals.filter(s => s.signal === 'sell').length,
      strong_sell: signals.filter(s => s.signal === 'strong_sell').length,
    };

    return NextResponse.json(
      {
        signals,
        summary: {
          total: signals.length,
          distribution: signalCounts,
          averageConfidence: signals.length > 0 
            ? Math.round(signals.reduce((sum, s) => sum + s.confidence, 0) / signals.length)
            : 0,
        },
        disclaimer: result.disclaimer || DISCLAIMER,
        articlesAnalyzed: heuristic ? articles.length : articlesForAnalysis.length,
        ...(heuristic && { _fallback: 'heuristic', fallbackReason: reason }),
        generatedAt: new Date().toISOString(),
      },
      {
        headers: {
          'Cache-Control': heuristic
            ? 'public, s-maxage=60, stale-while-revalidate=120'
            : 'public, s-maxage=300, stale-while-revalidate=600',
          'Access-Control-Allow-Origin': '*',
        },
      }
    );
  } catch (error) {
    const logger = createRequestLogger(request);
    logger.error('Signal generation error', { error });

    // Signals are a derived, best-effort product. A model outage is not a
    // reason to hand a public endpoint a bare 500 with an empty details
    // object; say what happened and return a well-formed empty result.
    return NextResponse.json(
      {
        signals: [],
        summary: { total: 0, distribution: {}, averageConfidence: 0 },
        disclaimer: DISCLAIMER,
        unavailable: true,
        reason: 'Signal generation is temporarily unavailable.',
        generatedAt: new Date().toISOString(),
      },
      {
        status: 200,
        headers: {
          'Cache-Control': 'public, s-maxage=60',
          'Access-Control-Allow-Origin': '*',
        },
      },
    );
  }
}
