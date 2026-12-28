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

const NFT_TERMS =
  /\b(?:nfts?|non-?fungible|(?:digital )?collectibles?|ordinals|inscriptions|opensea|magic eden|blur (?:marketplace|nft|token|airdrop)|cryptopunks?|pudgy|bayc|mayc|bored apes?|yuga labs|azuki|doodles|milady|moonbirds)\b/i;

const NEWS_TIMEOUT_MS = 8000;

/** null when the query fails or outlasts the limit; it keeps loading into the shared feed cache. */
async function newsWithin(query: ReturnType<typeof getLatestNews>): Promise<NewsArticle[] | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), NEWS_TIMEOUT_MS);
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

/**
 * NFT stories, newest first. Most come from general outlets, so the category
 * query reads the whole feed catalog, which takes about 20 s on a cold start.
 * Until that is cached, the NFT feed and the main outlets answer (`partial`).
 */
async function getNftArticles(limit: number): Promise<{ articles: NewsArticle[]; partial: boolean }> {
  // First, not alongside: loading the whole catalog starves these two of time.
  const [headlines, nftNow] = await Promise.all([
    newsWithin(getLatestNews(50, undefined, { homepageOnly: true })),
    newsWithin(getLatestNews(50, 'nftnow')),
  ]);
  const category = await newsWithin(getLatestNews(50, undefined, { category: 'nft' }));
  const byLink = new Map<string, NewsArticle>();
  for (const article of [...(category ?? []), ...(nftNow ?? [])]) byLink.set(article.link, article);
  for (const article of headlines ?? []) {
    if (NFT_TERMS.test(`${article.title} ${article.description ?? ''}`)) byLink.set(article.link, article);
  }
  const articles = [...byLink.values()]
    .sort((a, b) => new Date(b.pubDate).getTime() - new Date(a.pubDate).getTime())
    .slice(0, limit);
  return { articles, partial: category === null };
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
    const [{ articles, partial }, market, trending] = await Promise.all([
      getNftArticles(limit),
      getNFTMarketOverview(),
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
