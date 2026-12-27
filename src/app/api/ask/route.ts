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
  aiComplete,
  aiOrFallback,
  contextLines,
  editorialArticles,
  isAnyAIProviderConfigured,
  MAX_CONTEXT_ARTICLES,
  plainText,
  remainingBudgetMs,
} from '@/lib/ai-provider';
import { callGroqStream } from '@/lib/groq';
import { groqNotConfiguredResponse } from '@/app/api/_utils';
import { ApiError } from '@/lib/api-error';
import { instrumented } from '@/lib/telemetry-middleware';
import { readJsonBody } from '@/lib/json-body';

export const runtime = 'edge';

/** Recent articles searched for the ones that match the question. */
const CANDIDATE_ARTICLES = 50;
/** Articles quoted when no AI provider can answer. */
const EXTRACTIVE_ARTICLES = 5;
const EXTRACT_CHARS = 220;

const AI_CACHE_SECONDS = 30;

const SYSTEM_PROMPT = `You are a helpful cryptocurrency news assistant. Answer questions based ONLY on the provided news articles.

Guidelines:
- Be concise and factual
- Cite sources when possible (e.g., "According to CoinDesk...")
- If the answer isn't in the articles, say so
- For price/market questions, note that news may be slightly delayed
- Don't speculate beyond what's in the articles`;

/** Question words that say nothing about the topic. */
const STOPWORDS: ReadonlySet<string> = new Set(
  ('a about an and any are as at be been best by can crypto cryptocurrency current currently did do does doing for from ' +
    'get give going happened happening has have how i in is it its latest me moving my new news now of on or price recent ' +
    'should show tell than that the their there these this to today was were what whats when where which who why will with ' +
    'would you your').split(' '),
);

/** Names and tickers that mean the same asset, so "BTC" finds "Bitcoin" and back. */
const ASSET_ALIASES: readonly (readonly string[])[] = [
  ['bitcoin', 'btc'],
  ['ethereum', 'ether', 'eth'],
  ['solana', 'sol'],
  ['ripple', 'xrp'],
  ['cardano', 'ada'],
  ['dogecoin', 'doge'],
  ['avalanche', 'avax'],
  ['chainlink', 'link'],
  ['polygon', 'matic', 'pol'],
];

/** The topic words of a question, each with its aliases. */
function queryTerms(question: string): string[][] {
  const words = question.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const topics = [...new Set(words)].filter((w) => w.length > 1 && !STOPWORDS.has(w));
  return topics.map((w) => [...(ASSET_ALIASES.find((group) => group.includes(w)) ?? [w])]);
}

/** How well an article matches: a hit in the title counts for more than one in the summary. */
function relevance(article: NewsArticle, terms: string[][]): number {
  const wordsOf = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  const title = wordsOf(article.title);
  const summary = wordsOf(plainText(article.description, 1000));
  return terms.reduce(
    (score, aliases) => score + (aliases.some((t) => title.has(t)) ? 3 : 0) + (aliases.some((t) => summary.has(t)) ? 1 : 0),
    0,
  );
}

interface Context {
  /** Articles the answer may draw on, best match first, topped up with the latest. */
  articles: NewsArticle[];
  /** How many of them, from the front, mention the topic of the question. */
  matching: number;
}

function selectContext(all: NewsArticle[], question: string): Context {
  const terms = queryTerms(question);
  const scored = editorialArticles(all).map((article) => ({ article, score: relevance(article, terms) }));
  const matches = scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score);
  const rest = scored.filter((s) => s.score === 0);
  return {
    articles: [...matches, ...rest].slice(0, MAX_CONTEXT_ARTICLES).map((s) => s.article),
    matching: Math.min(matches.length, MAX_CONTEXT_ARTICLES),
  };
}

function buildUserPrompt(articles: NewsArticle[], question: string, context?: unknown): string {
  const lines = contextLines(articles).map((line, i) => `[${i + 1}] ${line} (${articles[i].timeAgo ?? ''})`);
  return (
    `Based on these recent crypto news articles:\n\n${lines.join('\n\n')}\n\n` +
    (context ? `Previous context: ${context}\n\n` : '') +
    `Question: ${question}`
  );
}

interface Source {
  title: string;
  link: string;
  source: string;
  pubDate: string;
}

const toSource = (a: NewsArticle): Source => ({ title: a.title, link: a.link, source: a.source, pubDate: a.pubDate });

interface Answer {
  answer: string;
  sources: Source[];
}

/** An answer made only of quotes from the best matching articles, for when no AI can write one. */
function extractiveAnswer({ articles, matching }: Context): Answer {
  const quoted = articles.slice(0, matching > 0 ? Math.min(matching, EXTRACTIVE_ARTICLES) : EXTRACTIVE_ARTICLES);
  if (quoted.length === 0) {
    return { answer: 'No recent news articles are available to answer this question.', sources: [] };
  }
  const intro =
    matching > 0
      ? 'AI answers are temporarily unavailable. This is what the most relevant recent coverage reports:'
      : 'AI answers are temporarily unavailable, and no recent article mentions this topic directly. The latest headlines are:';
  const lines = quoted.map((a) => {
    const extract = plainText(a.description, EXTRACT_CHARS);
    return `- **${plainText(a.title, 200)}**${extract ? `: ${extract}` : ''} ([${a.source}](${a.link}))`;
  });
  return { answer: `${intro}\n\n${lines.join('\n')}`, sources: quoted.map(toSource) };
}

/** Answer over the whole free provider chain, or from quotes when none answers in time. */
async function answerQuestion(context: Context, question: string, startedAt: number, previous?: unknown) {
  const result = await aiOrFallback<Answer>({
    // A caller's own conversation is never cached.
    key: previous ? undefined : `ask:${question.trim().toLowerCase().replace(/\s+/g, ' ')}`,
    budgetMs: remainingBudgetMs(startedAt),
    compute: async () => ({
      answer: await aiComplete(SYSTEM_PROMPT, buildUserPrompt(context.articles, question, previous), {
        maxTokens: 1024,
        temperature: 0.4,
      }),
      sources: context.articles.map(toSource),
    }),
    fallback: () => extractiveAnswer(context),
  });
  return {
    question,
    answer: result.value.answer,
    mode: result.source === 'heuristic' ? ('extractive_fallback' as const) : ('ai' as const),
    ...(result.source === 'heuristic' && { _fallback: 'heuristic' as const, fallbackReason: result.reason }),
    sources: result.value.sources,
    sourcesUsed: result.value.sources.length,
    answeredAt: new Date().toISOString(),
  };
}

/**
 * The AI token stream, or the extractive answer as one token when the chain
 * fails before the first token. A failure after that ends the stream early.
 */
function streamWithFallback(context: Context, question: string, previous?: unknown): ReadableStream<string> {
  const upstream = callGroqStream(
    [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: buildUserPrompt(context.articles, question, previous) },
    ],
    { maxTokens: 2048, temperature: 0.4 },
  );
  return new ReadableStream<string>({
    async start(controller) {
      const reader = upstream.getReader();
      let started = false;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          controller.enqueue(value);
          started = true;
        }
      } catch (error) {
        console.warn('[ask] stream failed:', String(error));
        if (!started) {
          controller.enqueue(`data: ${JSON.stringify({ token: extractiveAnswer(context).answer })}\n\n`);
        }
        controller.enqueue('data: [DONE]\n\n');
      }
      controller.close();
    },
  });
}

/** The question's news context, or null when the news feed itself is down. */
async function loadContext(question: string): Promise<Context | null> {
  try {
    const { articles } = await getLatestNews(CANDIDATE_ARTICLES);
    return selectContext(articles, question);
  } catch (error) {
    console.error('[ask] news fetch failed:', error);
    return null;
  }
}

function newsUnavailableResponse(): NextResponse {
  return NextResponse.json(
    { error: 'News temporarily unavailable', message: 'The news feed could not be read. Please retry shortly.' },
    { status: 503, headers: { 'Retry-After': '60' } },
  );
}

/**
 * Returns a streaming SSE Response that flushes AI tokens as they arrive.
 * Each frame: `data: {"token":"..."}`
 * Terminal:   `data: [DONE]`
 */
function streamResponse(groqStream: ReadableStream<string>): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const reader = groqStream.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          controller.enqueue(encoder.encode(value));
        }
      } finally {
        reader.releaseLock();
        controller.close();
      }
    },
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

export const GET = instrumented(
  async function GET(request: NextRequest) {
    const startedAt = Date.now();
    const searchParams = request.nextUrl.searchParams;
    const question = searchParams.get('q');
    const wantStream = searchParams.get('stream') === 'true';

    if (!question || question.length > 2000) {
      return ApiError.badRequest(
        !question ? 'Missing question' : 'Question too long (max 2000 characters)',
      );
    }

    if (!isAnyAIProviderConfigured()) return groqNotConfiguredResponse();

    const context = await loadContext(question);
    if (!context) return newsUnavailableResponse();

    if (wantStream) return streamResponse(streamWithFallback(context, question));

    try {
      return NextResponse.json(await answerQuestion(context, question, startedAt), {
        headers: {
          'Cache-Control': `public, s-maxage=${AI_CACHE_SECONDS}, stale-while-revalidate=60`,
          'Access-Control-Allow-Origin': '*',
        },
      });
    } catch (error) {
      console.error('Ask GET error:', error);
      return ApiError.internal('Failed to answer question');
    }
  },
  { name: 'ask' },
);

export const POST = instrumented(
  async function POST(request: NextRequest) {
    // Support POST for longer questions, conversation history, or streaming
    const startedAt = Date.now();
    try {
      const jsonBody = await readJsonBody(request);
      if (!jsonBody.ok) return jsonBody.response;
      const { question, context: previous, stream: wantStream = false } = jsonBody.body;

      if (!question || typeof question !== 'string' || question.length > 2000) {
        return ApiError.badRequest(
          !question
            ? 'Missing question in request body'
            : typeof question !== 'string'
              ? 'question must be a string'
              : 'Question too long (max 2000 characters)',
        );
      }

      if (!isAnyAIProviderConfigured()) return groqNotConfiguredResponse();

      const context = await loadContext(question);
      if (!context) return newsUnavailableResponse();

      if (wantStream) return streamResponse(streamWithFallback(context, question, previous));

      return NextResponse.json(await answerQuestion(context, question, startedAt, previous));
    } catch (error) {
      console.error('Ask POST error:', error);
      return ApiError.internal('Failed to process request');
    }
  },
  { name: 'ask.post' },
);
