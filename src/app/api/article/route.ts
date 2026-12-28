/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

import { after, NextResponse } from 'next/server';
import { aiComplete, getAIConfigOrNull } from '@/lib/ai-provider';
import { generateArticleId, generateArticleSlug, getArticleById } from '@/lib/archive-v2';
import { sanitizeArticleHtml } from '@/lib/article-html';
import {
  buildSummaryPrompt,
  countWords,
  extractPageMetadata,
  htmlToText,
  isPublishable,
  parseSummary,
  repairNote,
  summaryProblems,
  type DetailedSummary,
  type PageMetadata,
  type SummarySection,
} from '@/lib/article-summary';
import { aiCache, generateCacheKey, withCache } from '@/lib/cache';
import { getFeedFreshness, getLatestNews, getSourceCatalog, type NewsArticle } from '@/lib/crypto-news';
import { safeFetch, UnsafeUrlError } from '@/lib/safe-fetch';

const MAX_RESPONSE_BYTES = 5 * 1024 * 1024; // 5 MB
/** Article text handed to the model (about 2,500 words). */
const MAX_CONTENT_CHARS = 16_000;
/** Verbatim text returned to clients: a short excerpt, never the article. */
const EXCERPT_CHARS = 300;
/** Publisher descriptions are written to be shown, but some feeds put the whole story there. */
const DESCRIPTION_CHARS = 500;
/** Less text than this is a teaser or an empty JavaScript page, not an article. */
const MIN_ARTICLE_CHARS = 350;
/** Page text outside any article, main or paragraph element is mostly menus, so ask for more of it. */
const MIN_UNMARKED_CHARS = 1_500;

const FETCH_TIMEOUT_MS = 6_000;
const FEED_LOOKUP_MS = 2_500;
/**
 * How long a request may take before it is answered without the AI summary. API
 * clients send only the article's address and give up quickly (the MCP server
 * after 10 s). The article page also sends the title it already has, shows a
 * progress note, and has nothing to show but the summary, so it waits longer.
 * A summary that misses the deadline is still finished and cached.
 */
const API_BUDGET_MS = 7_000;
const PAGE_BUDGET_MS = 45_000;
const SUMMARY_TTL_SECONDS = 86_400;

const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml',
  'Accept-Language': 'en-US,en;q=0.9',
};

/**
 * Where the text came from: the page itself, the page's metadata (JSON-LD,
 * OpenGraph), or the entry for the article in our news feeds.
 */
type ExtractionMode = 'full' | 'metadata_fallback' | 'rss_fallback';

interface ArticleContent {
  url: string;
  title: string;
  source: string;
  /** The publisher's own one-paragraph description, when there is one. */
  description?: string;
  author?: string;
  pubDate?: string;
  imageUrl?: string;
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
  /** True when a summary is still being written; ask again in a minute. */
  summaryPending?: boolean;
  sentiment: 'bullish' | 'bearish' | 'neutral';
  extractionMode: ExtractionMode;
  /** Set when the article's full text could not be read, saying why. */
  contentWarning?: string;
  fetchedAt: string;
  /** Pre-generated translated summaries keyed by locale code (e.g. "zh-CN", "ja").
   *  Populated by the translate-archive script; empty object when not yet generated. */
  translations: Record<string, string>;
}

// ---------------------------------------------------------------------------
// Fetching the page
// ---------------------------------------------------------------------------

interface PageFailure {
  code: string;
  /** 422 when the URL itself is the problem, 502 when the publisher is. */
  status: 422 | 502;
  message: string;
  upstreamStatus?: number;
}

/** `html` can accompany a failure: a refusal often still carries the share tags. */
interface PageResult {
  html: string;
  failure?: PageFailure;
}

function failureForStatus(status: number): PageFailure {
  if (status === 404 || status === 410) {
    return { code: 'UPSTREAM_NOT_FOUND', status: 422, message: 'The publisher has no article at this address', upstreamStatus: status };
  }
  if (status === 429) {
    return { code: 'UPSTREAM_RATE_LIMITED', status: 502, message: 'The publisher is rate-limiting requests', upstreamStatus: status };
  }
  if (status === 401 || status === 402 || status === 403 || status === 451) {
    return { code: 'UPSTREAM_BLOCKED', status: 502, message: 'The publisher refused automated access to this article', upstreamStatus: status };
  }
  return { code: 'UPSTREAM_ERROR', status: 502, message: `The publisher answered with HTTP ${status}`, upstreamStatus: status };
}

const TIMED_OUT: PageFailure = { code: 'UPSTREAM_TIMEOUT', status: 502, message: 'The publisher did not answer in time' };

function failureForError(error: unknown): PageFailure {
  const { name, code, cause } = error as { name?: string; code?: string; cause?: { code?: string } };
  if (name === 'TimeoutError' || name === 'AbortError') return TIMED_OUT;
  if ([code, cause?.code].some((c) => c === 'ENOTFOUND' || c === 'EAI_NODATA')) {
    return { code: 'HOST_NOT_FOUND', status: 422, message: 'The address of this article does not exist' };
  }
  return { code: 'UPSTREAM_UNREACHABLE', status: 502, message: 'The publisher could not be reached' };
}

/** Fetch the page. Only {@link UnsafeUrlError} is thrown; every other failure is described. */
async function fetchPage(url: string): Promise<PageResult> {
  const load = async (): Promise<PageResult> => {
    // safeFetch refuses private and internal targets, including via redirects.
    const response = await safeFetch(url, {
      headers: BROWSER_HEADERS,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    const failure = response.ok ? undefined : failureForStatus(response.status);
    const discard = async (reason: PageFailure): Promise<PageResult> => {
      await response.body?.cancel().catch(() => undefined);
      return { html: '', failure: reason };
    };

    // The share tags of a "not found" page describe the site, not the article.
    if (failure?.code === 'UPSTREAM_NOT_FOUND') return discard(failure);

    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.includes('text/html') && !contentType.includes('application/xhtml+xml')) {
      return discard(
        failure ?? {
          code: 'UNSUPPORTED_CONTENT_TYPE',
          status: 422,
          message: `This address is not a web page (${contentType || 'no content type'})`,
          upstreamStatus: response.status,
        },
      );
    }

    const tooLarge: PageFailure = {
      code: 'PAGE_TOO_LARGE',
      status: 422,
      message: 'The page is too large to read',
      upstreamStatus: response.status,
    };
    if (Number(response.headers.get('content-length') ?? 0) > MAX_RESPONSE_BYTES) return discard(tooLarge);
    const html = await response.text();
    return html.length > MAX_RESPONSE_BYTES ? { html: '', failure: tooLarge } : { html, failure };
  };

  try {
    // The signal does not cover the DNS lookup, so the whole attempt is timed too.
    return (await settleWithin(load(), FETCH_TIMEOUT_MS + 250)) ?? { html: '', failure: TIMED_OUT };
  } catch (error) {
    if (error instanceof UnsafeUrlError) throw error;
    // The connect-time guard's refusal arrives wrapped in fetch's own error.
    if ((error as Error).cause instanceof UnsafeUrlError) throw (error as Error).cause;
    console.warn('[article] fetch failed:', String(error));
    return { html: '', failure: failureForError(error) };
  }
}

/** The article's text, or '' when the page holds none (a JavaScript shell, say). */
function extractArticleText(html: string): string {
  // Use the largest <article>/<main> block (the first one is often a sidebar card).
  let section = '';
  for (const m of html.matchAll(/<(article|main)[^>]*>([\s\S]*?)<\/\1>/gi)) {
    if (m[2].length > section.length) section = m[2];
  }
  // Sanitizing drops scripts and styles along with their contents.
  const text = section ? htmlToText(sanitizeArticleHtml(section)) : '';
  if (text.length >= MIN_ARTICLE_CHARS) return text.slice(0, MAX_CONTENT_CHARS);

  const body = sanitizeArticleHtml(html);
  const paragraphs = htmlToText([...body.matchAll(/<p(?:\s[^>]*)?>([\s\S]*?)<\/p>/g)].map((m) => m[1]).join('\n'));
  if (paragraphs.length >= MIN_ARTICLE_CHARS) return paragraphs.slice(0, MAX_CONTENT_CHARS);
  const everything = htmlToText(body);
  return everything.length >= MIN_UNMARKED_CHARS ? everything.slice(0, MAX_CONTENT_CHARS) : '';
}

// ---------------------------------------------------------------------------
// Finding the article in our own feeds
// ---------------------------------------------------------------------------

type FeedArticle = Pick<NewsArticle, 'title' | 'link' | 'source' | 'description' | 'author' | 'imageUrl'> & {
  pubDate?: string;
};

const TRACKING_PARAM = /^(?:utm_\w+|fbclid|gclid|mc_[ce]id|maca|cmpid|ref|ref_src|source|src)$/i;

/** Address of a page without the parts that vary between links to it. */
function comparableUrl(raw: string): { page: string; path: string } | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const path = `${url.hostname.replace(/^(?:www|m|amp)\./, '')}${url.pathname.replace(/\/+$/, '')}`.toLowerCase();
  const query = [...url.searchParams].filter(([key]) => !TRACKING_PARAM.test(key)).sort().join('&');
  return { page: `${path}?${query}`, path };
}

function urlMatcher(url: string): (article: FeedArticle) => boolean {
  const wanted = comparableUrl(url);
  if (!wanted) return () => false;
  // A long last segment names one article; "/watch" or "/news" does not.
  const pathIsUnique = (wanted.path.split('/').pop() ?? '').length >= 12;
  return (article) => {
    const candidate = comparableUrl(article.link);
    if (!candidate) return false;
    return candidate.page === wanted.page || (pathIsUnique && candidate.path === wanted.path);
  };
}

/** The first non-null result, without waiting for slower lookups. */
function firstFound<T>(lookups: Array<Promise<T | null>>): Promise<T | null> {
  return new Promise((resolve) => {
    void Promise.allSettled(
      lookups.map((lookup) => lookup.then((found) => (found ? resolve(found) : undefined))),
    ).then(() => resolve(null));
  });
}

/** Look through the feeds already in memory, and through `siteUrl`'s own feeds when given. */
function findInFeeds(matches: (article: FeedArticle) => boolean, siteUrl?: string): Promise<FeedArticle | null> {
  const search = (sourceKey?: string) =>
    getLatestNews(50, sourceKey, { perPage: Number.MAX_SAFE_INTEGER, includeSynthetic: true }).then(
      ({ articles }) => articles.find(matches) ?? null,
    );
  const lookups: Array<Promise<FeedArticle | null>> = [];
  // Without a cached aggregate this would fetch every feed in the catalog.
  if (getFeedFreshness().cached) lookups.push(search());
  if (siteUrl) {
    const site = (url: string) => new URL(url).hostname.replace(/^(?:www|rss|feeds?|m|amp)\./, '');
    const wanted = site(siteUrl);
    const sources = getSourceCatalog().filter((source) => {
      if (source.enabled === false || !URL.canParse(source.url)) return false;
      const host = site(source.url);
      return host === wanted || host.endsWith(`.${wanted}`) || wanted.endsWith(`.${host}`);
    });
    lookups.push(...sources.slice(0, 3).map((source) => search(source.key)));
  }
  return firstFound(lookups);
}

async function findInArchive(idOrSlug: string): Promise<FeedArticle | null> {
  const found = await getArticleById(idOrSlug);
  return (
    found && {
      title: found.title,
      link: found.link,
      source: found.source,
      pubDate: found.pub_date ?? undefined,
      description: found.description,
    }
  );
}

/** The feed or archive entry for an article, or null when there is none or it takes too long. */
async function lookUp(lookups: Array<Promise<FeedArticle | null>>): Promise<FeedArticle | null> {
  return settleWithin(firstFound(lookups), FEED_LOOKUP_MS);
}

const lookUpByUrl = (url: string) => lookUp([findInFeeds(urlMatcher(url), url), findInArchive(generateArticleId(url))]);

const lookUpByIdOrSlug = (idOrSlug: string) =>
  lookUp([
    findInArchive(idOrSlug),
    findInFeeds((a) => generateArticleId(a.link) === idOrSlug || generateArticleSlug(a.title, a.pubDate) === idOrSlug),
  ]);

// ---------------------------------------------------------------------------
// Summarizing
// ---------------------------------------------------------------------------

/** Resolves to null when `promise` has not settled within `ms`; rejects if it rejects first. */
async function settleWithin<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** How long one provider may take to write a summary; the default 6 s cuts long ones off. */
const SUMMARY_REQUEST_TIMEOUT_MS = 30_000;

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
        timeoutMs: SUMMARY_REQUEST_TIMEOUT_MS,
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

/** The summary if it is ready by `deadline`; a late one is finished and cached for the next request. */
async function summaryBy(
  deadline: number,
  url: string,
  content: string,
  title: string,
  source: string,
): Promise<{ analysis: DetailedSummary | null; pending: boolean }> {
  let settled = false;
  const writing = withCache(
    aiCache,
    generateCacheKey('article-summary', { url }),
    SUMMARY_TTL_SECONDS,
    () => summarizeArticle(content, title, source),
    { shouldCache: (summary) => summary !== null },
  )
    .catch((error) => {
      console.error('[article] summary failed:', error);
      return null;
    })
    .finally(() => {
      settled = true;
    });
  const analysis = await settleWithin(writing, Math.max(0, deadline - Date.now()));
  if (settled) return { analysis, pending: false };
  after(() => writing.then(() => undefined));
  return { analysis: null, pending: true };
}

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------

function shorten(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max).replace(/\s+\S*$/, '')}…` : text;
}

function errorResponse(
  status: number,
  body: { error: string; code: string; url?: string; upstreamStatus?: number },
): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store', ...(body.upstreamStatus === 429 && { 'Retry-After': '60' }) },
  });
}

export async function GET(request: Request) {
  const startedAt = Date.now();
  const { searchParams } = new URL(request.url);
  const givenTitle = searchParams.get('title')?.trim();
  const givenSource = searchParams.get('source')?.trim();
  const rawUrl = searchParams.get('url');
  const idOrSlug = (searchParams.get('id') || searchParams.get('slug'))?.trim();

  if (!rawUrl?.trim() && !idOrSlug) {
    return errorResponse(400, { error: 'Provide one of id, slug or url', code: 'MISSING_PARAMETER' });
  }

  let url = '';
  let entry: FeedArticle | null = null;
  try {
    if (rawUrl?.trim()) {
      // Strip CDATA wrappers that may leak from RSS feed XML
      url = rawUrl.trim().replace(/^<!\[CDATA\[/, '').replace(/\]\]>$/, '').trim();
      if (!URL.canParse(url)) {
        return errorResponse(400, { error: 'Invalid url parameter', code: 'INVALID_URL', url });
      }
    } else if (idOrSlug) {
      entry = await lookUpByIdOrSlug(idOrSlug);
      if (!entry) {
        return errorResponse(404, { error: 'No article with this id or slug', code: 'ARTICLE_NOT_FOUND' });
      }
      url = entry.link;
    }

    const { html, failure } = await fetchPage(url);
    const pageText = html && !failure ? extractArticleText(html) : '';
    const page: PageMetadata = html ? extractPageMetadata(html, { useTitleTag: !failure }) : {};
    const pageBody = (page.body ?? '').slice(0, MAX_CONTENT_CHARS);

    let mode: ExtractionMode = 'full';
    // The publisher's own articleBody has no captions or share buttons in it,
    // but some sites put only the opening there.
    let text = pageBody.length >= pageText.length / 2 ? pageBody : pageText;
    if (!pageText) {
      const describesArticle = Boolean(page.title && (page.description || page.body));
      if (!describesArticle) entry ??= await lookUpByUrl(url);
      if (describesArticle || (page.title && !entry)) {
        mode = 'metadata_fallback';
        text = pageBody || page.description || '';
      } else if (entry) {
        mode = 'rss_fallback';
        text = htmlToText(entry.description ?? '');
      } else {
        const reason = failure ?? {
          code: 'NO_ARTICLE_CONTENT',
          status: 422 as const,
          message: 'This page has no readable article',
          upstreamStatus: 200,
        };
        return errorResponse(reason.status, {
          error: reason.message,
          code: reason.code,
          url,
          ...(reason.upstreamStatus && { upstreamStatus: reason.upstreamStatus }),
        });
      }
    }

    const title = givenTitle || page.title || (entry && htmlToText(entry.title)) || 'Untitled';
    const source = givenSource || page.siteName || entry?.source || new URL(url).hostname.replace(/^www\./, '');
    const description = page.description || htmlToText(entry?.description ?? '');

    // A teaser is already as short as a summary of it would be.
    const { analysis, pending } =
      text.length >= MIN_ARTICLE_CHARS
        ? await summaryBy(startedAt + (givenTitle ? PAGE_BUDGET_MS : API_BUDGET_MS), url, text, title, source)
        : { analysis: null, pending: false };

    const articleContent: ArticleContent = {
      url,
      title,
      source,
      description: description ? shorten(description, DESCRIPTION_CHARS) : undefined,
      author: page.author || entry?.author,
      pubDate: page.publishedAt || entry?.pubDate,
      imageUrl: page.imageUrl || entry?.imageUrl,
      content: shorten(text, EXCERPT_CHARS),
      summary: analysis?.summary ?? '',
      sections: analysis?.sections ?? [],
      keyPoints: analysis?.keyPoints ?? [],
      context: analysis?.context ?? '',
      sourceWords: countWords(text),
      aiSummary: analysis !== null,
      ...(pending && { summaryPending: true }),
      sentiment: analysis?.sentiment ?? 'neutral',
      extractionMode: mode,
      ...(mode !== 'full' && {
        contentWarning: `${failure?.message ?? 'The page does not include its article text without JavaScript'}. Showing ${
          mode === 'rss_fallback' ? 'the entry from its news feed' : "the page's own metadata"
        } instead of the full article.`,
      }),
      fetchedAt: new Date().toISOString(),
      translations: {}, // Populated offline by scripts/translate-archive.js
    };

    // Articles rarely change once published; whatever is missing is retried sooner.
    let cacheControl = 'public, s-maxage=86400, stale-while-revalidate=604800';
    if (pending) cacheControl = 'public, s-maxage=30';
    else if (mode !== 'full' || !analysis) cacheControl = 'public, s-maxage=600';
    return NextResponse.json(articleContent, { headers: { 'Cache-Control': cacheControl } });
  } catch (error) {
    if (error instanceof UnsafeUrlError) {
      return errorResponse(400, { error: 'url must point to a public web page', code: 'UNSAFE_URL', url });
    }
    console.error('Article extraction error:', error);
    return errorResponse(502, { error: 'Failed to read this article', code: 'EXTRACTION_FAILED', url });
  }
}
