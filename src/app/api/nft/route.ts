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

export const runtime = 'edge';
export const revalidate = 300;

const NFT_PATTERN =
  /\b(nfts?|non-fungible|(?:digital|crypto) collectibles?|ordinals|opensea|magic eden|blur (?:marketplace|nft)|pudgy|bored ape|bayc|mayc|yuga labs|cryptopunks?|azuki|doodles|milady|art blocks)\b/i;

function isNftArticle(article: NewsArticle): boolean {
  return article.category === 'nft' || NFT_PATTERN.test(`${article.title} ${article.description ?? ''}`);
}

async function getNftArticles(limit: number): Promise<NewsArticle[]> {
  // Scan the whole cached aggregate: NFT stories are a small share of it, so
  // the newest page alone often holds none.
  const { articles } = await getLatestNews(50, undefined, { page: 1, perPage: 2000 });
  return articles.filter(isNftArticle).slice(0, limit);
}

/**
 * GET /api/nft?limit=10
 * Returns NFT news, the NFT market overview and the top trending collections.
 * Prices and volumes are in ETH. `limit` applies to the news articles.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const limit = intParam(request.nextUrl.searchParams, 'limit', { fallback: 10, min: 1, max: 50 });

  const [marketResult, trendingResult, newsResult] = await Promise.allSettled([
    getNFTMarketOverview(),
    getTrendingCollections('24h', 10),
    getNftArticles(limit),
  ]);
  const market = marketResult.status === 'fulfilled' ? marketResult.value : null;
  const trending = trendingResult.status === 'fulfilled' ? trendingResult.value : [];
  const articles = newsResult.status === 'fulfilled' ? newsResult.value : [];

  const hasMarket = (market?.totalVolume24h ?? 0) > 0;
  if (!hasMarket && articles.length === 0) {
    return NextResponse.json(
      { error: 'Failed to fetch NFT data' },
      { status: 503, headers: { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' } }
    );
  }

  // Half an answer is worth serving, but not worth caching for long.
  const complete = hasMarket && articles.length > 0;
  return NextResponse.json(
    { articles, market, trending, count: articles.length, fetchedAt: new Date().toISOString() },
    {
      headers: {
        'Cache-Control': complete
          ? 'public, s-maxage=300, stale-while-revalidate=600'
          : 'public, s-maxage=30, stale-while-revalidate=60',
        'Access-Control-Allow-Origin': '*',
      },
    }
  );
}
