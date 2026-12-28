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
 * Market Data Service for Crypto Vision
 * Adapted from https://github.com/nirholas/crypto-market-data
 *
 * Integrates multiple free APIs for live market data:
 * - CoinGecko     (primary — free without key, key optional for higher limits)
 * - DefiLlama coins + CoinLore (keyless fallback for prices, trending, coin
 *   details, history and search; see keyless-market.ts)
 * - CoinPaprika   (fallback for market lists, global data, exchanges and coin
 *   details — no key, but the free quota is small: 60 requests an hour)
 * - Binance       (fallback for klines + prices — no key; read from the
 *   data-api.binance.vision mirror because api.binance.com refuses US hosts)
 * - CryptoCompare (fallback for klines + prices — needs CRYPTOCOMPARE_API_KEY)
 * - DeFiLlama     (DeFi TVL data — no key)
 * - Alternative.me (Fear & Greed — no key)
 *
 * @module market-data
 * @description Comprehensive cryptocurrency market data service with caching,
 * rate limiting, fallback sources, and Edge Runtime compatibility.
 */

import {
  COINGECKO_BASE,
  DEFILLAMA_BASE,
  ALTERNATIVE_ME_BASE,
  CRYPTOCOMPARE_BASE,
  BINANCE_BASE,
  COINPAPRIKA_BASE,
  COINLORE_BASE,
} from "./constants";
import { resilientFetchResponse } from '@/lib/resilient-fetch';
import { getLlamaProtocols } from '@/lib/apis/llama-bulk';
import type { CoinPaprikaExchange } from '@/lib/coinpaprika';
import {
  COINGECKO_TIMEOUT_MS,
  STALE_TTL_MS,
  firstAvailable,
  isCoinGeckoBreakerOpen,
  isStale,
  markStale,
  openCoinGeckoBreaker,
  withDeadline,
} from '@/lib/coingecko';
import {
  getKeylessCoinDetails,
  getKeylessMarketCoins,
  getKeylessPriceHistory,
  getKeylessSpotPrices,
  historyWindowForDays,
  searchKeylessCoins,
  type KeylessMarketCoin,
} from '@/lib/keyless-market';

/**
 * Whether we are in a CI/build environment.
 * When true, all external API calls return empty/fallback data immediately
 * to prevent rate limiting during static page generation.
 */
const IS_BUILD =
  !!(process.env.VERCEL_ENV === "production" && process.env.CI) ||
  !!process.env.NEXT_PHASE?.includes("build");

// =============================================================================
// CACHE TTL CONFIGURATION (in seconds)
// =============================================================================

/**
 * Cache duration settings based on data volatility
 */
export const CACHE_TTL = {
  /** Live prices - 30 seconds */
  prices: 30,
  /** 24h historical data - 1 minute */
  historical_1d: 60,
  /** Weekly historical data - 5 minutes */
  historical_7d: 300,
  /** Monthly historical data - 15 minutes */
  historical_30d: 900,
  /** 90+ day historical data - 1 hour */
  historical_90d: 3600,
  /** Exchange/ticker data - 2 minutes */
  tickers: 120,
  /** Static data (categories, coin list) - 1 hour */
  static: 3600,
  /** Search results - 5 minutes */
  search: 300,
  /** Developer/community data - 30 minutes */
  social: 1800,
  /** Coin details / global data - 5 minutes */
  global: 300,
};

// =============================================================================
// TYPES - BASIC
// =============================================================================

export interface TokenPrice {
  id: string;
  symbol: string;
  name: string;
  current_price: number;
  market_cap: number;
  market_cap_rank: number;
  total_volume: number;
  price_change_24h: number;
  price_change_percentage_24h: number;
  price_change_percentage_1h_in_currency?: number;
  price_change_percentage_7d_in_currency?: number;
  price_change_percentage_30d_in_currency?: number;
  price_change_percentage_60d_in_currency?: number;
  price_change_percentage_90d_in_currency?: number;
  price_change_percentage_200d_in_currency?: number;
  high_24h?: number;
  low_24h?: number;
  fully_diluted_valuation?: number | null;
  circulating_supply: number;
  total_supply: number | null;
  max_supply: number | null;
  ath: number;
  ath_change_percentage: number;
  ath_date?: string;
  atl?: number;
  atl_change_percentage?: number;
  atl_date?: string;
  last_updated: string;
  image?: string;
  sparkline_in_7d?: { price: number[] };
}

export interface TrendingCoin {
  id: string;
  name: string;
  symbol: string;
  market_cap_rank: number;
  thumb: string;
  small: string;
  large: string;
  price_btc: number;
  score: number;
  /** Extended price data from CoinGecko API (may not always be present) */
  data?: {
    price?: number;
    price_btc?: string;
    price_change_percentage_24h?: {
      usd?: number;
      btc?: number;
    };
    market_cap?: string;
    market_cap_btc?: string;
    total_volume?: string;
    total_volume_btc?: string;
    sparkline?: string;
    content?: {
      title?: string;
      description?: string;
    } | null;
  };
}

export interface GlobalMarketData {
  active_cryptocurrencies: number;
  markets: number;
  total_market_cap: Record<string, number>;
  total_volume: Record<string, number>;
  market_cap_percentage: Record<string, number>;
  market_cap_change_percentage_24h_usd: number;
  updated_at: number;
  /** Set when every live provider failed and this is the last-known-good data */
  _stale?: true;
}

export interface FearGreedIndex {
  value: number;
  value_classification: string;
  timestamp: string;
  time_until_update: string;
}

export interface ProtocolTVL {
  id: string;
  name: string;
  symbol: string;
  slug: string;
  chain: string;
  chains: string[];
  tvl: number;
  change_1h: number;
  change_1d: number;
  change_7d: number;
  category: string;
  logo: string;
  url: string;
  description?: string;
  twitter?: string;
  audit_links?: string[];
  mcap?: number;
  fdv?: number;
}

export interface ChainTVL {
  name: string;
  tvl: number;
  tokenSymbol: string;
  gecko_id: string;
  chainId: number;
}

export interface MarketOverview {
  global: GlobalMarketData;
  fearGreed: FearGreedIndex | null;
  topCoins: TokenPrice[];
  trending: TrendingCoin[];
  btcPrice: number;
  ethPrice: number;
  btcChange24h: number;
  ethChange24h: number;
}

export interface SimplePrices {
  [key: string]: { usd: number; usd_24h_change: number };
  bitcoin: { usd: number; usd_24h_change: number };
  ethereum: { usd: number; usd_24h_change: number };
  solana: { usd: number; usd_24h_change: number };
}

// =============================================================================
// TYPES - HISTORICAL DATA
// =============================================================================

/**
 * Historical price data with market caps and volumes
 */
export interface HistoricalData {
  /** Array of [timestamp, price] tuples */
  prices: [number, number][];
  /** Array of [timestamp, market_cap] tuples */
  market_caps: [number, number][];
  /** Array of [timestamp, volume] tuples */
  total_volumes: [number, number][];
  /** Set when every live provider failed and this is the last-known-good data */
  _stale?: true;
}

/**
 * A price series together with why it is empty, so routes can tell an unknown
 * coin (404) from an outage (503).
 */
export interface SeriesResult<T> {
  status: "ok" | "not_found" | "unavailable";
  data: T;
}

/**
 * OHLC candlestick data point
 */
export interface OHLCData {
  /** Unix timestamp in milliseconds */
  timestamp: number;
  /** Opening price */
  open: number;
  /** Highest price */
  high: number;
  /** Lowest price */
  low: number;
  /** Closing price */
  close: number;
}

/**
 * Historical price snapshot for a specific date
 */
export interface HistoricalSnapshot {
  /** Coin ID */
  id: string;
  /** Coin symbol */
  symbol: string;
  /** Coin name */
  name: string;
  /** Image URLs */
  image: {
    thumb: string;
    small: string;
  };
  /** Market data at the snapshot time */
  market_data: {
    current_price: Record<string, number>;
    market_cap: Record<string, number>;
    total_volume: Record<string, number>;
  };
}

// =============================================================================
// TYPES - EXCHANGE & TICKER DATA
// =============================================================================

/**
 * Exchange trading pair data
 */
export interface TickerData {
  /** Name of the coin */
  name: string;
  /** Array of trading pairs */
  tickers: Ticker[];
}

/**
 * Individual trading pair ticker
 */
export interface Ticker {
  /** Base currency symbol */
  base: string;
  /** Target/quote currency symbol */
  target: string;
  /** Exchange information */
  market: {
    identifier: string;
    name: string;
    logo: string;
    has_trading_incentive: boolean;
  };
  /** Last traded price */
  last: number;
  /** 24h trading volume in base currency */
  volume: number;
  /** Trust score indicator */
  trust_score: "green" | "yellow" | "red" | null;
  /** Bid-ask spread percentage */
  bid_ask_spread_percentage: number;
  /** Direct trade URL */
  trade_url: string;
  /** Price converted to common currencies */
  converted_last: {
    usd: number;
    btc: number;
    eth: number;
  };
  /** Volume converted to common currencies */
  converted_volume: {
    usd: number;
    btc: number;
    eth: number;
  };
  /** Timestamp of last trade */
  timestamp: string;
  /** Timestamp of last fetch */
  last_fetch_at: string;
  /** Whether price is anomalous */
  is_anomaly: boolean;
  /** Whether price is stale */
  is_stale: boolean;
}

/**
 * Cryptocurrency exchange information
 */
export interface Exchange {
  /** Exchange identifier */
  id: string;
  /** Exchange display name */
  name: string;
  /** Year the exchange was established */
  year_established: number | null;
  /** Country of incorporation */
  country: string | null;
  /** Exchange description */
  description: string;
  /** Exchange website URL */
  url: string;
  /** Exchange logo URL */
  image: string;
  /** Whether exchange has trading incentives */
  has_trading_incentive: boolean;
  /** Trust score (1-10); null when a fallback source has none */
  trust_score: number | null;
  /** Trust score ranking; null when a fallback source has none */
  trust_score_rank: number | null;
  /** 24h trading volume in BTC; null when it could not be converted */
  trade_volume_24h_btc: number | null;
  /** Normalized 24h trading volume in BTC */
  trade_volume_24h_btc_normalized: number | null;
  /** 24h trading volume in USD, from sources that report it that way */
  trade_volume_24h_usd?: number;
}

/** A page of exchanges and the provider it came from */
export interface ExchangePage {
  exchanges: Exchange[];
  source: "CoinGecko" | "CoinPaprika" | "CoinLore";
  _stale?: true;
}

/**
 * Detailed exchange information with tickers
 */
export interface ExchangeDetails extends Exchange {
  /** Facebook URL */
  facebook_url: string;
  /** Reddit URL */
  reddit_url: string;
  /** Telegram URL */
  telegram_url: string;
  /** Slack URL */
  slack_url: string;
  /** Other URL 1 */
  other_url_1: string;
  /** Other URL 2 */
  other_url_2: string;
  /** Twitter handle */
  twitter_handle: string;
  /** Whether exchange is centralized */
  centralized: boolean;
  /** Public notice */
  public_notice: string;
  /** Alert notice */
  alert_notice: string;
  /** Trading pairs tickers */
  tickers: Ticker[];
}

// =============================================================================
// TYPES - CATEGORIES
// =============================================================================

/**
 * Cryptocurrency category (e.g., DeFi, Gaming, L1)
 */
export interface Category {
  /** Category identifier */
  category_id: string;
  /** Category display name */
  name: string;
  /** Total market cap of category */
  market_cap: number;
  /** 24h market cap change percentage */
  market_cap_change_24h: number;
  /** Category description */
  content: string;
  /** Image URLs of top 3 coins in category */
  top_3_coins: string[];
  /** 24h trading volume */
  volume_24h: number;
  /** Last updated timestamp */
  updated_at: string;
}

// =============================================================================
// TYPES - SEARCH
// =============================================================================

/**
 * Search result from CoinGecko
 */
export interface SearchResult {
  /** Matching coins */
  coins: SearchCoin[];
  /** Matching exchanges */
  exchanges: SearchExchange[];
  /** Matching categories */
  categories: SearchCategory[];
  /** Matching NFTs */
  nfts: SearchNFT[];
}

/**
 * Coin search result
 */
export interface SearchCoin {
  id: string;
  name: string;
  api_symbol: string;
  symbol: string;
  market_cap_rank: number | null;
  thumb: string;
  large: string;
}

/**
 * Exchange search result
 */
export interface SearchExchange {
  id: string;
  name: string;
  market_type: string;
  thumb: string;
  large: string;
}

/**
 * Category search result
 */
export interface SearchCategory {
  id: number;
  name: string;
}

/**
 * NFT search result
 */
export interface SearchNFT {
  id: string;
  name: string;
  symbol: string;
  thumb: string;
}

// =============================================================================
// TYPES - COMPARE
// =============================================================================

/**
 * Coin comparison data
 */
export interface CompareData {
  coins: CompareCoin[];
  comparison_date: string;
  /** Set when every live provider failed and this is the last-known-good data */
  _stale?: true;
}

/**
 * Individual coin data for comparison
 */
export interface CompareCoin {
  id: string;
  symbol: string;
  name: string;
  image: string;
  current_price: number;
  market_cap: number;
  market_cap_rank: number;
  total_volume: number;
  price_change_percentage_24h: number;
  price_change_percentage_7d: number;
  price_change_percentage_30d: number;
  circulating_supply: number;
  total_supply: number | null;
  max_supply: number | null;
  ath: number;
  ath_change_percentage: number;
  ath_date: string;
  atl: number;
  atl_change_percentage: number;
  atl_date: string;
}

// =============================================================================
// TYPES - COIN LIST
// =============================================================================

/**
 * Basic coin information for autocomplete/lists
 */
export interface CoinListItem {
  /** CoinGecko coin ID */
  id: string;
  /** Ticker symbol */
  symbol: string;
  /** Coin name */
  name: string;
}

// =============================================================================
// TYPES - DEVELOPER & COMMUNITY DATA
// =============================================================================

/**
 * Developer/GitHub statistics for a coin
 */
export interface DeveloperData {
  /** Number of repository forks */
  forks: number;
  /** Number of repository stars */
  stars: number;
  /** Number of repository subscribers/watchers */
  subscribers: number;
  /** Total number of issues */
  total_issues: number;
  /** Number of closed issues */
  closed_issues: number;
  /** Number of merged pull requests */
  pull_requests_merged: number;
  /** Number of pull request contributors */
  pull_request_contributors: number;
  /** Commit count in last 4 weeks */
  commit_count_4_weeks: number;
  /** Daily commit activity for last 4 weeks */
  last_4_weeks_commit_activity_series: number[];
  /** Code additions in last 4 weeks */
  code_additions_deletions_4_weeks: {
    additions: number | null;
    deletions: number | null;
  };
}

/**
 * Community/social statistics for a coin
 */
export interface CommunityData {
  /** Twitter follower count */
  twitter_followers: number | null;
  /** Reddit subscriber count */
  reddit_subscribers: number | null;
  /** Average Reddit posts in last 48h */
  reddit_average_posts_48h: number;
  /** Average Reddit comments in last 48h */
  reddit_average_comments_48h: number;
  /** Reddit active accounts in last 48h */
  reddit_accounts_active_48h: number;
  /** Telegram channel user count */
  telegram_channel_user_count: number | null;
  /** Facebook likes */
  facebook_likes: number | null;
}

// =============================================================================
// TYPES - GLOBAL DEFI
// =============================================================================

/**
 * Global DeFi market statistics
 */
export interface GlobalDeFi {
  /** Total DeFi market cap (CoinGecko; empty when only the DefiLlama fallback is available) */
  defi_market_cap: string;
  /** ETH market cap */
  eth_market_cap: string;
  /** DeFi to ETH ratio */
  defi_to_eth_ratio: string;
  /** DeFi 24h trading volume */
  trading_volume_24h: string;
  /** DeFi dominance percentage */
  defi_dominance: string;
  /** Top DeFi coin name */
  top_coin_name: string;
  /** Top DeFi coin DeFi dominance */
  top_coin_defi_dominance: number;
  /** Total value locked across all chains (DefiLlama). Always real regardless of source. */
  defi_tvl?: string;
  /** 24h change in total TVL, percent (DefiLlama fallback only) */
  defi_tvl_change_24h?: number;
  /** Highest-TVL chain by name (DefiLlama fallback only) */
  top_chain?: string;
  /** Which upstream produced this payload. */
  source?: 'coingecko' | 'defillama';
}

// =============================================================================
// TYPES - DERIVATIVES
// =============================================================================

/**
 * Derivatives market ticker
 */
export interface DerivativeTicker {
  /** Exchange/market identifier */
  market: string;
  /** Trading pair symbol */
  symbol: string;
  /** Index ID */
  index_id: string;
  /** Current price */
  price: string;
  /** Price percentage change in 24h */
  price_percentage_change_24h: number;
  /** Contract type (perpetual, futures) */
  contract_type: string;
  /** Index price */
  index: number | null;
  /** Basis percentage */
  basis: number;
  /** Spread percentage */
  spread: number | null;
  /** Funding rate */
  funding_rate: number;
  /** Open interest in USD */
  open_interest: number | null;
  /** 24h trading volume */
  volume_24h: number;
  /** Last traded timestamp */
  last_traded_at: number;
  /** Expiry date (for futures) */
  expired_at: string | null;
}

// =============================================================================
// CACHE (Smart caching with variable TTL)
// =============================================================================

interface CacheEntry<T> {
  data: T;
  timestamp: number;
  ttl: number;
  /** Set when a refresh failed: serve stale data until then, then retry */
  retryAt?: number;
}

const cache = new Map<string, CacheEntry<unknown>>();
const MAX_CACHE_ENTRIES = 500;

/** Wait this long after a failed refresh before trying the providers again. */
const REFRESH_RETRY_MS = 15_000;

/**
 * Cached data that needs no refresh: within its TTL, or expired but with a
 * refresh that failed moments ago (then marked stale). Null means "fetch".
 */
function getCached<T>(key: string): { data: T } | null {
  const entry = cache.get(key) as CacheEntry<T> | undefined;
  if (!entry) return null;
  const now = Date.now();
  if (now - entry.timestamp <= entry.ttl * 1000) return { data: entry.data };
  if (entry.retryAt !== undefined && now < entry.retryAt) {
    return { data: markStale(entry.data) };
  }
  return null;
}

/**
 * Last-known-good data for a refresh that just failed, marked stale. Null once
 * it is more than 30 minutes past its TTL.
 */
function getStale<T>(key: string): T | null {
  const entry = cache.get(key) as CacheEntry<T> | undefined;
  if (!entry) return null;
  const now = Date.now();
  if (now - entry.timestamp > entry.ttl * 1000 + STALE_TTL_MS) {
    cache.delete(key);
    return null;
  }
  entry.retryAt = now + REFRESH_RETRY_MS;
  return markStale(entry.data);
}

/**
 * Set cache with variable TTL. Empty arrays are never stored: every list
 * cached here has rows, so an empty one is a failed upstream.
 * @param key - Cache key
 * @param data - Data to cache
 * @param ttlSeconds - Time to live in seconds
 */
function setCache<T>(
  key: string,
  data: T,
  ttlSeconds: number = CACHE_TTL.prices,
): void {
  if (Array.isArray(data) && data.length === 0) return;
  // Evict oldest entry if at capacity
  if (cache.size >= MAX_CACHE_ENTRIES) {
    let oldest = Infinity;
    let oldestKey = '';
    for (const [k, v] of cache) {
      if (v.timestamp < oldest) {
        oldest = v.timestamp;
        oldestKey = k;
      }
    }
    if (oldestKey) cache.delete(oldestKey);
  }
  cache.set(key, { data, timestamp: Date.now(), ttl: ttlSeconds });
}

/** Loads in progress by cache key, so concurrent callers share them */
const inFlight = new Map<string, Promise<unknown>>();

/** Whole-chain budget; leaves room for a route to answer within 4 s */
const CHAIN_DEADLINE_MS = 3_700;

/**
 * Serve `key` from cache, or ask `providers` in order, cache the first answer
 * and return it. When all of them fail, return last-known-good data marked
 * stale, or null. `ttl` may depend on which provider answered (0 = CoinGecko).
 */
async function loadCached<T>(
  key: string,
  ttl: number | ((providerIndex: number) => number),
  providers: Array<() => Promise<T | null>>,
): Promise<T | null> {
  const cached = getCached<T>(key);
  if (cached) return cached.data;

  const running = inFlight.get(key) as Promise<T | null> | undefined;
  if (running) return running;

  const load = firstAvailable(providers, { deadlineMs: CHAIN_DEADLINE_MS })
    .then((result) => {
      if (result === null) return getStale<T>(key);
      setCache(key, result.value, typeof ttl === "function" ? ttl(result.index) : ttl);
      return result.value;
    })
    .finally(() => inFlight.delete(key));
  inFlight.set(key, load);
  return load;
}

/**
 * Get appropriate cache TTL based on days parameter for historical data
 */
function getHistoricalCacheTTL(days: number): number {
  if (days <= 1) return CACHE_TTL.historical_1d;
  if (days <= 7) return CACHE_TTL.historical_7d;
  if (days <= 30) return CACHE_TTL.historical_30d;
  return CACHE_TTL.historical_90d;
}

// =============================================================================
// RATE LIMITING (CoinGecko free tier: ~10-30 calls/minute)
// =============================================================================

interface RateLimitState {
  requestCount: number;
  windowStart: number;
}

const rateLimitState: RateLimitState = {
  requestCount: 0,
  windowStart: Date.now(),
};

const RATE_LIMIT_WINDOW = 60000; // 1 minute window
const MAX_REQUESTS_PER_WINDOW = 50; // Allow more requests since we have fallbacks

/**
 * Check if we can make a request based on rate limiting
 */
function canMakeRequest(): boolean {
  const now = Date.now();

  // Skip CoinGecko while the breaker shared with lib/coingecko is open
  if (isCoinGeckoBreakerOpen()) {
    return false;
  }

  // Reset window if expired
  if (now - rateLimitState.windowStart > RATE_LIMIT_WINDOW) {
    rateLimitState.requestCount = 0;
    rateLimitState.windowStart = now;
  }

  return rateLimitState.requestCount < MAX_REQUESTS_PER_WINDOW;
}

/**
 * Record a request for rate limiting
 */
function recordRequest(): void {
  rateLimitState.requestCount++;
}

// =============================================================================
// FETCH HELPERS
// =============================================================================

/**
 * Custom error for API failures
 */
export class MarketDataError extends Error {
  constructor(
    message: string,
    public statusCode?: number,
    public isRateLimited: boolean = false,
  ) {
    super(message);
    this.name = "MarketDataError";
  }
}

/**
 * CoinGecko ids are lowercase slugs ("bitcoin", "avalanche-2", "usd-coin").
 * Callers pass route params and query strings straight through, so an id is
 * checked before it reaches a URL path: `..` would climb out of `/coins/`, and
 * `?`, `&` or `/` would rewrite the upstream request.
 */
const COINGECKO_ID_RE = /^[a-z0-9][a-z0-9._-]{0,99}$/i;

/** True when `coinId` is shaped like a CoinGecko coin id. */
export function isCoinGeckoId(coinId: string): boolean {
  return COINGECKO_ID_RE.test(coinId);
}

/** `coinId` encoded for a CoinGecko URL path; throws a 400 for anything else. */
function coinGeckoIdPath(coinId: string): string {
  if (!isCoinGeckoId(coinId)) {
    throw new MarketDataError("Invalid coin id", 400);
  }
  return encodeURIComponent(coinId);
}

/**
 * Fetch with timeout, rate limiting, and error handling
 * @param url - URL to fetch
 * @param timeout - Timeout in milliseconds
 * @param skipRateLimit - Skip internal rate limit check (for fallback APIs)
 * @returns Response object
 */
async function fetchWithTimeout(
  url: string,
  timeout = 10000,
  skipRateLimit = false,
): Promise<Response> {
  const isCoinGecko = isCoinGeckoUrl(url);
  const timeoutMs = isCoinGecko ? Math.min(timeout, COINGECKO_TIMEOUT_MS) : timeout;

  // Check rate limit before making request (only for primary CoinGecko API)
  if (!skipRateLimit && isCoinGecko && !canMakeRequest()) {
    throw new MarketDataError(
      "Rate limit exceeded. Please try again later.",
      429,
      true,
    );
  }

  try {
    if (!skipRateLimit && isCoinGecko) {
      recordRequest();
    }

    // Build headers — include CoinGecko demo API key when available
    const headers: Record<string, string> = {
      Accept: "application/json",
      "User-Agent": "FreeCryptoNews/2.0",
    };
    if (isCoinGecko && process.env.COINGECKO_API_KEY) {
      headers["x-cg-demo-api-key"] = process.env.COINGECKO_API_KEY;
    }

    // One retry on transient failures; CoinGecko failures open its breaker instead
    const response = await resilientFetchResponse(url, {
      service: serviceNameForUrl(url),
      timeoutMs,
      retries: isCoinGecko ? 0 : 1,
      headers,
      next: { revalidate: 120 }, // Next.js cache for 2 minutes
    });

    if (isCoinGecko && (response.status === 429 || response.status >= 500)) {
      const waitMs = openCoinGeckoBreaker(response.headers.get("retry-after"));
      console.warn(`CoinGecko answered ${response.status}, skipping it for ${waitMs / 1000}s`);
    }
    if (response.status === 429) {
      throw new MarketDataError("Rate limited by API", 429, true);
    }

    return response;
  } catch (error) {
    if ((error as Error).name === "AbortError") {
      if (isCoinGecko) openCoinGeckoBreaker();
      throw new MarketDataError(`Request timed out after ${timeoutMs}ms`, 504);
    }
    throw error;
  }
}

/** Statuses that mean "not from this address or without a key", not "try again" */
const REFUSED_STATUSES = new Set([401, 402, 403, 451]);
const REFUSED_PAUSE_MS = 10 * 60_000;
const RATE_LIMITED_PAUSE_MS = 60_000;

/** Fallback hosts that refused us, and when they may be tried again */
const pausedHosts = new Map<string, number>();

/**
 * JSON from a fallback provider, or null when it fails in any way. One attempt
 * within `timeoutMs`, body included. A host that refuses us (quota used up,
 * blocked region, missing key) is skipped for a while so it costs nothing.
 */
async function fetchFallbackJson<T>(
  url: string,
  timeoutMs = 2_500,
  extraHeaders: Record<string, string> = {},
): Promise<T | null> {
  const host = new URL(url).hostname;
  if ((pausedHosts.get(host) ?? 0) > Date.now()) return null;

  const request = async (): Promise<T | null> => {
    const response = await resilientFetchResponse(url, {
      service: serviceNameForUrl(url),
      timeoutMs,
      retries: 0,
      headers: {
        Accept: "application/json",
        "User-Agent": "FreeCryptoNews/2.0",
        ...extraHeaders,
      },
      next: { revalidate: 60 },
    });
    if (response.status === 429 || REFUSED_STATUSES.has(response.status)) {
      const pauseMs = response.status === 429 ? RATE_LIMITED_PAUSE_MS : REFUSED_PAUSE_MS;
      pausedHosts.set(host, Date.now() + pauseMs);
      console.warn(`${host} answered ${response.status}, skipping it for ${pauseMs / 1000}s`);
    }
    return response.ok ? ((await response.json()) as T) : null;
  };
  return withDeadline(request(), timeoutMs);
}

/** JSON from CoinGecko, or null when it is throttled, down or says no */
async function fetchCoinGeckoJson<T>(path: string): Promise<T | null> {
  if (!canMakeRequest()) return null;
  const response = await fetchWithTimeout(`${COINGECKO_BASE}${path}`, COINGECKO_TIMEOUT_MS);
  return response.ok ? ((await response.json()) as T) : null;
}

/** True only when the URL's host is coingecko.com or one of its subdomains */
function isCoinGeckoUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === "coingecko.com" || host.endsWith(".coingecko.com");
  } catch {
    return false;
  }
}

/** Map an upstream URL to its circuit-breaker service name */
function serviceNameForUrl(url: string): string {
  try {
    const host = new URL(url).hostname;
    if (host.includes("coingecko")) return "coingecko";
    if (host.includes("coinpaprika")) return "coinpaprika";
    if (host.includes("binance")) return "binance";
    if (host.includes("cryptocompare")) return "cryptocompare";
    return host.replace(/^(api|www)\./, "").replace(/\./g, "-");
  } catch {
    return "market-data";
  }
}

// =============================================================================
// COINGECKO API
// =============================================================================

/**
 * Get simple prices for major coins (fast endpoint)
 * @returns Simple price data for BTC, ETH, and SOL
 */
export async function getSimplePrices(): Promise<SimplePrices> {
  if (IS_BUILD) {
    return {
      bitcoin: { usd: 0, usd_24h_change: 0 },
      ethereum: { usd: 0, usd_24h_change: 0 },
      solana: { usd: 0, usd_24h_change: 0 },
    };
  }
  const cacheKey = "simple-prices";
  const cached = getCached<SimplePrices>(cacheKey);
  if (cached) return cached.data;

  try {
    const response = await fetchWithTimeout(
      `${COINGECKO_BASE}/simple/price?ids=bitcoin,ethereum,solana&vs_currencies=usd&include_24hr_change=true`,
    );

    if (!response.ok) {
      throw new Error("Failed to fetch prices");
    }

    const data = await response.json();
    setCache(cacheKey, data, CACHE_TTL.prices);
    return data;
  } catch (error) {
    console.error("Error fetching simple prices:", error);
    const fallback = await getSimplePricesFallback();
    if (fallback.bitcoin.usd > 0) return fallback;
    return getStale<SimplePrices>(cacheKey) ?? fallback;
  }
}

/**
 * Get prices for specific coins
 * @param coinIds - Array of coin IDs to fetch
 * @param vsCurrency - Target currency (default: 'usd')
 * @returns Price data for requested coins
 */
export async function getPricesForCoins(
  coinIds: string[],
  vsCurrency = "usd",
): Promise<
  Record<string, { price: number; change_24h: number; last_updated: string }>
> {
  const validIds = [...new Set(coinIds.filter(isCoinGeckoId))];
  if (validIds.length === 0 || !/^[a-z0-9]{2,10}$/i.test(vsCurrency)) return {};
  const ids = validIds.join(",");
  const cacheKey = `prices-${ids}-${vsCurrency}`;
  const cached =
    getCached<
      Record<
        string,
        { price: number; change_24h: number; last_updated: string }
      >
    >(cacheKey);
  if (cached) return cached.data;

  try {
    const response = await fetchWithTimeout(
      `${COINGECKO_BASE}/simple/price?ids=${encodeURIComponent(ids)}&vs_currencies=${encodeURIComponent(vsCurrency)}&include_24hr_change=true&include_last_updated_at=true`,
    );

    if (!response.ok) {
      throw new Error("Failed to fetch prices");
    }

    const data = await response.json();

    // Transform to consistent format
    const result: Record<
      string,
      { price: number; change_24h: number; last_updated: string }
    > = {};
    for (const coinId of validIds) {
      if (data[coinId]) {
        result[coinId] = {
          price: data[coinId][vsCurrency] || 0,
          change_24h: data[coinId][`${vsCurrency}_24h_change`] || 0,
          last_updated: data[coinId].last_updated_at
            ? new Date(data[coinId].last_updated_at * 1000).toISOString()
            : new Date().toISOString(),
        };
      }
    }

    setCache(cacheKey, result, CACHE_TTL.prices);
    return result;
  } catch (error) {
    console.error("Error fetching prices for coins:", error);
    // Try Binance fallback for major coins
    const fallback =
      vsCurrency.toLowerCase() === "usd" ? await getPricesFromBinanceFallback(validIds) : {};
    if (Object.keys(fallback).length > 0) return fallback;
    return getStale<typeof fallback>(cacheKey) ?? {};
  }
}

/**
 * Fallback: Get prices from Binance API
 * Only works for coins with USDT pairs on Binance
 */
async function getPricesFromBinanceFallback(
  coinIds: string[],
): Promise<
  Record<string, { price: number; change_24h: number; last_updated: string }>
> {
  const tickers = await getBinanceTickers();
  const result: Record<
    string,
    { price: number; change_24h: number; last_updated: string }
  > = {};
  for (const coinId of coinIds) {
    const ticker = tickers?.get(binanceSymbol(coinId) ?? "");
    if (!ticker) continue;
    result[coinId] = {
      price: ticker.price,
      change_24h: ticker.change24h,
      last_updated: new Date().toISOString(),
    };
  }
  return result;
}

/**
 * Get real-time price from multiple sources with fallback
 * Uses Binance for real-time, CoinGecko for accuracy
 */
export async function getRealTimePrice(
  symbol: string,
): Promise<{ price: number; source: string } | null> {
  const symbolUpper = symbol.toUpperCase();
  // Ticker symbols are alphanumeric; anything else would alter the query string
  if (!/^[A-Z0-9]{1,20}$/.test(symbolUpper)) return null;
  const binanceSymbol = `${symbolUpper}USDT`;

  // Try Binance first (fastest, most real-time)
  try {
    const response = await fetchWithTimeout(
      `${BINANCE_BASE}/ticker/price?symbol=${binanceSymbol}`,
    );
    if (response.ok) {
      const data = await response.json();
      return { price: parseFloat(data.price), source: "binance" };
    }
  } catch {
    // Continue to fallback
  }

  // Try CryptoCompare as second option
  try {
    const response = await fetchWithTimeout(
      `${CRYPTOCOMPARE_BASE}/price?fsym=${symbolUpper}&tsyms=USD`,
    );
    if (response.ok) {
      const data = await response.json();
      if (data.USD) {
        return { price: data.USD, source: "cryptocompare" };
      }
    }
  } catch {
    // Continue to fallback
  }

  // Fall back to CoinGecko
  try {
    const idMap: Record<string, string> = {
      BTC: "bitcoin",
      ETH: "ethereum",
      SOL: "solana",
      XRP: "ripple",
      ADA: "cardano",
      DOGE: "dogecoin",
      DOT: "polkadot",
      AVAX: "avalanche-2",
      LINK: "chainlink",
    };
    const coinId = idMap[symbolUpper];
    if (coinId) {
      const response = await fetchWithTimeout(
        `${COINGECKO_BASE}/simple/price?ids=${coinId}&vs_currencies=usd`,
      );
      if (response.ok) {
        const data = await response.json();
        if (data[coinId]?.usd) {
          return { price: data[coinId].usd, source: "coingecko" };
        }
      }
    }
  } catch {
    // All sources failed
  }

  return null;
}

/**
 * CoinGecko id -> Binance base asset, for coins with a USDT pair. Generated on
 * 2026-12-28 from live data: the pair was trading and its price was within 2%
 * of CoinGecko's, so a reused ticker cannot map to the wrong coin.
 */
const BINANCE_BASE_ASSETS: Record<string, string> = {
  bitcoin: "BTC",
  ethereum: "ETH",
  "usd-coin": "USDC",
  binancecoin: "BNB",
  ripple: "XRP",
  solana: "SOL",
  tron: "TRX",
  hyperliquid: "HYPE",
  zcash: "ZEC",
  usds: "USDS",
  dogecoin: "DOGE",
  chainlink: "LINK",
  "ethena-usde": "USDE",
  cardano: "ADA",
  stellar: "XLM",
  "bitcoin-cash": "BCH",
  litecoin: "LTC",
  "ripple-usd": "RLUSD",
  "tether-gold": "XAUT",
  near: "NEAR",
  uniswap: "UNI",
  "avalanche-2": "AVAX",
  sui: "SUI",
  bittensor: "TAO",
  "the-open-network": "GRAM",
  "hedera-hashgraph": "HBAR",
  "usd1-wlfi": "USD1",
  "shiba-inu": "SHIB",
  ethena: "ENA",
  "quant-network": "QNT",
  pepe: "PEPE",
  "pax-gold": "PAXG",
  aave: "AAVE",
  "pump-fun": "PUMP",
  just: "JST",
  morpho: "MORPHO",
  sky: "SKY",
  "aster-2": "ASTER",
  "worldcoin-wld": "WLD",
  algorand: "ALGO",
  polkadot: "DOT",
  "internet-computer": "ICP",
  "ethereum-classic": "ETC",
  "ondo-finance": "ONDO",
  arbitrum: "ARB",
  "jupiter-exchange-solana": "JUP",
  "midnight-3": "NIGHT",
  "polygon-ecosystem-token": "POL",
  "pancakeswap-token": "CAKE",
  "render-token": "RENDER",
  nexo: "NEXO",
  "injective-protocol": "INJ",
  cosmos: "ATOM",
  "true-usd": "TUSD",
  starknet: "STRK",
  dash: "DASH",
  layerzero: "ZRO",
  filecoin: "FIL",
  vechain: "VET",
  raydium: "RAY",
  "ether-fi": "ETHFI",
  blockstack: "STX",
  aero: "AERO",
  "pyth-network": "PYTH",
  aptos: "APT",
  "official-trump": "TRUMP",
  "first-digital-usd": "FDUSD",
  "sun-token": "SUN",
  monad: "MON",
  celestia: "TIA",
  "curve-dao-token": "CRV",
  "virtual-protocol": "VIRTUAL",
  tezos: "XTZ",
  sentient: "SENT",
  "sei-network": "SEI",
  "terra-luna": "LUNC",
  "kite-2": "KITE",
  "pudgy-penguins": "PENGU",
  "fetch-ai": "FET",
  "lido-dao": "LDO",
  gnosis: "GNO",
  "world-liberty-financial": "WLFI",
  bonk: "BONK",
  pendle: "PENDLE",
  "nvidia-bstocks": "NVDAB",
  kaia: "KAIA",
  thorchain: "RUNE",
  "conflux-token": "CFX",
  "the-graph": "GRT",
  floki: "FLOKI",
  optimism: "OP",
  decred: "DCR",
  arweave: "AR",
  "falcon-finance-ff": "FF",
  jasmycoin: "JASMY",
  "circle-internet-group-bstock": "CRCLB",
  plasma: "XPL",
  "spacex-bstocks-tokenized-stock": "SPCXB",
  "ethereum-name-service": "ENS",
  iota: "IOTA",
  "sonic-3": "S",
  dogwifcoin: "WIF",
  "predict-fun": "PREDICT",
  kamino: "KMNO",
  "theta-token": "THETA",
  "trust-wallet-token": "TWT",
  "basic-attention-token": "BAT",
  "compound-governance-token": "COMP",
  neo: "NEO",
  vaulta: "A",
  "axie-infinity": "AXS",
  ecash: "XEC",
  meteora: "MET",
  "jito-governance-token": "JTO",
  decentraland: "MANA",
  maker: "MKR",
};

/** Ids callers use that are not (or no longer) CoinGecko's own */
const COIN_ID_ALIASES: Record<string, string> = {
  avalanche: "avalanche-2",
  "binance-coin": "binancecoin",
  "matic-network": "polygon-ecosystem-token",
  "near-protocol": "near",
  polygon: "polygon-ecosystem-token",
  shiba: "shiba-inu",
  toncoin: "the-open-network",
};

/** Binance USDT pair for a coin id ("bitcoin" -> "BTCUSDT"), if it has one */
function binanceSymbol(coinId: string): string | undefined {
  const base = BINANCE_BASE_ASSETS[COIN_ID_ALIASES[coinId] ?? coinId];
  return base && `${base}USDT`;
}

/** Binance's market-data mirror first: api.binance.com answers 451 to US hosts */
const BINANCE_HOSTS = ["https://data-api.binance.vision/api/v3", BINANCE_BASE];

async function fetchBinanceJson<T>(path: string): Promise<T | null> {
  for (const base of BINANCE_HOSTS) {
    const data = await fetchFallbackJson<T>(`${base}${path}`, 2_000);
    if (data !== null) return data;
  }
  return null;
}

interface BinanceTicker {
  price: number;
  change24h: number;
  high24h: number;
  low24h: number;
  quoteVolume: number;
}

/** 24h stats for every Binance pair by symbol, or null when Binance is down */
async function getBinanceTickers(): Promise<Map<string, BinanceTicker> | null> {
  return loadCached("binance-tickers", CACHE_TTL.prices, [
    async () => {
      const rows = await fetchBinanceJson<
        Array<{
          symbol: string;
          openPrice: string;
          highPrice: string;
          lowPrice: string;
          lastPrice: string;
          quoteVolume: string;
        }>
      >("/ticker/24hr?type=MINI");
      if (!Array.isArray(rows) || rows.length === 0) return null;
      const tickers = new Map<string, BinanceTicker>();
      for (const row of rows) {
        const price = parseFloat(row.lastPrice);
        const open = parseFloat(row.openPrice);
        const quoteVolume = parseFloat(row.quoteVolume);
        // A pair without volume is delisted and its price is frozen
        if (!(price > 0) || !(quoteVolume > 0)) continue;
        tickers.set(row.symbol, {
          price,
          change24h: open > 0 ? ((price - open) / open) * 100 : 0,
          high24h: parseFloat(row.highPrice),
          low24h: parseFloat(row.lowPrice),
          quoteVolume,
        });
      }
      return tickers.size > 0 ? tickers : null;
    },
  ]);
}

/** Absolute 24h change implied by the current price and a percentage */
function priceChange24h(price: number, percent: number): number {
  return percent > -100 ? price - price / (1 + percent / 100) : 0;
}

interface PaprikaTicker {
  id: string;
  symbol: string;
  name: string;
  rank: number;
  total_supply?: number | null;
  max_supply?: number | null;
  last_updated?: string;
  quotes?: {
    USD?: {
      price?: number;
      market_cap?: number;
      volume_24h?: number;
      percent_change_1h?: number;
      percent_change_24h?: number;
      percent_change_7d?: number;
      percent_change_30d?: number;
      ath_price?: number | null;
      ath_date?: string | null;
      percent_from_price_ath?: number | null;
    };
  };
}

/** `id` overrides the derived CoinGecko id when the caller already knows it */
function paprikaToTokenPrice(coin: PaprikaTicker, id = paprikaToGeckoId(coin.id)): TokenPrice {
  const usd = coin.quotes?.USD ?? {};
  const price = usd.price || 0;
  const marketCap = usd.market_cap || 0;
  const change24h = usd.percent_change_24h || 0;
  return {
    id,
    symbol: coin.symbol.toLowerCase(),
    name: coin.name,
    image: `https://static.coinpaprika.com/coin/${coin.id}/logo.png`,
    current_price: price,
    market_cap: marketCap,
    market_cap_rank: coin.rank,
    total_volume: usd.volume_24h || 0,
    price_change_24h: priceChange24h(price, change24h),
    price_change_percentage_24h: change24h,
    price_change_percentage_1h_in_currency: usd.percent_change_1h,
    price_change_percentage_7d_in_currency: usd.percent_change_7d,
    price_change_percentage_30d_in_currency: usd.percent_change_30d,
    // CoinPaprika's free tier dropped circulating supply; market cap implies it
    circulating_supply: price > 0 ? marketCap / price : 0,
    total_supply: coin.total_supply || null,
    max_supply: coin.max_supply || null,
    ath: usd.ath_price ?? 0,
    ath_change_percentage: usd.percent_from_price_ath ?? 0,
    ath_date: usd.ath_date ?? undefined,
    last_updated: coin.last_updated ?? new Date().toISOString(),
  };
}

/** CoinLore/DefiLlama row as a TokenPrice; they have no all-time-high data */
function keylessToTokenPrice(coin: KeylessMarketCoin): TokenPrice {
  const change24h = coin.price_change_percentage_24h ?? 0;
  return {
    id: coin.id,
    symbol: coin.symbol,
    name: coin.name,
    image: coin.image || undefined,
    current_price: coin.current_price,
    market_cap: coin.market_cap ?? 0,
    market_cap_rank: coin.market_cap_rank ?? 0,
    total_volume: coin.total_volume ?? 0,
    price_change_24h: priceChange24h(coin.current_price, change24h),
    price_change_percentage_24h: change24h,
    price_change_percentage_1h_in_currency: coin.price_change_percentage_1h_in_currency,
    price_change_percentage_7d_in_currency: coin.price_change_percentage_7d_in_currency,
    circulating_supply: coin.circulating_supply ?? 0,
    total_supply: coin.total_supply ?? null,
    max_supply: coin.max_supply ?? null,
    ath: 0,
    ath_change_percentage: 0,
    last_updated: coin.last_updated,
  };
}

/** Binance pair as a TokenPrice; an exchange knows no market cap or supply */
function binanceToTokenPrice(id: string, base: string, ticker: BinanceTicker, rank = 0): TokenPrice {
  const name = id
    .replace(/-\d+$/, "")
    .split("-")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
  return {
    id,
    symbol: base.toLowerCase(),
    name,
    current_price: ticker.price,
    market_cap: 0,
    market_cap_rank: rank,
    total_volume: ticker.quoteVolume,
    price_change_24h: priceChange24h(ticker.price, ticker.change24h),
    price_change_percentage_24h: ticker.change24h,
    high_24h: ticker.high24h,
    low_24h: ticker.low24h,
    circulating_supply: 0,
    total_supply: null,
    max_supply: null,
    ath: 0,
    ath_change_percentage: 0,
    last_updated: new Date().toISOString(),
  };
}

/** Largest list one CoinGecko page returns; every caller gets a slice of it */
const TOP_COINS_COUNT = 250;
const TOP_COINS_KEY = "top-coins";

/**
 * TTL by provider. CoinPaprika's free quota is 60 requests an hour, so its
 * answer has to last longer than a live price normally would.
 */
const TOP_COINS_TTL = [CACHE_TTL.prices, 180, 60, CACHE_TTL.prices];

/** The top 250 coins from the first provider that has them, or null */
function loadTopCoins(): Promise<TokenPrice[] | null> {
  const nonEmpty = (coins: TokenPrice[]) => (coins.length > 0 ? coins : null);
  return loadCached<TokenPrice[]>(TOP_COINS_KEY, (index) => TOP_COINS_TTL[index], [
    async () => {
      const rows = await fetchCoinGeckoJson<TokenPrice[]>(
        `/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=${TOP_COINS_COUNT}&page=1&sparkline=true&price_change_percentage=1h%2C7d%2C30d%2C60d%2C90d`,
      );
      return Array.isArray(rows) ? nonEmpty(rows) : null;
    },
    async () => {
      const rows = await fetchFallbackJson<PaprikaTicker[]>(
        `${COINPAPRIKA_BASE}/tickers?limit=${TOP_COINS_COUNT}`,
      );
      if (!Array.isArray(rows)) return null;
      return nonEmpty(
        rows
          .filter((coin) => (coin.quotes?.USD?.price ?? 0) > 0)
          .map((coin) => paprikaToTokenPrice(coin)),
      );
    },
    async () =>
      nonEmpty(
        (await getKeylessMarketCoins({ perPage: TOP_COINS_COUNT }))
          .filter((coin) => coin.current_price > 0)
          .map(keylessToTokenPrice),
      ),
    async () => {
      const tickers = await getBinanceTickers();
      if (!tickers) return null;
      return nonEmpty(
        Object.entries(BINANCE_BASE_ASSETS)
          .flatMap(([id, base]) => {
            const ticker = tickers.get(`${base}USDT`);
            return ticker ? [{ id, base, ticker }] : [];
          })
          .sort((a, b) => b.ticker.quoteVolume - a.ticker.quoteVolume)
          .map(({ id, base, ticker }, i) => binanceToTokenPrice(id, base, ticker, i + 1)),
      );
    },
  ]);
}

/**
 * Get top coins by market cap
 *
 * CoinGecko, then CoinPaprika, CoinLore and Binance USDT pairs, then
 * last-known-good data (`isStale` tells). Empty only when all of them fail.
 * @param limit - Number of coins to fetch (max 250)
 * @returns Array of top coins sorted by market cap
 */
export async function getTopCoins(limit = 50): Promise<TokenPrice[]> {
  if (IS_BUILD) return [];
  const coins = await loadTopCoins();
  if (!coins) return [];
  const top = coins.slice(0, limit);
  return isStale(coins) ? markStale(top) : top;
}

/**
 * Get trending coins
 * @returns Array of trending coins
 */
export async function getTrending(): Promise<TrendingCoin[]> {
  if (IS_BUILD) return [];
  const cacheKey = "trending";
  const cached = getCached<TrendingCoin[]>(cacheKey);
  if (cached) return cached.data;

  try {
    const response = await fetchWithTimeout(
      `${COINGECKO_BASE}/search/trending`,
    );

    if (!response.ok) {
      throw new Error("Failed to fetch trending");
    }

    const data = await response.json();
    const trending = data.coins.map((c: { item: TrendingCoin }) => c.item);
    setCache(cacheKey, trending, CACHE_TTL.global);
    return trending;
  } catch (error) {
    console.error("Error fetching trending:", error);
    return getStale<TrendingCoin[]>(cacheKey) ?? (await getTrendingFallback());
  }
}

/** Coins always listed in the dominance breakdown, whatever their rank */
const DOMINANCE_SYMBOLS = new Set(["btc", "eth", "usdt", "sol", "bnb", "xrp"]);

/**
 * Turn a fallback provider's totals into CoinGecko's `/global` shape. Those
 * providers report at most BTC and ETH dominance and no exchange count, so the
 * rest is worked out from the top-coins list and the exchange list.
 */
async function buildGlobalMarketData(totals: {
  marketCapUsd: number;
  volumeUsd: number;
  change24h: number;
  coins: number;
  dominance: Record<string, number>;
}): Promise<GlobalMarketData | null> {
  if (!(totals.marketCapUsd > 0)) return null;

  const [topCoins, exchanges] = await Promise.all([
    withDeadline(loadTopCoins(), 1_800),
    withDeadline(loadFallbackExchanges(), 1_800),
  ]);

  const shares: Record<string, number> = {};
  for (const [i, coin] of (topCoins ?? []).entries()) {
    if (i >= 10 && !DOMINANCE_SYMBOLS.has(coin.symbol)) continue;
    const share = (coin.market_cap / totals.marketCapUsd) * 100;
    // The first coin with a ticker is the largest one, so keep it
    if (share > 0 && share < 100 && !(coin.symbol in shares)) shares[coin.symbol] = share;
  }
  for (const [symbol, share] of Object.entries(totals.dominance)) {
    if (share > 0) shares[symbol] = share;
  }

  return {
    active_cryptocurrencies: totals.coins,
    markets:
      exchanges?.activeCount ??
      (cache.get("global") as CacheEntry<GlobalMarketData> | undefined)?.data.markets ??
      0,
    total_market_cap: { usd: totals.marketCapUsd },
    total_volume: { usd: totals.volumeUsd },
    market_cap_percentage: Object.fromEntries(
      Object.entries(shares).sort(([, a], [, b]) => b - a),
    ),
    market_cap_change_percentage_24h_usd: totals.change24h,
    updated_at: Math.floor(Date.now() / 1000),
  };
}

/**
 * Get global market data
 *
 * CoinGecko, then CoinPaprika, then CoinLore, then last-known-good data.
 * @returns Global cryptocurrency market statistics, or null when all fail
 */
export async function getGlobalMarketData(): Promise<GlobalMarketData | null> {
  if (IS_BUILD) return null;
  return loadCached<GlobalMarketData>("global", CACHE_TTL.global, [
    async () => {
      const body = await fetchCoinGeckoJson<{ data?: GlobalMarketData }>("/global");
      return body?.data && body.data.total_market_cap?.usd > 0 ? body.data : null;
    },
    async () => {
      const d = await fetchFallbackJson<{
        market_cap_usd?: number;
        volume_24h_usd?: number;
        bitcoin_dominance_percentage?: number;
        cryptocurrencies_number?: number;
        market_cap_change_24h?: number;
      }>(`${COINPAPRIKA_BASE}/global`);
      return (
        d &&
        buildGlobalMarketData({
          marketCapUsd: d.market_cap_usd ?? 0,
          volumeUsd: d.volume_24h_usd ?? 0,
          change24h: d.market_cap_change_24h ?? 0,
          coins: d.cryptocurrencies_number ?? 0,
          dominance: { btc: d.bitcoin_dominance_percentage ?? 0 },
        })
      );
    },
    async () => {
      const [d] =
        (await fetchFallbackJson<
          Array<{
            coins_count?: number;
            total_mcap?: number;
            total_volume?: number;
            btc_d?: string;
            eth_d?: string;
            mcap_change?: string;
          }>
        >(`${COINLORE_BASE}/global/`)) ?? [];
      return d
        ? buildGlobalMarketData({
            marketCapUsd: d.total_mcap ?? 0,
            volumeUsd: d.total_volume ?? 0,
            change24h: parseFloat(d.mcap_change ?? "") || 0,
            coins: d.coins_count ?? 0,
            dominance: {
              btc: parseFloat(d.btc_d ?? "") || 0,
              eth: parseFloat(d.eth_d ?? "") || 0,
            },
          })
        : null;
    },
  ]);
}

/**
 * Get coin details
 * @param coinId - CoinGecko coin ID
 * @returns Detailed coin information
 */
export async function getCoinDetails(coinId: string) {
  const cacheKey = `coin-${coinId}`;
  const cached = getCached<Record<string, unknown>>(cacheKey);
  if (cached) return cached.data;

  try {
    const response = await fetchWithTimeout(
      // Full payload in ONE call: market data (with multi-window % changes),
      // exchange tickers, developer/GitHub stats, community stats, sentiment
      // votes, categories, and links. Surfaced on the coin detail page.
      `${COINGECKO_BASE}/coins/${coinGeckoIdPath(coinId)}?localization=false&tickers=true&market_data=true&community_data=true&developer_data=true&sparkline=false&price_change_percentage=1h%2C24h%2C7d%2C14d%2C30d%2C1y`,
      5000, // 5 s: leaves budget for the CoinPaprika and keyless fallbacks within maxDuration
    );

    if (!response.ok) {
      console.warn(`CoinGecko failed for ${coinId}, trying CoinPaprika...`);
      const paprikaResult = await getCoinDetailsFallback(coinId);
      if (paprikaResult) return paprikaResult;
      console.warn(`CoinPaprika failed for ${coinId}, trying keyless sources...`);
      return (await getCoinDetailsKeyless(coinId)) ?? getStale<Record<string, unknown>>(cacheKey);
    }

    const data = await response.json();
    setCache(cacheKey, data, CACHE_TTL.global);
    return data;
  } catch (error) {
    console.error("Error fetching coin details:", error);
    // Fallback chain: CoinPaprika, then the keyless DefiLlama/CoinLore sources
    const paprikaResult = await getCoinDetailsFallback(coinId);
    if (paprikaResult) return paprikaResult;
    return (await getCoinDetailsKeyless(coinId)) ?? getStale<Record<string, unknown>>(cacheKey);
  }
}

/**
 * CoinPaprika id mappings and helpers.
 */
// CoinPaprika uses different IDs than CoinGecko.
// Note: the keyless fallback (DefiLlama prices) covers ANY coin without a map.
// This map just gives richer data (ATH, supply, links) from CoinPaprika for top coins.
const GECKO_TO_PAPRIKA: Record<string, string> = {
      // --- Tier 1: Top 10 ---
      bitcoin: "btc-bitcoin",
      ethereum: "eth-ethereum",
      tether: "usdt-tether",
      binancecoin: "bnb-binance-coin",
      "usd-coin": "usdc-usd-coin",
      ripple: "xrp-xrp",
      solana: "sol-solana",
      "staked-ether": "steth-lido-staked-ether",
      dogecoin: "doge-dogecoin",
      "the-open-network": "ton-the-open-network",
      toncoin: "ton-the-open-network",
      // --- Tier 2: Top 11-30 ---
      cardano: "ada-cardano",
      "shiba-inu": "shib-shiba-inu",
      "wrapped-bitcoin": "wbtc-wrapped-bitcoin",
      avalanche: "avax-avalanche",
      "avalanche-2": "avax-avalanche",
      chainlink: "link-chainlink",
      "bitcoin-cash": "bch-bitcoin-cash",
      polkadot: "dot-polkadot",
      litecoin: "ltc-litecoin",
      "leo-token": "leo-leo-token",
      uniswap: "uni-uniswap",
      "near-protocol": "near-near-protocol",
      near: "near-near-protocol",
      "dai-2": "dai-dai",
      dai: "dai-dai",
      polygon: "matic-polygon",
      "matic-network": "matic-polygon",
      pepe: "pepe-pepe",
      kaspa: "kas-kaspa",
      // --- Tier 3: Top 31-60 ---
      tron: "trx-tron",
      "internet-computer": "icp-internet-computer",
      "ethereum-classic": "etc-ethereum-classic",
      monero: "xmr-monero",
      cosmos: "atom-cosmos",
      aptos: "apt-aptos",
      stellar: "xlm-stellar",
      "render-token": "rndr-render-token",
      render: "rndr-render-token",
      "hedera-hashgraph": "hbar-hedera",
      hbar: "hbar-hedera",
      filecoin: "fil-filecoin",
      immutable: "imx-immutable-x",
      "immutable-x": "imx-immutable-x",
      optimism: "op-optimism",
      arbitrum: "arb-arbitrum",
      vechain: "vet-vechain",
      "injective-protocol": "inj-injective-protocol",
      injective: "inj-injective-protocol",
      "fetch-ai": "fet-fetch-ai",
      "artificial-superintelligence-alliance": "fet-fetch-ai",
      okb: "okb-okb",
      sui: "sui-sui",
      celestia: "tia-celestia",
      "sei-network": "sei-sei-network",
      sei: "sei-sei-network",
      algorand: "algo-algorand",
      // --- Tier 4: Top 61-100 ---
      apecoin: "ape-apecoin",
      aave: "aave-aave",
      maker: "mkr-maker",
      "the-sandbox": "sand-the-sandbox",
      decentraland: "mana-decentraland",
      "pancakeswap-token": "cake-pancakeswap",
      "curve-dao-token": "crv-curve-dao-token",
      "lido-dao": "ldo-lido-dao",
      "worldcoin-wld": "wld-worldcoin",
      wld: "wld-worldcoin",
      "floki-inu": "floki-floki-inu",
      floki: "floki-floki-inu",
      bonk: "bonk-bonk",
      dogwifhat: "wif-dogwifhat",
      wif: "wif-dogwifhat",
      gala: "gala-gala",
      "axie-infinity": "axs-axie-infinity",
      "theta-token": "theta-theta-token",
      flow: "flow-flow",
      chiliz: "chz-chiliz",
      kava: "kava-kava",
      thorchain: "rune-thorchain",
      osmosis: "osmo-osmosis",
      "dydx-chain": "dydx-dydx",
      helium: "hnt-helium",
      "crypto-com-chain": "cro-crypto-com-chain",
      cronos: "cro-crypto-com-chain",
      kusama: "ksm-kusama",
      "elrond-erd-2": "egld-elrond",
      multiversx: "egld-elrond",
      harmony: "one-harmony",
      "mina-protocol": "mina-mina-protocol",
      "bitcoin-sv": "bsv-bitcoin-sv",
      zcash: "zec-zcash",
      iota: "miota-iota",
      neo: "neo-neo",
      dash: "dash-dash",
      // --- Tier 5: DeFi & Web3 ---
      compound: "comp-compound",
      sushi: "sushi-sushiswap",
      "yearn-finance": "yfi-yearn-finance",
      "synthetix-network-token": "snx-synthetix-network-token",
      synthetix: "snx-synthetix-network-token",
      "0x": "zrx-0x",
      loopring: "lrc-loopring",
      "basic-attention-token": "bat-basic-attention-token",
      "the-graph": "grt-the-graph",
      "ocean-protocol": "ocean-ocean-protocol",
      decred: "dcr-decred",
      ontology: "ont-ontology",
      enjincoin: "enj-enjincoin",
      storj: "storj-storj",
      "blur-token": "blur-blur",
      blur: "blur-blur",
      "mask-network": "mask-mask-network",
      gmx: "gmx-gmx",
      raydium: "ray-raydium",
      "jito-governance-token": "jto-jito",
      jito: "jto-jito",
      // --- Tier 6: Stablecoins & wrapped ---
      trueusd: "tusd-trueusd",
      "pax-gold": "paxg-pax-gold",
      frax: "frax-frax",
      "bitcoin-gold": "btg-bitcoin-gold",
      waves: "waves-waves",
      nano: "nano-nano",
      digibyte: "dgb-digibyte",
      wax: "waxp-wax",
};

/**
 * CoinPaprika ids whose CoinGecko id is neither the name slug nor the entry
 * above. Checked on 2026-12-28 against both providers' top 250: same ticker,
 * price within 3%. Several keys above are aliases that people type but
 * CoinGecko does not use ("wld", "multiversx"), so this table wins over them.
 */
const PAPRIKA_TO_GECKO_OVERRIDES: Record<string, string> = {
  "usd1-usd1": "usd1-wlfi",
  "cro-cryptocom-chain": "crypto-com-chain",
  "qnt-quant": "quant-network",
  "aave-new": "aave",
  "rain-rain-protocol": "rain",
  "htx-htx": "htx-dao",
  "pump-pumpfun": "pump-fun",
  "wld-worldcoin": "worldcoin-wld",
  "ondo-ondo": "ondo-finance",
  "eurcv-eur-coinvertible": "societe-generale-forge-eurcv",
  "aster-aster": "aster-2",
  "jup-jupiter-exchange-token": "jupiter-exchange-solana",
  "night-midnight2": "midnight-3",
  "rndr-render-token": "render-token",
  "xdc-xdc-network": "xdce-crowd-sale",
  "inj-injective-protocol": "injective-protocol",
  "tusd-trueusd": "true-usd",
  "kcs-kucoin-token": "kucoin-shares",
  "bttc-bittorrent-chain": "bittorrent",
  "flr-flare-network": "flare-networks",
  "stx-stacks": "blockstack",
  "ethfi-etherfi": "ether-fi",
  "bsv-bitcoin-sv": "bitcoin-cash-sv",
  "sun-sun": "sun-token",
  "stable-stable": "stable-2",
  usat: "usa",
  "sei-sei": "sei-network",
  "beam-beam-eth": "beam-2",
  "luna-terra": "terra-luna",
  "wlfi-official-world-liberty-financial": "world-liberty-financial",
  "cap-cap-2": "cap-4",
  "nvdax-nvidia-tokenized-stock-xstock": "nvidia-xstock",
  "cfx-conflux-network": "conflux-token",
  "vsn-vision": "vision-3",
  "ff-falcon-finance": "falcon-finance-ff",
  "gmt-gomining-token": "gmt-token",
  "spcxb-spacex-tokenized-bstocks": "spacex-bstocks-tokenized-stock",
  "cash-cash": "cash-4",
  "soon-soon-1": "soon-2",
  "crvusd-curvefi-usd-stablecoin": "crvusd",
  "useless-useless-coin": "useless-3",
  "predict-predictfun": "predict-fun",
  "kmno-kamino-finance": "kamino",
  "crclx-circle-tokenized-stock-xstock": "circle-xstock",
  "xcn-chain": "chain-2",
  "comp-compoundd": "compound-governance-token",
  "jto-jito": "jito-governance-token",
  "s-sonic": "sonic-3",
  "cc-cloudchat": "canton-network",
  "kite-kite-ai": "kite-2",
  "zec-zcash-token": "zcash",
  "aero-aerodrome-finance": "aero",
  "egld-elrond": "elrond-erd-2",
  "wif-dogwifhat": "dogwifcoin",
  "matic-polygon": "matic-network",
  "snx-synthetix-network-token": "havven",
};

/** Inverse map: CoinPaprika id -> CoinGecko id. */
const PAPRIKA_TO_GECKO: Record<string, string> = {
  ...Object.fromEntries(
    Object.entries(GECKO_TO_PAPRIKA).map(([gecko, paprika]) => [paprika, gecko]),
  ),
  ...PAPRIKA_TO_GECKO_OVERRIDES,
};

/**
 * Convert a CoinPaprika id to its CoinGecko equivalent.
 *
 * CoinPaprika ids are "<symbol>-<name-slug>" ("btc-bitcoin"). Mapped coins use
 * the exact table; unmapped ones fall back to the name-slug portion, which
 * matches the CoinGecko id for the vast majority of coins. Only call this with
 * ids that came FROM CoinPaprika — CoinGecko ids also contain dashes
 * ("usd-coin") and must not be stripped.
 */
export function paprikaToGeckoId(paprikaId: string): string {
  const mapped = PAPRIKA_TO_GECKO[paprikaId];
  if (mapped) return mapped;
  const dash = paprikaId.indexOf("-");
  return dash > 0 ? paprikaId.slice(dash + 1) : paprikaId;
}

/**
 * Fallback: Get coin details from CoinPaprika API
 * @param coinId - CoinGecko-style coin ID (mapped to CoinPaprika format)
 * @returns Coin details in CoinGecko-compatible format
 */
async function getCoinDetailsFallback(
  coinId: string,
): Promise<Record<string, unknown> | null> {
  try {
    const paprikaId = GECKO_TO_PAPRIKA[coinId];

    // If no known mapping, don't attempt CoinPaprika (bad IDs always 404)
    if (!paprikaId) {
      return null;
    }

    // Fetch coin info and ticker in parallel
    const [coinResponse, tickerResponse] = await Promise.all([
      fetchWithTimeout(`${COINPAPRIKA_BASE}/coins/${paprikaId}`, 5000, true),
      fetchWithTimeout(`${COINPAPRIKA_BASE}/tickers/${paprikaId}`, 5000, true),
    ]);

    if (!coinResponse.ok || !tickerResponse.ok) {
      console.error(`CoinPaprika fallback also failed for ${coinId}`);
      return null;
    }

    const [coinInfo, tickerInfo] = await Promise.all([
      coinResponse.json(),
      tickerResponse.json(),
    ]);

    // Transform to CoinGecko-compatible format
    const quotes = tickerInfo.quotes?.USD || {};

    const result = {
      id: coinId,
      symbol: coinInfo.symbol?.toLowerCase() || coinId,
      name: coinInfo.name || coinId,
      image: {
        large:
          coinInfo.logo ||
          `https://static.coinpaprika.com/coin/${paprikaId}/logo.png`,
        small:
          coinInfo.logo ||
          `https://static.coinpaprika.com/coin/${paprikaId}/logo.png`,
        thumb:
          coinInfo.logo ||
          `https://static.coinpaprika.com/coin/${paprikaId}/logo.png`,
      },
      market_cap_rank: tickerInfo.rank || null,
      categories: coinInfo.tags?.map((t: { name: string }) => t.name) || [],
      description: { en: coinInfo.description || "" },
      links: {
        homepage: coinInfo.links?.website ? [coinInfo.links.website] : [],
        blockchain_site: coinInfo.links?.explorer
          ? [coinInfo.links.explorer]
          : [],
        twitter_screen_name:
          coinInfo.links?.twitter?.[0]?.replace("https://twitter.com/", "") ||
          "",
        subreddit_url: coinInfo.links?.reddit?.[0] || "",
      },
      genesis_date: coinInfo.started_at?.split("T")[0] || null,
      market_data: {
        current_price: { usd: quotes.price || 0 },
        price_change_percentage_24h: quotes.percent_change_24h || 0,
        price_change_percentage_1h_in_currency: {
          usd: quotes.percent_change_1h || 0,
        },
        price_change_percentage_7d: quotes.percent_change_7d || 0,
        price_change_percentage_30d: quotes.percent_change_30d || 0,
        price_change_percentage_1y: quotes.percent_change_1y || 0,
        market_cap: { usd: quotes.market_cap || 0 },
        total_volume: { usd: quotes.volume_24h || 0 },
        high_24h: {
          usd:
            quotes.price * (1 + Math.abs(quotes.percent_change_24h || 0) / 100),
        },
        low_24h: {
          usd:
            quotes.price * (1 - Math.abs(quotes.percent_change_24h || 0) / 100),
        },
        ath: { usd: quotes.ath_price || quotes.price },
        ath_date: { usd: quotes.ath_date || new Date().toISOString() },
        ath_change_percentage: { usd: quotes.percent_from_price_ath || 0 },
        circulating_supply: tickerInfo.circulating_supply || 0,
        total_supply: tickerInfo.total_supply || null,
        max_supply: tickerInfo.max_supply || null,
      },
      last_updated: tickerInfo.last_updated || new Date().toISOString(),
    };

    // Cache the fallback result
    setCache(`coin-${coinId}`, result, CACHE_TTL.global);
    return result;
  } catch (error) {
    console.error("CoinPaprika fallback error:", error);
    return null;
  }
}

/**
 * Last-resort fallback: build a CoinGecko-compatible coin object from the
 * keyless sources (see keyless-market.ts). Coins CoinLore ranks (top ~500)
 * get market cap, volume, supply and 1h/24h/7d change; any other CoinGecko id
 * DefiLlama prices gets price and 24h change. Fields neither source has
 * (ATH, 24h high/low, description, links) are left out rather than guessed.
 */
async function getCoinDetailsKeyless(
  coinId: string,
): Promise<Record<string, unknown> | null> {
  try {
    const d = await getKeylessCoinDetails(coinId);
    if (!d) return null;
    const result: Record<string, unknown> = {
      id: coinId,
      symbol: d.symbol.toLowerCase(),
      name: d.name,
      ...(d.image ? { image: { large: d.image, small: d.image, thumb: d.image } } : {}),
      market_cap_rank: d.rank,
      categories: [],
      description: { en: "" },
      links: { homepage: [], blockchain_site: [] },
      market_data: {
        current_price: { usd: d.priceUsd },
        price_change_percentage_24h: d.change24h,
        price_change_percentage_1h_in_currency:
          d.change1h !== undefined ? { usd: d.change1h } : undefined,
        price_change_percentage_7d: d.change7d,
        market_cap: d.marketCapUsd !== undefined ? { usd: d.marketCapUsd } : undefined,
        total_volume: d.volume24hUsd !== undefined ? { usd: d.volume24hUsd } : undefined,
        circulating_supply: d.circulatingSupply,
        total_supply: d.totalSupply,
        max_supply: d.maxSupply,
        fully_diluted_valuation: d.maxSupply
          ? { usd: d.priceUsd * d.maxSupply }
          : undefined,
      },
      last_updated: d.lastUpdated,
    };
    setCache(`coin-${coinId}`, result, CACHE_TTL.global);
    return result;
  } catch (error) {
    console.error("Keyless coin details fallback error:", error);
    return null;
  }
}

// =============================================================================
// FREE API FALLBACKS: DefiLlama/CoinLore (keyless-market), Binance and CryptoCompare candles
// All keyless, no registration required
// =============================================================================

/** DefiLlama fallback for getSimplePrices: real prices for BTC, ETH and SOL */
async function getSimplePricesFallback(): Promise<SimplePrices> {
  const empty: SimplePrices = {
    bitcoin: { usd: 0, usd_24h_change: 0 },
    ethereum: { usd: 0, usd_24h_change: 0 },
    solana: { usd: 0, usd_24h_change: 0 },
  };
  try {
    const spots = await getKeylessSpotPrices(["bitcoin", "ethereum", "solana"], {
      include24hChange: true,
    });
    if (Object.keys(spots).length === 0) return empty;
    const result: SimplePrices = { ...empty };
    for (const [id, spot] of Object.entries(spots)) {
      result[id] = { usd: spot.usd, usd_24h_change: spot.usd_24h_change ?? 0 };
    }
    setCache("simple-prices", result, CACHE_TTL.prices);
    return result;
  } catch (error) {
    console.error("Keyless simple prices fallback error:", error);
    return empty;
  }
}

/** CoinLore fallback for getTrending: top 10 by market cap as a trending proxy */
async function getTrendingFallback(): Promise<TrendingCoin[]> {
  try {
    const coins = await getKeylessMarketCoins({ perPage: 10 });
    const btcPrice = coins.find((c) => c.id === "bitcoin")?.current_price;
    return coins.map((coin, i) => ({
      id: coin.id,
      name: coin.name,
      symbol: coin.symbol.toUpperCase(),
      market_cap_rank: coin.market_cap_rank ?? i + 1,
      thumb: coin.image,
      small: coin.image,
      large: coin.image,
      price_btc: btcPrice ? coin.current_price / btcPrice : 0,
      score: i,
    }));
  } catch (error) {
    console.error("Keyless trending fallback error:", error);
    return [];
  }
}

/** How long "no provider knows this coin" is remembered */
const UNKNOWN_COIN_TTL_MS = 60_000;
const unknownCoins = new Map<string, number>();

function markUnknownCoin(coinId: string): void {
  if (unknownCoins.size >= MAX_CACHE_ENTRIES) {
    unknownCoins.delete(unknownCoins.keys().next().value as string);
  }
  unknownCoins.set(coinId, Date.now() + UNKNOWN_COIN_TTL_MS);
}

function isUnknownCoin(coinId: string): boolean {
  return (unknownCoins.get(coinId) ?? 0) > Date.now();
}

/** A candle with the volume traded during it, in USD */
interface Candle extends OHLCData {
  volumeUsd: number;
}

type CandleInterval = "1h" | "15m" | "4h" | "1d" | "1w";

const INTERVAL_MS: Record<CandleInterval, number> = {
  "15m": 900_000,
  "1h": 3_600_000,
  "4h": 14_400_000,
  "1d": 86_400_000,
  "1w": 604_800_000,
};

/** Candle size and count that cover a chart range */
function candleWindow(
  days: number | "max",
  interval?: "minutely" | "hourly" | "daily",
): { interval: CandleInterval; limit: number } {
  if (days === "max") return { interval: "1w", limit: 500 };
  if (interval === "daily") return { interval: "1d", limit: Math.min(Math.max(days, 1), 1000) };
  if (interval === "hourly") return { interval: "1h", limit: Math.min(days * 24, 1000) };
  if (days <= 1) return { interval: "15m", limit: 96 };
  if (days <= 14) return { interval: "4h", limit: Math.ceil(days * 6) };
  return { interval: "1d", limit: Math.min(days, 1000) };
}

/** Candles from Binance's USDT pair, or null when the coin has none */
async function fetchBinanceCandles(
  coinId: string,
  window: { interval: CandleInterval; limit: number },
): Promise<Candle[] | null> {
  const symbol = binanceSymbol(coinId);
  if (!symbol) return null;
  const rows = await fetchBinanceJson<Array<[number, ...Array<string | number>]>>(
    `/klines?symbol=${symbol}&interval=${window.interval}&limit=${window.limit}`,
  );
  if (!Array.isArray(rows) || rows.length === 0) return null;
  // Delisted pairs keep answering with their last candles
  const newest = rows[rows.length - 1][0];
  if (Date.now() - newest > 2 * INTERVAL_MS[window.interval]) return null;
  return rows.map((row) => ({
    timestamp: row[0],
    open: Number(row[1]),
    high: Number(row[2]),
    low: Number(row[3]),
    close: Number(row[4]),
    volumeUsd: Number(row[7]) || 0,
  }));
}

/** Candles from CryptoCompare, which refuses requests without an API key */
async function fetchCryptoCompareCandles(
  coinId: string,
  window: { interval: CandleInterval; limit: number },
): Promise<Candle[] | null> {
  const apiKey = process.env.CRYPTOCOMPARE_API_KEY;
  const symbol = binanceSymbol(coinId)?.replace(/USDT$/, "");
  if (!apiKey || !symbol) return null;
  const [endpoint, aggregate] = {
    "15m": ["histominute", 15],
    "1h": ["histohour", 1],
    "4h": ["histohour", 4],
    "1d": ["histoday", 1],
    "1w": ["histoday", 7],
  }[window.interval] as [string, number];
  const body = await fetchFallbackJson<{
    Data?: {
      Data?: Array<{
        time: number;
        open: number;
        high: number;
        low: number;
        close: number;
        volumeto: number;
      }>;
    };
  }>(
    `${CRYPTOCOMPARE_BASE}/v2/${endpoint}?fsym=${symbol}&tsym=USD&limit=${window.limit}&aggregate=${aggregate}`,
    2_500,
    { authorization: `Apikey ${apiKey}` },
  );
  // Days before the coin was listed come back as all zeros
  const rows = (body?.Data?.Data ?? []).filter((row) => row.close > 0);
  if (rows.length === 0) return null;
  return rows.map((row) => ({
    timestamp: row.time * 1000,
    open: row.open,
    high: row.high,
    low: row.low,
    close: row.close,
    volumeUsd: row.volumeto || 0,
  }));
}

/**
 * DefiLlama price points for any CoinGecko id. DefiLlama answering with no
 * history is the sign that the coin does not exist, so that is recorded.
 */
async function fetchLlamaHistory(
  coinId: string,
  days: number | "max",
): Promise<Array<{ time: number; priceUsd: number }> | null> {
  const points = await getKeylessPriceHistory(coinId, historyWindowForDays(days));
  if (points.length > 0) return points;
  markUnknownCoin(coinId);
  return null;
}

/**
 * Candles built by grouping DefiLlama's price points, for coins Binance does
 * not list. Highs and lows are those of the sampled prices.
 */
async function fetchLlamaCandles(coinId: string, days: number | "max"): Promise<OHLCData[] | null> {
  const points = await fetchLlamaHistory(coinId, days);
  if (!points || points.length < 2) return null;
  const spacing = (points[points.length - 1].time - points[0].time) / (points.length - 1);
  const size = Math.max(INTERVAL_MS[candleWindow(days).interval], spacing * 4);
  const candles = new Map<number, OHLCData>();
  for (const { time, priceUsd } of points) {
    const timestamp = Math.floor(time / size) * size;
    const candle = candles.get(timestamp);
    if (!candle) {
      candles.set(timestamp, {
        timestamp,
        open: priceUsd,
        high: priceUsd,
        low: priceUsd,
        close: priceUsd,
      });
      continue;
    }
    candle.high = Math.max(candle.high, priceUsd);
    candle.low = Math.min(candle.low, priceUsd);
    candle.close = priceUsd;
  }
  return [...candles.values()];
}

/** CoinLore search fallback for searchCoins (top ~500 coins by market cap) */
async function searchCoinsKeylessFallback(
  query: string,
): Promise<SearchResult> {
  const empty: SearchResult = {
    coins: [],
    exchanges: [],
    categories: [],
    nfts: [],
  };
  try {
    const hits = await searchKeylessCoins(query, 10);
    const coins = hits.map((hit) => ({
      id: hit.id,
      name: hit.name,
      symbol: hit.symbol,
      api_symbol: hit.id,
      market_cap_rank: hit.rank,
      thumb: hit.image,
      large: hit.image,
    }));
    return { ...empty, coins };
  } catch (error) {
    console.error("Keyless search fallback error:", error);
    return empty;
  }
}

// =============================================================================
// ALTERNATIVE.ME API (Fear & Greed Index)
// =============================================================================

/**
 * Get Fear & Greed Index
 * @returns Current fear and greed index data
 */
export async function getFearGreedIndex(): Promise<FearGreedIndex | null> {
  if (IS_BUILD) return null;
  const cacheKey = "fear-greed";
  const cached = getCached<FearGreedIndex>(cacheKey);
  if (cached) return cached.data;

  try {
    const response = await fetchWithTimeout(`${ALTERNATIVE_ME_BASE}/fng/`);

    if (!response.ok) {
      throw new Error("Failed to fetch fear & greed index");
    }

    const data = await response.json();
    const fng = data.data?.[0];
    if (fng) {
      setCache(cacheKey, fng, CACHE_TTL.global);
    }
    return fng || null;
  } catch (error) {
    console.error("Error fetching fear & greed index:", error);
    return getStale<FearGreedIndex>(cacheKey);
  }
}

// =============================================================================
// DEFILLAMA API
// =============================================================================

/**
 * Get top DeFi protocols by TVL
 * @param limit - Number of protocols to return
 * @returns Array of protocols sorted by TVL
 */
export async function getTopProtocols(limit = 20): Promise<ProtocolTVL[]> {
  if (IS_BUILD) return [];
  const cacheKey = `protocols-${limit}`;
  const cached = getCached<ProtocolTVL[]>(cacheKey);
  if (cached) return cached.data;

  try {
    const data = await getLlamaProtocols<ProtocolTVL>();
    const top = data
      .filter((p) => p.tvl > 0)
      .sort((a, b) => b.tvl - a.tvl)
      .slice(0, limit)
      .map((p) => ({
        ...p,
        slug: p.slug || p.name.toLowerCase().replace(/\s+/g, "-"),
      }));

    setCache(cacheKey, top, CACHE_TTL.global);
    return top;
  } catch (error) {
    console.error("Error fetching protocols:", error);
    return getStale<ProtocolTVL[]>(cacheKey) ?? [];
  }
}

/**
 * Get a single protocol by slug/id
 * @param slug - Protocol slug or name
 * @returns Protocol details or null
 */
export async function getProtocolBySlug(
  slug: string,
): Promise<ProtocolTVL | null> {
  // DeFiLlama slugs share the CoinGecko id charset; reject anything that could rewrite the path
  if (!isCoinGeckoId(slug)) return null;
  const cacheKey = `protocol-${slug}`;
  const cached = getCached<ProtocolTVL>(cacheKey);
  if (cached) return cached.data;

  try {
    // DeFiLlama uses protocol name as the endpoint
    const response = await fetchWithTimeout(
      `${DEFILLAMA_BASE}/protocol/${slug}`,
    );

    if (!response.ok) {
      // Try to find in protocols list
      const protocols = await getTopProtocols(100);
      const found = protocols.find(
        (p) =>
          p.slug === slug ||
          p.id === slug ||
          p.name.toLowerCase().replace(/\s+/g, "-") === slug.toLowerCase(),
      );
      return found || null;
    }

    const data = await response.json();
    const protocol: ProtocolTVL = {
      id: data.id || slug,
      name: data.name,
      symbol: data.symbol || "",
      slug: data.slug || data.name?.toLowerCase().replace(/\s+/g, "-") || slug,
      chain: data.chain || data.chains?.[0] || "Multi-Chain",
      chains: data.chains || [],
      tvl: data.tvl || 0,
      change_1h: data.change_1h || 0,
      change_1d: data.change_1d || 0,
      change_7d: data.change_7d || 0,
      category: data.category || "Unknown",
      logo: data.logo || "",
      url: data.url || "",
      description: data.description,
      twitter: data.twitter,
      audit_links: data.audit_links,
      mcap: data.mcap,
      fdv: data.fdv,
    };

    setCache(cacheKey, protocol, CACHE_TTL.global);
    return protocol;
  } catch (error) {
    console.error("Error fetching protocol:", error);
    return getStale<ProtocolTVL>(cacheKey);
  }
}

/**
 * Get a single chain by ID
 * @param chainId - Chain ID or gecko_id
 * @returns Chain details or null
 */
export async function getChainBySlug(slug: string): Promise<ChainTVL | null> {
  try {
    const chains = await getTopChains(50);
    const found = chains.find(
      (c) =>
        c.gecko_id === slug ||
        c.name.toLowerCase() === slug.toLowerCase() ||
        c.name.toLowerCase().replace(/\s+/g, "-") === slug.toLowerCase(),
    );
    return found || null;
  } catch (error) {
    console.error("Error fetching chain:", error);
    return null;
  }
}

/**
 * Get top chains by TVL
 * @param limit - Number of chains to return
 * @returns Array of chains sorted by TVL
 */
export async function getTopChains(limit = 20): Promise<ChainTVL[]> {
  if (IS_BUILD) return [];
  const cacheKey = `chains-${limit}`;
  const cached = getCached<ChainTVL[]>(cacheKey);
  if (cached) return cached.data;

  try {
    const response = await fetchWithTimeout(`${DEFILLAMA_BASE}/v2/chains`);

    if (!response.ok) {
      throw new Error("Failed to fetch chains");
    }

    const data = await response.json();
    const top = data
      .sort((a: ChainTVL, b: ChainTVL) => (b.tvl || 0) - (a.tvl || 0))
      .slice(0, limit);

    setCache(cacheKey, top, CACHE_TTL.global);
    return top;
  } catch (error) {
    console.error("Error fetching chains:", error);
    return getStale<ChainTVL[]>(cacheKey) ?? [];
  }
}

// =============================================================================
// COMBINED MARKET OVERVIEW
// =============================================================================

/**
 * Get comprehensive market overview (combines multiple endpoints)
 */
export async function getMarketOverview(): Promise<MarketOverview> {
  const [prices, global, fearGreed, topCoins, trending] = await Promise.all([
    getSimplePrices(),
    getGlobalMarketData(),
    getFearGreedIndex(),
    getTopCoins(10),
    getTrending(),
  ]);

  return {
    global: global || {
      active_cryptocurrencies: 0,
      markets: 0,
      total_market_cap: {},
      total_volume: {},
      market_cap_percentage: {},
      market_cap_change_percentage_24h_usd: 0,
      updated_at: Date.now(),
    },
    fearGreed,
    topCoins,
    trending,
    btcPrice: prices.bitcoin?.usd || 0,
    ethPrice: prices.ethereum?.usd || 0,
    btcChange24h: prices.bitcoin?.usd_24h_change || 0,
    ethChange24h: prices.ethereum?.usd_24h_change || 0,
  };
}

// =============================================================================
// HISTORICAL DATA
// =============================================================================

/**
 * Ask CoinGecko for one coin's series. Null when it is unavailable; a 404 also
 * records the coin as unknown.
 */
async function fetchCoinGeckoSeries<T>(coinId: string, path: string): Promise<T | null> {
  if (!canMakeRequest()) return null;
  const response = await fetchWithTimeout(
    `${COINGECKO_BASE}/coins/${coinGeckoIdPath(coinId)}${path}`,
    COINGECKO_TIMEOUT_MS,
  );
  if (response.status === 404) markUnknownCoin(coinId);
  return response.ok ? ((await response.json()) as T) : null;
}

/** Load a series and say why when there is none */
async function loadSeries<T>(
  coinId: string,
  key: string,
  ttl: number,
  empty: T,
  providers: Array<() => Promise<T | null>>,
): Promise<SeriesResult<T>> {
  if (!isCoinGeckoId(coinId) || isUnknownCoin(coinId)) {
    return { status: "not_found", data: empty };
  }
  const data = await loadCached(key, ttl, providers);
  if (data !== null) {
    unknownCoins.delete(coinId);
    return { status: "ok", data };
  }
  return { status: isUnknownCoin(coinId) ? "not_found" : "unavailable", data: empty };
}

/**
 * Price history for a coin: CoinGecko, then Binance, CryptoCompare and
 * DefiLlama, then last-known-good data. The fallbacks have no market caps, and
 * their volumes are per candle on one venue rather than rolling 24h totals.
 */
export async function loadMarketChart(
  coinId: string,
  days: number | "max",
  interval?: "minutely" | "hourly" | "daily",
): Promise<SeriesResult<HistoricalData>> {
  const window = candleWindow(days, interval);
  const fromCandles = (candles: Candle[] | null): HistoricalData | null => {
    if (!candles) return null;
    // A candle's close is the price at its end, or right now for the open one
    const points = candles.map((candle) => ({
      time: Math.min(candle.timestamp + INTERVAL_MS[window.interval], Date.now()),
      ...candle,
    }));
    return {
      prices: points.map((p): [number, number] => [p.time, p.close]),
      market_caps: [],
      total_volumes: points.map((p): [number, number] => [p.time, p.volumeUsd]),
    };
  };

  return loadSeries<HistoricalData>(
    coinId,
    `historical-${coinId}-${days}-${interval || "auto"}`,
    typeof days === "number" ? getHistoricalCacheTTL(days) : CACHE_TTL.historical_90d,
    { prices: [], market_caps: [], total_volumes: [] },
    [
      async () => {
        const chart = await fetchCoinGeckoSeries<HistoricalData>(
          coinId,
          `/market_chart?vs_currency=usd&days=${days}${interval ? `&interval=${interval}` : ""}`,
        );
        return chart?.prices?.length ? chart : null;
      },
      async () => fromCandles(await fetchBinanceCandles(coinId, window)),
      async () => fromCandles(await fetchCryptoCompareCandles(coinId, window)),
      async () => {
        const points = await fetchLlamaHistory(coinId, days);
        return (
          points && {
            prices: points.map((p): [number, number] => [p.time, p.priceUsd]),
            market_caps: [],
            total_volumes: [],
          }
        );
      },
    ],
  );
}

/**
 * Get historical price data for a coin
 * @param coinId - CoinGecko coin ID
 * @param days - Number of days (1, 7, 14, 30, 90, 180, 365, or 'max')
 * @param interval - Data interval: 'minutely' (1d), 'hourly' (1-90d), 'daily' (90d+)
 * @returns Historical price, market cap, and volume data
 */
export async function getHistoricalPrices(
  coinId: string,
  days: number | "max",
  interval?: "minutely" | "hourly" | "daily",
): Promise<HistoricalData> {
  return (await loadMarketChart(coinId, days, interval)).data;
}

/**
 * OHLC candles for a coin: CoinGecko, then Binance, CryptoCompare and
 * DefiLlama, then last-known-good data.
 */
export async function loadOHLC(
  coinId: string,
  days: number | "max",
): Promise<SeriesResult<OHLCData[]>> {
  // CoinGecko only supports specific ranges
  const validDays = [1, 7, 14, 30, 90, 180, 365];
  const normalizedDays =
    days === "max"
      ? days
      : validDays.reduce((prev, curr) =>
          Math.abs(curr - days) < Math.abs(prev - days) ? curr : prev,
        );
  const window = candleWindow(normalizedDays);
  const withoutVolume = (candles: Candle[] | null): OHLCData[] | null =>
    candles?.map(({ timestamp, open, high, low, close }) => ({ timestamp, open, high, low, close })) ??
    null;

  return loadSeries<OHLCData[]>(
    coinId,
    `ohlc-${coinId}-${normalizedDays}`,
    normalizedDays === "max" ? CACHE_TTL.historical_90d : getHistoricalCacheTTL(normalizedDays),
    [],
    [
      async () => {
        // CoinGecko returns [[timestamp, open, high, low, close], ...]
        const rows = await fetchCoinGeckoSeries<[number, number, number, number, number][]>(
          coinId,
          `/ohlc?vs_currency=usd&days=${normalizedDays}`,
        );
        if (!Array.isArray(rows) || rows.length === 0) return null;
        return rows.map(([timestamp, open, high, low, close]) => ({
          timestamp,
          open,
          high,
          low,
          close,
        }));
      },
      async () => withoutVolume(await fetchBinanceCandles(coinId, window)),
      async () => withoutVolume(await fetchCryptoCompareCandles(coinId, window)),
      () => fetchLlamaCandles(coinId, normalizedDays),
    ],
  );
}

/**
 * Get OHLC candlestick data for a coin
 * @param coinId - CoinGecko coin ID
 * @param days - Number of days (1, 7, 14, 30, 90, 180, 365)
 * @returns Array of OHLC data points
 */
export async function getOHLC(
  coinId: string,
  days: number,
): Promise<OHLCData[]> {
  return (await loadOHLC(coinId, days)).data;
}

/**
 * Get historical price at a specific date
 * @param coinId - CoinGecko coin ID
 * @param date - Date in DD-MM-YYYY format
 * @returns Historical snapshot data
 */
export async function getHistoricalPrice(
  coinId: string,
  date: string,
): Promise<HistoricalSnapshot | null> {
  const cacheKey = `historical-snapshot-${coinId}-${date}`;

  const cached = getCached<HistoricalSnapshot>(cacheKey);
  if (cached) return cached.data;

  try {
    const response = await fetchWithTimeout(
      `${COINGECKO_BASE}/coins/${coinGeckoIdPath(coinId)}/history?date=${encodeURIComponent(date)}&localization=false`,
    );

    if (!response.ok) {
      throw new MarketDataError(
        "Failed to fetch historical price",
        response.status,
      );
    }

    const data: HistoricalSnapshot = await response.json();
    // Historical snapshots are immutable, cache for a long time
    setCache(cacheKey, data, CACHE_TTL.static);
    return data;
  } catch (error) {
    console.error("Error fetching historical price:", error);
    return getStale<HistoricalSnapshot>(cacheKey);
  }
}

// =============================================================================
// EXCHANGE & TICKER DATA
// =============================================================================

/**
 * Get trading pairs/tickers for a coin
 * @param coinId - CoinGecko coin ID
 * @param page - Page number for pagination
 * @returns Ticker data with exchange information
 */
export async function getCoinTickers(
  coinId: string,
  page: number = 1,
): Promise<TickerData> {
  const cacheKey = `tickers-${coinId}-${page}`;

  const cached = getCached<TickerData>(cacheKey);
  if (cached) return cached.data;

  try {
    const response = await fetchWithTimeout(
      `${COINGECKO_BASE}/coins/${coinGeckoIdPath(coinId)}/tickers?page=${page}&include_exchange_logo=true&order=volume_desc`,
    );

    if (!response.ok) {
      throw new MarketDataError(
        "Failed to fetch coin tickers",
        response.status,
      );
    }

    const data: TickerData = await response.json();
    setCache(cacheKey, data, CACHE_TTL.tickers);
    return data;
  } catch (error) {
    console.error("Error fetching coin tickers:", error);
    return getStale<TickerData>(cacheKey) ?? { name: coinId, tickers: [] };
  }
}

/** The full ranked list from a provider that is not CoinGecko */
interface FallbackExchanges {
  exchanges: Exchange[];
  source: "CoinPaprika" | "CoinLore";
  /** Exchanges the provider counts as active, ranked or not */
  activeCount: number;
}

/** Exchange row from a provider that has USD volume but no trust score */
function fallbackExchange(
  row: { id: string; name: string; url?: string; country?: string; volumeUsd: number },
  btcUsd: number | undefined,
): Exchange {
  const volumeBtc = btcUsd ? row.volumeUsd / btcUsd : null;
  return {
    id: row.id,
    name: row.name,
    year_established: null,
    country: row.country || null,
    description: "",
    url: row.url ?? "",
    image: "",
    has_trading_incentive: false,
    trust_score: null,
    trust_score_rank: null,
    trade_volume_24h_btc: volumeBtc,
    trade_volume_24h_btc_normalized: volumeBtc,
    trade_volume_24h_usd: row.volumeUsd,
  };
}

/** Exchanges from CoinPaprika, then CoinLore; both answer with one full list */
function loadFallbackExchanges(): Promise<FallbackExchanges | null> {
  // Only converts volume to BTC, so a slow price must not hold up the list
  const btcPrice = async () => {
    const coins = await withDeadline(loadTopCoins(), 1_500);
    return coins?.find((coin) => coin.id === "bitcoin")?.current_price;
  };

  return loadCached<FallbackExchanges>("exchanges-fallback", CACHE_TTL.static, [
    async () => {
      const [rows, btcUsd] = await Promise.all([
        fetchFallbackJson<CoinPaprikaExchange[]>(`${COINPAPRIKA_BASE}/exchanges`),
        btcPrice(),
      ]);
      if (!Array.isArray(rows)) return null;
      const active = rows.filter((row) => row.active === true);
      const exchanges = active
        .map((row) => ({ row, volumeUsd: row.quotes?.USD?.adjusted_volume_24h ?? 0 }))
        .filter(({ row, volumeUsd }) => row.adjusted_rank > 0 && volumeUsd > 0)
        .sort((a, b) => a.row.adjusted_rank - b.row.adjusted_rank)
        .map(({ row, volumeUsd }) =>
          fallbackExchange(
            { id: row.id, name: row.name, url: row.links?.website?.[0], volumeUsd },
            btcUsd,
          ),
        );
      return exchanges.length > 0
        ? { exchanges, source: "CoinPaprika", activeCount: active.length }
        : null;
    },
    async () => {
      const [body, btcUsd] = await Promise.all([
        fetchFallbackJson<
          Record<
            string,
            { name: string; name_id: string; volume_usd: number; url?: string; country?: string }
          >
        >(`${COINLORE_BASE}/exchanges/`),
        btcPrice(),
      ]);
      const rows = Object.values(body ?? {}).filter((row) => row.volume_usd > 0);
      if (rows.length === 0) return null;
      const exchanges = rows
        .sort((a, b) => b.volume_usd - a.volume_usd)
        .map((row) =>
          fallbackExchange(
            {
              id: row.name_id,
              name: row.name,
              url: row.url,
              country: row.country,
              volumeUsd: row.volume_usd,
            },
            btcUsd,
          ),
        );
      return { exchanges, source: "CoinLore", activeCount: rows.length };
    },
  ]);
}

/**
 * One page of exchanges and the provider it came from: CoinGecko, then
 * CoinPaprika, then CoinLore, then last-known-good data. Null when all fail.
 */
export async function getExchangePage(
  perPage: number = 100,
  page: number = 1,
): Promise<ExchangePage | null> {
  return loadCached<ExchangePage>(
    `exchanges-${perPage}-${page}`,
    // Fallback rows lack trust scores, so give CoinGecko another chance sooner
    (index) => (index === 0 ? CACHE_TTL.static : CACHE_TTL.global),
    [
      async () => {
        const exchanges = await fetchCoinGeckoJson<Exchange[]>(
          `/exchanges?per_page=${perPage}&page=${page}`,
        );
        return exchanges?.length ? { exchanges, source: "CoinGecko" } : null;
      },
      async () => {
        const all = await loadFallbackExchanges();
        const exchanges = all?.exchanges.slice((page - 1) * perPage, page * perPage) ?? [];
        return all && exchanges.length > 0 ? { exchanges, source: all.source } : null;
      },
    ],
  );
}

/**
 * Get list of all exchanges
 * @param perPage - Number of exchanges per page (max 250)
 * @param page - Page number
 * @returns Array of exchanges
 */
export async function getExchanges(
  perPage: number = 100,
  page: number = 1,
): Promise<Exchange[]> {
  return (await getExchangePage(perPage, page))?.exchanges ?? [];
}

/**
 * Get detailed exchange information with tickers
 * @param exchangeId - CoinGecko exchange ID
 * @returns Detailed exchange information
 */
export async function getExchangeDetails(
  exchangeId: string,
): Promise<ExchangeDetails | null> {
  if (!isCoinGeckoId(exchangeId)) return null;
  const cacheKey = `exchange-${exchangeId}`;

  const cached = getCached<ExchangeDetails>(cacheKey);
  if (cached) return cached.data;

  try {
    const response = await fetchWithTimeout(
      `${COINGECKO_BASE}/exchanges/${exchangeId}`,
    );

    if (!response.ok) {
      throw new MarketDataError(
        "Failed to fetch exchange details",
        response.status,
      );
    }

    const data: ExchangeDetails = await response.json();
    setCache(cacheKey, data, CACHE_TTL.tickers);
    return data;
  } catch (error) {
    console.error("Error fetching exchange details:", error);
    return getStale<ExchangeDetails>(cacheKey);
  }
}

// =============================================================================
// CATEGORIES
// =============================================================================

/**
 * Get list of all coin categories (DeFi, Gaming, L1, L2, etc.)
 * @returns Array of categories with market data
 */
export async function getCategories(): Promise<Category[]> {
  const cacheKey = "categories";

  const cached = getCached<Category[]>(cacheKey);
  if (cached) return cached.data;

  try {
    const response = await fetchWithTimeout(
      `${COINGECKO_BASE}/coins/categories`,
    );

    if (!response.ok) {
      throw new MarketDataError("Failed to fetch categories", response.status);
    }

    const data: Category[] = await response.json();
    setCache(cacheKey, data, CACHE_TTL.static);
    return data;
  } catch (error) {
    console.error("Error fetching categories:", error);
    return getStale<Category[]>(cacheKey) ?? [];
  }
}

/**
 * Get coins in a specific category
 * @param categoryId - Category ID from getCategories()
 * @param perPage - Number of coins per page
 * @param page - Page number
 * @returns Array of coins in the category
 */
export async function getCategoryCoins(
  categoryId: string,
  perPage: number = 100,
  page: number = 1,
): Promise<TokenPrice[]> {
  const cacheKey = `category-coins-${categoryId}-${perPage}-${page}`;

  const cached = getCached<TokenPrice[]>(cacheKey);
  if (cached) return cached.data;

  try {
    const response = await fetchWithTimeout(
      `${COINGECKO_BASE}/coins/markets?vs_currency=usd&category=${encodeURIComponent(categoryId)}&order=market_cap_desc&per_page=${perPage}&page=${page}&sparkline=false`,
    );

    if (!response.ok) {
      throw new MarketDataError(
        "Failed to fetch category coins",
        response.status,
      );
    }

    const data: TokenPrice[] = await response.json();
    setCache(cacheKey, data, CACHE_TTL.global);
    return data;
  } catch (error) {
    console.error("Error fetching category coins:", error);
    return getStale<TokenPrice[]>(cacheKey) ?? [];
  }
}

// =============================================================================
// SEARCH & DISCOVERY
// =============================================================================

/**
 * Search for coins, exchanges, and categories
 * @param query - Search query string
 * @returns Search results across different asset types
 */
export async function searchCoins(query: string): Promise<SearchResult> {
  if (!query || query.length < 2) {
    return { coins: [], exchanges: [], categories: [], nfts: [] };
  }

  const cacheKey = `search-${query.toLowerCase()}`;

  const cached = getCached<SearchResult>(cacheKey);
  if (cached) return cached.data;

  try {
    const response = await fetchWithTimeout(
      `${COINGECKO_BASE}/search?query=${encodeURIComponent(query)}`,
    );

    if (!response.ok) {
      throw new MarketDataError("Failed to search coins", response.status);
    }

    const data: SearchResult = await response.json();
    setCache(cacheKey, data, CACHE_TTL.search);
    return data;
  } catch (error) {
    console.error("Error searching coins:", error);
    return getStale<SearchResult>(cacheKey) ?? (await searchCoinsKeylessFallback(query));
  }
}

function toCompareCoin(coin: TokenPrice): CompareCoin {
  return {
    id: coin.id,
    symbol: coin.symbol,
    name: coin.name,
    image: coin.image ?? "",
    current_price: coin.current_price,
    market_cap: coin.market_cap,
    market_cap_rank: coin.market_cap_rank,
    total_volume: coin.total_volume,
    price_change_percentage_24h: coin.price_change_percentage_24h,
    price_change_percentage_7d: coin.price_change_percentage_7d_in_currency || 0,
    price_change_percentage_30d: coin.price_change_percentage_30d_in_currency || 0,
    circulating_supply: coin.circulating_supply,
    total_supply: coin.total_supply,
    max_supply: coin.max_supply,
    ath: coin.ath,
    ath_change_percentage: coin.ath_change_percentage,
    ath_date: coin.ath_date ?? "",
    atl: coin.atl ?? 0,
    atl_change_percentage: coin.atl_change_percentage ?? 0,
    atl_date: coin.atl_date ?? "",
  };
}

/** One coin from CoinPaprika, then Binance */
async function fetchSingleCoin(coinId: string): Promise<TokenPrice | null> {
  const paprikaId = GECKO_TO_PAPRIKA[coinId];
  if (paprikaId) {
    const ticker = await fetchFallbackJson<PaprikaTicker>(
      `${COINPAPRIKA_BASE}/tickers/${paprikaId}`,
      1_500,
    );
    if (ticker && (ticker.quotes?.USD?.price ?? 0) > 0) return paprikaToTokenPrice(ticker, coinId);
  }
  const symbol = binanceSymbol(coinId);
  const ticker = symbol && (await getBinanceTickers())?.get(symbol);
  return ticker ? binanceToTokenPrice(coinId, symbol.replace(/USDT$/, ""), ticker) : null;
}

/** Find coins by id without asking CoinGecko for them; null when none is found */
async function findCoins(coinIds: string[]): Promise<TokenPrice[] | null> {
  const found = new Map<string, TokenPrice>();
  const missing = () => coinIds.filter((id) => !found.has(id));

  const topCoins = new Map((await loadTopCoins())?.map((coin) => [coin.id, coin]));
  for (const id of coinIds) {
    const coin = topCoins.get(id) ?? topCoins.get(COIN_ID_ALIASES[id]);
    if (coin) found.set(id, { ...coin, id });
  }
  if (missing().length > 0) {
    // DefiLlama prices any CoinGecko id, ranked or not
    const coins = await withDeadline(getKeylessMarketCoins({ ids: missing() }), 1_500);
    for (const coin of coins ?? []) found.set(coin.id, keylessToTokenPrice(coin));
  }
  for (const coin of await Promise.all(missing().map(fetchSingleCoin))) {
    if (coin) found.set(coin.id, coin);
  }
  return found.size > 0 ? [...found.values()] : null;
}

/**
 * Compare multiple coins side by side
 *
 * CoinGecko first, then the coins are looked up in the fallback sources one
 * way or another, then last-known-good data. Unknown ids are left out.
 * @param coinIds - Array of CoinGecko coin IDs (max 25)
 * @returns Comparison data for all coins
 */
export async function compareCoins(coinIds: string[]): Promise<CompareData> {
  // Limit to 25 coins to avoid API limits
  const ids = [...new Set(coinIds)].filter(isCoinGeckoId).slice(0, 25).sort();
  if (ids.length === 0) {
    return { coins: [], comparison_date: new Date().toISOString() };
  }

  const toResult = (coins: TokenPrice[]): CompareData => ({
    coins: coins.sort((a, b) => b.market_cap - a.market_cap).map(toCompareCoin),
    comparison_date: new Date().toISOString(),
  });

  const result = await loadCached<CompareData>(`compare-${ids.join(",")}`, CACHE_TTL.prices, [
    async () => {
      const rows = await fetchCoinGeckoJson<TokenPrice[]>(
        `/coins/markets?vs_currency=usd&ids=${ids.join(",")}&order=market_cap_desc&per_page=25&page=1&sparkline=false&price_change_percentage=7d,30d`,
      );
      return Array.isArray(rows) && rows.length > 0 ? toResult(rows) : null;
    },
    async () => {
      const coins = await findCoins(ids);
      return coins && toResult(coins);
    },
  ]);
  return result ?? { coins: [], comparison_date: new Date().toISOString() };
}

/**
 * Get list of all coins (for autocomplete)
 *
 * CoinGecko's full list, or the top coins from a fallback source while it is
 * unavailable.
 * @returns Array of all coins with basic info
 */
export async function getCoinsList(): Promise<CoinListItem[]> {
  const coins = await loadCached<CoinListItem[]>(
    "coins-list",
    // The fallback is far shorter, so replace it as soon as CoinGecko is back
    (index) => (index === 0 ? CACHE_TTL.static : 60),
    [
      async () => {
        const rows = await fetchCoinGeckoJson<CoinListItem[]>("/coins/list");
        return rows?.length ? rows : null;
      },
      async () =>
        (await loadTopCoins())?.map(({ id, symbol, name }) => ({ id, symbol, name })) ?? null,
    ],
  );
  return coins ?? [];
}

// =============================================================================
// DEVELOPER & COMMUNITY DATA
// =============================================================================

/**
 * Get developer/GitHub statistics for a coin
 * @param coinId - CoinGecko coin ID
 * @returns Developer data including commits, forks, stars
 */
export async function getCoinDeveloperData(
  coinId: string,
): Promise<DeveloperData | null> {
  const cacheKey = `developer-${coinId}`;

  const cached = getCached<DeveloperData>(cacheKey);
  if (cached) return cached.data;

  try {
    const response = await fetchWithTimeout(
      `${COINGECKO_BASE}/coins/${coinGeckoIdPath(coinId)}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=true&sparkline=false`,
    );

    if (!response.ok) {
      throw new MarketDataError(
        "Failed to fetch developer data",
        response.status,
      );
    }

    const data = await response.json();
    const developerData: DeveloperData = data.developer_data || {
      forks: 0,
      stars: 0,
      subscribers: 0,
      total_issues: 0,
      closed_issues: 0,
      pull_requests_merged: 0,
      pull_request_contributors: 0,
      commit_count_4_weeks: 0,
      last_4_weeks_commit_activity_series: [],
      code_additions_deletions_4_weeks: { additions: null, deletions: null },
    };

    setCache(cacheKey, developerData, CACHE_TTL.social);
    return developerData;
  } catch (error) {
    console.error("Error fetching developer data:", error);
    return getStale<DeveloperData>(cacheKey);
  }
}

/**
 * Get community/social statistics for a coin
 * @param coinId - CoinGecko coin ID
 * @returns Community data including Twitter, Reddit, Telegram stats
 */
export async function getCoinCommunityData(
  coinId: string,
): Promise<CommunityData | null> {
  const cacheKey = `community-${coinId}`;

  const cached = getCached<CommunityData>(cacheKey);
  if (cached) return cached.data;

  try {
    const response = await fetchWithTimeout(
      `${COINGECKO_BASE}/coins/${coinGeckoIdPath(coinId)}?localization=false&tickers=false&market_data=false&community_data=true&developer_data=false&sparkline=false`,
    );

    if (!response.ok) {
      throw new MarketDataError(
        "Failed to fetch community data",
        response.status,
      );
    }

    const data = await response.json();
    const communityData: CommunityData = data.community_data || {
      twitter_followers: null,
      reddit_subscribers: null,
      reddit_average_posts_48h: 0,
      reddit_average_comments_48h: 0,
      reddit_accounts_active_48h: 0,
      telegram_channel_user_count: null,
      facebook_likes: null,
    };

    setCache(cacheKey, communityData, CACHE_TTL.social);
    return communityData;
  } catch (error) {
    console.error("Error fetching community data:", error);
    return getStale<CommunityData>(cacheKey);
  }
}

// =============================================================================
// GLOBAL DEFI DATA
// =============================================================================

/**
 * Get global DeFi market statistics
 * @returns Global DeFi market data
 */
export async function getGlobalDeFiData(): Promise<GlobalDeFi | null> {
  const cacheKey = "global-defi";

  const cached = getCached<GlobalDeFi>(cacheKey);
  if (cached) return cached.data;

  try {
    const response = await fetchWithTimeout(
      `${COINGECKO_BASE}/global/decentralized_finance_defi`,
    );

    if (!response.ok) {
      throw new MarketDataError(
        "Failed to fetch global DeFi data",
        response.status,
      );
    }

    const { data }: { data: GlobalDeFi } = await response.json();
    data.source = "coingecko";
    setCache(cacheKey, data, CACHE_TTL.global);
    return data;
  } catch (error) {
    // CoinGecko's keyless tier is heavily throttled in production, so fall back
    // to DefiLlama (free, keyless) for real TVL-based DeFi stats rather than
    // failing the request. Market-cap-specific fields aren't available from
    // DefiLlama and are left empty, flagged by `source: 'defillama'`.
    console.error("CoinGecko global DeFi failed, trying DefiLlama:", error);
    const fallback = await getGlobalDeFiFromLlama();
    if (fallback) {
      setCache(cacheKey, fallback, CACHE_TTL.global);
      return fallback;
    }
    return getStale<GlobalDeFi>(cacheKey);
  }
}

/**
 * Fallback global DeFi stats from DefiLlama (free, keyless). Returns real
 * total-value-locked figures; the CoinGecko-only market-cap fields are left
 * empty and the payload is marked `source: 'defillama'`.
 */
async function getGlobalDeFiFromLlama(): Promise<GlobalDeFi | null> {
  try {
    const { getChainTVL, getDexVolumes } = await import("./apis/defillama");
    const [chains, dexVolumes] = await Promise.all([
      getChainTVL(),
      getDexVolumes().catch(() => [] as Awaited<ReturnType<typeof getDexVolumes>>),
    ]);

    if (!chains || chains.length === 0) return null;

    const totalTvl = chains.reduce((sum, c) => sum + (c.tvl || 0), 0);
    const prevTvl = chains.reduce(
      (sum, c) => sum + (c.tvl || 0) / (1 + (c.tvlChange24h || 0) / 100),
      0,
    );
    const tvlChange24h =
      prevTvl > 0 ? ((totalTvl - prevTvl) / prevTvl) * 100 : 0;
    const topChain = chains.reduce(
      (top, c) => ((c.tvl || 0) > (top.tvl || 0) ? c : top),
      chains[0],
    );
    const dexVolume24h = dexVolumes.reduce(
      (sum, d) => sum + (d.total24h || 0),
      0,
    );

    return {
      defi_market_cap: "",
      eth_market_cap: "",
      defi_to_eth_ratio: "",
      trading_volume_24h: dexVolume24h > 0 ? String(dexVolume24h) : "",
      defi_dominance: "",
      top_coin_name: topChain?.name ?? "",
      top_coin_defi_dominance:
        totalTvl > 0 ? ((topChain?.tvl || 0) / totalTvl) * 100 : 0,
      defi_tvl: String(totalTvl),
      defi_tvl_change_24h: tvlChange24h,
      top_chain: topChain?.name ?? "",
      source: "defillama",
    };
  } catch (error) {
    console.error("DefiLlama global DeFi fallback failed:", error);
    return null;
  }
}

// =============================================================================
// DERIVATIVES DATA
// =============================================================================

/**
 * Get derivatives market tickers (futures, perpetuals)
 * @returns Array of derivatives tickers
 */
export async function getDerivativesTickers(): Promise<DerivativeTicker[]> {
  const cacheKey = "derivatives-tickers";

  const cached = getCached<DerivativeTicker[]>(cacheKey);
  if (cached) return cached.data;

  try {
    const response = await fetchWithTimeout(`${COINGECKO_BASE}/derivatives`);

    if (!response.ok) {
      throw new MarketDataError(
        "Failed to fetch derivatives tickers",
        response.status,
      );
    }

    const data: DerivativeTicker[] = await response.json();
    setCache(cacheKey, data, CACHE_TTL.tickers);
    return data;
  } catch (error) {
    console.error("Error fetching derivatives tickers:", error);
    return getStale<DerivativeTicker[]>(cacheKey) ?? [];
  }
}

// =============================================================================
// UTILITY FUNCTIONS
// =============================================================================

export function formatPrice(price: number | string | null | undefined): string {
  if (price == null) return "$0.00";
  const p = typeof price === "string" ? parseFloat(price) : price;
  if (typeof p !== "number" || !isFinite(p)) return "$0.00";
  if (p >= 1000) {
    return "$" + p.toLocaleString("en-US", { maximumFractionDigits: 0 });
  }
  if (p >= 1) {
    return (
      "$" +
      p.toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })
    );
  }
  return (
    "$" +
    p.toLocaleString("en-US", {
      minimumFractionDigits: 4,
      maximumFractionDigits: 6,
    })
  );
}

export function formatNumber(num: number | string | null | undefined): string {
  if (num == null) return "0";
  const n = typeof num === "string" ? parseFloat(num) : num;
  if (typeof n !== "number" || !isFinite(n)) return "0";
  if (n >= 1e12) return (n / 1e12).toFixed(2) + "T";
  if (n >= 1e9) return (n / 1e9).toFixed(2) + "B";
  if (n >= 1e6) return (n / 1e6).toFixed(2) + "M";
  if (n >= 1e3) return (n / 1e3).toFixed(2) + "K";
  return n.toFixed(2);
}

export function formatPercent(num: number | string | null | undefined): string {
  if (num == null) return "0.00%";
  const n = typeof num === "string" ? parseFloat(num) : num;
  if (typeof n !== "number" || !isFinite(n)) return "0.00%";
  const sign = n >= 0 ? "+" : "";
  return sign + n.toFixed(2) + "%";
}

export function getFearGreedColor(value: number): string {
  if (value <= 25) return "text-red-500";
  if (value <= 45) return "text-orange-500";
  if (value <= 55) return "text-yellow-500";
  if (value <= 75) return "text-lime-500";
  return "text-green-500";
}

export function getFearGreedBgColor(value: number): string {
  if (value <= 25) return "bg-red-500";
  if (value <= 45) return "bg-orange-500";
  if (value <= 55) return "bg-yellow-500";
  if (value <= 75) return "bg-lime-500";
  return "bg-green-500";
}

// =============================================================================
// BACKWARD COMPATIBILITY ALIASES
// =============================================================================

/**
 * Type alias for TokenPrice - provides backward compatibility
 */
export type CoinData = TokenPrice;

/**
 * Type alias for GlobalMarketData - provides backward compatibility
 */
export type GlobalData = GlobalMarketData;

/**
 * Alias for getGlobalMarketData - provides backward compatibility
 */
export const getGlobalData = getGlobalMarketData;
