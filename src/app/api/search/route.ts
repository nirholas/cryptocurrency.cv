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
import type { VercelKV } from '@vercel/kv';
import { getLatestNews, searchNews, type NewsArticle } from '@/lib/crypto-news';
import { translateArticles, isLanguageSupported, SUPPORTED_LANGUAGES } from '@/lib/translate';
import { validateQuery } from '@/lib/validation-middleware';
import { searchQuerySchema } from '@/lib/schemas';
import {
  cosineSimilarity,
  generateEmbedding,
  isNeuralEmbeddingConfigured,
  rankByKeywordOverlap,
  rankBySemanticRelevance,
  tokenize,
} from '@/lib/embeddings';
import { isDbAvailable, pgFullTextSearch } from '@/lib/db/queries';
import { instrumented } from '@/lib/telemetry-middleware';

// Node.js runtime: every edge route runs in its own sandbox with its own copy of
// the feed cache, so each would repeat the whole aggregation.
export const runtime = 'nodejs';

// ---------------------------------------------------------------------------
// Semantic search helpers
// ---------------------------------------------------------------------------

interface StoredArticleEmbedding {
  embedding: number[];
  title: string;
  url: string;
  date: string;
  tags: string[];
}

/**
 * Scan KV for up to `maxKeys` article embedding keys using cursor-based iteration.
 * Returns the raw keys (e.g. "article_emb:abc123").
 */
async function scanArticleEmbeddingKeys(
  kv: VercelKV,
  maxKeys = 200,
): Promise<string[]> {
  const keys: string[] = [];
  let cursor = 0;
  do {
    const [nextCursor, batch] = await kv.scan(cursor, {
      match: 'article_emb:*',
      count: 100,
    });
    keys.push(...(batch as string[]));
    cursor = Number(nextCursor);
  } while (cursor !== 0 && keys.length < maxKeys);
  return keys.slice(0, maxKeys);
}

/**
 * Rank the article embeddings stored in KV (written by scripts/index-embeddings.js)
 * against the query. Empty when no embedding provider is configured, KV is
 * unavailable, or nothing has been indexed.
 */
async function neuralMatches(query: string): Promise<Array<{ score: number; article: StoredArticleEmbedding }>> {
  if (!isNeuralEmbeddingConfigured()) return [];
  try {
    const { kv } = await import('@vercel/kv');
    const keys = await scanArticleEmbeddingKeys(kv, 200);
    if (keys.length === 0) return [];
    // Uses the KV cache internally
    const queryEmbedding = await generateEmbedding(query);
    const values = await kv.mget<StoredArticleEmbedding[]>(...keys);
    return values
      .filter((value) => value && Array.isArray(value.embedding))
      .map((article) => ({ score: cosineSimilarity(queryEmbedding, article.embedding), article }))
      .filter(({ score }) => score >= MIN_NEURAL_SCORE)
      .sort((a, b) => b.score - a.score);
  } catch (err) {
    console.warn('[search] Neural search failed, using the local semantic ranking', err);
    return [];
  }
}

/** Below this, text-embedding-3-small calls two texts unrelated. */
const MIN_NEURAL_SCORE = 0.25;
const NEURAL_SHARE = 0.6;
/** Most articles a keyword search returns, as in searchNews. */
const MAX_KEYWORD_RESULTS = 30;

type ScoredArticle = Partial<NewsArticle> & { title: string; link: string; tags?: string[]; relevanceScore: number };

interface SearchResult {
  articles: unknown[];
  search_type: 'semantic' | 'hybrid' | 'fulltext' | 'keyword';
  total: number;
  sources?: string[];
  /** Keyword search only: whether the exact words were found or a looser match was used. */
  match?: 'exact' | 'relaxed';
}

/** Every editorial article currently in the feeds, newest first. */
async function currentArticles(): Promise<NewsArticle[]> {
  const { articles } = await getLatestNews(50, undefined, { perPage: Number.MAX_SAFE_INTEGER });
  return articles;
}

function sourcesOf(articles: Array<{ source?: string }>): string[] {
  return [...new Set(articles.flatMap(({ source }) => (source ? [source] : [])))];
}

/**
 * Rank current articles by meaning. The local ranking always runs; stored
 * embeddings, when there are any, are blended in and can add older articles.
 */
async function semanticSearch(query: string, limit: number): Promise<SearchResult> {
  const [articles, neural] = await Promise.all([currentArticles(), neuralMatches(query)]);
  const results = new Map<string, ScoredArticle>();
  for (const { item, score } of rankBySemanticRelevance(query, articles)) {
    results.set(item.link, { ...item, relevanceScore: score });
  }
  if (neural.length > 0) {
    for (const result of results.values()) result.relevanceScore *= 1 - NEURAL_SHARE;
    for (const { score, article } of neural) {
      const known = results.get(article.url) ?? {
        title: article.title,
        link: article.url,
        pubDate: article.date,
        tags: article.tags,
        relevanceScore: 0,
      };
      known.relevanceScore += NEURAL_SHARE * score;
      results.set(article.url, known);
    }
  }
  const ranked = [...results.values()].sort((a, b) => b.relevanceScore - a.relevanceScore);
  return {
    articles: ranked
      .slice(0, limit)
      .map((result) => ({ ...result, relevanceScore: Math.round(result.relevanceScore * 10_000) / 10_000 })),
    search_type: neural.length > 0 ? 'hybrid' : 'semantic',
    total: ranked.length,
    sources: sourcesOf(ranked),
  };
}

/** Full-text search over the database, or null when there is none or it finds nothing. */
async function fullTextSearch(query: string, limit: number): Promise<SearchResult | null> {
  if (!isDbAvailable()) return null;
  try {
    const { results, total } = await pgFullTextSearch(query, { limit });
    if (total === 0) return null;
    return {
      articles: results.map((r) => ({
        title: r.title,
        link: r.link,
        description: r.description,
        pubDate: r.pubDate?.toISOString() ?? r.firstSeen.toISOString(),
        source: r.source,
        sourceKey: r.sourceKey,
        tickers: r.tickers,
        tags: r.tags,
        sentiment: r.sentimentLabel,
        relevance: r.rank,
      })),
      search_type: 'fulltext',
      total,
    };
  } catch (err) {
    console.warn('[search] Full-text search failed', err);
    return null;
  }
}

/**
 * Articles containing the query as written. When a query of several words finds
 * none, articles with at least half of the words, or one in the title.
 */
async function keywordSearch(query: string, limit: number): Promise<SearchResult> {
  const exact = await searchNews(query, limit);
  if (exact.articles.length > 0 || new Set(tokenize(query)).size < 2) {
    return { articles: exact.articles, search_type: 'keyword', total: exact.totalCount, sources: exact.sources, match: 'exact' };
  }
  const ranked = rankByKeywordOverlap(query, await currentArticles());
  return {
    articles: ranked
      .slice(0, Math.min(limit, MAX_KEYWORD_RESULTS))
      .map(({ item, score }) => ({ ...item, relevanceScore: score })),
    search_type: 'keyword',
    total: ranked.length,
    sources: sourcesOf(ranked.map(({ item }) => item)),
    match: 'relaxed',
  };
}

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------

export const GET = instrumented(
  async function GET(request: NextRequest) {
    // Validate query parameters
    const validation = validateQuery(request, searchQuerySchema);
    if (!validation.success) {
      return validation.error;
    }

    const { q: sanitizedQuery, limit, lang } = validation.data;

    // Read semantic flag directly from URL (not schema-validated to avoid breaking changes)
    const url = new URL(request.url);
    const useSemantic = url.searchParams.get('semantic') === 'true';

    // Validate language parameter
    if (lang !== 'en' && !isLanguageSupported(lang)) {
      return NextResponse.json(
        {
          error: 'Unsupported language',
          message: `Language '${lang}' is not supported`,
          supported: Object.keys(SUPPORTED_LANGUAGES),
        },
        { status: 400 },
      );
    }

    try {
      let result: SearchResult;
      if (useSemantic) {
        const semantic = await semanticSearch(sanitizedQuery, limit);
        // The feeds hold recent articles only; the database may know older ones.
        result = semantic.total > 0 ? semantic : ((await fullTextSearch(sanitizedQuery, limit)) ?? semantic);
      } else {
        result = (await fullTextSearch(sanitizedQuery, limit)) ?? (await keywordSearch(sanitizedQuery, limit));
      }

      // Translate articles if language is not English
      let articles = result.articles;
      let translatedLang = 'en';
      if (lang !== 'en' && articles.length > 0) {
        try {
          articles = await translateArticles(articles as NewsArticle[], lang);
          translatedLang = lang;
        } catch (translateError) {
          console.error('Translation failed:', translateError);
        }
      }

      return NextResponse.json(
        {
          query: sanitizedQuery,
          articles,
          total: result.total,
          totalCount: result.total,
          sources: result.sources ?? sourcesOf(result.articles as Array<{ source?: string }>),
          fetchedAt: new Date().toISOString(),
          search_type: result.search_type,
          ...(result.match && { match: result.match }),
          lang: translatedLang,
          availableLanguages: Object.keys(SUPPORTED_LANGUAGES),
        },
        {
          headers: {
            'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=120',
            'Access-Control-Allow-Origin': '*',
          },
        },
      );
    } catch (error) {
      console.error('[search] failed:', error);
      return NextResponse.json({ error: 'Failed to search news' }, { status: 500 });
    }
  },
  { name: 'search' },
);
