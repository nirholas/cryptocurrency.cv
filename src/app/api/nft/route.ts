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
import { getNFTMarketOverview, getTrendingCollections } from '@/lib/apis/nft-markets';
import { getLatestNews, type NewsArticle } from '@/lib/crypto-news';
import { intParam } from '@/lib/query-params';

// Node.js runtime: every edge route runs in its own sandbox with its own copy of
// the feed cache, so each would repeat the whole aggregation.
export const runtime = 'nodejs';
export const revalidate = 300;

const NFT_FEEDS = ['cointelegraph_nft', 'cryptonews_nft', 'nftculture', 'nftnow'];

const NEWS_TIMEOUT_MS = 8000;
/** Long enough to pick up the catalog when it is already cached. */
const CATALOG_GRACE_MS = 500;

/** null when the query fails or outlasts the limit; it keeps loading into the shared feed cache. */
async function newsWithin(
  query: ReturnType<typeof getLatestNews>,
  timeoutMs = NEWS_TIMEOUT_MS,
): Promise<NewsArticle[] | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  try {
    return await Promise.race([query.then((news) => news.articles), timeout]);
  } catch (error) {
    console.error('NFT news unavailable:', error);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function getFeedArticles(): Promise<NewsArticle[]> {
  const feeds = await Promise.all(NFT_FEEDS.map((feed) => newsWithin(getLatestNews(50, feed))));
  return feeds.flatMap((articles) => articles ?? []);
}

/**
 * The NFT feeds plus NFT stories from every other outlet, newest first. The
 * whole catalog takes about 20 s to load on a cold start, so it is only waited
 * for when the feeds alone fall short of `limit`.
 */
async function addCatalogArticles(
  feedArticles: NewsArticle[],
  limit: number,
): Promise<{ articles: NewsArticle[]; partial: boolean }> {
  const enough = feedArticles.length >= limit;
  const catalog = await newsWithin(
    getLatestNews(50, undefined, { category: 'nft' }),
    enough ? CATALOG_GRACE_MS : NEWS_TIMEOUT_MS,
  );
  const byLink = new Map([...feedArticles, ...(catalog ?? [])].map((article) => [article.link, article]));
  const articles = [...byLink.values()]
    .sort((a, b) => new Date(b.pubDate).getTime() - new Date(a.pubDate).getTime())
    .slice(0, limit);
  return { articles, partial: catalog === null && !enough };
}

/**
 * GET /api/nft
 * NFT news, the market overview and the ten most traded collections.
 *
 * @param limit - number of articles (1-50, default 10)
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const limit = intParam(request.nextUrl.searchParams, 'limit', { fallback: 10, min: 1, max: 50 });

  try {
    // On their own first: the feeds give up after 3.5 s, and on a cold start
    // parsing the market table and the catalog beside them uses that up.
    const feedArticles = await getFeedArticles();
    const [{ articles, partial }, market, trending] = await Promise.all([
      addCatalogArticles(feedArticles, limit),
      getNFTMarketOverview({ includeSales: true }),
      getTrendingCollections('24h', 10),
    ]);

    // Zeros from a failed provider would read as real figures, so name what is missing.
    const unavailable = [
      ...(articles.length === 0 ? ['articles'] : []),
      ...(market.source === null ? ['market'] : []),
    ];
    if (unavailable.length === 2) {
      return NextResponse.json(
        { error: 'NFT data is temporarily unavailable' },
        { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '60', 'Access-Control-Allow-Origin': '*' } },
      );
    }

    return NextResponse.json(
      {
        articles,
        market,
        trending,
        count: articles.length,
        fetchedAt: new Date().toISOString(),
        ...(partial && { partial }),
        ...(unavailable.length > 0 && { unavailable }),
      },
      {
        headers: {
          'Cache-Control':
            partial || unavailable.length > 0
              ? 'public, s-maxage=30, stale-while-revalidate=60'
              : 'public, s-maxage=300, stale-while-revalidate=600',
          'Access-Control-Allow-Origin': '*',
        },
      },
    );
  } catch {
    return NextResponse.json({ error: 'Failed to fetch NFT data' }, { status: 500 });
  }
}
