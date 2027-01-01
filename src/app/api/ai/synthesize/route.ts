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
 * News Synthesis API
 * 
 * Combines multiple articles about the same story into one authoritative summary.
 * 
 * POST /api/ai/synthesize
 * Body: { articles: NewsArticle[] } or { cluster: true } to auto-cluster
 * 
 * GET /api/ai/synthesize?auto=true&limit=5
 * Auto-detects duplicate stories and synthesizes them
 */

import { type NextRequest, NextResponse } from 'next/server';
import { getLatestNews } from '@/lib/crypto-news';
import { 
  synthesizeStory, 
  clusterSimilarArticles,
  type NewsArticle 
} from '@/lib/ai-intelligence';
import {
  aiUnavailableReply,
  beforeDeadline,
  isAIConfigured,
  isAIUnavailableError,
  newsWithinBudget,
  ROUTE_DEADLINE_MS,
} from '@/lib/ai-provider';
import { intParam, numParam } from '@/lib/query-params';
import { readJsonBody } from '@/lib/json-body';

// Node.js, not edge: each edge route bundles its own copy of the caches and of
// the provider cooldowns, so none of them would learn from the others.
export const runtime = 'nodejs';
export const revalidate = 60;

export async function GET(request: NextRequest) {
  const deadline = Date.now() + ROUTE_DEADLINE_MS;
  if (!isAIConfigured()) {
    return NextResponse.json(...aiUnavailableReply('no AI provider is configured'));
  }

  const searchParams = request.nextUrl.searchParams;
  const limit = intParam(searchParams, 'limit', { fallback: 5, min: 1, max: 10 });
  const threshold = numParam(searchParams, 'threshold', { fallback: 0.4, min: 0, max: 1 });

  try {
    // Fetch recent news
    const data = await beforeDeadline(
      newsWithinBudget(
        () => getLatestNews(100),
        () => getLatestNews(100, undefined, { homepageOnly: true }),
      ),
      deadline,
      'news',
    );
    
    // Map to our article format
    const articles: NewsArticle[] = data.articles.map(a => ({
      title: a.title,
      description: a.description,
      source: a.source,
      pubDate: a.pubDate,
      link: a.link,
      category: a.category,
    }));

    // Cluster similar articles
    const clusters = clusterSimilarArticles(articles, threshold);
    
    // Synthesize top clusters
    const outcomes = await Promise.allSettled(
      clusters.slice(0, limit).map((cluster) => beforeDeadline(synthesizeStory(cluster.articles), deadline, 'synthesis')),
    );
    const syntheses = outcomes.flatMap((o) => (o.status === 'fulfilled' ? [o.value] : []));
    const failures = outcomes.flatMap((o) => (o.status === 'rejected' ? [o.reason] : []));
    // Nothing at all is an outage, not an empty result.
    if (failures.length > 0 && syntheses.length === 0) throw failures[0];
    if (failures.length > 0) console.warn(`[synthesize] ${failures.length} of ${outcomes.length} stories failed:`, String(failures[0]));

    return NextResponse.json({
      success: true,
      synthesizedStories: syntheses,
      ...(failures.length > 0 && { degraded: true, storiesFailed: failures.length }),
      clustersFound: clusters.length,
      articlesAnalyzed: articles.length,
      generatedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error('Synthesis API error:', error);
    // Every provider out of quota or rejecting the key: retryable upstream outage, not a handler fault.
    if (isAIUnavailableError(error)) return NextResponse.json(...aiUnavailableReply((error as Error).message));
    return NextResponse.json(
      { error: 'Failed to synthesize stories', details: process.env.NODE_ENV === 'development' ? String(error) : 'Internal server error' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const deadline = Date.now() + ROUTE_DEADLINE_MS;
  if (!isAIConfigured()) {
    return NextResponse.json(...aiUnavailableReply('no AI provider is configured'));
  }

  try {
    const jsonBody = await readJsonBody(request);
    if (!jsonBody.ok) return jsonBody.response;
    const body = jsonBody.body;
    const { articles } = body as { articles: NewsArticle[] };

    if (!articles || !Array.isArray(articles) || articles.length === 0) {
      return NextResponse.json(
        { error: 'articles array is required' },
        { status: 400 }
      );
    }

    const synthesis = await beforeDeadline(synthesizeStory(articles), deadline, 'synthesis');

    return NextResponse.json({
      success: true,
      synthesis,
      generatedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error('Synthesis API error:', error);
    // Every provider out of quota or rejecting the key: retryable upstream outage, not a handler fault.
    if (isAIUnavailableError(error)) return NextResponse.json(...aiUnavailableReply((error as Error).message));
    return NextResponse.json(
      { error: 'Failed to synthesize story', details: process.env.NODE_ENV === 'development' ? String(error) : 'Internal server error' },
      { status: 500 }
    );
  }
}
