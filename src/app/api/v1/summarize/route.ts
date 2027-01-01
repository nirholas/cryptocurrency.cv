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
 * GET /api/v1/summarize
 *
 * Premium API v1 - News Summarization Endpoint
 * Returns AI-generated summaries of crypto news articles.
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
  articleSummary,
  beforeDeadline,
  clip,
  firstSentence,
  isAIUnavailableError,
  newsWithinBudget,
  promptAIJson,
  readingOf,
  ROUTE_AI_LIMITS,
  ROUTE_BUDGET_MS,
  summarySentences,
  toneLabel,
} from '@/lib/ai-provider';
import { intParam } from '@/lib/query-params';

export const runtime = 'nodejs';
export const revalidate = 60;

const ENDPOINT = '/api/v1/summarize';

interface ArticleSummary {
  title: string;
  link: string;
  source: string;
  summary: string;
  keyPoints: string[];
  sentiment: 'bullish' | 'bearish' | 'neutral';
}

/** What the AI writes about article number `article`; title and link are added here. */
interface SummaryDraft {
  summaries?: (Pick<ArticleSummary, 'summary' | 'keyPoints' | 'sentiment'> & { article: number })[];
}

const STYLES: Record<string, string> = {
  brief: 'Provide a 1-2 sentence summary for each article.',
  detailed: 'Provide a detailed 3-5 sentence summary with key facts and figures.',
  bullet: 'Provide 3-5 bullet point summaries for each article.',
};

const SYSTEM_PROMPT = `You are a crypto news summarizer. Summarize the provided articles concisely and accurately.
For each article provide: article (its number), summary, keyPoints (array of 2-4 key takeaways), and sentiment (bullish, bearish or neutral).
Respond with JSON: { "summaries": [...] }`;

/** Longest article description sent to the AI, in characters. */
const SNIPPET_CHARS = 400;

async function summariesFromAI(articles: NewsArticle[], style: string): Promise<ArticleSummary[]> {
  const input = articles.map((a, i) => ({
    article: i + 1,
    title: a.title,
    source: a.source,
    description: clip(articleSummary(a), SNIPPET_CHARS),
  }));
  const draft = await promptAIJson<SummaryDraft>(
    SYSTEM_PROMPT,
    `${STYLES[style] || STYLES.brief}\n\nArticles:\n${JSON.stringify(input)}`,
    { maxTokens: 3000, temperature: 0.3, ...ROUTE_AI_LIMITS },
  );
  if (!Array.isArray(draft?.summaries)) throw new Error('AI summary response has no summaries array');
  return draft.summaries.flatMap(({ article, ...summary }) =>
    articles.filter((_, i) => i + 1 === article).map(({ title, link, source }) => ({ title, link, source, ...summary })),
  );
}

/** The article's own summary in place of an AI one, for when no provider answers in time. */
function ownSummary(article: NewsArticle): ArticleSummary {
  return {
    title: article.title,
    link: article.link,
    source: article.source,
    summary: firstSentence(article) ?? article.title,
    keyPoints: summarySentences(article).slice(0, 3).map((sentence) => clip(sentence, 200)),
    sentiment: toneLabel(readingOf(article).tone),
  };
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const logger = createRequestLogger(request);
  const startTime = Date.now();
  const deadline = startTime + ROUTE_BUDGET_MS;

  const authResponse = await hybridAuthMiddleware(request, ENDPOINT);
  if (authResponse) return authResponse;

  const searchParams = request.nextUrl.searchParams;
  const limit = intParam(searchParams, 'limit', { fallback: 10, min: 1, max: 20 });
  const source = searchParams.get('source') || undefined;
  const style = searchParams.get('style') || 'brief';

  try {
    logger.info('Summarizing articles', { limit, source, style });

    const data = await beforeDeadline(
      // A named source is a single feed, so there is no smaller one to fall back to.
      source
        ? getLatestNews(limit, source)
        : newsWithinBudget(
            () => getLatestNews(limit),
            () => getLatestNews(limit, undefined, { homepageOnly: true }),
          ),
      deadline,
      'news',
    );

    if (data.articles.length === 0) {
      return NextResponse.json({
        summaries: [],
        version: 'v1',
        meta: { endpoint: ENDPOINT, count: 0, timestamp: new Date().toISOString() },
      });
    }

    const outcome = await answerWithin(
      `v1-summarize:${JSON.stringify([limit, source ?? '', style])}`,
      deadline,
      () => summariesFromAI(data.articles, style),
      (work) => after(() => work),
    );
    const summaries = outcome.value ?? data.articles.map(ownSummary);

    logger.request(request.method, request.nextUrl.pathname, 200, Date.now() - startTime);

    return NextResponse.json(
      {
        summaries,
        ...(outcome.reason && { degraded: true, degradedReason: outcome.reason }),
        style,
        version: 'v1',
        meta: {
          endpoint: ENDPOINT,
          count: summaries.length,
          style,
          timestamp: new Date().toISOString(),
        },
      },
      {
        headers: {
          'Cache-Control': outcome.reason ? 'no-store' : 'public, s-maxage=60, stale-while-revalidate=120',
          'Access-Control-Allow-Origin': '*',
          'X-Data-Source': outcome.reason ? 'headlines' : 'AI',
        },
      }
    );
  } catch (error) {
    if (isAIUnavailableError(error)) return NextResponse.json(...aiUnavailableReply((error as Error).message));
    logger.error('Failed to summarize articles', error);
    return ApiError.internal('Failed to summarize articles', error);
  }
}
