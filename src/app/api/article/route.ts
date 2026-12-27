/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

import { NextResponse } from 'next/server';
import { aiComplete, getAIConfigOrNull } from '@/lib/ai-provider';
import { sanitizeArticleHtml } from '@/lib/article-html';
import {
  buildSummaryPrompt,
  countWords,
  isPublishable,
  parseSummary,
  repairNote,
  summaryProblems,
  type DetailedSummary,
  type SummarySection,
} from '@/lib/article-summary';
import { safeFetch, UnsafeUrlError } from '@/lib/safe-fetch';

const MAX_RESPONSE_BYTES = 5 * 1024 * 1024; // 5 MB
const FETCH_TIMEOUT_MS = 10_000; // 10 seconds
/** Article text handed to the model (about 2,500 words). */
const MAX_CONTENT_CHARS = 16_000;
/** Verbatim text returned to clients: a short excerpt, never the article. */
const EXCERPT_CHARS = 300;

interface ArticleContent {
  url: string;
  title: string;
  source: string;
  /** A short excerpt of the original; read the rest at `url`. */
  content: string;
  /** Overview paragraphs of the detailed summary (blank-line separated). */
  summary: string;
  sections: SummarySection[];
  keyPoints: string[];
  context: string;
  /** Words in the source text the summary was written from. */
  sourceWords: number;
  /** False when no AI provider could write a summary. */
  aiSummary: boolean;
  sentiment: 'bullish' | 'bearish' | 'neutral';
  fetchedAt: string;
  /** Pre-generated translated summaries keyed by locale code (e.g. "zh-CN", "ja").
   *  Populated by the translate-archive script; empty object when not yet generated. */
  translations: Record<string, string>;
}

/**
 * Extract article content from URL by fetching the page
 */
async function fetchArticleContent(url: string): Promise<string> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    // safeFetch refuses private and internal targets, including via redirects.
    const response = await safeFetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; FreeCryptoNews/1.0)',
        'Accept': 'text/html,application/xhtml+xml',
      },
      signal: controller.signal,
    });

    clearTimeout(timeout);

    if (!response.ok) {
      if (response.status === 429) {
        throw new Error(`Rate limited by source (429). Try again later.`);
      }
      throw new Error(`Failed to fetch: ${response.status}`);
    }

    // Validate Content-Type is HTML
    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.includes('text/html') && !contentType.includes('application/xhtml+xml')) {
      throw new Error(`Unexpected content type: ${contentType}`);
    }

    // Enforce response size limit
    const contentLength = response.headers.get('content-length');
    if (contentLength && parseInt(contentLength, 10) > MAX_RESPONSE_BYTES) {
      throw new Error('Response too large');
    }

    const html = await response.text();
    if (html.length > MAX_RESPONSE_BYTES) {
      throw new Error('Response too large');
    }

    // Use the largest <article>/<main> block (the first one is often a sidebar
    // card), otherwise the whole body.
    let rawSection = html;
    let best = 0;
    for (const m of html.matchAll(/<(article|main)[^>]*>([\s\S]*?)<\/\1>/gi)) {
      if (m[2].length > best) {
        best = m[2].length;
        rawSection = m[2];
      }
    }

    // Sanitize HTML: only safe formatting tags survive
    const cleanHtml = sanitizeArticleHtml(rawSection);

    // Strip remaining tags to get plain text for downstream analysis
    const content = cleanHtml
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      // Decode &amp; last so "&amp;lt;" becomes "&lt;", not "<"
      .replace(/&amp;/g, '&')
      .replace(/\s+/g, ' ')
      .trim();

    // Limit content length for API
    return content.slice(0, MAX_CONTENT_CHARS);
  } catch (error) {
    console.error('Error fetching article:', error);
    throw error;
  }
}

/**
 * Write a detailed summary with the free AI chain. When a summary states a
 * number the article does not, repeats a passage word for word, or runs far
 * over length, the model gets one retry told exactly what to fix; the better
 * of the two attempts is kept if it is publishable.
 */
async function summarizeArticle(content: string, title: string, source: string): Promise<DetailedSummary | null> {
  if (!getAIConfigOrNull(true)) return null;
  const prompt = buildSummaryPrompt({ title, source, content });
  let best: { summary: DetailedSummary; score: number; publishable: boolean } | null = null;
  let note = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const raw = await aiComplete(prompt.system, note ? `${prompt.user}\n\n${note}` : prompt.user, {
        temperature: 0.3,
        maxTokens: prompt.maxTokens,
        jsonMode: true,
      }, true /* preferGroq */);
      const summary = parseSummary(raw);
      if (!summary) continue;
      const problems = summaryProblems(summary, content);
      const publishable = isPublishable(problems);
      // A publishable attempt always beats one that is not; then fewer problems win.
      if (!best || (publishable && !best.publishable) || (publishable === best.publishable && problems.score < best.score)) {
        best = { summary, score: problems.score, publishable };
      }
      if (problems.score === 0) break;
      note = repairNote(problems);
      console.warn('Article summary failed checks, retrying', {
        unsupported: problems.unsupported.length,
        copied: problems.copied.length,
        words: problems.words,
        target: problems.target,
      });
    } catch (error) {
      console.error('AI summary error:', error);
    }
  }
  // An invented number or heavy copying is never shown; the page keeps the
  // feed description and the short cache lets a later visit try again.
  return best?.publishable ? best.summary : null;
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const url = searchParams.get('url');
  const title = searchParams.get('title') || 'Untitled';
  const source = searchParams.get('source') || 'Unknown';

  if (!url) {
    return NextResponse.json(
      { error: 'Missing url parameter' },
      { status: 400 }
    );
  }

  // Strip CDATA wrappers that may leak from RSS feed XML
  const cleanUrl = url.replace(/^<!\[CDATA\[/, '').replace(/\]\]>$/, '').trim();

  // Validate the cleaned URL
  try {
    new URL(cleanUrl);
  } catch {
    return NextResponse.json(
      { error: 'Invalid url parameter' },
      { status: 400 }
    );
  }

  try {
    // Fetch article content
    const content = await fetchArticleContent(cleanUrl);

    const analysis = await summarizeArticle(content, title, source);
    const excerpt = content.length > EXCERPT_CHARS
      ? content.slice(0, EXCERPT_CHARS).replace(/\s+\S*$/, '') + '…'
      : content;

    const articleContent: ArticleContent = {
      url: cleanUrl,
      title,
      source,
      content: excerpt,
      summary: analysis?.summary ?? '',
      sections: analysis?.sections ?? [],
      keyPoints: analysis?.keyPoints ?? [],
      context: analysis?.context ?? '',
      sourceWords: countWords(content),
      aiSummary: analysis !== null,
      sentiment: analysis?.sentiment ?? 'neutral',
      fetchedAt: new Date().toISOString(),
      translations: {}, // Populated offline by scripts/translate-archive.js
    };

    return NextResponse.json(articleContent, {
      headers: {
        // Articles rarely change once published; a missing summary is retried sooner.
        'Cache-Control': analysis
          ? 'public, s-maxage=86400, stale-while-revalidate=604800'
          : 'public, s-maxage=600',
      },
    });
  } catch (error) {
    if (error instanceof UnsafeUrlError) {
      return NextResponse.json({ error: 'url must point to a public web page' }, { status: 400 });
    }
    console.error('Article fetch error:', error);
    const message = error instanceof Error ? error.message : 'Failed to fetch article content';
    const is429 = message.includes('429');
    return NextResponse.json(
      { error: is429 ? 'Source is rate-limiting requests. Try again later.' : 'Failed to fetch article content' },
      {
        status: is429 ? 429 : 500,
        headers: is429 ? { 'Retry-After': '60' } : {},
      },
    );
  }
}
