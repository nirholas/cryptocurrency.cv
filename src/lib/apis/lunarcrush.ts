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
 * LunarCrush API Integration
 * 
 * Social intelligence for cryptocurrency markets.
 * Provides real social sentiment data from Twitter, Reddit, YouTube, etc.
 *
 * Without a key, or when LunarCrush refuses the request, everything here comes
 * from the community aggregator at the end of this file.
 *
 * @see https://lunarcrush.com/developers/api/endpoints
 * @module lib/apis/lunarcrush
 */

import { cache, withCache } from '@/lib/cache';
import { resilientFetchResponse } from '@/lib/resilient-fetch';

const LUNARCRUSH_API_KEY = process.env.LUNARCRUSH_API_KEY || '';
const BASE_URL = 'https://lunarcrush.com/api4/public';

// =============================================================================
// Types
// =============================================================================

export interface SocialMetrics {
  symbol: string;
  name: string;
  socialVolume: number;
  socialVolume24h: number;
  socialVolumeChange: number;
  socialDominance: number;
  sentimentScore: number; // 0-5 scale
  sentimentLabel: 'very_bearish' | 'bearish' | 'neutral' | 'bullish' | 'very_bullish';
  galaxyScore: number; // 0-100 LunarCrush proprietary score
  altRank: number;
  contributors: number;
  socialContributors24h: number;
  mentions: number;
  mentionsChange24h: number;
  bullishSentiment: number; // percentage
  bearishSentiment: number;
  newsArticles: number;
  newsPositive: number;
  newsNegative: number;
  redditPosts: number;
  redditComments: number;
  tweets: number;
  tweetSentiment: number;
  youtubeVideos: number;
  timestamp: string;
}

export interface InfluencerData {
  id: string;
  displayName: string;
  twitterHandle?: string;
  followers: number;
  engagementRate: number;
  influencerRank: number;
  postCount: number;
  avgLikes: number;
  avgRetweets: number;
  topMentions: string[];
  categories: string[];
  bullishPercent: number;
}

export interface TrendingTopic {
  topic: string;
  mentions: number;
  mentionsChange: number;
  sentiment: number;
  relatedCoins: string[];
  trendScore: number;
}

export type SocialPlatform = 'twitter' | 'reddit' | 'youtube' | 'news' | 'stocktwits';

export interface SocialFeed {
  posts: Array<{
    id: string;
    platform: SocialPlatform;
    author: string;
    authorFollowers: number;
    content: string;
    sentiment: number;
    engagement: number;
    timestamp: string;
    url: string;
  }>;
  totalPosts: number;
}

// =============================================================================
// API Functions
// =============================================================================

/**
 * Check if LunarCrush API is configured
 */
export function isLunarCrushConfigured(): boolean {
  return !!LUNARCRUSH_API_KEY;
}

/**
 * Make authenticated request to LunarCrush API
 */
async function lunarCrushFetch<T>(endpoint: string, params: Record<string, string> = {}): Promise<T | null> {
  if (!LUNARCRUSH_API_KEY) {
    console.warn('LunarCrush API key not configured');
    return null;
  }

  const url = new URL(`${BASE_URL}${endpoint}`);
  Object.entries(params).forEach(([key, value]) => url.searchParams.append(key, value));

  try {
    const response = await resilientFetchResponse(url.toString(), {
      service: 'lunarcrush', timeoutMs: 8000, retries: 1,
      headers: {
        'Authorization': `Bearer ${LUNARCRUSH_API_KEY}`,
      },
      next: { revalidate: 60 }, // Cache for 1 minute
    });

    if (!response.ok) {
      console.error(`LunarCrush API error: ${response.status}`);
      return null;
    }

    const data = await response.json();
    return data.data || data;
  } catch (error) {
    console.error('LunarCrush API request failed:', error);
    return null;
  }
}

/**
 * Get social metrics for a cryptocurrency, or null when no source mentions it
 */
export async function getSocialMetrics(symbol: string): Promise<CoinSentiment | null> {
  return (await getLunarCrushMetrics(symbol)) ?? (await getCommunityCoins()).find((c) => c.symbol === symbol.toUpperCase()) ?? null;
}

async function getLunarCrushMetrics(symbol: string): Promise<SocialMetrics | null> {
  const data = await lunarCrushFetch<{
    symbol: string;
    name: string;
    social_volume: number;
    social_volume_24h: number;
    social_volume_change_24h: number;
    social_dominance: number;
    average_sentiment: number;
    galaxy_score: number;
    alt_rank: number;
    social_contributors: number;
    social_contributors_24h: number;
    bullish_sentiment: number;
    bearish_sentiment: number;
    news: number;
    news_positive: number;
    news_negative: number;
    reddit_posts: number;
    reddit_comments: number;
    tweets: number;
    tweet_sentiment: number;
    youtube: number;
  }>(`/coins/${symbol.toLowerCase()}/meta`);

  if (!data) return null;

  const sentimentScore = data.average_sentiment || 3;
  let sentimentLabel: SocialMetrics['sentimentLabel'];
  if (sentimentScore >= 4.5) sentimentLabel = 'very_bullish';
  else if (sentimentScore >= 3.5) sentimentLabel = 'bullish';
  else if (sentimentScore >= 2.5) sentimentLabel = 'neutral';
  else if (sentimentScore >= 1.5) sentimentLabel = 'bearish';
  else sentimentLabel = 'very_bearish';

  return {
    symbol: data.symbol,
    name: data.name,
    socialVolume: data.social_volume || 0,
    socialVolume24h: data.social_volume_24h || 0,
    socialVolumeChange: data.social_volume_change_24h || 0,
    socialDominance: data.social_dominance || 0,
    sentimentScore,
    sentimentLabel,
    galaxyScore: data.galaxy_score || 0,
    altRank: data.alt_rank || 0,
    contributors: data.social_contributors || 0,
    socialContributors24h: data.social_contributors_24h || 0,
    mentions: data.social_volume || 0,
    mentionsChange24h: data.social_volume_change_24h || 0,
    bullishSentiment: data.bullish_sentiment || 50,
    bearishSentiment: data.bearish_sentiment || 50,
    newsArticles: data.news || 0,
    newsPositive: data.news_positive || 0,
    newsNegative: data.news_negative || 0,
    redditPosts: data.reddit_posts || 0,
    redditComments: data.reddit_comments || 0,
    tweets: data.tweets || 0,
    tweetSentiment: data.tweet_sentiment || 0,
    youtubeVideos: data.youtube || 0,
    timestamp: new Date().toISOString(),
  };
}

/**
 * Get social metrics for multiple coins
 */
export async function getBulkSocialMetrics(symbols: string[]): Promise<CoinSentiment[]> {
  const results = await Promise.all(
    symbols.slice(0, 20).map(symbol => getSocialMetrics(symbol))
  );
  return results.filter((r) => r !== null);
}

/**
 * Get top coins by social volume
 */
export async function getTopSocialCoins(limit: number = 50): Promise<CoinSentiment[]> {
  const coins = await getLunarCrushCoins(limit);
  if (coins.length > 0) return coins;
  return [...(await getCommunityCoins())].sort((a, b) => b.mentions - a.mentions).slice(0, limit);
}

async function getLunarCrushCoins(limit: number): Promise<SocialMetrics[]> {
  const data = await lunarCrushFetch<Array<{
    symbol: string;
    name: string;
    social_volume: number;
    average_sentiment: number;
    galaxy_score: number;
    alt_rank: number;
  }>>('/coins/list', { sort: 'social_volume', limit: limit.toString() });

  if (!data || !Array.isArray(data)) return [];

  return data.map(coin => ({
    symbol: coin.symbol,
    name: coin.name,
    socialVolume: coin.social_volume || 0,
    socialVolume24h: 0,
    socialVolumeChange: 0,
    socialDominance: 0,
    sentimentScore: coin.average_sentiment || 3,
    sentimentLabel: 'neutral' as const,
    galaxyScore: coin.galaxy_score || 0,
    altRank: coin.alt_rank || 0,
    contributors: 0,
    socialContributors24h: 0,
    mentions: coin.social_volume || 0,
    mentionsChange24h: 0,
    bullishSentiment: 50,
    bearishSentiment: 50,
    newsArticles: 0,
    newsPositive: 0,
    newsNegative: 0,
    redditPosts: 0,
    redditComments: 0,
    tweets: 0,
    tweetSentiment: 0,
    youtubeVideos: 0,
    timestamp: new Date().toISOString(),
  }));
}

/**
 * Get top crypto influencers. Without LunarCrush: the most followed people
 * among the StockTwits posts just read, not a ranking of the whole network.
 */
export async function getTopInfluencers(limit: number = 50): Promise<InfluencerData[]> {
  const influencers = await getLunarCrushInfluencers(limit);
  return influencers.length > 0 ? influencers : summarizeAuthors((await getCommunitySnapshot()).items).slice(0, limit);
}

async function getLunarCrushInfluencers(limit: number): Promise<InfluencerData[]> {
  const data = await lunarCrushFetch<Array<{
    id: string;
    display_name: string;
    twitter_screen_name?: string;
    followers: number;
    engagement_rate: number;
    influencer_rank: number;
    post_count: number;
    avg_likes: number;
    avg_retweets: number;
    top_mentions: string[];
    categories: string[];
    bullish_percent: number;
  }>>('/influencers', { limit: limit.toString() });

  if (!data || !Array.isArray(data)) return [];

  return data.map(inf => ({
    id: inf.id,
    displayName: inf.display_name,
    twitterHandle: inf.twitter_screen_name,
    followers: inf.followers || 0,
    engagementRate: inf.engagement_rate || 0,
    influencerRank: inf.influencer_rank || 0,
    postCount: inf.post_count || 0,
    avgLikes: inf.avg_likes || 0,
    avgRetweets: inf.avg_retweets || 0,
    topMentions: inf.top_mentions || [],
    categories: inf.categories || [],
    bullishPercent: inf.bullish_percent || 50,
  }));
}

/**
 * Get trending topics in crypto
 */
export async function getTrendingTopics(): Promise<SentimentTopic[]> {
  const topics = await getLunarCrushTopics();
  return topics.length > 0 ? topics : (await getCommunitySnapshot()).sentiment.trendingTopics;
}

async function getLunarCrushTopics(): Promise<TrendingTopic[]> {
  const data = await lunarCrushFetch<Array<{
    topic: string;
    mentions: number;
    mentions_change: number;
    sentiment: number;
    related_coins: string[];
    trend_score: number;
  }>>('/topics/trending');

  if (!data || !Array.isArray(data)) return [];

  return data.map(topic => ({
    topic: topic.topic,
    mentions: topic.mentions || 0,
    mentionsChange: topic.mentions_change || 0,
    sentiment: topic.sentiment || 0,
    relatedCoins: topic.related_coins || [],
    trendScore: topic.trend_score || 0,
  }));
}

/**
 * Get social feed for a coin
 */
export async function getSocialFeed(symbol: string, limit: number = 50): Promise<SocialFeed> {
  const data = await lunarCrushFetch<{
    posts: Array<{
      id: string;
      type: string;
      creator_name: string;
      creator_followers: number;
      body: string;
      sentiment: number;
      interactions: number;
      time: number;
      url: string;
    }>;
    total: number;
  }>(`/coins/${symbol.toLowerCase()}/feeds`, { limit: limit.toString() });

  if (!data) {
    const about = (await getCommunitySnapshot()).items.filter((item) => item.coins.includes(symbol.toUpperCase()));
    return {
      posts: about.map(toFeedPost).sort((a, b) => b.timestamp.localeCompare(a.timestamp)).slice(0, limit),
      totalPosts: about.length,
    };
  }

  const platformMap: Record<string, SocialPlatform> = {
    twitter: 'twitter',
    tweet: 'twitter',
    reddit: 'reddit',
    reddit_post: 'reddit',
    youtube: 'youtube',
    news: 'news',
    article: 'news',
  };

  return {
    posts: (data.posts || []).map(post => ({
      id: post.id,
      platform: platformMap[post.type?.toLowerCase()] || 'news',
      author: post.creator_name || 'Unknown',
      authorFollowers: post.creator_followers || 0,
      content: post.body || '',
      sentiment: post.sentiment || 0,
      engagement: post.interactions || 0,
      timestamp: new Date(post.time * 1000).toISOString(),
      url: post.url || '',
    })),
    totalPosts: data.total || 0,
  };
}

/**
 * Market sentiment from LunarCrush, or from the community aggregator when
 * LunarCrush is not configured or returns nothing. Throws when neither has data.
 */
export async function getMarketSentiment(): Promise<MarketSentiment> {
  const [topCoins, trending] = LUNARCRUSH_API_KEY
    ? await Promise.all([getLunarCrushCoins(100), getLunarCrushTopics()])
    : [[], []];

  const totalVolume = topCoins.reduce((sum, c) => sum + c.socialVolume, 0);
  if (totalVolume === 0) return (await getCommunitySnapshot()).sentiment;

  // Calculate weighted average sentiment
  const weightedSentiment = topCoins.reduce(
    (sum, c) => sum + (c.sentimentScore * c.socialVolume / totalVolume),
    0
  );

  const ranked = topCoins
    .map(coin => ({ ...coin, sentimentLabel: labelFor(coin.sentimentScore) }))
    .sort((a, b) => b.sentimentScore - a.sentimentScore);

  // Calculate social dominance
  const socialDominance: Record<string, number> = {};
  topCoins.slice(0, 20).forEach(coin => {
    socialDominance[coin.symbol] = (coin.socialVolume / totalVolume) * 100;
  });

  return {
    overallSentiment: weightedSentiment,
    sentimentLabel: labelFor(weightedSentiment),
    ...splitCoins(ranked, 10),
    socialDominance,
    trendingTopics: trending.slice(0, 20),
    source: 'lunarcrush',
    updatedAt: new Date().toISOString(),
  };
}

// =============================================================================
// Community aggregator (no LunarCrush key needed)
// =============================================================================
//
// Scores public posts and headlines with a small crypto lexicon. Reddit refuses
// most datacenter addresses, so StockTwits supplies the social half when it
// does; its users tag their own posts Bullish or Bearish.

export type SentimentLabel = 'bullish' | 'neutral' | 'bearish';

/** The per-coin fields both data sources can fill. */
export type CoinSentiment = Pick<SocialMetrics, 'symbol' | 'name' | 'mentions' | 'sentimentScore' | 'sentimentLabel'> &
  Partial<SocialMetrics> & { stocktwitsPosts?: number };

export type SentimentTopic = Pick<TrendingTopic, 'topic' | 'mentions' | 'sentiment' | 'relatedCoins'> &
  Partial<TrendingTopic>;

export interface MarketSentiment {
  /** 1 (very bearish) to 5 (very bullish); 3 is neutral */
  overallSentiment: number;
  sentimentLabel: SentimentLabel;
  topBullish: CoinSentiment[];
  topBearish: CoinSentiment[];
  /** Share of coin mentions, in percent */
  socialDominance: Record<string, number>;
  trendingTopics: SentimentTopic[];
  source: 'lunarcrush' | 'community_aggregator';
  /** Aggregator only: items read per input; 0 means the input did not answer */
  inputs?: { reddit: number; stocktwits: number; news: number; fearGreedIndex: number | null };
  updatedAt: string;
}

export interface CoinSentimentReport extends MarketSentiment {
  coin: CoinSentiment;
  /** The whole market, for comparison; the fields above are about the coin */
  market: { overallSentiment: number; sentimentLabel: SentimentLabel };
}

interface TrackedCoin {
  symbol: string;
  name: string;
  /** Names matched in any letter case, and accepted by `?coin=` */
  aliases: string[];
  /** The ticker is an English word or abbreviation: only `$OP` counts, not `OP` */
  cashtagOnly?: boolean;
}

const TRACKED_COINS: TrackedCoin[] = [
  { symbol: 'BTC', name: 'Bitcoin', aliases: ['bitcoin'] },
  { symbol: 'ETH', name: 'Ethereum', aliases: ['ethereum'] },
  { symbol: 'SOL', name: 'Solana', aliases: ['solana'] },
  { symbol: 'XRP', name: 'XRP', aliases: ['ripple'] },
  { symbol: 'DOGE', name: 'Dogecoin', aliases: ['dogecoin'] },
  { symbol: 'BNB', name: 'BNB', aliases: ['binance coin', 'bnb chain', 'binancecoin'] },
  { symbol: 'ADA', name: 'Cardano', aliases: ['cardano'] },
  { symbol: 'AVAX', name: 'Avalanche', aliases: ['avalanche'] },
  { symbol: 'LINK', name: 'Chainlink', aliases: ['chainlink'], cashtagOnly: true },
  { symbol: 'SUI', name: 'Sui', aliases: ['sui network'] },
  { symbol: 'ARB', name: 'Arbitrum', aliases: ['arbitrum'] },
  { symbol: 'OP', name: 'Optimism', aliases: ['op mainnet', 'optimism network'], cashtagOnly: true },
  { symbol: 'HYPE', name: 'Hyperliquid', aliases: ['hyperliquid'], cashtagOnly: true },
  { symbol: 'TRX', name: 'TRON', aliases: ['tron'] },
  { symbol: 'TON', name: 'Toncoin', aliases: ['toncoin'], cashtagOnly: true },
  { symbol: 'DOT', name: 'Polkadot', aliases: ['polkadot'], cashtagOnly: true },
  { symbol: 'LTC', name: 'Litecoin', aliases: ['litecoin'] },
  { symbol: 'SHIB', name: 'Shiba Inu', aliases: ['shiba inu', 'shiba-inu'] },
  { symbol: 'XLM', name: 'Stellar', aliases: ['stellar lumens'] },
  { symbol: 'XMR', name: 'Monero', aliases: ['monero'] },
  { symbol: 'ZEC', name: 'Zcash', aliases: ['zcash'] },
  { symbol: 'NEAR', name: 'NEAR Protocol', aliases: ['near protocol'], cashtagOnly: true },
  { symbol: 'AAVE', name: 'Aave', aliases: ['aave'] },
  { symbol: 'UNI', name: 'Uniswap', aliases: ['uniswap'], cashtagOnly: true },
  { symbol: 'PEPE', name: 'Pepe', aliases: ['pepecoin'] },
];

const COIN_MATCHERS = TRACKED_COINS.map(({ symbol, aliases, cashtagOnly }) => ({
  symbol,
  // Tickers are case-sensitive: "sol" and "ada" are ordinary words elsewhere.
  ticker: new RegExp(cashtagOnly ? `\\$${symbol}\\b` : `(?:\\$|\\b)${symbol}\\b`),
  names: new RegExp(`\\b(?:${aliases.join('|')})\\b`, 'i'),
}));

const BULLISH_TERMS =
  /\b(?:bull(?:ish|s|run)?|surg(?:e|es|ed|ing)|soar(?:s|ed|ing)?|rall(?:y|ies|ied|ying)|breakouts?|inflows?|adoption|adopts?|ath|all[\s-]time highs?|record highs?|approv(?:al|als|es|ed)|gain(?:s|ed)?|jump(?:s|ed)?|climb(?:s|ed)?|rebound(?:s|ed)?|recover(?:s|ed|y)|accumulat(?:e|es|ed|ing|ion)|upgrade[sd]?|partnership|outperform(?:s|ed)?|moon(?:ing)?|buy the dip|undervalued)\b/gi;

const BEARISH_TERMS =
  /\b(?:bear(?:ish|s)?|crash(?:es|ed|ing)?|dump(?:s|ed|ing)?|hack(?:s|ed|ers?)?|exploit(?:s|ed)?|outflows?|lawsuits?|sues?|sued|liquidat(?:ed|ions?)|plung(?:e|es|ed|ing)|plummet(?:s|ed|ing)?|tumbl(?:e|es|ed|ing)|slump(?:s|ed)?|sell[\s-]?offs?|drop(?:s|ped)?|fall(?:s|ing)?|fell|declin(?:e|es|ed|ing)|slid(?:e|es)|los(?:s|ses)|scams?|rug ?pull(?:s|ed)?|fraud|ban(?:s|ned)?|delist(?:s|ed|ing)?|bankruptcy|depeg(?:s|ged)?|capitulation|stolen|overvalued)\b/gi;

/** A negation up to two words before a term reverses it: "not bullish", "no signs of recovery". */
const NEGATED = /\b(?:not|no|never|without|isn't|won't|fails? to|failed to)(?:\s+\w+){0,2}\s+$/i;

const TOPICS: Array<[topic: string, pattern: RegExp]> = [
  ['ETFs', /\b(?:etfs?|etps?)\b/i],
  ['Regulation', /\b(?:regulat\w+|sec|cftc|mica|legislation|senate|congress|clarity act|genius act)\b/i],
  ['Stablecoins', /\b(?:stablecoins?|usdt|usdc|tether)\b/i],
  ['DeFi', /\b(?:defi|decentrali[sz]ed finance|dex(?:es)?|tvl|lending protocols?)\b/i],
  ['Hacks & exploits', /\b(?:hack(?:s|ed|ers?|ing)?|exploit(?:s|ed)?|stolen|phishing|rug ?pulls?)\b/i],
  ['Liquidations', /\bliquidat(?:ed|ions?)\b/i],
  ['Macro & rates', /\b(?:fed|fomc|inflation|cpi|interest rates?|rate (?:cuts?|hikes?)|tariffs?|treasury yields?)\b/i],
  ['Treasury companies', /\b(?:(?:bitcoin|btc|crypto|ether(?:eum)?|eth|solana) treasur(?:y|ies)|saylor|microstrategy|bitmine)\b/i],
  ['Tokenization', /\b(?:tokeni[sz](?:ed|ation|ing)|rwas?|real[\s-]world assets?)\b/i],
  ['Memecoins', /\b(?:meme ?coins?|pump\.fun)\b/i],
  ['NFTs', /\b(?:nfts?|opensea|ordinals)\b/i],
  ['Mining', /\b(?:min(?:ing|ers?)|hash ?rate)\b/i],
  ['Staking', /\b(?:staking|restaking|staked|validators?)\b/i],
  ['Layer 2', /\b(?:layer[\s-]?2s?|l2s?|rollups?)\b/i],
  ['AI', /\b(?:ai|artificial intelligence)\b/i],
  ['Airdrops', /\bairdrops?\b/i],
  ['Prediction markets', /\b(?:prediction markets?|polymarket|kalshi)\b/i],
  ['Quantum risk', /\b(?:post-)?quantum\b/i],
  ['Whales', /\bwhales?\b/i],
  ['Exchange listings', /\b(?:(?:de)?listings?|delist(?:s|ed))\b/i],
  ['Price action', /\b(?:all[\s-]time highs?|ath|support level|resistance|breakouts?|price (?:prediction|analysis|target))\b/i],
];

const AGGREGATE_TTL_SECONDS = 300;
const USER_AGENT = 'web:cryptocurrency.cv:1.0 (free crypto news aggregator)';
const SUBREDDITS = ['CryptoCurrency', 'Bitcoin', 'ethereum', 'solana'];
/** One request each per refresh; StockTwits allows 200 an hour per address. */
const STOCKTWITS_SYMBOLS = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE'];
const NEWS_TIMEOUT_MS = 8000;
const TOP_COINS = 5;
const TOP_TOPICS = 8;

type Origin = 'reddit' | 'stocktwits' | 'news';

interface SocialItem {
  origin: Origin;
  text: string;
  /** -1 (bearish) to 1 (bullish) */
  polarity: number;
  coins: string[];
  post: { id: string; author: string; followers: number; engagement: number; reshares: number; timestamp: string; url: string };
  /** False for posts that say how a coin is discussed but not how often (see fetchStockTwits) */
  countsAsVolume: boolean;
}

interface CommunitySnapshot {
  sentiment: MarketSentiment;
  /** Every coin with at least one mention, best score first */
  coins: CoinSentiment[];
  items: SocialItem[];
}

function countTerms(text: string, terms: RegExp): { plain: number; negated: number } {
  let plain = 0;
  let negated = 0;
  for (const match of text.matchAll(terms)) {
    if (NEGATED.test(text.slice(Math.max(0, match.index - 40), match.index))) negated++;
    else plain++;
  }
  return { plain, negated };
}

/** -1 (bearish) to 1 (bullish); 0 when the text has no scored terms or they balance. */
export function scoreText(text: string): number {
  const up = countTerms(text, BULLISH_TERMS);
  const down = countTerms(text, BEARISH_TERMS);
  const bullish = up.plain + down.negated;
  const bearish = down.plain + up.negated;
  return bullish + bearish === 0 ? 0 : (bullish - bearish) / (bullish + bearish);
}

/** Tickers of the tracked coins a text mentions. */
export function extractCoins(text: string): string[] {
  return COIN_MATCHERS.filter(({ ticker, names }) => ticker.test(text) || names.test(text)).map((m) => m.symbol);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function round(value: number, digits = 2): number {
  return Number(value.toFixed(digits));
}

function toIso(ms: number): string {
  return new Date(Number.isFinite(ms) ? ms : 0).toISOString();
}

function labelFor(score: number): SentimentLabel {
  if (score >= 3.5) return 'bullish';
  if (score <= 2.5) return 'bearish';
  return 'neutral';
}

async function communityFetch<T>(service: string, url: string, timeoutMs = 3000): Promise<T> {
  const response = await resilientFetchResponse(url, {
    service,
    timeoutMs,
    retries: 0,
    headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
    next: { revalidate: AGGREGATE_TTL_SECONDS },
  });
  if (!response.ok) throw new Error(`${service}: HTTP ${response.status}`);
  return (await response.json()) as T;
}

interface RedditPost {
  id?: string;
  title?: string;
  selftext?: string;
  stickied?: boolean;
  author?: string;
  ups?: number;
  num_comments?: number;
  created_utc?: number;
  permalink?: string;
}

async function fetchReddit(): Promise<SocialItem[]> {
  const listings = await Promise.allSettled(
    SUBREDDITS.map((sub) =>
      communityFetch<{
        data?: { children?: Array<{ data?: RedditPost }> };
      }>('reddit-public', `https://www.reddit.com/r/${sub}/hot.json?limit=25`),
    ),
  );
  return listings.flatMap((listing) =>
    listing.status !== 'fulfilled'
      ? []
      : (listing.value.data?.children ?? []).flatMap(({ data: post }) => {
          if (!post?.title || post.stickied) return [];
          const text = `${post.title} ${(post.selftext ?? '').slice(0, 280)}`;
          return [
            {
              origin: 'reddit' as const,
              text,
              polarity: scoreText(text),
              coins: extractCoins(text),
              countsAsVolume: true,
              post: {
                id: `reddit:${post.id ?? post.permalink ?? post.title}`,
                author: post.author ?? '',
                followers: 0,
                engagement: (post.ups ?? 0) + (post.num_comments ?? 0),
                reshares: 0,
                timestamp: toIso((post.created_utc ?? 0) * 1000),
                url: post.permalink ? `https://www.reddit.com${post.permalink}` : '',
              },
            },
          ];
        }),
  );
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'" };

/** StockTwits escapes post text for HTML; this is a JSON API. */
function decodeEntities(text: string): string {
  return text.replace(/&(amp|lt|gt|quot|apos|#39);/g, (_, name: string) => ENTITIES[name]);
}

interface StockTwitsMessage {
  id?: number;
  body?: string;
  created_at?: string;
  entities?: { sentiment?: { basic?: string } | null };
  symbols?: Array<{ symbol?: string }>;
  user?: { username?: string; followers?: number };
  likes?: { total?: number };
  reshares?: { reshared_count?: number };
}

/**
 * Every stream returns its latest 30 posts however busy it is, so counting them
 * all would give each coin the same volume. Only posts from the stretch of time
 * that every stream covers count towards mention volume; all count for polarity.
 */
async function fetchStockTwits(): Promise<SocialItem[]> {
  const streams = await Promise.allSettled(
    STOCKTWITS_SYMBOLS.map((symbol) =>
      communityFetch<{ messages?: StockTwitsMessage[] }>(
        'stocktwits',
        `https://api.stocktwits.com/api/2/streams/symbol/${symbol}.X.json`,
      ),
    ),
  );
  const pages = streams.flatMap((s) => (s.status === 'fulfilled' && s.value.messages?.length ? [s.value.messages] : []));
  const timeOf = (message: StockTwitsMessage) => Date.parse(message.created_at ?? '') || 0;
  const sharedSince = Math.max(0, ...pages.map((page) => Math.min(...page.map(timeOf))));

  // A post tagged with several coins shows up in several streams.
  const unique = new Map<number | string, StockTwitsMessage>();
  for (const message of pages.flat()) unique.set(message.id ?? `${message.created_at}${message.body}`, message);

  return [...unique.values()]
    .filter((message) => message.body)
    .map((message) => {
      const text = decodeEntities(message.body ?? '');
      const tag = message.entities?.sentiment?.basic;
      const tagged = (message.symbols ?? []).flatMap(({ symbol }) =>
        symbol?.endsWith('.X') ? [symbol.slice(0, -2)] : [],
      );
      return {
        origin: 'stocktwits' as const,
        // Cashtags carry the exchange suffix, which would hide them from the matchers.
        text: text.replace(/(\$[A-Z0-9]+)\.X\b/g, '$1'),
        polarity: tag === 'Bullish' ? 1 : tag === 'Bearish' ? -1 : scoreText(text),
        coins: tagged.filter((symbol) => TRACKED_COINS.some((coin) => coin.symbol === symbol)),
        countsAsVolume: timeOf(message) >= sharedSince,
        post: {
          id: `stocktwits:${message.id}`,
          author: message.user?.username ?? '',
          followers: message.user?.followers ?? 0,
          engagement: message.likes?.total ?? 0,
          reshares: message.reshares?.reshared_count ?? 0,
          timestamp: toIso(timeOf(message)),
          url: message.user?.username ? `https://stocktwits.com/${message.user.username}/message/${message.id}` : '',
        },
      };
    });
}

async function fetchHeadlines(): Promise<SocialItem[]> {
  // Imported on demand: the feed catalog is large and most routes using this module never need it.
  const { getLatestNews } = await import('@/lib/crypto-news');
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('news: timed out')), NEWS_TIMEOUT_MS);
  });
  try {
    const news = await Promise.race([getLatestNews(50, undefined, { homepageOnly: true, perPage: 60 }), timeout]);
    return news.articles.map((article) => {
      const text = `${article.title} ${(article.description ?? '').slice(0, 280)}`;
      return {
        origin: 'news',
        text,
        polarity: scoreText(text),
        coins: extractCoins(text),
        countsAsVolume: true,
        post: {
          id: `news:${article.link}`,
          author: article.source,
          followers: 0,
          engagement: 0,
          reshares: 0,
          timestamp: toIso(Date.parse(article.pubDate)),
          url: article.link,
        },
      };
    });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchFearGreed(): Promise<number | null> {
  const body = await communityFetch<{ data?: Array<{ value?: string }> }>(
    'alternative-me',
    'https://api.alternative.me/fng/?limit=1',
  );
  const value = Number.parseInt(body.data?.[0]?.value ?? '', 10);
  return Number.isFinite(value) ? clamp(value, 0, 100) : null;
}

/** Average polarity on the 1-5 scale, pulled towards 3 when there is little to go on. */
function sentimentScore(polarities: number[]): number {
  const PRIOR_WEIGHT = 4;
  const sum = polarities.reduce((total, p) => total + p, 0);
  return 3 + (2 * sum) / (polarities.length + PRIOR_WEIGHT);
}

function summarizeCoins(items: SocialItem[]): CoinSentiment[] {
  return TRACKED_COINS.flatMap(({ symbol, name }) => {
    const about = items.filter((item) => item.coins.includes(symbol));
    if (about.length === 0) return [];
    const score = sentimentScore(about.map((item) => item.polarity));
    const bullish = about.filter((item) => item.polarity > 0).length;
    const bearish = about.filter((item) => item.polarity < 0).length;
    const news = about.filter((item) => item.origin === 'news');
    return [
      {
        symbol,
        name,
        mentions: about.length,
        sentimentScore: round(score),
        sentimentLabel: labelFor(score),
        bullishSentiment: round((bullish / about.length) * 100, 1),
        bearishSentiment: round((bearish / about.length) * 100, 1),
        newsArticles: news.length,
        newsPositive: news.filter((item) => item.polarity > 0).length,
        newsNegative: news.filter((item) => item.polarity < 0).length,
        redditPosts: about.filter((item) => item.origin === 'reddit').length,
        stocktwitsPosts: about.filter((item) => item.origin === 'stocktwits').length,
      },
    ];
  }).sort((a, b) => b.sentimentScore - a.sentimentScore || b.mentions - a.mentions);
}

function summarizeDominance(items: SocialItem[]): Record<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) {
    if (!item.countsAsVolume) continue;
    for (const symbol of item.coins) counts.set(symbol, (counts.get(symbol) ?? 0) + 1);
  }
  const total = [...counts.values()].reduce((sum, n) => sum + n, 0);
  return Object.fromEntries(
    [...counts].sort((a, b) => b[1] - a[1]).map(([symbol, n]) => [symbol, round((n / total) * 100)]),
  );
}

function summarizeTopics(items: SocialItem[]): SentimentTopic[] {
  const groups = new Map<string, SocialItem[]>();
  const add = (topic: string, item: SocialItem) => {
    const group = groups.get(topic);
    if (group) group.push(item);
    else groups.set(topic, [item]);
  };
  for (const item of items) {
    for (const [topic, pattern] of TOPICS) if (pattern.test(item.text)) add(topic, item);
    const hashtags = item.text.match(/#[a-z][a-z0-9_]{2,}/gi) ?? [];
    for (const tag of new Set(hashtags.map((t) => t.toLowerCase()))) add(tag, item);
  }

  const topics = [...groups].map(([topic, about]) => {
    const coins = new Map<string, number>();
    for (const symbol of about.flatMap((item) => item.coins)) coins.set(symbol, (coins.get(symbol) ?? 0) + 1);
    return {
      topic,
      mentions: about.length,
      sentiment: round(sentimentScore(about.map((item) => item.polarity))),
      relatedCoins: [...coins].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([symbol]) => symbol),
    };
  });
  return topics.sort((a, b) => b.mentions - a.mentions).slice(0, TOP_TOPICS);
}

/**
 * Best and worst coins by score. A coin is never in both lists, and each keeps
 * its own label: in a falling market the "top bullish" ones may be neutral.
 */
function splitCoins(ranked: CoinSentiment[], size: number): Pick<MarketSentiment, 'topBullish' | 'topBearish'> {
  const positive = ranked.filter((coin) => coin.sentimentScore > 3);
  const topBullish = (positive.length > 0 ? positive : ranked.slice(0, Math.ceil(ranked.length / 2))).slice(0, size);
  const topBearish = ranked
    .filter((coin) => !topBullish.includes(coin))
    .slice(-size)
    .reverse();
  return { topBullish, topBearish };
}

async function buildCommunitySnapshot(): Promise<CommunitySnapshot> {
  const orElse = <T>(promise: Promise<T>, fallback: T): Promise<T> =>
    promise.catch((error) => {
      console.warn('Social sentiment input unavailable:', error instanceof Error ? error.message : error);
      return fallback;
    });

  const [reddit, stocktwits, news, fearGreedIndex] = await Promise.all([
    orElse(fetchReddit(), []),
    orElse(fetchStockTwits(), []),
    orElse(fetchHeadlines(), []),
    orElse(fetchFearGreed(), null),
  ]);

  const items: SocialItem[] = [...reddit, ...stocktwits, ...news];
  if (items.length === 0) throw new Error('No social sentiment input available');

  // Only items that take a side: neutral headlines would pull every market to 3.
  const crowd = sentimentScore(items.map((item) => item.polarity).filter((p) => p !== 0));
  const overall = fearGreedIndex === null ? crowd : 0.6 * crowd + 0.4 * (1 + (fearGreedIndex / 100) * 4);
  const coins = summarizeCoins(items);

  return {
    items,
    coins,
    sentiment: {
      overallSentiment: round(overall),
      sentimentLabel: labelFor(overall),
      ...splitCoins(coins, TOP_COINS),
      socialDominance: summarizeDominance(items),
      trendingTopics: summarizeTopics(items),
      source: 'community_aggregator',
      inputs: { reddit: reddit.length, stocktwits: stocktwits.length, news: news.length, fearGreedIndex },
      updatedAt: new Date().toISOString(),
    },
  };
}

function toFeedPost({ origin, text, polarity, post }: SocialItem): SocialFeed['posts'][number] {
  return {
    id: post.id,
    platform: origin,
    author: post.author,
    authorFollowers: post.followers,
    content: text.trim(),
    sentiment: round(3 + 2 * polarity),
    engagement: post.engagement + post.reshares,
    timestamp: post.timestamp,
    url: post.url,
  };
}

/** StockTwits authors in the sample, most followed first. */
function summarizeAuthors(items: SocialItem[]): InfluencerData[] {
  const byAuthor = new Map<string, SocialItem[]>();
  for (const item of items) {
    if (item.origin !== 'stocktwits' || !item.post.author) continue;
    byAuthor.set(item.post.author, [...(byAuthor.get(item.post.author) ?? []), item]);
  }
  return [...byAuthor]
    .map(([author, posts]) => {
      const followers = Math.max(...posts.map((item) => item.post.followers));
      const average = (pick: (item: SocialItem) => number) => round(posts.reduce((sum, i) => sum + pick(i), 0) / posts.length);
      const avgLikes = average((item) => item.post.engagement);
      const avgRetweets = average((item) => item.post.reshares);
      const opinions = posts.filter((item) => item.polarity !== 0);
      return {
        id: `stocktwits:${author}`,
        displayName: author,
        followers,
        engagementRate: followers > 0 ? round(((avgLikes + avgRetweets) / followers) * 100) : 0,
        influencerRank: 0,
        postCount: posts.length,
        avgLikes,
        avgRetweets,
        topMentions: [...new Set(posts.flatMap((item) => item.coins))].slice(0, 5),
        categories: ['stocktwits'],
        bullishPercent:
          opinions.length > 0 ? round((opinions.filter((item) => item.polarity > 0).length / opinions.length) * 100, 1) : 50,
      };
    })
    .sort((a, b) => b.followers - a.followers)
    .map((author, index) => ({ ...author, influencerRank: index + 1 }));
}

async function getCommunityCoins(): Promise<CoinSentiment[]> {
  return (await getCommunitySnapshot()).coins;
}

/** Cached for five minutes. If every input fails, the last snapshot is served for up to an hour. */
function getCommunitySnapshot(): Promise<CommunitySnapshot> {
  return withCache(cache, 'social:community-snapshot', AGGREGATE_TTL_SECONDS, buildCommunitySnapshot);
}

/** Tracked coin for a ticker, name or CoinGecko-style id, in any letter case. */
function findTrackedCoin(query: string): TrackedCoin | undefined {
  const q = query.trim().replace(/^\$/, '').toLowerCase();
  return TRACKED_COINS.find(
    ({ symbol, name, aliases }) => symbol.toLowerCase() === q || name.toLowerCase() === q || aliases.includes(q),
  );
}

export const SENTIMENT_COINS: readonly string[] = TRACKED_COINS.map((coin) => coin.symbol);

/**
 * Sentiment for one coin, in the same shape as the market report.
 * Returns null for a coin neither data source knows.
 */
export async function getCoinSentiment(query: string): Promise<CoinSentimentReport | null> {
  const tracked = findTrackedCoin(query);
  const symbol = tracked?.symbol ?? query.trim().replace(/^\$/, '').toUpperCase();

  const metrics = LUNARCRUSH_API_KEY ? await getLunarCrushMetrics(symbol) : null;
  if (!metrics && !tracked) return null;
  const market = await getMarketSentiment();

  if (metrics) {
    return {
      ...coinReport(metrics, market),
      socialDominance: { [symbol]: metrics.socialDominance },
      trendingTopics: market.trendingTopics.filter((topic) => topic.relatedCoins.includes(symbol)),
      source: 'lunarcrush',
    };
  }

  const snapshot = await getCommunitySnapshot();
  const coin = snapshot.coins.find((c) => c.symbol === symbol) ?? {
    symbol,
    name: tracked?.name ?? symbol,
    mentions: 0,
    sentimentScore: 3,
    sentimentLabel: 'neutral' as const,
  };
  return {
    ...coinReport(coin, snapshot.sentiment),
    socialDominance: { [symbol]: snapshot.sentiment.socialDominance[symbol] ?? 0 },
    trendingTopics: summarizeTopics(snapshot.items.filter((item) => item.coins.includes(symbol))),
  };
}

function coinReport(coin: CoinSentiment, market: MarketSentiment): CoinSentimentReport {
  return {
    ...market,
    overallSentiment: coin.sentimentScore,
    sentimentLabel: labelFor(coin.sentimentScore),
    topBullish: coin.sentimentScore > 3 ? [coin] : [],
    topBearish: coin.sentimentScore < 3 ? [coin] : [],
    coin,
    market: { overallSentiment: market.overallSentiment, sentimentLabel: market.sentimentLabel },
  };
}
