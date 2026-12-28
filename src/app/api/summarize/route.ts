/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

import { after, type NextRequest } from 'next/server';
import { getLatestNews, isSyntheticArticle, type NewsArticle } from '@/lib/crypto-news';
import {
  answerWithin,
  articleText,
  assetsIn,
  clip,
  firstSentence,
  headlineTone,
  newsWithinBudget,
  promptAIJson,
  ROUTE_BUDGET_MS,
  summarySentences,
  toneLabel,
} from '@/lib/ai-provider';
import { jsonResponse, withTiming } from '@/lib/api-utils';
import { ApiError } from '@/lib/api-error';
import { createRequestLogger } from '@/lib/logger';
import { intParam } from '@/lib/query-params';

// Node.js, not edge: each edge route bundles its own copy of the caches and of
// the provider cooldowns, so none of them would learn from the others.
export const runtime = 'nodejs';
export const revalidate = 60; // 1 minute cache

interface ArticleSummary {
  title: string;
  link: string;
  source: string;
  summary: string;
  keyPoints: string[];
  sentiment: 'bullish' | 'bearish' | 'neutral';
  tickers: string[];
}

interface SummaryResponse {
  summaries: ArticleSummary[];
}

const SYSTEM_PROMPT = `You are a cryptocurrency news analyst. Summarize news articles concisely and extract key information.

For each article, provide:
- summary: A 1-2 sentence summary
- keyPoints: 2-3 bullet points of key takeaways
- sentiment: bullish, bearish, or neutral market sentiment
- tickers: Any cryptocurrency tickers mentioned (e.g., BTC, ETH, SOL)

Respond with a JSON object: { "summaries": [...] }`;

/** Longest article summary sent to the AI, in characters. */
const SNIPPET_CHARS = 280;

/** The article's own summary in place of an AI one, for when no provider answers. */
function extractSummary(article: NewsArticle): ArticleSummary {
  const text = articleText(article);
  return {
    title: article.title,
    link: article.link,
    source: article.source,
    summary: firstSentence(article) ?? article.title,
    keyPoints: summarySentences(article)
      .slice(0, 3)
      .map((sentence) => clip(sentence, 200)),
    sentiment: toneLabel(headlineTone(text)),
    tickers: assetsIn(text),
  };
}

export async function GET(request: NextRequest) {
  const startTime = Date.now();
  const searchParams = request.nextUrl.searchParams;
  const limit = intParam(searchParams, 'limit', { fallback: 5, min: 1, max: 20 });
  const source = searchParams.get('source') || undefined;
  const style = searchParams.get('style') || 'brief'; // brief, detailed, bullet

  try {
    // A named source is a single feed, so there is no smaller one to fall back to.
    const data = source
      ? await getLatestNews(limit, source)
      : await newsWithinBudget(
          () => getLatestNews(limit),
          () => getLatestNews(limit, undefined, { homepageOnly: true }),
        );
    const articles = source ? data.articles : data.articles.filter((a) => !isSyntheticArticle(a));

    if (articles.length === 0) {
      return jsonResponse({ summaries: [], message: 'No articles to summarize' });
    }

    // Prepare articles for summarization
    const articlesToSummarize = articles.map(a => ({
      title: a.title,
      link: a.link,
      source: a.source,
      description: clip(a.description || '', SNIPPET_CHARS),
    }));

    const styleInstructions = {
      brief: 'Keep summaries to 1 sentence.',
      detailed: 'Provide 2-3 sentence summaries with context.',
      bullet: 'Use bullet points only, no prose.',
    }[style] || 'Keep summaries to 1 sentence.';

    const userPrompt = `${styleInstructions}

Summarize these ${articlesToSummarize.length} crypto news articles:

${JSON.stringify(articlesToSummarize)}`;

    // Cached with its articles, so a summary is never paired with a newer article.
    const outcome = await answerWithin(
      `summarize:${JSON.stringify([limit, source ?? '', style])}`,
      startTime + ROUTE_BUDGET_MS,
      async () => {
        const result = await promptAIJson<SummaryResponse>(SYSTEM_PROMPT, userPrompt, { maxTokens: 2500 });
        if (!Array.isArray(result?.summaries)) throw new Error('AI summary response has no summaries array');
        return result.summaries.map((summary, index) => ({ ...articles[index], ...summary }));
      },
      (work) => after(() => work),
    );
    const summaries = outcome.value ?? articles.map((article) => ({ ...article, ...extractSummary(article) }));

    const responseData = withTiming({
      summaries,
      count: summaries.length,
      style,
      ...(outcome.reason && { _fallback: 'heuristic', degradedReason: outcome.reason }),
      generatedAt: new Date().toISOString(),
    }, startTime);

    return jsonResponse(responseData, {
      cacheControl: outcome.value ? 'ai' : 'public, s-maxage=60, stale-while-revalidate=120',
      etag: true,
      request,
    });
  } catch (error) {
    const logger = createRequestLogger(request);
    logger.error('Summarization error', { error });
    return ApiError.internal('Failed to summarize articles', error);
  }
}
