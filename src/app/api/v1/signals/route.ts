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
 * GET /api/v1/signals
 *
 * Premium API v1 - Trading Signals Endpoint
 * AI-generated trading signals based on news sentiment and market data.
 * Requires x402 payment or valid API key.
 *
 */

import { after, type NextRequest, NextResponse } from "next/server";
import { hybridAuthMiddleware } from "@/lib/x402";
import { ApiError } from "@/lib/api-error";
import { createRequestLogger } from "@/lib/logger";
import { getLatestNews, type NewsArticle } from "@/lib/crypto-news";
import {
  aiUnavailableReply,
  answerWithin,
  beforeDeadline,
  HEURISTIC_CONFIDENCE_CAP,
  isAIUnavailableError,
  mean,
  newsWithinBudget,
  promptAIJson,
  promptLines,
  rankAssets,
  readingOf,
  ROUTE_AI_LIMITS,
  ROUTE_BUDGET_MS,
  toneLabel,
} from "@/lib/ai-provider";
import { intParam } from '@/lib/query-params';

export const runtime = 'nodejs';
export const revalidate = 300;

const ENDPOINT = "/api/v1/signals";

const SYSTEM_PROMPT = `You are a crypto news-based trading signal generator. Analyze news for potential trading opportunities.

IMPORTANT DISCLAIMER: This is for educational purposes only. Not financial advice. Always DYOR.

Based on news sentiment and events, generate signals:
- ticker: Cryptocurrency symbol
- signal: strong_buy, buy, hold, sell, strong_sell
- confidence: 0-100 based on news clarity and reliability
- timeframe: Expected relevance period (24h, 1w, 1m)
- reasoning: Brief explanation
- newsEvents: Key news driving this signal
- riskLevel: Based on volatility and uncertainty (low, medium, high)
- catalysts: Upcoming events that could affect this

Be CONSERVATIVE. Only give strong signals when news is very clear.
Default to "hold" when uncertain.

Respond with JSON: { "signals": [...], "disclaimer": "..." }`;

const DISCLAIMER = "Not financial advice. For educational purposes only.";

interface Signal {
  ticker: string;
  signal: string;
  confidence: number;
  timeframe: string;
  reasoning: string;
  newsEvents: string[];
  riskLevel: string;
  catalysts: string[];
}

interface SignalsAnswer {
  signals: Signal[];
  disclaimer?: string;
}

async function signalsFromAI(articles: NewsArticle[]): Promise<SignalsAnswer> {
  const answer = await promptAIJson<SignalsAnswer>(
    SYSTEM_PROMPT,
    `Analyze these ${articles.length} articles and generate trading signals:\n\n${promptLines(articles, articles.length)}`,
    { maxTokens: 2000, ...ROUTE_AI_LIMITS },
  );
  if (!Array.isArray(answer?.signals)) throw new Error("AI signals response has no signals array");
  return answer;
}

/**
 * Signals from headline wording alone, for when no AI provider answers in
 * time. Never a "strong" signal, and a direction only when at least two
 * headlines agree on it.
 */
function signalsFromHeadlines(articles: NewsArticle[]): SignalsAnswer {
  const signals = rankAssets(articles).map(({ ticker, mentions }): Signal => {
    const about = articles
      .filter((a) => readingOf(a).assets.includes(ticker))
      .sort((a, b) => Math.abs(readingOf(b).tone) - Math.abs(readingOf(a).tone));
    const tone = mean(about.map((a) => readingOf(a).tone));
    const agreeing = about.filter((a) => readingOf(a).tone * tone > 0).length;
    const directional = agreeing >= 2 && Math.abs(tone) >= 0.15;
    return {
      ticker,
      signal: directional ? (tone > 0 ? "buy" : "sell") : "hold",
      confidence: Math.round(Math.min(HEURISTIC_CONFIDENCE_CAP, 15 + 3 * Math.min(mentions, 5) + 15 * Math.abs(tone))),
      timeframe: "24h",
      reasoning: `Headline reading, not AI analysis: ${mentions} recent headline(s), ${toneLabel(tone)} wording on balance.`,
      newsEvents: about.slice(0, 3).map((a) => a.title),
      riskLevel: "high",
      catalysts: [],
    };
  });
  return { signals };
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const logger = createRequestLogger(request);
  const startTime = Date.now();
  const deadline = startTime + ROUTE_BUDGET_MS;

  const authResponse = await hybridAuthMiddleware(request, ENDPOINT);
  if (authResponse) return authResponse;

  const searchParams = request.nextUrl.searchParams;
  const limit = intParam(searchParams, 'limit', { fallback: 30, min: 1, max: 50 });
  const minConfidence = intParam(searchParams, 'min_confidence', { fallback: 50, min: 0, max: 100 });

  try {
    logger.info("Generating trading signals", { limit, minConfidence });

    const data = await beforeDeadline(
      newsWithinBudget(
        () => getLatestNews(limit),
        () => getLatestNews(limit, undefined, { homepageOnly: true }),
      ),
      deadline,
      "news",
    );
    const outcome = await answerWithin(
      `v1-signals:${limit}`,
      deadline,
      () => signalsFromAI(data.articles),
      (work) => after(() => work),
    );
    const result = outcome.value ?? signalsFromHeadlines(data.articles);

    // The default threshold suits AI confidence. A headline reading never
    // claims that much, so it is filtered only when the caller asked for it.
    const threshold = outcome.reason && !searchParams.has("min_confidence") ? 0 : minConfidence;
    const signals = result.signals.filter((s) => (s.confidence || 0) >= threshold);

    return NextResponse.json(
      {
        signals,
        total: signals.length,
        minConfidence: threshold,
        articlesAnalyzed: data.articles.length,
        ...(outcome.reason && { degraded: true, degradedReason: outcome.reason }),
        disclaimer: result.disclaimer || DISCLAIMER,
        version: "v1",
        duration: Date.now() - startTime,
      },
      {
        headers: {
          "Cache-Control": outcome.reason ? "no-store" : "public, s-maxage=300, stale-while-revalidate=600",
        },
      },
    );
  } catch (error) {
    if (isAIUnavailableError(error)) return NextResponse.json(...aiUnavailableReply((error as Error).message));
    logger.error("Signals error", { error });
    const apiError = ApiError.from(error);
    return NextResponse.json(
      { error: apiError.message, code: apiError.code, version: "v1" },
      { status: apiError.statusCode },
    );
  }
}
