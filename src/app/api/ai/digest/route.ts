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
 * AI Topic Digest — Streaming narrative endpoint
 *
 * GET /api/ai/digest?topic=Bitcoin+ETF
 * GET /api/ai/digest?topic=DeFi+hacks&limit=30
 * GET /api/ai/digest?coins=BTC,ETH,SOL
 *
 * Returns: Server-Sent Events stream
 *   data: {"token":"..."}  — incremental text tokens
 *   data: [DONE]           — terminal frame
 * or, when no AI provider starts answering in time, a JSON 503 with Retry-After.
 */

import { type NextRequest } from 'next/server';
import { getLatestNews } from '@/lib/crypto-news';
import {
  aiStream,
  aiUnavailableReply,
  beforeDeadline,
  isAIConfigured,
  isAIUnavailableError,
  newsWithinBudget,
  ROUTE_AI_LIMITS,
  ROUTE_DEADLINE_MS,
} from '@/lib/ai-provider';
import { intParam } from '@/lib/query-params';

// Node.js, not edge: each edge route bundles its own copy of the caches and of
// the provider cooldowns, so none of them would learn from the others.
export const runtime = 'nodejs';

const SYSTEM_PROMPT = `You are a senior crypto analyst writing a real-time intelligence digest.

Given a curated set of recent news headlines + descriptions, write a flowing, insightful narrative analysis.

Follow this structure (use markdown headers):
## Key Developments
2-4 of the most significant stories, with brief context.

## What It Means
1-2 paragraphs interpreting the signal vs. noise. Is this a trend or a one-off event?

## Market Implications
Concrete takeaways for investors or builders (bullish / bearish / neutral, and why).

## Watch
1-3 things to monitor in the next 24-48 hours.

Keep the total response under 400 words. Be direct, confident, and specific.
Do NOT include disclaimers or say "consult a financial advisor".`;

/**
 * The digest's token stream, once its first token is there. Waiting for that
 * token is what lets the route still answer 503: after the headers are sent,
 * a provider that fails can only break the stream off.
 */
async function openDigest(userPrompt: string, signal: AbortSignal) {
  const stream = await aiStream(SYSTEM_PROMPT, userPrompt, { maxTokens: 1024, temperature: 0.45, signal, ...ROUTE_AI_LIMITS }, true);
  const reader = stream.getReader();
  return { reader, first: await reader.read() };
}

export async function GET(request: NextRequest) {
  const deadline = Date.now() + ROUTE_DEADLINE_MS;
  const { searchParams } = new URL(request.url);
  const topic = searchParams.get('topic')?.trim() || '';
  const coinsParam = searchParams.get('coins') || '';
  const limit = intParam(searchParams, 'limit', { fallback: 60, min: 1, max: 100 });

  if (!topic && !coinsParam) {
    return Response.json(
      {
        error: 'Provide ?topic=... or ?coins=BTC,ETH',
        examples: [
          '/api/ai/digest?topic=Bitcoin+ETF',
          '/api/ai/digest?topic=Ethereum+L2',
          '/api/ai/digest?coins=BTC,SOL',
          '/api/ai/digest?topic=DeFi+hacks',
        ],
      },
      { status: 400 }
    );
  }

  if (!isAIConfigured()) return Response.json(...aiUnavailableReply('no AI provider is configured'));

  // Fetch news and filter for relevance
  let newsData: Awaited<ReturnType<typeof getLatestNews>>;
  try {
    newsData = await beforeDeadline(
      newsWithinBudget(
        () => getLatestNews(limit),
        () => getLatestNews(limit, undefined, { homepageOnly: true }),
      ),
      deadline,
      'news',
    );
  } catch (error) {
    return Response.json(...aiUnavailableReply(String(error)));
  }
  const coins = coinsParam
    ? coinsParam.toUpperCase().split(',').map(c => c.trim()).filter(Boolean)
    : [];

  const keywords: string[] = [];
  if (topic) {
    keywords.push(...topic.toLowerCase().split(/\s+/).filter(w => w.length > 2));
  }
  keywords.push(...coins.map(c => c.toLowerCase()));

  const relevant = keywords.length > 0
    ? newsData.articles.filter(a => {
        const hay = `${a.title} ${a.description ?? ''} ${a.category ?? ''}`.toLowerCase();
        return keywords.some(kw => hay.includes(kw));
      })
    : newsData.articles;

  // Fall back to all articles if topic is too niche
  const articles = relevant.length >= 5 ? relevant : newsData.articles.slice(0, 30);
  const topN = articles.slice(0, 40); // Keep prompt manageable

  const articleList = topN
    .map((a, i) =>
      `[${i + 1}] ${a.source} | ${new Date(a.pubDate).toLocaleDateString()} | ${a.title}${a.description ? ' — ' + a.description.slice(0, 120) : ''}`
    )
    .join('\n');

  const topicLabel = topic
    ? `"${topic}"`
    : `coins: ${coins.join(', ')}`;

  const userPrompt = `Write a crypto intelligence digest focused on ${topicLabel}.

Here are ${topN.length} recent news articles ordered by relevance:

${articleList}

Write the digest now.`;

  const upstream = new AbortController();
  let digest: Awaited<ReturnType<typeof openDigest>>;
  try {
    digest = await beforeDeadline(openDigest(userPrompt, upstream.signal), deadline, 'digest');
  } catch (error) {
    upstream.abort();
    if (isAIUnavailableError(error)) return Response.json(...aiUnavailableReply((error as Error).message));
    console.error('AI digest error:', error);
    return Response.json({ error: 'Failed to generate digest' }, { status: 500 });
  }
  const { reader, first } = digest;
  if (first.done) return Response.json(...aiUnavailableReply('the digest stream ended without a token'));

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const frame = (data: string) => encoder.encode(`data: ${data}\n\n`);
  const tokenFrame = (bytes: Uint8Array) => frame(JSON.stringify({ token: decoder.decode(bytes, { stream: true }) }));
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(tokenFrame(first.value));
    },
    async pull(controller) {
      const { done, value } = await reader.read();
      if (!done) return controller.enqueue(tokenFrame(value));
      controller.enqueue(frame('[DONE]'));
      controller.close();
    },
    cancel: () => upstream.abort(),
  });

  return new Response(body, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
      'Access-Control-Allow-Origin': '*',
      Connection: 'keep-alive',
    },
  });
}
