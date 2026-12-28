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
import { getLatestNews, isSyntheticArticle, type NewsArticle } from '@/lib/crypto-news';
import {
  answerWithin,
  articleText,
  assetsIn,
  coverageVelocity,
  headlineTone,
  HEURISTIC_CONFIDENCE_CAP,
  mean,
  newsWithinBudget,
  promptAIJson,
  promptLines,
  rankAssets,
  ROUTE_BUDGET_MS,
  toneLabel,
  toTicker,
} from '@/lib/ai-provider';
import { createRequestLogger } from '@/lib/logger';

// Node.js, not edge: each edge route bundles its own copy of the caches and of
// the provider cooldowns, so none of them would learn from the others.
export const runtime = 'nodejs';
export const revalidate = 300;

/** Articles sent to the AI: more takes the free models past the route's time budget. */
const AI_ARTICLES = 10;

const DISCLAIMER =
  '⚠️ NOT FINANCIAL ADVICE. For educational purposes only. Always do your own research before trading.';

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

async function signalsFromAI(articles: NewsArticle[], ticker: string | undefined): Promise<SignalsResponse> {
  const tickerNote = ticker ? `\nFocus especially on ${ticker} but include other relevant signals.` : '';
  const result = await promptAIJson<Partial<SignalsResponse>>(
    SYSTEM_PROMPT,
    `Generate news-based trading signals from these ${articles.length} articles:${tickerNote}\n\n${promptLines(articles)}`,
    { maxTokens: 2000, temperature: 0.3 },
    true,
  );
  if (!Array.isArray(result?.signals)) throw new Error('AI signals response has no signals array');
  return {
    signals: result.signals.filter((s) => typeof s?.ticker === 'string' && typeof s.confidence === 'number'),
    disclaimer: result.disclaimer || DISCLAIMER,
  };
}

/**
 * Signals from headline wording alone, for when no AI provider answers: the
 * tone of each asset's headlines and whether its coverage is growing. Never a
 * "strong" signal, and a direction only when at least two headlines support it.
 */
function headlineSignals(articles: NewsArticle[]): SignalsResponse {
  const signals = rankAssets(articles).map(({ ticker }): TradingSignal => {
    const about = articles.filter((a) => assetsIn(articleText(a)).includes(ticker));
    const toned = about
      .map((article) => ({ article, tone: headlineTone(articleText(article)) }))
      .sort((a, b) => Math.abs(b.tone) - Math.abs(a.tone));
    const tone = mean(toned.map((t) => t.tone));
    const agreeing = toned.filter((t) => t.tone !== 0 && Math.sign(t.tone) === Math.sign(tone)).length;
    const velocity = coverageVelocity(about, articles);
    const momentum = velocity > 0.3 ? 'rising' : velocity < -0.3 ? 'falling' : 'steady';
    const directional = agreeing >= 2 && Math.abs(tone) >= 0.15;
    const confidence = 15 + 3 * Math.min(about.length, 5) + 15 * Math.abs(tone);
    return {
      ticker,
      signal: directional ? (tone > 0 ? 'buy' : 'sell') : 'hold',
      confidence: Math.round(Math.min(HEURISTIC_CONFIDENCE_CAP, confidence)),
      timeframe: '24h',
      reasoning: `Headline reading, not AI analysis: ${about.length} recent ${about.length === 1 ? 'headline' : 'headlines'}, ${toneLabel(tone)} wording on balance, coverage ${momentum}.`,
      newsEvents: toned.slice(0, 3).map((t) => t.article.title),
      riskLevel: 'high',
      catalysts: [],
    };
  });
  return { signals, disclaimer: DISCLAIMER };
}

export async function GET(request: NextRequest) {
  const deadline = Date.now() + ROUTE_BUDGET_MS;
  const searchParams = request.nextUrl.searchParams;
  const limitRaw = parseInt(searchParams.get('limit') || '30');
  const minConfidenceRaw = parseInt(searchParams.get('min_confidence') || '');
  const limit = Math.min(Number.isNaN(limitRaw) ? 30 : Math.max(1, limitRaw), 50);
  const requestedMinConfidence = Number.isNaN(minConfidenceRaw) ? undefined : Math.max(0, Math.min(minConfidenceRaw, 100));
  const tickerParam = searchParams.get('ticker')?.trim();
  const ticker = tickerParam ? toTicker(tickerParam) : undefined;

  let articles: NewsArticle[];
  try {
    // With a ticker, read further back so that its own coverage fills the sample.
    const perPage = ticker ? 200 : limit;
    const news = await newsWithinBudget(
      () => getLatestNews(limit, undefined, { perPage }),
      () => getLatestNews(limit, undefined, { perPage, homepageOnly: true }),
    );
    const pool = news.articles.filter((a) => !isSyntheticArticle(a));
    const about = ticker ? pool.filter((a) => assetsIn(articleText(a)).includes(ticker)) : [];
    articles = [...about, ...pool.filter((a) => !about.includes(a))].slice(0, limit);
  } catch (fetchErr) {
    const logger = createRequestLogger(request);
    logger.error('Failed to fetch latest news for signals', { error: fetchErr });
    return NextResponse.json(
      { error: 'News fetch temporarily unavailable', signals: [], disclaimer: 'Service temporarily unavailable' },
      { status: 503, headers: { 'Retry-After': '60' } }
    );
  }

  if (articles.length === 0) {
    return NextResponse.json({
      signals: [],
      disclaimer: 'No articles to analyze',
    });
  }

  try {
    const outcome = await answerWithin(
      `signals:${limit}:${ticker ?? ''}`,
      deadline,
      () => signalsFromAI(articles.slice(0, AI_ARTICLES), ticker),
      (work) => after(() => work),
    );
    const result = outcome.value ?? headlineSignals(articles);

    // The default threshold suits AI confidence. A headline reading never
    // claims that much, so it is filtered only when the caller asked for it.
    const minConfidence = requestedMinConfidence ?? (outcome.value ? 50 : 0);
    const signals = result.signals
      .filter((s) => s.confidence >= minConfidence)
      .filter((s) => !ticker || toTicker(s.ticker) === ticker)
      .sort((a, b) => b.confidence - a.confidence);

    // Stats
    const signalCounts = {
      strong_buy: signals.filter(s => s.signal === 'strong_buy').length,
      buy: signals.filter(s => s.signal === 'buy').length,
      hold: signals.filter(s => s.signal === 'hold').length,
      sell: signals.filter(s => s.signal === 'sell').length,
      strong_sell: signals.filter(s => s.signal === 'strong_sell').length,
    };

    const maxAge = outcome.value ? 300 : 60;
    return NextResponse.json(
      {
        signals,
        summary: {
          total: signals.length,
          distribution: signalCounts,
          averageConfidence: Math.round(mean(signals.map((s) => s.confidence))),
        },
        disclaimer: result.disclaimer,
        articlesAnalyzed: outcome.value ? Math.min(articles.length, AI_ARTICLES) : articles.length,
        ...(outcome.reason && { _fallback: 'heuristic', degradedReason: outcome.reason }),
        generatedAt: new Date().toISOString(),
      },
      {
        headers: {
          'Cache-Control': `public, s-maxage=${maxAge}, stale-while-revalidate=${maxAge * 2}`,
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
