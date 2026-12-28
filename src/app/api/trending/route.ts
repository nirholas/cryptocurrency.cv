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
import { getLatestNews, isSyntheticArticle } from '@/lib/crypto-news';
import { ApiError } from '@/lib/api-error';
import { createRequestLogger } from '@/lib/logger';
import { staleCache, generateCacheKey } from '@/lib/cache';
import { instrumented } from '@/lib/telemetry-middleware';

// Node.js runtime: every edge route runs in its own sandbox with its own copy of
// the feed cache, so each would repeat the whole aggregation.
export const runtime = 'nodejs';
export const revalidate = 300; // 5 minutes — trending topics don't change minute-to-minute

interface TrendingTopic {
  topic: string;
  count: number;
  sentiment: 'bullish' | 'bearish' | 'neutral';
  recentHeadlines: string[];
  /**
   * Percent change in mentions between the older and newer half of the window.
   * When the older half has none, the change since the previous window this
   * instance counted, or 0 when it has not counted one yet.
   */
  change: number;
}

/** Topic counts from an earlier window, keyed by window length in hours. */
interface TopicBaseline {
  at: number;
  counts: Map<string, number>;
}
const baselines = new Map<number, TopicBaseline>();

/** Upper bound on articles analysed; the window holds far fewer in practice. */
const MAX_ARTICLES = 5000;

function percentChange(from: number, to: number): number {
  return Math.round(((to - from) / from) * 100);
}

// Common crypto topics to track.
//
// Every pattern is word-anchored on purpose. The unanchored versions matched
// inside ordinary words and made the feed nonsense: /ai/ hit "pair", "said" and
// "against", /sec/ hit "second" and "sector", /ada/ hit "Canada", /sol/ hit
// "resolve", and /eth(?!er)/ hit "method". A regulator's pension notice was
// ranking as the day's top "AI" story.
const TRACKED_TOPICS = [
  { pattern: /\b(bitcoin|btc)\b/i, name: 'Bitcoin' },
  { pattern: /\b(ethereum|eth)\b/i, name: 'Ethereum' },
  { pattern: /\b(solana|sol)\b/i, name: 'Solana' },
  { pattern: /\b(xrp|ripple)\b/i, name: 'XRP' },
  { pattern: /\b(cardano|ada)\b/i, name: 'Cardano' },
  { pattern: /\b(dogecoin|doge)\b/i, name: 'Dogecoin' },
  { pattern: /\b(polygon|matic)\b/i, name: 'Polygon' },
  { pattern: /\b(avalanche|avax)\b/i, name: 'Avalanche' },
  { pattern: /\b(chainlink|link token)\b/i, name: 'Chainlink' },
  { pattern: /\b(defi|decentrali[sz]ed finance)\b/i, name: 'DeFi' },
  { pattern: /\b(nfts?|non.?fungible)\b/i, name: 'NFTs' },
  { pattern: /\betfs?\b/i, name: 'ETF' },
  { pattern: /\b(sec|securities and exchange|regulator[sy]|regulation)\b/i, name: 'SEC/Regulation' },
  { pattern: /\b(stablecoins?|usdt|usdc|tether)\b/i, name: 'Stablecoins' },
  { pattern: /\b(layer.?2|l2|rollups?|optimism|arbitrum)\b/i, name: 'Layer 2' },
  { pattern: /\b(ai|artificial intelligence|machine learning)\b/i, name: 'AI' },
  { pattern: /\b(hacks?|hacked|exploits?|breach(es)?)\b/i, name: 'Security' },
  { pattern: /\bairdrops?\b/i, name: 'Airdrops' },
  { pattern: /\b(memecoins?|meme coins?)\b/i, name: 'Memecoins' },
  { pattern: /\b(binance|bnb)\b/i, name: 'Binance' },
  { pattern: /\bcoinbase\b/i, name: 'Coinbase' },
  { pattern: /\b(blackrock|fidelity|grayscale)\b/i, name: 'Institutions' },
];

// Sentiment keywords
const BULLISH_WORDS = [
  'surge',
  'soar',
  'rally',
  'bullish',
  'gains',
  'ath',
  'high',
  'pump',
  'moon',
  'breakthrough',
  'adoption',
  'approval',
  'launch',
  'partnership',
];
const BEARISH_WORDS = [
  'crash',
  'plunge',
  'bearish',
  'dump',
  'decline',
  'drop',
  'low',
  'sell',
  'fear',
  'hack',
  'exploit',
  'lawsuit',
  'ban',
  'delay',
  'reject',
];

function analyzeSentiment(text: string): 'bullish' | 'bearish' | 'neutral' {
  const lowerText = text.toLowerCase();
  let bullishScore = 0;
  let bearishScore = 0;

  for (const word of BULLISH_WORDS) {
    if (lowerText.includes(word)) bullishScore++;
  }
  for (const word of BEARISH_WORDS) {
    if (lowerText.includes(word)) bearishScore++;
  }

  if (bullishScore > bearishScore + 1) return 'bullish';
  if (bearishScore > bullishScore + 1) return 'bearish';
  return 'neutral';
}

export const GET = instrumented(
  async function GET(request: NextRequest) {
    const logger = createRequestLogger(request);
    const startTime = Date.now();
    const searchParams = request.nextUrl.searchParams;
    const limitRaw = parseInt(searchParams.get('limit') || '10');
    const hoursRaw = parseInt(searchParams.get('hours') || '24');
    const limit = Math.min(Number.isNaN(limitRaw) ? 10 : Math.max(1, limitRaw), 20);
    const hours = Math.min(Number.isNaN(hoursRaw) ? 24 : Math.max(1, hoursRaw), 72);

    logger.info('Fetching trending topics', { limit, hours });

    try {
      // Read the whole window. The newest 100 articles span only a few hours, which
      // left the older half empty and every `change` null.
      const cutoffTime = new Date(Date.now() - hours * 60 * 60 * 1000);
      const data = await getLatestNews(100, undefined, {
        from: cutoffTime,
        perPage: MAX_ARTICLES,
      });
      const recentArticles = (data?.articles ?? []).filter(
        (a) => !isSyntheticArticle(a) && new Date(a.pubDate) > cutoffTime,
      );

      // Count topic mentions, split at the midpoint of the window so momentum
      // is measured rather than guessed.
      const midpoint = new Date(Date.now() - (hours / 2) * 60 * 60 * 1000);
      const topicCounts = new Map<
        string,
        { count: number; recent: number; earlier: number; headlines: string[]; texts: string[] }
      >();

      for (const article of recentArticles) {
        const searchText = `${article.title} ${article.description || ''}`;
        const isRecentHalf = new Date(article.pubDate) > midpoint;

        for (const { pattern, name } of TRACKED_TOPICS) {
          if (pattern.test(searchText)) {
            const existing =
              topicCounts.get(name) ||
              { count: 0, recent: 0, earlier: 0, headlines: [] as string[], texts: [] as string[] };
            existing.count++;
            if (isRecentHalf) existing.recent++;
            else existing.earlier++;
            if (existing.headlines.length < 3) {
              existing.headlines.push(article.title);
            }
            existing.texts.push(searchText);
            topicCounts.set(name, existing);
          }
        }
      }

      const baseline = baselines.get(hours);
      const changeOf = (topic: string, counts: { count: number; recent: number; earlier: number }) => {
        if (counts.earlier > 0) return percentChange(counts.earlier, counts.recent);
        const previous = baseline?.counts.get(topic) ?? 0;
        return previous > 0 ? percentChange(previous, counts.count) : 0;
      };

      // Convert to array and sort by count
      const trending: TrendingTopic[] = Array.from(topicCounts.entries())
        .map(([topic, data]) => ({
          topic,
          count: data.count,
          sentiment: analyzeSentiment(data.texts.join(' ')),
          recentHeadlines: data.headlines,
          change: changeOf(topic, data),
        }))
        .sort((a, b) => b.count - a.count)
        .slice(0, limit);

      if (recentArticles.length > 0 && (!baseline || Date.now() - baseline.at >= hours * 3_600_000)) {
        baselines.set(hours, {
          at: Date.now(),
          counts: new Map([...topicCounts].map(([topic, { count }]) => [topic, count])),
        });
      }

      logger.request(request.method, request.nextUrl.pathname, 200, Date.now() - startTime);

      const responseData = {
        trending,
        timeWindow: `${hours}h`,
        articlesAnalyzed: recentArticles.length,
        fetchedAt: new Date().toISOString(),
        _timing: { durationMs: Date.now() - startTime },
      };

      // Persist into stale cache for fallback on future errors
      const staleCacheKey = generateCacheKey('trending', { limit, hours });
      staleCache.set(staleCacheKey, responseData, 3600);

      return NextResponse.json(responseData, {
        headers: {
          'Cache-Control': 'public, s-maxage=600, stale-while-revalidate=1200',
          'Access-Control-Allow-Origin': '*',
        },
      });
    } catch (error) {
      logger.error('Failed to get trending topics', error);

      // Stale-on-error: serve last-known-good data
      const staleCacheKey = generateCacheKey('trending', { limit, hours });
      const stale = staleCache.get<Record<string, unknown>>(staleCacheKey);
      if (stale) {
        logger.info('Serving stale trending data after upstream failure');
        return NextResponse.json(
          { ...stale, _stale: true },
          {
            headers: {
              'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=120',
              'Access-Control-Allow-Origin': '*',
            },
          },
        );
      }

      return ApiError.internal('Failed to get trending topics', error);
    }
  },
  { name: 'trending' },
);
