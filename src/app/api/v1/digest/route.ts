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
 * GET /api/v1/digest
 *
 * Premium API v1 - AI Daily Digest Endpoint
 * Returns an AI-generated daily digest of crypto market news and analysis.
 * Requires x402 payment or valid API key.
 *
 */

import { after, type NextRequest, NextResponse } from 'next/server';
import { hybridAuthMiddleware } from '@/lib/x402';
import { ApiError } from '@/lib/api-error';
import { createRequestLogger } from '@/lib/logger';
import { getLatestNews, type NewsArticle } from '@/lib/crypto-news';
import {
  aiUnavailableReply,
  answerWithin,
  beforeDeadline,
  isAIUnavailableError,
  mean,
  newsWithinBudget,
  promptAIJson,
  promptLines,
  readingOf,
  ROUTE_AI_LIMITS,
  ROUTE_BUDGET_MS,
  toneLabel,
} from '@/lib/ai-provider';
import { headlineDigest } from '@/lib/digest-summary';
import { intParam } from '@/lib/query-params';

export const runtime = 'nodejs';
export const revalidate = 300;

const ENDPOINT = '/api/v1/digest';

interface ArticleRef {
  title: string;
  link: string;
  source: string;
}

interface DigestSection {
  title: string;
  summary: string;
  articles: ArticleRef[];
  sentiment: 'bullish' | 'bearish' | 'neutral';
}

interface DigestResponse {
  headline: string;
  tldr: string;
  sections: DigestSection[];
  mustRead: (ArticleRef & { why: string })[];
  marketMood: string;
  tickers: { symbol: string; sentiment: string; mention_count: number }[];
}

/** What the AI writes: articles by number, which keeps the answer short and the links real. */
type DigestDraft = Omit<DigestResponse, 'sections' | 'mustRead'> & {
  sections?: (Omit<DigestSection, 'articles'> & { articles?: number[] })[];
  mustRead?: { article: number; why: string }[];
};

const SYSTEM_PROMPT = `You are a crypto market analyst creating a daily digest. Analyze the provided news articles and produce a structured daily digest.

Include:
- headline: A catchy one-line market headline
- tldr: 2-3 sentence executive summary
- sections: 3-5 thematic sections (Bitcoin, DeFi, Regulation, etc.), each { "title", "summary" (1-2 sentences), "articles": [article numbers], "sentiment": "bullish|bearish|neutral" }
- mustRead: Top 3-5 must-read articles, each { "article": article number, "why" }
- marketMood: One word/phrase capturing the day's mood
- tickers: Most mentioned tickers, each { "symbol", "sentiment", "mention_count" }

Refer to articles only by their number. Respond with JSON matching the schema exactly.`;

const refTo = ({ title, link, source }: NewsArticle): ArticleRef => ({ title, link, source });

async function digestFromAI(articles: NewsArticle[]): Promise<DigestResponse> {
  const draft = await promptAIJson<DigestDraft>(
    SYSTEM_PROMPT,
    `Create a daily digest from these ${articles.length} articles:\n\n${promptLines(articles, articles.length)}`,
    { maxTokens: 2500, temperature: 0.4, ...ROUTE_AI_LIMITS },
  );
  if (!draft?.headline || !Array.isArray(draft.sections)) throw new Error('AI digest response has no sections');
  const cited = (number: number) => articles.filter((_, i) => i + 1 === number).map(refTo);
  return {
    ...draft,
    sections: draft.sections.map((section) => ({ ...section, articles: (section.articles ?? []).flatMap(cited) })),
    mustRead: (draft.mustRead ?? []).flatMap(({ article, why }) => cited(article).map((ref) => ({ ...ref, why }))),
  };
}

/** The digest counted from the headlines, for when no AI provider answers in time. */
function digestFromHeadlines(articles: NewsArticle[]): DigestResponse {
  const digest = headlineDigest(articles);
  const cited = (title: string) => articles.filter((a) => a.title === title).slice(0, 1).map(refTo);
  return {
    headline: digest.headline,
    tldr: digest.tldr,
    sections: digest.sections.map(({ title, summary, articles: titles }) => ({
      title,
      summary,
      articles: titles.flatMap(cited),
      sentiment: toneLabel(mean(articles.filter((a) => titles.includes(a.title)).map((a) => readingOf(a).tone))),
    })),
    mustRead: digest.mustRead.flatMap(({ title, why }) => cited(title).map((ref) => ({ ...ref, why }))),
    marketMood: digest.marketSentiment.overall,
    tickers: digest.tickers.map(({ symbol, sentiment, mentions }) => ({ symbol, sentiment, mention_count: mentions })),
  };
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const logger = createRequestLogger(request);
  const startTime = Date.now();
  const deadline = startTime + ROUTE_BUDGET_MS;

  const authResponse = await hybridAuthMiddleware(request, ENDPOINT);
  if (authResponse) return authResponse;

  const searchParams = request.nextUrl.searchParams;
  const limit = intParam(searchParams, 'limit', { fallback: 50, min: 1, max: 100 });

  try {
    logger.info('Generating daily digest', { limit });

    const data = await beforeDeadline(
      newsWithinBudget(
        () => getLatestNews(limit),
        () => getLatestNews(limit, undefined, { homepageOnly: true }),
      ),
      deadline,
      'news',
    );

    if (data.articles.length === 0) {
      return NextResponse.json({
        headline: 'No news available',
        tldr: 'No articles found for digest generation.',
        sections: [],
        mustRead: [],
        marketMood: 'quiet',
        tickers: [],
        version: 'v1',
        meta: { endpoint: ENDPOINT, articlesAnalyzed: 0, timestamp: new Date().toISOString() },
      });
    }

    const outcome = await answerWithin(
      `v1-digest:${limit}`,
      deadline,
      () => digestFromAI(data.articles),
      (work) => after(() => work),
    );

    logger.request(request.method, request.nextUrl.pathname, 200, Date.now() - startTime);

    return NextResponse.json(
      {
        ...(outcome.value ?? digestFromHeadlines(data.articles)),
        ...(outcome.reason && { degraded: true, degradedReason: outcome.reason }),
        version: 'v1',
        meta: {
          endpoint: ENDPOINT,
          articlesAnalyzed: data.articles.length,
          generatedAt: new Date().toISOString(),
        },
      },
      {
        headers: {
          'Cache-Control': outcome.reason ? 'no-store' : 'public, s-maxage=300, stale-while-revalidate=600',
          'Access-Control-Allow-Origin': '*',
          'X-Data-Source': outcome.reason ? 'headlines' : 'AI',
        },
      }
    );
  } catch (error) {
    if (isAIUnavailableError(error)) return NextResponse.json(...aiUnavailableReply((error as Error).message));
    logger.error('Failed to generate digest', error);
    return ApiError.internal('Failed to generate digest', error);
  }
}
