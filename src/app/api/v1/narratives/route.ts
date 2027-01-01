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
 * GET /api/v1/narratives
 *
 * Premium API v1 - Market Narratives Analysis Endpoint
 * Uses AI to identify dominant narratives and themes in crypto news.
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
  headlineThemes,
  isAIUnavailableError,
  newsWithinBudget,
  promptAIJson,
  promptLines,
  ROUTE_AI_LIMITS,
  ROUTE_BUDGET_MS,
  toneLabel,
} from '@/lib/ai-provider';
import { intParam } from '@/lib/query-params';

export const runtime = 'nodejs';
export const revalidate = 300;

const ENDPOINT = '/api/v1/narratives';

interface Narrative {
  id: string;
  name: string;
  description: string;
  sentiment: 'bullish' | 'bearish' | 'neutral';
  strength: number;
  articles: {
    title: string;
    link: string;
    source: string;
  }[];
  relatedTickers: string[];
  keyPhrases: string[];
  emerging: boolean;
}

/** What the AI writes: articles by number, which keeps the answer short and the links real. */
interface NarrativesDraft {
  narratives?: (Omit<Narrative, 'articles'> & { articles?: number[] })[];
}

const SYSTEM_PROMPT = `You are a crypto market narrative analyst. Identify the dominant narratives and themes in crypto news.

Narratives are recurring themes/stories that drive market sentiment, such as:
- "Institutional adoption" (BlackRock, ETFs, etc.)
- "Regulatory crackdown" (SEC lawsuits, etc.)
- "DeFi summer 2.0" (new protocols, yields)
- "Bitcoin as digital gold" (inflation hedge)
- "Layer 2 scaling" (Arbitrum, Optimism growth)
- "AI x Crypto convergence" (AI tokens, compute)

For each narrative you identify:
- id: Short snake_case identifier
- name: Human-readable name
- description: 1-2 sentence description
- sentiment: Market impact (bullish/bearish/neutral)
- strength: 0-100, based on how many articles mention it
- articles: The numbers of the articles that support this narrative, e.g. [1, 4]
- relatedTickers: Cryptocurrencies most affected
- keyPhrases: Common phrases used in this narrative
- emerging: true if this seems like a new/growing narrative

Identify 3-7 narratives. Group similar articles under the same narrative.

Respond with JSON: { "narratives": [...] }`;

const refTo = ({ title, link, source }: NewsArticle) => ({ title, link, source });

async function narrativesFromAI(articles: NewsArticle[]): Promise<Narrative[]> {
  const draft = await promptAIJson<NarrativesDraft>(
    SYSTEM_PROMPT,
    `Identify dominant narratives in these ${articles.length} crypto news articles:\n\n${promptLines(articles, articles.length)}`,
    { maxTokens: 2500, temperature: 0.4, ...ROUTE_AI_LIMITS },
  );
  if (!Array.isArray(draft?.narratives)) throw new Error('AI narratives response has no narratives array');
  return draft.narratives.map((narrative) => ({
    ...narrative,
    articles: articles.filter((_, i) => narrative.articles?.includes(i + 1)).map(refTo),
  }));
}

/** Known market themes counted in the headlines, for when no AI provider answers in time. */
function narrativesFromHeadlines(articles: NewsArticle[]): Narrative[] {
  return headlineThemes(articles).map((theme) => ({
    id: theme.id.replace(/-/g, '_'),
    name: theme.name,
    description: theme.description,
    sentiment: toneLabel(theme.tone),
    strength: Math.round((theme.articles.length / articles.length) * 100),
    articles: theme.articles.slice(0, 5).map(refTo),
    relatedTickers: theme.assets.slice(0, 5),
    keyPhrases: [],
    emerging: theme.velocity > 0.3,
  }));
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const logger = createRequestLogger(request);
  const startTime = Date.now();
  const deadline = startTime + ROUTE_BUDGET_MS;

  // Check authentication
  const authResponse = await hybridAuthMiddleware(request, ENDPOINT);
  if (authResponse) return authResponse;

  const searchParams = request.nextUrl.searchParams;
  const limit = intParam(searchParams, 'limit', { fallback: 40, min: 1, max: 80 });
  const emerging = searchParams.get('emerging') === 'true';

  try {
    logger.info('Fetching narrative analysis', { limit, emerging });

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
        narratives: [],
        message: 'No articles to analyze',
        version: 'v1',
      });
    }

    const outcome = await answerWithin(
      `v1-narratives:${limit}`,
      deadline,
      () => narrativesFromAI(data.articles),
      (work) => after(() => work),
    );
    let narratives = [...(outcome.value ?? narrativesFromHeadlines(data.articles))];

    if (emerging) {
      narratives = narratives.filter(n => n.emerging);
    }

    narratives.sort((a, b) => b.strength - a.strength);

    const bullishCount = narratives.filter(n => n.sentiment === 'bullish').length;
    const bearishCount = narratives.filter(n => n.sentiment === 'bearish').length;
    const neutralCount = narratives.filter(n => n.sentiment === 'neutral').length;

    logger.request(request.method, request.nextUrl.pathname, 200, Date.now() - startTime);

    return NextResponse.json(
      {
        narratives,
        summary: {
          total: narratives.length,
          emerging: narratives.filter(n => n.emerging).length,
          sentimentBalance: {
            bullish: bullishCount,
            bearish: bearishCount,
            neutral: neutralCount,
          },
          dominantNarrative: narratives[0]?.name || 'None identified',
        },
        articlesAnalyzed: data.articles.length,
        ...(outcome.reason && { degraded: true, degradedReason: outcome.reason }),
        analyzedAt: new Date().toISOString(),
        version: 'v1',
        meta: {
          endpoint: ENDPOINT,
          timestamp: new Date().toISOString(),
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
    logger.error('Failed to analyze narratives', error);
    return ApiError.internal('Failed to analyze narratives', error);
  }
}
