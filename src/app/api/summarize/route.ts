/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

import { type NextRequest } from 'next/server';
import { getLatestNews, type NewsArticle } from '@/lib/crypto-news';
import { aiOrFallback, isAIConfigured, plainText, promptAIJson, remainingBudgetMs } from '@/lib/ai-provider';
import { keywordSentiment } from '@/lib/news-sentiment';
import { jsonResponse, errorResponse, withTiming } from '@/lib/api-utils';
import { ApiError } from '@/lib/api-error';
import { createRequestLogger } from '@/lib/logger';
import { intParam } from '@/lib/query-params';

export const runtime = 'edge';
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

const STYLE_INSTRUCTIONS: Readonly<Record<string, string>> = {
  brief: 'Keep summaries to 1 sentence.',
  detailed: 'Provide 2-3 sentence summaries with context.',
  bullet: 'Use bullet points only, no prose.',
};

const MAX_PROMPT_DESCRIPTION_CHARS = 400;
/** Edge cache lifetime for extracted summaries, short so AI output returns as soon as it can. */
const HEURISTIC_CACHE = 'public, s-maxage=60, stale-while-revalidate=120';

/** Sentences of a feed description, or the whole text when it has no sentence breaks. */
function sentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+(?=[\p{Lu}\p{N}"'\u201c])/u).filter((s) => s.length > 0);
}

/** Summaries taken from each article's own description, with keyword sentiment. */
function extractSummaries(articles: NewsArticle[], style: string): (NewsArticle & ArticleSummary)[] {
  const readings = keywordSentiment(articles).articles;
  return articles.map((article, i) => {
    const lines = sentences(plainText(article.description, 600));
    const label = readings[i].sentiment;
    return {
      ...article,
      summary: lines.slice(0, style === 'detailed' ? 3 : 1).join(' ') || article.title,
      keyPoints: lines.slice(0, 3),
      sentiment: label.includes('bullish') ? 'bullish' : label.includes('bearish') ? 'bearish' : 'neutral',
      tickers: readings[i].affectedAssets,
    };
  });
}

export async function GET(request: NextRequest) {
  const startTime = Date.now();
  const searchParams = request.nextUrl.searchParams;
  const limit = intParam(searchParams, 'limit', { fallback: 5, min: 1, max: 20 });
  const source = searchParams.get('source') || undefined;
  const style = searchParams.get('style') || 'brief'; // brief, detailed, bullet

  if (!isAIConfigured()) {
    return errorResponse(
      'AI features not configured',
      'Set GROQ_API_KEY, OPENAI_API_KEY, or ANTHROPIC_API_KEY environment variable.',
      503
    );
  }

  try {
    const data = await getLatestNews(limit, source);
    
    if (data.articles.length === 0) {
      return jsonResponse({ summaries: [], message: 'No articles to summarize' });
    }

    // Prepare articles for summarization
    const articlesToSummarize = data.articles.map(a => ({
      title: a.title,
      link: a.link,
      source: a.source,
      description: plainText(a.description, MAX_PROMPT_DESCRIPTION_CHARS),
    }));

    const styleKey = Object.hasOwn(STYLE_INSTRUCTIONS, style) ? style : 'brief';
    const styleInstructions = STYLE_INSTRUCTIONS[styleKey];

    const userPrompt = `${styleInstructions}

Summarize these ${articlesToSummarize.length} crypto news articles:

${JSON.stringify(articlesToSummarize)}`;

    const { value: summaries, source: origin, reason } = await aiOrFallback<(NewsArticle & ArticleSummary)[]>({
      key: `summarize:${limit}:${source ?? 'all'}:${styleKey}`,
      budgetMs: remainingBudgetMs(startTime),
      compute: async () => {
        const result = await promptAIJson<SummaryResponse>(SYSTEM_PROMPT, userPrompt, { maxTokens: 3000 });
        if (!Array.isArray(result?.summaries)) throw new Error('AI summary response has no summaries');
        // Merge with original article data
        return result.summaries
          .slice(0, data.articles.length)
          .map((summary, index) => ({ ...data.articles[index], ...summary }));
      },
      fallback: () => extractSummaries(data.articles, styleKey),
    });
    const heuristic = origin === 'heuristic';

    const responseData = withTiming({
      summaries,
      count: summaries.length,
      style,
      ...(heuristic && { _fallback: 'heuristic', fallbackReason: reason }),
      generatedAt: new Date().toISOString(),
    }, startTime);

    return jsonResponse(responseData, {
      cacheControl: heuristic ? HEURISTIC_CACHE : 'ai',
      etag: true,
      request,
    });
  } catch (error) {
    const logger = createRequestLogger(request);
    logger.error('Summarization error', { error });
    return ApiError.internal('Failed to summarize articles', error);
  }
}
