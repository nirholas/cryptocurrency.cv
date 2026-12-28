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
  aiComplete,
  aiCompleteStream,
  answerWithin,
  articleText,
  assetsIn,
  clip,
  firstSentence,
  newsWithinBudget,
  PROMPT_ARTICLES,
  promptLines,
  ROUTE_BUDGET_MS,
  settleWithin,
} from '@/lib/ai-provider';
import { ApiError } from '@/lib/api-error';
import { instrumented } from '@/lib/telemetry-middleware';
import { readJsonBody } from '@/lib/json-body';

// Node.js, not edge: each edge route bundles its own copy of the caches and of
// the provider cooldowns, so none of them would learn from the others.
export const runtime = 'nodejs';

/** Articles searched for the ones that bear on the question. */
const POOL_ARTICLES = 200;
/** Articles quoted when no AI provider can answer. */
const EXTRACT_ARTICLES = 5;
const MAX_QUESTION_CHARS = 2_000;
const MAX_CONTEXT_CHARS = 4_000;

const AI_OPTIONS = { maxTokens: 1_000, temperature: 0.4 };

const SYSTEM_PROMPT = `You are a helpful cryptocurrency news assistant. Answer questions based ONLY on the provided news articles.

Guidelines:
- Be concise and factual
- Cite sources when possible (e.g., "According to CoinDesk...")
- If the answer isn't in the articles, say so
- For price/market questions, note that news may be slightly delayed
- Don't speculate beyond what's in the articles`;

/** Words that say nothing about a question's subject. */
const STOP_WORDS = new Set(
  ('a an and any are as at be been but by can could crypto cryptocurrency did do does for from had happened happening has have how i in is it its ' +
    'latest me moving new news now of on or recent right should so tell than that the their them there these they this to today up us was we ' +
    'week were what when where which who why will with would you your').split(' '),
);

interface Retrieved {
  articles: NewsArticle[];
  /** False when nothing matched the question and `articles` is just the latest news. */
  matched: boolean;
}

/** The articles that bear on `question`, best match first, newest first among equals. */
function retrieve(question: string, pool: NewsArticle[], count: number): Retrieved {
  const words = [...new Set(question.toLowerCase().match(/[a-z0-9]{2,}/g) ?? [])].filter((w) => !STOP_WORDS.has(w));
  const wordPatterns = words.map((w) => new RegExp(`\\b${w}`, 'i'));
  // Also in upper case, so that "why is eth moving" finds the ETH ticker.
  const wantedAssets = assetsIn(`${question} ${words.map((w) => w.toUpperCase()).join(' ')}`);

  const ranked = pool
    .filter((a) => !isSyntheticArticle(a))
    .map((article, position) => {
      const text = articleText(article);
      const assets = assetsIn(text);
      const score =
        3 * wantedAssets.filter((t) => assets.includes(t)).length +
        wordPatterns.reduce((sum, p) => sum + (p.test(article.title) ? 2 : p.test(text) ? 1 : 0), 0);
      return { article, position, score };
    });
  const matches = ranked.filter((r) => r.score > 0).sort((a, b) => b.score - a.score || a.position - b.position);
  const chosen = matches.length > 0 ? matches : ranked;
  return { articles: chosen.slice(0, count).map((r) => r.article), matched: matches.length > 0 };
}

/** An answer made of the matching articles themselves, for when no AI provider can write one. */
function extractiveAnswer({ articles, matched }: Retrieved): string {
  if (articles.length === 0) {
    return 'AI answers are temporarily unavailable, and no recent article could be read.';
  }
  const intro = matched
    ? 'AI answers are temporarily unavailable. These recent articles cover your question:'
    : 'AI answers are temporarily unavailable, and no recent article matches your question. The latest crypto headlines are:';
  const lines = articles.slice(0, EXTRACT_ARTICLES).map((a, i) => {
    const detail = firstSentence(a);
    return `[${i + 1}] ${a.source}${a.timeAgo ? ` (${a.timeAgo})` : ''}: ${a.title}${detail ? `. ${detail}` : ''}`;
  });
  return `${intro}\n\n${lines.join('\n\n')}`;
}

function citations(articles: NewsArticle[]) {
  return articles.map((a) => ({ title: a.title, source: a.source, link: a.link, publishedAt: a.pubDate }));
}

function buildPrompt(articles: NewsArticle[], question: string, context: string): string {
  return [
    `Based on these recent crypto news articles:\n\n${promptLines(articles)}`,
    ...(context ? [`Previous context: ${context}`] : []),
    `Question: ${question}`,
  ].join('\n\n');
}

async function findArticles(question: string): Promise<Retrieved> {
  const news = await newsWithinBudget(
    () => getLatestNews(50, undefined, { perPage: POOL_ARTICLES }),
    () => getLatestNews(50, undefined, { perPage: POOL_ARTICLES, homepageOnly: true }),
  );
  return retrieve(question, news.articles, PROMPT_ARTICLES);
}

async function answerQuestion(question: string, context: string) {
  const deadline = Date.now() + ROUTE_BUDGET_MS;
  const found = await findArticles(question);
  const key = `ask:${JSON.stringify([question.trim().toLowerCase().replace(/\s+/g, ' '), context])}`;
  // The articles are cached with the answer, so the citations are the ones it was written from.
  const outcome = await answerWithin(
    key,
    deadline,
    async () => ({ answer: await aiComplete(SYSTEM_PROMPT, buildPrompt(found.articles, question, context), AI_OPTIONS), articles: found.articles }),
    (work) => after(() => work),
  );

  const extract = found.articles.slice(0, EXTRACT_ARTICLES);
  const result = outcome.value
    ? { answer: outcome.value.answer, mode: 'ai', articles: outcome.value.articles }
    : { answer: extractiveAnswer(found), mode: 'extractive_fallback', articles: extract };
  return {
    question,
    answer: result.answer,
    mode: result.mode,
    ...(outcome.reason && { degradedReason: outcome.reason }),
    citations: citations(result.articles),
    sourcesUsed: result.articles.length,
    answeredAt: new Date().toISOString(),
  };
}

/**
 * Returns a streaming SSE Response that flushes AI tokens as they arrive.
 * Each frame: `data: {"token":"..."}`
 * Terminal:   `data: [DONE]`
 *
 * When no token arrives within the route's budget, or the providers all refuse,
 * the extractive answer is sent as a single token instead.
 */
async function streamAnswer(question: string, context: string): Promise<Response> {
  const deadline = Date.now() + ROUTE_BUDGET_MS;
  const found = await findArticles(question);
  const reader = aiCompleteStream(SYSTEM_PROMPT, buildPrompt(found.articles, question, context), AI_OPTIONS).getReader();
  const encoder = new TextEncoder();
  const DONE = 'data: [DONE]\n\n';

  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (frame: string) => controller.enqueue(encoder.encode(frame));
      const sendExtract = () => {
        send(`data: ${JSON.stringify({ token: extractiveAnswer(found) })}\n\n`);
        send(DONE);
      };
      let started = false;
      try {
        let next = await settleWithin(reader.read(), deadline - Date.now());
        if (next === null || next.done || next.value === DONE) {
          sendExtract();
          return;
        }
        while (!next.done) {
          started = true;
          send(next.value);
          next = await reader.read();
        }
      } catch (error) {
        console.warn('[ask] stream failed:', String(error));
        if (started) send(DONE);
        else sendExtract();
      } finally {
        reader.cancel().catch(() => {});
        controller.close();
      }
    },
    cancel: () => reader.cancel().catch(() => {}),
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
    const searchParams = request.nextUrl.searchParams;
    const question = searchParams.get('q');

    if (!question?.trim() || question.length > MAX_QUESTION_CHARS) {
      return ApiError.badRequest(
        !question?.trim() ? 'Missing question' : `Question too long (max ${MAX_QUESTION_CHARS} characters)`,
      );
    }

    try {
      if (searchParams.get('stream') === 'true') return await streamAnswer(question, '');
      const result = await answerQuestion(question, '');
      const maxAge = result.mode === 'ai' ? 300 : 30;
      return NextResponse.json(result, {
        headers: {
          'Cache-Control': `public, s-maxage=${maxAge}, stale-while-revalidate=${maxAge * 2}`,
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
    try {
      const jsonBody = await readJsonBody(request);
      if (!jsonBody.ok) return jsonBody.response;
      const { question, context, stream: wantStream = false } = jsonBody.body;

      if (typeof question !== 'string' || !question.trim() || question.length > MAX_QUESTION_CHARS) {
        return ApiError.badRequest(
          typeof question === 'string' && question.trim()
            ? `Question too long (max ${MAX_QUESTION_CHARS} characters)`
            : 'Missing question in request body',
        );
      }
      const contextText = context
        ? clip(typeof context === 'string' ? context : JSON.stringify(context), MAX_CONTEXT_CHARS)
        : '';

      if (wantStream) return await streamAnswer(question, contextText);
      return NextResponse.json(await answerQuestion(question, contextText));
    } catch (error) {
      console.error('Ask POST error:', error);
      return ApiError.internal('Failed to process request');
    }
  },
  { name: 'ask.post' },
);
