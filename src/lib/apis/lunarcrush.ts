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
 * Without a LunarCrush key, or when LunarCrush refuses the request, market
 * sentiment comes from a keyless aggregator over community posts, news
 * headlines and the Fear & Greed Index.
 * 
 * @see https://lunarcrush.com/developers/api/endpoints
 * @module lib/apis/lunarcrush
 */

import { getLatestNews } from '@/lib/crypto-news';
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

export interface SocialFeed {
  posts: Array<{
    id: string;
    platform: 'twitter' | 'reddit' | 'youtube' | 'news';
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
 * Get social metrics for a cryptocurrency
 */
export async function getSocialMetrics(symbol: string): Promise<SocialMetrics | null> {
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
export async function getBulkSocialMetrics(symbols: string[]): Promise<SocialMetrics[]> {
  const results = await Promise.all(
    symbols.slice(0, 20).map(symbol => getSocialMetrics(symbol))
  );
  return results.filter((r): r is SocialMetrics => r !== null);
}

/**
 * Get top coins by social volume
 */
export async function getTopSocialCoins(limit: number = 50): Promise<SocialMetrics[]> {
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
 * Get top crypto influencers
 */
export async function getTopInfluencers(limit: number = 50): Promise<InfluencerData[]> {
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
export async function getTrendingTopics(): Promise<TrendingTopic[]> {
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
    return { posts: [], totalPosts: 0 };
  }

  const platformMap: Record<string, 'twitter' | 'reddit' | 'youtube' | 'news'> = {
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

// =============================================================================
// Market sentiment
// =============================================================================

export type MarketSentimentLabel = 'bullish' | 'neutral' | 'bearish';

/** A coin's sentiment. Fields a source does not measure are left out, not zeroed. */
export type CoinSentiment = Pick<
  SocialMetrics,
  'symbol' | 'name' | 'mentions' | 'sentimentScore' | 'sentimentLabel'
> &
  Partial<SocialMetrics>;

export type SentimentTopic = Pick<TrendingTopic, 'topic' | 'mentions' | 'sentiment' | 'relatedCoins'> &
  Partial<TrendingTopic>;

export interface MarketSentiment {
  /** 1 (bearish) to 5 (bullish) */
  overallSentiment: number;
  sentimentLabel: MarketSentimentLabel;
  topBullish: CoinSentiment[];
  topBearish: CoinSentiment[];
  /** Percentage share of mentions by symbol */
  socialDominance: Record<string, number>;
  trendingTopics: SentimentTopic[];
  source: 'lunarcrush' | 'community_aggregator';
  /** Fear & Greed Index, 0-100 (aggregator only) */
  fearGreedIndex?: number | null;
  /** Posts and headlines analysed, per input (aggregator only) */
  sampleSize?: Record<string, number>;
  timestamp: string;
}

interface SentimentSnapshot extends MarketSentiment {
  /** Every coin seen, for the per-coin lookup */
  coins: CoinSentiment[];
}

interface TrackedCoin {
  symbol: string;
  name: string;
  /** Case-insensitive names that identify the coin */
  names: string[];
  /** The ticker is also an English word or slang: only count it as $TICKER */
  cashtagOnly?: boolean;
}

const TRACKED_COINS: TrackedCoin[] = [
  { symbol: 'BTC', name: 'Bitcoin', names: ['bitcoin'] },
  { symbol: 'ETH', name: 'Ethereum', names: ['ethereum', 'ether'] },
  { symbol: 'SOL', name: 'Solana', names: ['solana'] },
  { symbol: 'XRP', name: 'XRP', names: ['ripple'] },
  { symbol: 'DOGE', name: 'Dogecoin', names: ['dogecoin'] },
  { symbol: 'BNB', name: 'BNB', names: ['bnb chain', 'binance coin'] },
  { symbol: 'ADA', name: 'Cardano', names: ['cardano'] },
  { symbol: 'AVAX', name: 'Avalanche', names: ['avalanche'] },
  { symbol: 'LINK', name: 'Chainlink', names: ['chainlink'], cashtagOnly: true },
  { symbol: 'SUI', name: 'Sui', names: ['sui network'] },
  { symbol: 'ARB', name: 'Arbitrum', names: ['arbitrum'] },
  { symbol: 'OP', name: 'Optimism', names: ['op mainnet'], cashtagOnly: true },
  { symbol: 'HYPE', name: 'Hyperliquid', names: ['hyperliquid'], cashtagOnly: true },
  { symbol: 'TON', name: 'Toncoin', names: ['toncoin'], cashtagOnly: true },
  { symbol: 'TRX', name: 'TRON', names: ['tron'] },
  { symbol: 'DOT', name: 'Polkadot', names: ['polkadot'], cashtagOnly: true },
  { symbol: 'LTC', name: 'Litecoin', names: ['litecoin'] },
  { symbol: 'BCH', name: 'Bitcoin Cash', names: ['bitcoin cash'] },
  { symbol: 'SHIB', name: 'Shiba Inu', names: ['shiba inu'] },
  { symbol: 'PEPE', name: 'Pepe', names: ['pepecoin'] },
  { symbol: 'NEAR', name: 'NEAR Protocol', names: ['near protocol'], cashtagOnly: true },
  { symbol: 'UNI', name: 'Uniswap', names: ['uniswap'], cashtagOnly: true },
  { symbol: 'AAVE', name: 'Aave', names: ['aave'] },
  { symbol: 'XMR', name: 'Monero', names: ['monero'] },
  { symbol: 'ZEC', name: 'Zcash', names: ['zcash'] },
];

const COIN_MATCHERS = TRACKED_COINS.map(coin => ({
  coin,
  name: new RegExp(`\\b(?:${coin.names.join('|')})\\b${coin.symbol === 'BTC' ? '(?! cash)' : ''}`, 'i'),
  // Tickers are matched in upper case only, so "sol" or "ada" in prose don't count.
  ticker: new RegExp(coin.cashtagOnly ? `\\$${coin.symbol}\\b` : `\\b${coin.symbol}\\b`),
}));

const BULLISH =
  /\b(bullish|bulls?|surg(?:e|es|ed|ing)|rall(?:y|ies|ied|ying)|breakouts?|breaks? out|inflows?|adopt(?:s|ed|ion)|ath|all[- ]time high|record high|approv(?:e|es|ed|al)|soar(?:s|ed|ing)?|jump(?:s|ed)?|gain(?:s|ed)?|climb(?:s|ed|ing)?|rebound(?:s|ed|ing)?|recover(?:s|ed|y)|reclaim(?:s|ed|ing)?|accumulat(?:e|es|ed|ing|ion)|upgrades?|outperform(?:s|ed)?|moon(?:ing)?|partnership|buy the dip)\b/gi;
const BEARISH =
  /\b(bearish|bears?|crash(?:es|ed|ing)?|dump(?:s|ed|ing)?|hack(?:s|ed|ers?)?|exploit(?:s|ed)?|outflows?|lawsuits?|sue[sd]?|liquidat(?:ed|ion|ions)|plung(?:e|es|ed|ing)|tumbl(?:e|es|ed|ing)|slump(?:s|ed)?|drop(?:s|ped)?|falls?|fell|declin(?:e|es|ed|ing)|sell-?offs?|scams?|fraud|rug ?pull|stolen|drained|bankrupt(?:cy)?|delist(?:s|ed|ing)?|bans?|banned|warn(?:s|ed|ing)?|capitulat(?:e|ion)|fear)\b/gi;
const NEGATION = /\b(?:no|not|never|without|isn't|aren't|won't|den(?:y|ies|ied)|reject(?:s|ed)?)\s+(?:\w+\s+)?$/i;

const TOPICS: Array<[string, RegExp]> = [
  ['ETFs', /\betfs?\b/i],
  ['Regulation', /\b(regulat\w+|sec|cftc|mica|lawmakers?|congress|senate|clarity act)\b/i],
  ['Stablecoins', /\b(stablecoins?|usdt|usdc|tether)\b/i],
  ['DeFi', /\b(defi|decentralized finance|liquidity pools?|yield farming)\b/i],
  ['Hacks & security', /\b(hack(?:s|ed|ers?)?|exploit(?:s|ed)?|phishing|stolen|drained)\b/i],
  ['AI & agents', /\b(ai|artificial intelligence|ai agents?)\b/i],
  ['Memecoins', /\b(meme ?coins?)\b/i],
  ['Tokenization & RWA', /\b(tokeni[sz](?:ed|ation|ing)|rwas?|real[- ]world assets?)\b/i],
  ['Staking', /\b(staking|stakers?|restaking)\b/i],
  ['Mining', /\b(miners?|mining|hash ?rate)\b/i],
  ['Layer 2', /\b(layer[- ]?2|l2s?|rollups?)\b/i],
  ['Fed & macro', /\b(fed|fomc|interest rates?|rate cuts?|inflation|cpi|tariffs?)\b/i],
  ['Corporate treasuries', /\b(treasury (?:compan|strateg|firm)\w*|microstrategy|mstr|saylor)\b/i],
  ['Liquidations', /\b(liquidat\w+)\b/i],
  ['Airdrops', /\b(airdrops?)\b/i],
  ['NFTs', /\b(nfts?|ordinals)\b/i],
  ['Whales', /\b(whales?)\b/i],
  ['Prediction markets', /\b(prediction markets?|polymarket|kalshi)\b/i],
  ['Quantum', /\b(quantum)\b/i],
];
const GENERIC_HASHTAGS = new Set([
  'crypto', 'cryptocurrency', 'cryptocurrencies', 'cryptonews', 'blockchain', 'news', 'web3', 'trading',
]);

type DocumentSource = 'news' | 'reddit' | 'mastodon' | 'stocktwits';

interface SentimentDocument {
  source: DocumentSource;
  text: string;
  /**
   * Whether the feed covers crypto at large. Feeds dedicated to one coin say
   * how people feel about it, but nothing about its share of the conversation.
   */
  broad: boolean;
  /** -1..1, set when the author tagged the post bullish or bearish themselves */
  statedPolarity?: number;
}

const COMMUNITY_TIMEOUT_MS = 3000;
const NEWS_TIMEOUT_MS = 10_000;
const COMMUNITY_USER_AGENT = 'FreeCryptoNews/1.0 (+https://cryptocurrency.cv)';
const REDDIT_FEEDS = ['CryptoCurrency', 'Bitcoin', 'ethereum', 'solana'];
const STOCKTWITS_SYMBOLS = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'ADA'];

const SENTIMENT_TTL_MS = 5 * 60_000;
const SENTIMENT_PARTIAL_TTL_MS = 60_000;
const SENTIMENT_MAX_STALE_MS = 60 * 60_000;

let sentimentCache: { value: SentimentSnapshot; fetchedAt: number; ttlMs: number } | null = null;
let sentimentInFlight: Promise<SentimentSnapshot | null> | null = null;

async function fetchCommunityJson<T>(service: string, url: string): Promise<T | null> {
  try {
    const response = await resilientFetchResponse(url, {
      service, timeoutMs: COMMUNITY_TIMEOUT_MS, retries: 0,
      headers: { 'Accept': 'application/json', 'User-Agent': COMMUNITY_USER_AGENT },
      next: { revalidate: 300 },
    });
    if (!response.ok) {
      console.warn(`Sentiment source ${service} returned ${response.status}`);
      return null;
    }
    return await response.json();
  } catch (error) {
    console.warn(`Sentiment source ${service} failed:`, error);
    return null;
  }
}

async function fetchRedditDocuments(): Promise<SentimentDocument[]> {
  const feeds = await Promise.all(REDDIT_FEEDS.map(async subreddit => {
    const data = await fetchCommunityJson<{
      data?: { children?: Array<{ data?: { title?: string; selftext?: string; stickied?: boolean } }> };
    }>('reddit', `https://www.reddit.com/r/${subreddit}/hot.json?limit=25`);
    return (data?.data?.children ?? [])
      .filter(child => child.data?.title && !child.data.stickied)
      .map((child): SentimentDocument => ({
        source: 'reddit',
        text: `${child.data!.title} ${(child.data!.selftext ?? '').slice(0, 500)}`,
        broad: subreddit === 'CryptoCurrency',
      }));
  }));
  return feeds.flat();
}

async function fetchStockTwitsDocuments(): Promise<SentimentDocument[]> {
  const streams = await Promise.all(STOCKTWITS_SYMBOLS.map(symbol =>
    fetchCommunityJson<{
      messages?: Array<{
        id: number;
        body?: string;
        entities?: { sentiment?: { basic?: string } | null };
      }>;
    }>('stocktwits', `https://api.stocktwits.com/api/2/streams/symbol/${symbol}.X.json`),
  ));

  // A post tagged with several coins appears in each coin's stream.
  const documents = new Map<number, SentimentDocument>();
  for (const message of streams.flatMap(stream => stream?.messages ?? [])) {
    if (!message.body) continue;
    const tag = message.entities?.sentiment?.basic;
    documents.set(message.id, {
      source: 'stocktwits',
      text: message.body,
      broad: false,
      statedPolarity: tag === 'Bullish' ? 1 : tag === 'Bearish' ? -1 : undefined,
    });
  }
  return [...documents.values()];
}

async function fetchMastodonDocuments(): Promise<SentimentDocument[]> {
  const posts = await fetchCommunityJson<Array<{ content?: string }>>(
    'mastodon',
    'https://mastodon.social/api/v1/timelines/tag/crypto?limit=40',
  );
  if (!Array.isArray(posts)) return [];
  return posts
    .filter(post => post.content)
    .map(post => ({
      source: 'mastodon',
      text: post.content!
        .replace(/<(?:br|\/p)[^>]*>/gi, ' ')
        .replace(/<[^>]+>/g, '')
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&\w+;/g, ' '),
      broad: true,
    }));
}

async function fetchNewsDocuments(): Promise<SentimentDocument[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // A cold news aggregate can take 20 s; go on without it rather than wait.
    const news = await Promise.race([
      getLatestNews(50, undefined, { page: 1, perPage: 60 }),
      new Promise<null>(resolve => {
        timer = setTimeout(() => resolve(null), NEWS_TIMEOUT_MS);
      }),
    ]);
    return (news?.articles ?? []).map(article => ({ source: 'news', text: article.title, broad: true }));
  } catch (error) {
    console.warn('Sentiment source news failed:', error);
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function fetchFearGreed(): Promise<number | null> {
  const data = await fetchCommunityJson<{ data?: Array<{ value?: string }> }>(
    'alternative-me',
    'https://api.alternative.me/fng/?limit=1',
  );
  const value = Number.parseInt(data?.data?.[0]?.value ?? '', 10);
  return value >= 0 && value <= 100 ? value : null;
}

/** Lexicon polarity of a text, -1 (bearish) to 1 (bullish). */
function scorePolarity(text: string): number {
  let bullish = 0;
  let bearish = 0;
  const count = (pattern: RegExp, positive: boolean) => {
    for (const match of text.matchAll(pattern)) {
      const negated = NEGATION.test(text.slice(Math.max(0, match.index - 30), match.index));
      if (positive !== negated) bullish++;
      else bearish++;
    }
  };
  count(BULLISH, true);
  count(BEARISH, false);
  return bullish + bearish === 0 ? 0 : (bullish - bearish) / (bullish + bearish);
}

/** Average polarity, pulled toward 0 when there is little evidence. */
function shrunkAverage(polarities: number[], prior: number): number {
  return polarities.reduce((sum, p) => sum + p, 0) / (polarities.length + prior);
}

function round(value: number, digits = 2): number {
  return Number(value.toFixed(digits));
}

function coinLabel(score: number): SocialMetrics['sentimentLabel'] {
  if (score >= 4.25) return 'very_bullish';
  if (score > 3.2) return 'bullish';
  if (score <= 1.75) return 'very_bearish';
  if (score < 2.8) return 'bearish';
  return 'neutral';
}

function marketLabel(score: number): MarketSentimentLabel {
  if (score >= 3.4) return 'bullish';
  if (score <= 2.6) return 'bearish';
  return 'neutral';
}

/** Round percentages to 2 decimals after normalizing them to a total of 100. */
function toShares(counts: Array<[string, number]>): Record<string, number> {
  const total = counts.reduce((sum, [, n]) => sum + n, 0);
  if (total === 0) return {};
  return Object.fromEntries(
    counts
      .filter(([, n]) => n > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([symbol, n]) => [symbol, round((n / total) * 100)]),
  );
}

function analyseDocuments(documents: SentimentDocument[], fearGreed: number | null): SentimentSnapshot {
  const analysed = documents.map(document => ({
    ...document,
    polarity: document.statedPolarity ?? scorePolarity(document.text),
    coins: COIN_MATCHERS
      .filter(m => m.name.test(document.text) || m.ticker.test(document.text))
      .map(m => m.coin.symbol),
  }));

  const mentionsBySymbol = new Map(
    TRACKED_COINS.map(({ symbol }) => [symbol, analysed.filter(d => d.coins.includes(symbol))]),
  );
  const broadCount = (symbol: string) => mentionsBySymbol.get(symbol)!.filter(d => d.broad).length;
  const anyBroad = TRACKED_COINS.some(({ symbol }) => broadCount(symbol) > 0);
  const socialDominance = toShares(TRACKED_COINS.map(({ symbol }): [string, number] => [
    symbol,
    anyBroad ? broadCount(symbol) : mentionsBySymbol.get(symbol)!.length,
  ]));

  const timestamp = new Date().toISOString();
  const coins = TRACKED_COINS.map(({ symbol, name }): CoinSentiment => {
    const mentions = mentionsBySymbol.get(symbol)!;
    const score = round(3 + 2 * shrunkAverage(mentions.map(d => d.polarity), 2));
    const bullish = mentions.filter(d => d.polarity > 0).length;
    const bearish = mentions.filter(d => d.polarity < 0).length;
    const news = mentions.filter(d => d.source === 'news');
    return {
      symbol,
      name,
      mentions: mentions.length,
      sentimentScore: score,
      sentimentLabel: coinLabel(score),
      socialDominance: socialDominance[symbol] ?? 0,
      bullishSentiment: mentions.length ? round((bullish / mentions.length) * 100, 1) : 0,
      bearishSentiment: mentions.length ? round((bearish / mentions.length) * 100, 1) : 0,
      newsArticles: news.length,
      newsPositive: news.filter(d => d.polarity > 0).length,
      newsNegative: news.filter(d => d.polarity < 0).length,
      redditPosts: mentions.filter(d => d.source === 'reddit').length,
      timestamp,
    };
  });

  const mentioned = coins.filter(c => c.mentions > 0);
  const byScore = [...mentioned].sort(
    (a, b) => b.sentimentScore - a.sentimentScore || b.mentions - a.mentions,
  );
  const positive = byScore.filter(c => c.sentimentScore > 3);
  // With nothing positive to report, show the least negative coin; its own
  // score and label still say what it is.
  const topBullish = (positive.length > 0 ? positive : byScore.slice(0, 1)).slice(0, 5);
  const topBearish = byScore
    .filter(c => !topBullish.includes(c))
    .sort((a, b) => a.sentimentScore - b.sentimentScore || b.mentions - a.mentions)
    .slice(0, 5);

  // Each input counts equally, whatever its number of posts, so StockTwits
  // (many posts, mostly bulls) can't drown out the headlines.
  const sources = [...new Set(analysed.map(d => d.source))];
  const sourcePolarities = sources.map(source =>
    shrunkAverage(analysed.filter(d => d.source === source && d.polarity !== 0).map(d => d.polarity), 3),
  );
  const textScore = 3 + 2 * shrunkAverage(sourcePolarities, 0);
  const overallSentiment = round(fearGreed === null ? textScore : (textScore + 1 + fearGreed / 25) / 2);

  return {
    overallSentiment,
    sentimentLabel: marketLabel(overallSentiment),
    topBullish,
    topBearish,
    socialDominance,
    trendingTopics: extractTopics(analysed),
    source: 'community_aggregator',
    fearGreedIndex: fearGreed,
    sampleSize: Object.fromEntries(sources.map(source => [
      source,
      analysed.filter(d => d.source === source).length,
    ])),
    timestamp,
    coins,
  };
}

function extractTopics(
  documents: Array<{ text: string; polarity: number; coins: string[] }>,
): SentimentTopic[] {
  const groups = new Map<string, typeof documents>();
  const add = (topic: string, document: (typeof documents)[number]) => {
    const group = groups.get(topic);
    if (group) group.push(document);
    else groups.set(topic, [document]);
  };

  for (const document of documents) {
    for (const [topic, pattern] of TOPICS) {
      if (pattern.test(document.text)) add(topic, document);
    }
    const hashtags = new Set(
      [...document.text.matchAll(/(?<![\w&])#([a-z][a-z0-9_]{2,29})\b/gi)].map(m => m[1].toLowerCase()),
    );
    for (const tag of hashtags) {
      const isCoin = COIN_MATCHERS.some(m => m.name.test(tag) || m.coin.symbol.toLowerCase() === tag);
      const isTopic = TOPICS.some(([, pattern]) => pattern.test(tag));
      if (!isCoin && !isTopic && !GENERIC_HASHTAGS.has(tag)) add(`#${tag}`, document);
    }
  }

  return [...groups]
    .filter(([topic, group]) => !topic.startsWith('#') || group.length > 1)
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 8)
    .map(([topic, group]) => {
      const coinCounts = new Map<string, number>();
      group.flatMap(d => d.coins).forEach(c => coinCounts.set(c, (coinCounts.get(c) ?? 0) + 1));
      return {
        topic,
        mentions: group.length,
        sentiment: round(3 + 2 * shrunkAverage(group.map(d => d.polarity), 2)),
        relatedCoins: [...coinCounts].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([symbol]) => symbol),
      };
    });
}

async function loadCommunitySentiment(): Promise<SentimentSnapshot | null> {
  const [news, reddit, stocktwits, mastodon, fearGreed] = await Promise.all([
    fetchNewsDocuments(),
    fetchRedditDocuments(),
    fetchStockTwitsDocuments(),
    fetchMastodonDocuments(),
    fetchFearGreed(),
  ]);
  const documents = [...news, ...reddit, ...stocktwits, ...mastodon];
  if (documents.length === 0) return null;

  const value = analyseDocuments(documents, fearGreed);
  const complete = news.length > 0 && fearGreed !== null;
  sentimentCache = {
    value,
    fetchedAt: Date.now(),
    ttlMs: complete ? SENTIMENT_TTL_MS : SENTIMENT_PARTIAL_TTL_MS,
  };
  return value;
}

/**
 * Keyless sentiment snapshot, cached for five minutes. Throws only when no
 * input answers and there is no snapshot from the last hour to fall back on.
 */
async function getCommunitySnapshot(): Promise<SentimentSnapshot> {
  const cached = sentimentCache;
  if (cached && Date.now() - cached.fetchedAt < cached.ttlMs) return cached.value;

  sentimentInFlight ??= loadCommunitySentiment().finally(() => {
    sentimentInFlight = null;
  });
  const fresh = await sentimentInFlight;
  if (fresh) return fresh;
  if (cached && Date.now() - cached.fetchedAt < SENTIMENT_MAX_STALE_MS) return cached.value;
  throw new Error('No social sentiment source is available');
}

/**
 * Overall market sentiment, from LunarCrush when it is configured and
 * answering, otherwise from the community aggregator.
 */
export async function getMarketSentiment(): Promise<MarketSentiment> {
  const [topCoins, trending] = isLunarCrushConfigured()
    ? await Promise.all([getTopSocialCoins(100), getTrendingTopics()])
    : [[], []];

  const totalVolume = topCoins.reduce((sum, c) => sum + c.socialVolume, 0);
  if (totalVolume === 0) {
    const { coins: _coins, ...market } = await getCommunitySnapshot();
    return market;
  }

  const overallSentiment = topCoins.reduce(
    (sum, c) => sum + (c.sentimentScore * c.socialVolume) / totalVolume,
    0,
  );
  const sorted = [...topCoins].sort((a, b) => b.sentimentScore - a.sentimentScore);

  return {
    overallSentiment,
    sentimentLabel: marketLabel(overallSentiment),
    topBullish: sorted.slice(0, 5),
    topBearish: sorted.slice(-5).reverse(),
    socialDominance: toShares(
      topCoins.slice(0, 20).map((c): [string, number] => [c.symbol, c.socialVolume]),
    ),
    trendingTopics: trending.slice(0, 8),
    source: 'lunarcrush',
    timestamp: new Date().toISOString(),
  };
}

/**
 * Sentiment for one coin, by symbol or name ("btc", "bitcoin"). Returns null
 * for a coin that no source tracks.
 */
export async function getCoinSentiment(query: string): Promise<CoinSentiment | null> {
  const wanted = query.trim().replace(/^\$/, '').toLowerCase().replace(/-/g, ' ');
  const tracked = TRACKED_COINS.find(
    c =>
      c.symbol.toLowerCase() === wanted ||
      c.name.toLowerCase() === wanted ||
      c.names.includes(wanted),
  );

  if (isLunarCrushConfigured()) {
    const symbol = tracked?.symbol ?? wanted;
    const metrics = /^[a-z0-9]{1,15}$/i.test(symbol) ? await getSocialMetrics(symbol) : null;
    if (metrics) return metrics;
  }
  if (!tracked) return null;
  const { coins } = await getCommunitySnapshot();
  return coins.find(c => c.symbol === tracked.symbol) ?? null;
}
