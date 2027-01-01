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
 * MCP tool registry of the hosted Streamable-HTTP endpoint
 * (`src/lib/mcp/endpoint.ts`). The stdio package in `mcp/` has its own
 * registry (`mcp/src/tools.ts`), which lists every tool named here. The names
 * it used before 4.3.0 work here through `aliases`, and its argument names
 * through `argAliases`, except `blockchain` of get_whale_alerts (`coin` here)
 * and `fetch` of get_rss_feeds (always on here).
 *
 * Every tool is a thin, declarative mapping onto one public REST endpoint of
 * cryptocurrency.cv. Nothing here bypasses auth or the x402 paywall: paid
 * endpoints answer anonymous callers with HTTP 402 and the tool surfaces that
 * payload as a readable "Payment required" message.
 *
 * @module lib/mcp/tools
 */

export const MCP_SERVER_NAME = 'free-crypto-news';
export const MCP_SERVER_VERSION = '4.2.0';
export const DEFAULT_API_BASE = 'https://cryptocurrency.cv';

/** Tool output is capped so one call cannot flood a model's context window. */
export const MAX_RESULT_CHARS = 60_000;

export const DEFAULT_TIMEOUT_MS = 10_000;
/** Extra time for a paid call: the payment is verified before the answer and settled after it. */
const SETTLEMENT_TIMEOUT_MS = 40_000;
/** For tools whose route waits on a language model. */
export const AI_TIMEOUT_MS = 25_000;

export type ToolParamType = 'string' | 'number' | 'boolean';

export interface ToolParam {
  type: ToolParamType;
  description: string;
  default?: string | number | boolean;
  enum?: ReadonlyArray<string | number>;
  /** Smallest and largest accepted number. Enforced before any request. */
  minimum?: number;
  maximum?: number;
  /** Regular expression a string value must match in full. Enforced before any request. */
  pattern?: string;
  /** Query value sent when a boolean is true. False is then left out of the request. */
  flag?: string;
  /** Value that means "no filter" and is left out of the request. */
  omit?: string;
  /** Query value the API expects for an accepted value, where the two differ. */
  send?: Record<string, string>;
}

export interface ToolDefinition {
  /** Unique MCP tool name (snake_case). */
  name: string;
  /** Other names that resolve to this tool. Accepted by getTool, not listed. */
  aliases?: readonly string[];
  /** Model-facing description. Paid endpoints mention x402. */
  description: string;
  /** REST path on the API origin. Always starts with `/api/`. `{name}` is filled from that argument. */
  path: string;
  /** Picks another path when it depends on which arguments were given. */
  resolvePath?: (args: ResolvedArgs) => string;
  method?: 'GET' | 'POST';
  /** Input parameters. Keys are the MCP argument names. */
  params: Record<string, ToolParam>;
  /** Other accepted argument names, mapped to the name in `params`. */
  argAliases?: Record<string, string>;
  required?: readonly string[];
  /** Arguments used only by `transform`, never sent to the API. */
  localParams?: readonly string[];
  /** Renames an argument when it becomes a query-string key. */
  query?: Record<string, string>;
  /** Query pairs always appended regardless of arguments. */
  fixedQuery?: Record<string, string>;
  /** Send arguments as a JSON body (POST) instead of the query string. */
  body?: boolean;
  /** True when anonymous callers get HTTP 402 from the x402 paywall. */
  x402?: boolean;
  /** Description on the free server, for a tool that is free only with some arguments. */
  freeDescription?: string;
  /** Endpoints that answer with non-JSON bodies (RSS XML). */
  responseType?: 'json' | 'text';
  /** Request timeout; DEFAULT_TIMEOUT_MS when absent. */
  timeoutMs?: number;
  /** Reshapes a successful JSON response before it is returned. */
  transform?: (data: unknown, args: ResolvedArgs, apiBase: string) => unknown;
}

/** Arguments after aliases and defaults are applied, keyed by param name. */
export type ResolvedArgs = Record<string, string | number | boolean>;

const limit = (max: number, def = 10): ToolParam => ({
  type: 'number',
  description: `Maximum items to return (1-${max})`,
  default: def,
  minimum: 1,
  maximum: max,
});

/** Every tool marked with it maps to an endpoint priced in lib/x402/pricing. */
const X402 = ' Paid: $0.01 per answer in USDC on Base through x402. An unpaid call costs nothing and returns the payment requirements.';

const NEWS_CATEGORIES = [
  'general', 'bitcoin', 'ethereum', 'defi', 'nft', 'research', 'institutional', 'etf', 'derivatives',
  'onchain', 'macro', 'quant', 'journalism', 'asia', 'tradfi', 'mainstream', 'mining', 'gaming', 'altl1',
  'stablecoin', 'geopolitical', 'security', 'developer', 'layer2', 'solana', 'trading',
] as const;

const coinId = (example: string): ToolParam => ({
  type: 'string',
  description: `CoinGecko coin id, e.g. "${example}"`,
  pattern: '^[a-z0-9-]{1,64}$',
});

const FUNDING_EXCHANGES = ['binance', 'bybit', 'okx', 'bitget', 'hyperliquid', 'dydx'] as const;

const LANG: ToolParam = { type: 'string', description: 'ISO-639-1 language code for translated headlines (default en)' };

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Reads an integer argument that no route clamps for us. */
function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = Number.parseInt(String(value), 10);
  return Number.isFinite(parsed) ? Math.min(Math.max(parsed, min), max) : fallback;
}

/**
 * Cuts the trade lists of an options response to `limit` rows (the dashboard
 * view ignores the query parameter), and every other list of records too when
 * the whole response is over the result cap. Reports the cuts in meta.trimmed.
 */
function trimOptions(data: unknown, args: ResolvedArgs): unknown {
  if (!isObject(data)) return data;
  const max = clampInt(args.limit, 1, 100, 25);
  const oversized = JSON.stringify(data).length > MAX_RESULT_CHARS;
  const trimmed: Record<string, { returned: number; total: number }> = {};
  const walk = (value: unknown, path: string, key: string): unknown => {
    if (Array.isArray(value)) {
      const isTradeList = key === 'trades' || key === 'topTrades';
      if (value.length <= max || !(isTradeList || (oversized && isObject(value[0])))) return value;
      trimmed[path] = { returned: max, total: value.length };
      return value.slice(0, max);
    }
    if (!isObject(value)) return value;
    return Object.fromEntries(
      Object.entries(value).map(([name, child]) => [name, walk(child, path ? `${path}.${name}` : name, name)]),
    );
  };
  const result = walk(data, '', '') as JsonObject;
  if (Object.keys(trimmed).length === 0) return result;
  return { ...result, meta: { ...(isObject(result.meta) ? result.meta : {}), trimmed } };
}

/** Pages the source catalog, which the route returns whole and without an offset. */
function pageSources(data: unknown, args: ResolvedArgs): unknown {
  const rows = isObject(data) ? data.sources : data;
  if (!Array.isArray(rows)) return data;
  const max = clampInt(args.limit, 1, 200, 50);
  const offset = clampInt(args.offset, 0, Number.MAX_SAFE_INTEGER, 0);
  const sources = rows.slice(offset, offset + max);
  return { sources, total: rows.length, limit: max, offset, hasMore: offset + sources.length < rows.length };
}

const toolRoutes = (tools: readonly ToolDefinition[]) =>
  tools.map((tool) => ({ tool: tool.name, endpoint: `${tool.method ?? 'GET'} ${tool.path}` }));

/** Reduces the 450 KB OpenAPI document to a filterable path list plus the tool-to-route map. */
function summarizeOpenApi(data: unknown, args: ResolvedArgs, apiBase: string): unknown {
  const spec = isObject(data) && isObject(data.paths) ? data.paths : {};
  const needle = String(args.filter ?? '').toLowerCase();
  const matching = Object.entries(spec).filter(([path]) => path.toLowerCase().includes(needle));
  return {
    base: apiBase,
    openapi: new URL('/api/openapi.json', apiBase).toString(),
    total_paths: Object.keys(spec).length,
    matching_paths: matching.length,
    paths: matching.slice(0, clampInt(args.limit, 1, 400, 100)).map(([path, operations]) => {
      const methods = Object.entries(isObject(operations) ? operations : {});
      const summary = methods.map(([, operation]) => isObject(operation) && operation.summary).find(Boolean);
      return { path, methods: methods.map(([method]) => method.toUpperCase()), ...(summary ? { summary } : {}) };
    }),
    tools: toolRoutes(MCP_TOOLS),
  };
}

export const MCP_TOOLS: readonly ToolDefinition[] = [
  {
    name: 'get_crypto_news',
    aliases: ['get_latest_news'],
    description:
      'Get the latest crypto news from 300+ sources including CoinDesk, The Block, Decrypt, Bloomberg and Reuters. Use for general crypto news or headlines. Free.',
    path: '/api/news',
    params: {
      limit: limit(100),
      source: {
        type: 'string',
        description: 'Filter by source id: coindesk, theblock, decrypt, cointelegraph, bitcoinmagazine, blockworks, defiant',
      },
      category: {
        type: 'string',
        description: 'Filter by category',
        enum: NEWS_CATEGORIES,
      },
      quality: { type: 'string', description: 'Minimum source quality tier', enum: ['all', 'high', 'premium'] },
      contentType: {
        type: 'string',
        description: 'Only this kind of article',
        enum: ['news', 'opinion', 'analysis', 'press-release'],
      },
      sort: { type: 'string', description: '"impact" ranks by AI-scored market impact', enum: ['latest', 'impact'], omit: 'latest' },
      homepage_only: { type: 'boolean', description: 'Only the curated tier-1 and tier-2 homepage sources', flag: 'homepage' },
      lang: LANG,
    },
    query: { homepage_only: 'sources' },
  },
  {
    name: 'search_crypto_news',
    aliases: ['search_news'],
    description:
      'Full-text search of crypto news across all sources. Use when the user wants news about a specific topic, coin, or event. Free.',
    path: '/api/search',
    params: {
      keywords: { type: 'string', description: 'Search keywords, comma-separated (e.g. "ethereum,ETF" or "SEC,regulation")' },
      limit: limit(100),
      type: { type: 'string', description: 'What to search (default all)', enum: ['news', 'coins', 'all'] },
      semantic: { type: 'boolean', description: 'Match by meaning (embeddings) instead of keywords', flag: 'true' },
    },
    argAliases: { query: 'keywords' },
    required: ['keywords'],
    query: { keywords: 'q' },
  },
  {
    name: 'get_defi_news',
    description: 'DeFi-specific news: yield farming, DEXs, lending, protocols. Free.',
    path: '/api/defi',
    params: { limit: limit(30) },
  },
  {
    name: 'get_bitcoin_news',
    description: 'Bitcoin-specific news: BTC, Lightning Network, miners, ordinals. Free.',
    path: '/api/bitcoin',
    params: { limit: limit(30) },
  },
  {
    name: 'get_ethereum_news',
    description: 'Ethereum-specific news: ETH, L2s, EIPs, staking, dApps. Free.',
    path: '/api/news',
    params: { limit: limit(30) },
    fixedQuery: { category: 'ethereum' },
  },
  {
    name: 'get_altcoin_news',
    description: 'News about alternative Layer-1 chains and altcoins (non-BTC/ETH ecosystems). Free.',
    path: '/api/news',
    params: { limit: limit(30) },
    fixedQuery: { category: 'altl1' },
  },
  {
    name: 'get_breaking_news',
    description: 'Breaking crypto news from the last few hours. Use for the most recent or urgent headlines. Free.',
    path: '/api/breaking',
    params: { limit: limit(20, 5), lang: LANG },
  },
  {
    name: 'get_crypto_prices',
    aliases: ['get_coin_prices'],
    description:
      'Live cryptocurrency prices in USD with 24h change. Accepts CoinGecko coin ids. Use when the user asks about specific coin prices. Free.',
    path: '/api/prices',
    params: {
      coins: {
        type: 'string',
        description: 'Comma-separated CoinGecko coin ids (e.g. "bitcoin,ethereum,solana")',
        default: 'bitcoin,ethereum,solana',
      },
    },
  },
  {
    name: 'get_market_coins',
    aliases: ['get_top_coins'],
    description: 'Top coins ranked by market cap with price, volume, supply and 24h change. Use for a broad market snapshot. Free.',
    path: '/api/market/coins',
    params: { limit: limit(250, 50) },
  },
  {
    name: 'get_market_overview',
    description: 'Global crypto market overview: total market cap, BTC dominance, volume and active coins. Free.',
    path: '/api/global',
    params: {},
  },
  {
    name: 'compare_coins',
    description: 'Compare two or more coins side by side: price, market cap, volume, 24h change. Free.',
    path: '/api/market/compare',
    params: {
      coins: { type: 'string', description: 'Comma-separated CoinGecko coin ids to compare (e.g. "bitcoin,ethereum,solana"), max 25' },
    },
    required: ['coins'],
    query: { coins: 'ids' },
  },
  {
    name: 'get_fear_greed_index',
    aliases: ['get_fear_greed'],
    description:
      'Crypto Fear & Greed Index (0 = Extreme Fear, 100 = Extreme Greed) with history. Use when the user asks about market sentiment. Free.',
    path: '/api/fear-greed',
    params: { days: { type: 'number', description: 'Days of history (1-30)', minimum: 1, maximum: 30, default: 7 } },
  },
  {
    name: 'get_gas_prices',
    description: 'Current Ethereum gas prices (slow, standard, fast) in Gwei and network congestion. Free.',
    path: '/api/gas',
    params: {},
  },
  {
    name: 'get_regulatory_news',
    description: 'Regulatory and legal crypto news: SEC, CFTC, global regulation, lawsuits, compliance. Free.',
    path: '/api/regulatory',
    params: {
      limit: limit(30),
      view: {
        type: 'string',
        description: 'Which regulatory view to return',
        enum: ['events', 'jurisdictions', 'agencies', 'deadlines', 'summary'],
        omit: 'events',
      },
      jurisdiction: { type: 'string', description: 'Jurisdiction code, e.g. us, eu, uk, hk, sg, jp' },
      agency: { type: 'string', description: 'Agency code, e.g. sec, cftc, esma, fca' },
      sector: { type: 'string', description: 'Sector filter, e.g. exchanges, stablecoins, defi' },
      impact: { type: 'string', description: 'Impact filter, e.g. high' },
      days: { type: 'number', description: 'Lookback window in days (1-30 for events)', minimum: 1, maximum: 365 },
    },
    query: { view: 'action' },
  },
  {
    name: 'get_whale_alerts',
    description: 'Large BTC and ETH transfers from the newest blocks, labelled with the exchange when one is involved. Free.',
    path: '/api/whales',
    params: {
      limit: limit(50),
      min_usd: { type: 'number', description: 'Minimum transaction value in USD', minimum: 0, default: 1_000_000 },
      coin: { type: 'string', description: 'Only this coin', enum: ['btc', 'eth'] },
    },
    argAliases: { min_value: 'min_usd' },
  },
  {
    name: 'get_funding_rates',
    description: 'Perpetual futures funding rates across exchanges. Positive = longs pay shorts. Free.',
    path: '/api/funding',
    params: {
      symbol: { type: 'string', description: 'Trading pair (e.g. BTCUSDT, ETHUSDT)', default: 'BTCUSDT' },
      exchange: { type: 'string', description: 'Only this exchange', enum: FUNDING_EXCHANGES },
      min_spread: { type: 'number', description: 'Only pairs whose cross-exchange spread exceeds this percent', minimum: 0 },
      limit: limit(200, 50),
    },
    query: { min_spread: 'minSpread' },
  },
  {
    name: 'get_liquidations',
    description: 'Recent forced liquidations across crypto exchanges. Free.',
    path: '/api/liquidations',
    params: {},
  },
  {
    name: 'get_defi_yields',
    description: 'Top DeFi yield opportunities with APY, TVL and risk level. Free.',
    path: '/api/defi/yields',
    timeoutMs: AI_TIMEOUT_MS,
    params: {
      limit: limit(100),
      chain: { type: 'string', description: 'Filter by chain: ethereum, bsc, polygon, arbitrum, solana, avalanche' },
      project: { type: 'string', description: 'Filter by protocol, e.g. aave-v3, lido' },
      min_apy: { type: 'number', description: 'Minimum APY percent', minimum: 0 },
      max_apy: { type: 'number', description: 'Maximum APY percent (screens out obvious traps)', minimum: 0 },
      stable: { type: 'boolean', description: 'Only stablecoin pools', flag: 'true' },
      min_tvl: { type: 'number', description: 'Minimum TVL in USD', minimum: 0, default: 1_000_000 },
    },
  },
  {
    name: 'get_ai_market_brief',
    aliases: ['get_ai_brief'],
    description: 'AI-generated market brief: price action, sentiment, key news and notable events.' + X402,
    path: '/api/ai/brief',
    params: {
      date: { type: 'string', description: 'Brief for a date, YYYY-MM-DD (default today)' },
    },
    timeoutMs: AI_TIMEOUT_MS,
    x402: true,
  },
  {
    name: 'get_exchange_flows',
    description: 'Exchange inflow, outflow and net flow of a coin over the last complete day. Free.',
    path: '/api/onchain/exchange-flows',
    params: {
      coin: { type: 'string', description: 'Coin to track: btc or eth', default: 'btc' },
    },
    query: { coin: 'asset' },
    argAliases: { asset: 'coin' },
  },
  {
    name: 'get_token_unlocks',
    description: 'Upcoming token unlock schedules with amounts, USD value and expected impact. Free.',
    path: '/api/unlocks',
    params: {
      limit: limit(50),
      days: { type: 'number', description: 'Days to look ahead (1-90)', minimum: 1, maximum: 90, default: 30 },
      project: { type: 'string', description: 'Filter by project or token, e.g. arbitrum' },
      calendar: { type: 'boolean', description: 'Group the unlocks by date', flag: 'true' },
    },
  },
  {
    name: 'get_social_sentiment',
    description: 'Social sentiment for a coin from StockTwits and Reddit posts, news wording and the Fear & Greed Index. The inputs field counts what each source contributed.' + X402,
    path: '/api/social/sentiment',
    params: {
      coin: { type: 'string', description: 'Coin symbol (btc, eth, sol, ...)', default: 'btc' },
    },
    x402: true,
  },
  {
    name: 'get_api_health',
    description: 'Health status of the cryptocurrency.cv API and its data sources. Free.',
    path: '/api/health',
    params: {},
  },
  {
    name: 'get_trending_topics',
    description: 'Trending crypto topics with bullish/bearish/neutral sentiment. Free.',
    path: '/api/trending',
    params: {
      limit: limit(20),
      hours: { type: 'number', description: 'Time window in hours (1-72)', minimum: 1, maximum: 72, default: 24 },
    },
  },
  {
    name: 'get_crypto_stats',
    description: 'News analytics: articles per source, hourly distribution, category breakdown. Free.',
    path: '/api/stats',
    params: {},
  },
  {
    name: 'analyze_news',
    description: 'News with topic classification and sentiment analysis, filterable by topic or sentiment. Free.',
    path: '/api/analyze',
    params: {
      limit: limit(50),
      topic: { type: 'string', description: 'Filter by topic: Bitcoin, Ethereum, DeFi, NFTs, Regulation, Exchange, ...' },
      sentiment: { type: 'string', description: 'Filter by sentiment', enum: ['bullish', 'bearish', 'neutral'] },
    },
    timeoutMs: AI_TIMEOUT_MS,
  },
  {
    name: 'get_archive',
    description: 'Query the historical crypto news archive by date range, source, ticker or keyword. Coverage starts in September 2017; the response names the exact range. Many entries are Chinese-language newswire items. Free for the last 30 days; a search with older dates costs $0.01 in USDC on Base through x402.',
    freeDescription: 'Search the crypto news archive by keyword, source, ticker or date. Dates can go back 30 days; leave them out to search by keyword or ticker without a date limit. Many entries are Chinese-language newswire items.',
    path: '/api/archive',
    timeoutMs: AI_TIMEOUT_MS,
    params: {
      start_date: { type: 'string', description: 'Start date, YYYY-MM-DD' },
      end_date: { type: 'string', description: 'End date, YYYY-MM-DD' },
      source: { type: 'string', description: 'Filter by source name' },
      search: { type: 'string', description: 'Search query for titles and descriptions' },
      ticker: { type: 'string', description: 'Filter by coin ticker, e.g. BTC' },
      sentiment: { type: 'string', description: 'Filter by sentiment', enum: ['bullish', 'bearish', 'neutral'], send: { bullish: 'positive', bearish: 'negative' } },
      limit: limit(200, 20),
      offset: { type: 'number', description: 'Pagination offset', minimum: 0 },
    },
    query: { search: 'q' },
    argAliases: { query: 'search' },
  },
  {
    name: 'get_archive_stats',
    description: 'Statistics about the historical news archive (coverage, counts, date range). Free.',
    path: '/api/archive',
    timeoutMs: AI_TIMEOUT_MS,
    params: {},
    fixedQuery: { stats: 'true' },
  },
  {
    name: 'find_original_sources',
    description:
      'Trace where a story came from: the outlet that published it first, or the agency, company, research firm or social post the article credits. Free.',
    path: '/api/origins',
    params: {
      limit: limit(50),
      search: { type: 'string', description: 'Search query to filter articles' },
      source_type: {
        type: 'string',
        description: 'Filter by origin type',
        enum: ['official', 'press-release', 'social', 'blog', 'government', 'media', 'research'],
      },
    },
    query: { search: 'q' },
  },
  {
    name: 'get_portfolio_news',
    description: 'News for a set of coins with optional price data. Use when the user names specific holdings. Free.',
    path: '/api/portfolio',
    params: {
      coins: { type: 'string', description: 'Comma-separated coin symbols or names (e.g. "btc,eth,sol")' },
      limit: limit(50),
      prices: { type: 'boolean', description: 'Include price data (USD, 24h change, market cap)', default: true },
    },
    required: ['coins'],
  },
  {
    name: 'get_arbitrage',
    description: 'Cross-exchange arbitrage opportunities for a trading pair. Free.',
    path: '/api/trading/arbitrage',
    params: {
      symbol: { type: 'string', description: 'Asset symbol (e.g. BTC, ETH)', default: 'BTC' },
      min_spread: { type: 'number', description: 'Minimum spread percent', minimum: 0 },
      limit: limit(100),
    },
    query: { min_spread: 'minSpread' },
  },
  {
    name: 'get_orderbook',
    description: 'Order book depth (bid/ask levels and liquidity) for a trading pair on one or more exchanges. Free.',
    path: '/api/trading/orderbook',
    params: {
      symbol: { type: 'string', description: 'Trading pair (e.g. BTCUSDT)', default: 'BTCUSDT' },
      exchanges: { type: 'string', description: 'Comma-separated exchanges, e.g. "coinbase,kraken" (default all)' },
      depth: { type: 'number', description: 'Number of price levels (1-100)', minimum: 1, maximum: 100, default: 20 },
    },
    argAliases: { exchange: 'exchanges' },
  },
  {
    name: 'get_nft_news',
    description: 'NFT news articles: collections, marketplaces, drops, digital art. Free.',
    path: '/api/search',
    params: { limit: limit(30) },
    fixedQuery: { q: 'NFT', type: 'news' },
  },
  {
    name: 'get_stablecoin_data',
    aliases: ['get_stablecoins'],
    description: 'Stablecoin market data: market caps, volumes and peg status (USDT, USDC, DAI, ...). Free.',
    path: '/api/stablecoins',
    params: {
      limit: limit(100, 20),
      chains: { type: 'boolean', description: 'Return the per-chain breakdown instead', flag: 'true' },
    },
  },
  {
    name: 'get_options_data',
    description: 'Bitcoin or Ethereum options market: dashboard, trade flow, volatility surface, max pain or gamma exposure. Free.',
    path: '/api/options',
    params: {
      coin: { type: 'string', description: 'Coin symbol: btc or eth', default: 'btc' },
      view: {
        type: 'string',
        description: 'Which options view to return',
        enum: ['dashboard', 'flow', 'surface', 'maxpain', 'gamma'],
        default: 'dashboard',
      },
      expiry: { type: 'string', description: 'Expiry date for max pain, YYYY-MM-DD' },
      limit: { type: 'number', description: 'Maximum trades to list (1-100)', minimum: 1, maximum: 100, default: 25 },
    },
    query: { coin: 'underlying' },
    argAliases: { underlying: 'coin' },
    transform: trimOptions,
  },
  {
    name: 'get_events_calendar',
    description: 'Upcoming crypto events: conferences, hard forks, token unlocks, launches. Free.',
    path: '/api/events',
    params: {
      days: { type: 'number', description: 'Days to look ahead (1-90)', minimum: 1, maximum: 90, default: 30 },
      category: { type: 'string', description: 'Event category, e.g. conference, upgrade, macro, halving, unlock (default all)', omit: 'all' },
      importance: { type: 'string', description: 'Importance filter: critical, high, medium or low' },
      limit: limit(100, 20),
    },
  },
  {
    name: 'get_ai_sentiment',
    aliases: ['get_sentiment'],
    description: 'AI sentiment analysis for one asset or the whole market: score, confidence and key drivers from recent news.' + X402,
    path: '/api/sentiment',
    params: {
      asset: { type: 'string', description: 'Asset symbol (BTC, ETH, SOL, ...); omit for the whole market' },
      limit: limit(50, 20),
    },
    timeoutMs: AI_TIMEOUT_MS,
    x402: true,
  },
  {
    name: 'get_ai_summary',
    aliases: ['summarize_news'],
    description: 'AI-generated summary of the latest news, optionally for one source, in a chosen style.' + X402,
    path: '/api/summarize',
    params: {
      limit: { type: 'number', description: 'Number of articles to summarize (1-20)', minimum: 1, maximum: 20, default: 10 },
      source: { type: 'string', description: 'Restrict to one source id' },
      style: { type: 'string', description: 'Summary style: brief, detailed or bullet', default: 'brief' },
    },
    timeoutMs: AI_TIMEOUT_MS,
    x402: true,
  },
  {
    name: 'get_alerts',
    description: 'What needs attention now: the largest 24-hour price moves and breaking news, each with a severity. Free.',
    path: '/api/alerts',
    params: {},
  },
  {
    name: 'get_rss_feed',
    aliases: ['get_rss_feeds'],
    description: 'RSS feed (XML) for a news category, for subscribing in a feed reader. Free.',
    path: '/api/rss',
    params: {
      feed: { type: 'string', description: 'Feed slug: all, or a news category such as bitcoin, defi, layer2 or solana. An unknown slug returns the full list', default: 'all' },
      limit: limit(50, 20),
    },
    responseType: 'text',
  },
  {
    name: 'get_predictions',
    description: 'Prediction markets (Polymarket) about a coin that resolve within a timeframe, with their odds. Free.',
    path: '/api/predictions',
    params: {
      coin: { type: 'string', description: 'Coin symbol (btc, eth, sol, ...)', default: 'btc' },
      timeframe: { type: 'string', description: 'Prediction horizon', enum: ['24h', '7d', '30d', '90d'], default: '7d' },
    },
  },
  {
    name: 'get_l2_data',
    aliases: ['get_layer2_data'],
    description: 'Layer 2 data (TVL, transactions, fees) for Arbitrum, Optimism, Base, zkSync and more. Free.',
    path: '/api/l2',
    params: {},
  },
  {
    name: 'get_airdrops',
    description: 'Upcoming, active and ended crypto airdrops with eligibility and estimated value. Free.',
    path: '/api/airdrops',
    params: {
      status: { type: 'string', description: 'Filter by status', enum: ['upcoming', 'active', 'ended'], default: 'upcoming' },
      limit: limit(30),
    },
  },
  {
    name: 'get_macro_data',
    aliases: ['get_macro_indicators'],
    description: 'Macro backdrop for crypto: Federal Reserve rate, Treasury yields and other headline indicators, with a risk-appetite reading. Free.',
    path: '/api/macro',
    params: {},
  },
  {
    name: 'get_exchanges',
    description: 'Exchange directory: volume, trust score, fees, KYC and regulation status. Free.',
    path: '/api/exchanges',
    params: {
      sort: { type: 'string', description: 'Ranking order (default trust)', enum: ['trust', 'volume'] },
      limit: limit(100, 20),
    },
  },
  {
    name: 'get_glossary',
    description: 'Crypto glossary: look up a term or browse a category. Free.',
    path: '/api/glossary',
    params: {
      limit: limit(100, 20),
      term: { type: 'string', description: 'Term to define (e.g. "DeFi", "staking", "halving")' },
      category: {
        type: 'string',
        description: 'Filter by category',
        enum: ['basics', 'blockchain', 'culture', 'defi', 'governance', 'mining', 'nfts', 'security', 'trading'],
      },
    },
    argAliases: { query: 'term' },
  },
  {
    name: 'ask_crypto_question',
    aliases: ['ask_crypto'],
    description: 'Ask a natural-language question about crypto news and markets; returns an AI answer with sources.' + X402,
    path: '/api/ask',
    method: 'POST',
    params: {
      question: { type: 'string', description: 'The question (e.g. "What happened to Bitcoin this week?")' },
      context: { type: 'string', description: 'Optional extra context to refine the answer' },
    },
    required: ['question'],
    body: true,
    timeoutMs: AI_TIMEOUT_MS,
    x402: true,
  },
  {
    name: 'get_article',
    description:
      'Fetch one article. Give an archive id or slug to read it from the archive, or any article URL to extract its text and metadata from the publisher page. Pass exactly one of the three. Free.',
    path: '/api/article',
    resolvePath: (args) => {
      if (args.url) return '/api/article';
      if (args.id || args.slug) return '/api/articles';
      throw new Error('Provide one of id, slug or url.');
    },
    params: {
      id: { type: 'string', description: 'Archive article id' },
      slug: { type: 'string', description: 'Archive article slug' },
      url: { type: 'string', description: 'Public article URL to extract' },
    },
    timeoutMs: AI_TIMEOUT_MS,
  },
  {
    name: 'get_coin_detail',
    description: 'Market data for one coin: price, market cap, volume, supply, all-time high and 24h/7d/30d change. Free.',
    path: '/api/market/compare',
    params: { coin: coinId('bitcoin') },
    required: ['coin'],
    query: { coin: 'ids' },
  },
  {
    name: 'get_daily_digest',
    description: 'Compiled digest of the most important stories over the last 6, 12 or 24 hours, in full, brief or newsletter form.' + X402,
    path: '/api/digest',
    params: {
      period: { type: 'string', description: 'Period to cover', enum: ['6h', '12h', '24h'], default: '24h' },
      format: { type: 'string', description: 'Digest form', enum: ['full', 'brief', 'newsletter', 'ai-digest'], default: 'brief' },
    },
    timeoutMs: AI_TIMEOUT_MS,
    x402: true,
  },
  {
    name: 'get_defi_overview',
    description: 'DeFi total value locked: overall TVL, top protocols, chain distribution and 24h change. Free.',
    path: '/api/defi/summary',
    params: {},
  },
  {
    name: 'get_derivatives',
    description: 'Perpetual and futures tickers: open interest, volume, funding and basis across major venues. Free.',
    path: '/api/market/derivatives',
    params: {},
  },
  {
    name: 'get_dex_volumes',
    description: 'Decentralised exchange trading volumes by protocol, optionally for one chain. Free.',
    path: '/api/dex-volumes',
    params: {
      chain: { type: 'string', description: 'Filter by chain, e.g. ethereum, solana, base' },
      top: { type: 'number', description: 'Number of DEXes to return (1-100)', minimum: 1, maximum: 100, default: 20 },
    },
  },
  {
    name: 'get_market_dominance',
    description: 'Market-cap dominance split across BTC, ETH and other leading coins, with total market cap. Free.',
    path: '/api/market/dominance',
    params: {},
  },
  {
    name: 'get_narratives',
    description:
      'Narratives currently driving coverage (e.g. RWA, restaking, ETF flows) with momentum, sentiment and related tickers.' + X402,
    path: '/api/narratives',
    params: {
      limit: { type: 'number', description: 'Headlines to analyse, not narratives returned (1-80)', minimum: 1, maximum: 80, default: 50 },
      emerging: { type: 'boolean', description: 'Only narratives that are just starting to pick up', flag: 'true' },
    },
    timeoutMs: AI_TIMEOUT_MS,
    x402: true,
  },
  {
    name: 'get_ohlc',
    description: 'Open/high/low/close candles for one coin over 1 to 365 days. Free.',
    path: '/api/ohlc',
    params: {
      coin: coinId('bitcoin'),
      days: { type: 'number', description: 'Window in days', enum: [1, 7, 14, 30, 90, 180, 365], default: 30 },
    },
    required: ['coin'],
    query: { coin: 'coinId' },
  },
  {
    name: 'get_price_chart',
    description: 'Price, market cap and volume time series for one coin, from the last hour to all time. Free.',
    path: '/api/charts',
    params: {
      coin: coinId('ethereum'),
      range: { type: 'string', description: 'Time range', enum: ['1h', '24h', '7d', '30d', '90d', '1y', 'all'], default: '24h' },
    },
    required: ['coin'],
  },
  {
    name: 'get_source_feed_health',
    description:
      'Which news feeds are answering: success rate, latency, last error and last successful fetch per source. Use to tell thin coverage from a broken feed. Free.',
    path: '/api/sources/health',
    params: {
      status: { type: 'string', description: 'Only sources in this state', enum: ['failing', 'ok'] },
      category: { type: 'string', description: 'Restrict to one source category' },
      summary_only: { type: 'boolean', description: 'Counts only, without the per-source rows', flag: '1' },
    },
    query: { summary_only: 'summary' },
  },
  {
    name: 'get_source_health',
    description: 'Health of the API and its upstream data providers: status, latency and failures. Free.',
    path: '/api/health',
    params: {},
  },
  {
    name: 'get_source_leaderboard',
    description:
      'Ranks news outlets by how often they published a story first in the current window, with median lag when they followed. Read meta.caveats before quoting it: the window is days, timing comes from publisher feeds, and being first says nothing about accuracy. Free.',
    path: '/api/sources/leaderboard',
    params: {
      limit: { type: 'number', description: 'Maximum outlets to return (1-300)', minimum: 1, maximum: 300, default: 300 },
      category: { type: 'string', description: 'Restrict to one news category', enum: NEWS_CATEGORIES },
      ranked_only: { type: 'boolean', description: 'Only outlets with enough evidence for an origination rate', flag: '1' },
    },
    query: { ranked_only: 'ranked' },
  },
  {
    name: 'get_stories',
    description:
      'News grouped into events: one entry per story, with the outlet that published first and every outlet that followed. Use for "what happened" rather than "what was published", or to see who broke something. A story whose timing cannot be verified reports originator: null. Free.',
    path: '/api/stories',
    params: {
      limit: { type: 'number', description: 'Maximum stories to return (1-300)', minimum: 1, maximum: 300, default: 150 },
      category: { type: 'string', description: 'Restrict to one news category', enum: NEWS_CATEGORIES },
      min_outlets: { type: 'number', description: 'Fewest outlets per story (1-20); 1 includes exclusives', minimum: 1, maximum: 20, default: 2 },
      confidence: {
        type: 'string',
        description: 'Only stories whose attribution is at least this strong',
        enum: ['high', 'medium', 'low', 'unattributed'],
      },
    },
    query: { min_outlets: 'minOutlets' },
  },
  {
    name: 'get_story',
    description:
      'One clustered story in full: the originating outlet, every outlet that followed, the lag for each and the terms that grouped them. Ids come from get_stories and expire as the story leaves the analysis window. Free.',
    path: '/api/stories/{id}',
    params: { id: { type: 'string', description: 'Story id from get_stories', pattern: '^[A-Za-z0-9]{1,16}$' } },
    required: ['id'],
  },
  {
    name: 'get_top_gainers',
    description: 'Best-performing coins over 1h, 24h or 7d. Free.',
    path: '/api/market/gainers',
    params: {
      limit: limit(50),
      timeframe: { type: 'string', description: 'Performance window', enum: ['1h', '24h', '7d'], default: '24h' },
    },
  },
  {
    name: 'get_top_losers',
    description: 'Worst-performing coins over 1h, 24h or 7d. Free.',
    path: '/api/market/losers',
    params: {
      limit: limit(50),
      timeframe: { type: 'string', description: 'Performance window', enum: ['1h', '24h', '7d'], default: '24h' },
    },
  },
  {
    name: 'get_trading_signals',
    description: 'News-derived trading signals with direction, confidence and the evidence behind each.' + X402,
    path: '/api/signals',
    params: {
      ticker: { type: 'string', description: 'Filter by coin symbol, e.g. BTC' },
      min_confidence: { type: 'number', description: 'Leave out signals below this confidence percentage (0-100). Signals read from headlines without AI rarely pass 50', minimum: 0, maximum: 100 },
      limit: { type: 'number', description: 'Headlines to analyse, not signals returned (1-50)', minimum: 1, maximum: 50, default: 30 },
    },
    timeoutMs: AI_TIMEOUT_MS,
    x402: true,
  },
  {
    name: 'list_categories',
    description: 'Every news category with its source count. Use the ids as the category argument of get_crypto_news. Free.',
    path: '/api/news/categories',
    params: {},
  },
  {
    name: 'list_endpoints',
    description: 'The REST API behind these tools: paths from the live OpenAPI spec, optionally filtered, plus the route each tool calls. Free.',
    path: '/api/openapi.json',
    params: {
      filter: { type: 'string', description: 'Only paths containing this text, e.g. "defi"' },
      limit: limit(400, 100),
    },
    localParams: ['filter', 'limit'],
    transform: summarizeOpenApi,
  },
  {
    name: 'list_sources',
    description:
      'The news sources behind the aggregator: key (usable as the source argument elsewhere), name, category, tier and feed URL. When hasMore is true, call again with a higher offset. Free.',
    path: '/api/sources',
    params: {
      category: { type: 'string', description: 'Only this category, e.g. bitcoin, defi, institutional' },
      tier: { type: 'string', description: 'Only this tier, e.g. tier1 or research' },
      search: { type: 'string', description: 'Text to find in the source key, name or category' },
      limit: limit(200, 50),
      offset: { type: 'number', description: 'Pagination offset', minimum: 0, default: 0 },
    },
    localParams: ['limit', 'offset'],
    transform: pageSources,
  },
  {
    name: 'search_coins',
    description: 'Resolve a coin name, ticker or partial string to CoinGecko coin ids. Use before price or chart tools when you only have a ticker. Free.',
    path: '/api/market/search',
    params: { query: { type: 'string', description: 'Name or symbol, e.g. "sol" or "chainlink"' } },
    required: ['query'],
    query: { query: 'q' },
  },
];

/**
 * The tools of `/api/mcp/free`: everything that costs nothing, described
 * without prices. A tool that becomes paid in MCP_TOOLS leaves this list.
 */
export const FREE_MCP_TOOLS: readonly ToolDefinition[] = MCP_TOOLS.filter((tool) => !tool.x402).map((tool) => ({
  ...tool,
  description: tool.freeDescription ?? tool.description,
  ...(tool.transform === summarizeOpenApi && {
    transform: (data: unknown, args: ResolvedArgs, apiBase: string) => ({
      ...(summarizeOpenApi(data, args, apiBase) as JsonObject),
      tools: toolRoutes(FREE_MCP_TOOLS),
    }),
  }),
}));

/** `get_nft_news`, `getNftNews` and `get-nft-news` all share one key. */
const nameKey = (name: string): string => name.replace(/[_-]/g, '').toLowerCase();

const indexByKey = (tools: readonly ToolDefinition[]) =>
  new Map(tools.flatMap((tool) => [tool.name, ...(tool.aliases ?? [])].map((name) => [nameKey(name), tool] as const)));

const toolsByKey = indexByKey(MCP_TOOLS);
const freeToolsByKey = indexByKey(FREE_MCP_TOOLS);

/** Finds a tool by its listed name, a v4 stdio name, or the camelCase form of either. */
export function getTool(name: string, free = false): ToolDefinition | undefined {
  return (free ? freeToolsByKey : toolsByKey).get(nameKey(name));
}

export type ToolArgs = Record<string, unknown>;

export interface JsonSchemaProperty {
  type: ToolParamType;
  description: string;
  default?: string | number | boolean;
  enum?: Array<string | number>;
  minimum?: number;
  maximum?: number;
  pattern?: string;
}

export interface ToolInputSchema {
  type: 'object';
  properties: Record<string, JsonSchemaProperty>;
  required?: string[];
  additionalProperties: false;
}

/** JSON Schema for the tool's input, as advertised in `tools/list`. */
export function toolInputSchema(tool: ToolDefinition): ToolInputSchema {
  const properties: Record<string, JsonSchemaProperty> = {};
  for (const [key, param] of Object.entries(tool.params)) {
    const property: JsonSchemaProperty = { type: param.type, description: param.description };
    if (param.default !== undefined) property.default = param.default;
    if (param.enum) property.enum = [...param.enum];
    if (param.minimum !== undefined) property.minimum = param.minimum;
    if (param.maximum !== undefined) property.maximum = param.maximum;
    if (param.pattern) property.pattern = param.pattern;
    properties[key] = property;
  }
  const schema: ToolInputSchema = { type: 'object', properties, additionalProperties: false };
  if (tool.required && tool.required.length > 0) schema.required = [...tool.required];
  return schema;
}

/** Wire-format tool descriptor for `tools/list`. */
export function toolDescriptor(tool: ToolDefinition) {
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: toolInputSchema(tool),
    annotations: {
      title: tool.name.replace(/_/g, ' '),
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  };
}

export interface ToolRequest {
  url: string;
  method: 'GET' | 'POST';
  body?: string;
}

const isBlank = (value: unknown): boolean => value === undefined || value === null || value === '';

/** Arguments a tool cannot be called with. The endpoint answers with JSON-RPC InvalidParams. */
export class InvalidArgumentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidArgumentError';
  }
}

const isKnownArg = (tool: ToolDefinition, name: string): boolean =>
  Object.hasOwn(tool.params, name) || Object.hasOwn(tool.argAliases ?? {}, name);

/** The rejected value as the caller wrote it, short enough for an error message. */
const shown = (value: unknown): string => sliceText(JSON.stringify(value) ?? String(value), 120);

function expectedNumber({ minimum, maximum }: ToolParam): string {
  if (minimum !== undefined && maximum !== undefined) return `a number from ${minimum} to ${maximum}`;
  if (minimum !== undefined) return `a number of at least ${minimum}`;
  if (maximum !== undefined) return `a number of at most ${maximum}`;
  return 'a number';
}

/** Converts a given value to the parameter's type, or says what was expected instead. */
function parseValue(param: ToolParam, value: unknown): { value: string | number | boolean } | { expected: string } {
  let parsed: string | number | boolean;
  if (param.type === 'number') {
    const isNumeric = typeof value === 'number' || (typeof value === 'string' && value.trim() !== '');
    parsed = isNumeric ? Number(value) : Number.NaN;
    const { minimum = -Infinity, maximum = Infinity } = param;
    if (!Number.isFinite(parsed) || parsed < minimum || parsed > maximum) return { expected: expectedNumber(param) };
  } else if (param.type === 'boolean') {
    if (value !== true && value !== false && value !== 'true' && value !== 'false') return { expected: 'true or false' };
    parsed = value === true || value === 'true';
  } else {
    // Models send an all-digit id or tier as a number.
    if (typeof value !== 'string' && !Number.isFinite(value)) return { expected: 'a string' };
    parsed = String(value);
    if (param.pattern && !new RegExp(param.pattern).test(parsed)) return { expected: param.description };
  }
  if (!param.enum) return { value: parsed };
  // "BTC" and "btc" mean the same; the request carries the listed spelling.
  const wanted = String(parsed).toLowerCase();
  const match = param.enum.find((option) => String(option).toLowerCase() === wanted);
  return match === undefined ? { expected: `one of ${param.enum.join(', ')}` } : { value: match };
}

/**
 * Checks the arguments of a call against the tool's parameters and applies
 * aliases and defaults. Throws InvalidArgumentError for an unknown name, a
 * value of the wrong type, out of range or not listed, and a missing argument.
 */
export function resolveArgs(tool: ToolDefinition, args: ToolArgs): ResolvedArgs {
  const unknown = Object.keys(args).filter((name) => !isKnownArg(tool, name));
  if (unknown.length > 0) {
    const names = unknown.map((name) => `"${name}"`).join(', ');
    const accepted = Object.keys(tool.params).join(', ') || 'none';
    throw new InvalidArgumentError(
      `Unknown argument ${sliceText(names, 200)} for tool ${tool.name}. Accepted arguments: ${accepted}`,
    );
  }
  const given: ToolArgs = { ...args };
  for (const [alias, key] of Object.entries(tool.argAliases ?? {})) {
    if (isBlank(given[key])) given[key] = args[alias];
  }
  const out: ResolvedArgs = {};
  for (const [key, param] of Object.entries(tool.params)) {
    if (isBlank(given[key])) {
      if (param.default !== undefined) out[key] = param.default;
      continue;
    }
    const result = parseValue(param, given[key]);
    if ('expected' in result) {
      throw new InvalidArgumentError(
        `Invalid argument "${key}" for tool ${tool.name}: expected ${result.expected}, got ${shown(given[key])}`,
      );
    }
    out[key] = result.value;
  }
  for (const key of tool.required ?? []) {
    if (out[key] === undefined) {
      throw new InvalidArgumentError(`Missing required argument "${key}" for tool ${tool.name}`);
    }
  }
  return out;
}

/** Builds the HTTP request a tool call maps onto. Pure; no network. */
export function buildToolRequest(tool: ToolDefinition, args: ToolArgs, apiBase: string = DEFAULT_API_BASE): ToolRequest {
  const resolved = resolveArgs(tool, args);
  const pathArgs = new Set<string>();
  const path = (tool.resolvePath?.(resolved) ?? tool.path).replace(/\{(\w+)\}/g, (_match, key: string) => {
    pathArgs.add(key);
    return encodeURIComponent(String(resolved[key]));
  });
  const url = new URL(path, apiBase);
  const method = tool.method ?? 'GET';
  for (const [key, value] of Object.entries(tool.fixedQuery ?? {})) {
    url.searchParams.set(key, value);
  }
  if (tool.body) {
    return { url: url.toString(), method, body: JSON.stringify(resolved) };
  }
  for (const [key, value] of Object.entries(resolved)) {
    if (pathArgs.has(key) || tool.localParams?.includes(key)) continue;
    const { flag, omit, send } = tool.params[key];
    if (value === omit) continue;
    const isOn = value === true || value === 'true';
    if (flag !== undefined && !isOn) continue;
    url.searchParams.set(tool.query?.[key] ?? key, flag ?? send?.[String(value)] ?? String(value));
  }
  return { url: url.toString(), method };
}

/** Shape of the x402 v2 payment-required payload the paywall returns. */
interface PaymentRequiredPayload {
  x402Version?: number;
  error?: string;
  message?: string;
  accepts?: Array<{ scheme?: string; network?: string; amount?: string; extra?: { name?: string } }>;
  resource?: { url?: string; description?: string };
}

function formatUsdc(amount: string | undefined): string | undefined {
  if (!amount || !/^\d+$/.test(amount)) return undefined;
  const dollars = Number(amount) / 1_000_000;
  return `$${dollars.toFixed(dollars < 0.01 ? 3 : 2)}`;
}

/** Turns an x402 402 payload into one readable line for the model. */
export function formatPaymentRequired(payload: unknown, requestUrl: string): string {
  const data = (payload && typeof payload === 'object' ? payload : {}) as PaymentRequiredPayload;
  const url = data.resource?.url ?? requestUrl;
  const description = data.resource?.description;
  const offer = data.accepts?.[0];
  const price = formatUsdc(offer?.amount);
  const asset = offer?.extra?.name ?? 'USDC';
  const network = offer?.network;
  const parts = [`Payment required: ${url}`];
  if (description) parts.push(`(${description})`);
  if (price) parts.push(`costs ${price} ${asset}${network ? ` on ${network}` : ''} per request via x402.`);
  else parts.push('is a paid endpoint (x402).');
  if (data.message) parts.push(data.message);
  parts.push(
    'To pay, sign one of the accepts entries with an x402 client (for example @x402/mcp) and repeat this call with the payment in _meta["x402/payment"]. Docs: https://cryptocurrency.cv/llms.txt',
  );
  return parts.join(' ');
}

/** `_meta` keys of the x402 MCP transport (specs/transports-v2/mcp.md). */
export const PAYMENT_META = 'x402/payment';
export const PAYMENT_RESPONSE_META = 'x402/payment-response';

/**
 * A 402 as the x402 MCP transport wants it: the challenge as structured
 * content, and the same as JSON in the first text block. The second block is
 * for a model whose client knows nothing about x402.
 */
function paymentRequiredResult(payload: unknown, requestUrl: string): ToolResult {
  const readable: ToolResultContent = {
    type: 'text',
    text: formatPaymentRequired(payload, requestUrl),
  };
  const data = (payload && typeof payload === 'object' ? payload : {}) as JsonObject;
  if (!Array.isArray(data.accepts)) return { content: [readable], isError: true };

  const challenge: JsonObject = {
    x402Version: data.x402Version,
    error: data.message ?? data.error,
    resource: data.resource,
    // The v1 name and the schemas are for HTTP clients; signers need the rest.
    accepts: data.accepts.map(({ maxAmountRequired: _v1, outputSchema: _schema, ...accept }) => accept),
  };
  return {
    content: [{ type: 'text', text: JSON.stringify(challenge) }, readable],
    structuredContent: challenge,
    isError: true,
  };
}

/** The settlement receipt the API returned, or undefined when nothing was charged. */
function settlementMeta(response: Response): Record<string, unknown> | undefined {
  const receipt = response.headers.get('payment-response');
  if (!receipt) return undefined;
  const decoded = parseJsonBody(Buffer.from(receipt, 'base64').toString('utf8'));
  return decoded ? { [PAYMENT_RESPONSE_META]: decoded } : undefined;
}

export interface ToolResultContent {
  type: 'text';
  text: string;
}

export interface ToolResult {
  content: ToolResultContent[];
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
  _meta?: Record<string, unknown>;
}

export interface ExecuteOptions {
  apiBase?: string;
  userAgent: string;
  /** The x402 PaymentPayload the client sent with this call, if any. */
  payment?: unknown;
  /** Answer a paid request with a plain refusal: no price and no way to pay. */
  freeOnly?: boolean;
  /** Extra request headers, sent with every call. */
  headers?: Record<string, string>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

// JSON-safe truncation, same algorithm as mcp/src/api.ts. That package is
// published on its own and is not importable from the app build.

/** Cuts a string without leaving half of a surrogate pair at the end. */
function sliceText(text: string, length: number): string {
  const end = length > 0 && /[\uD800-\uDBFF]/.test(text.charAt(length - 1)) ? length - 1 : length;
  return text.slice(0, end);
}

/** Caps plain text (RSS, Markdown, error messages). JSON goes through truncateJsonSafely. */
export function clipText(text: string, maxChars: number = MAX_RESULT_CHARS): string {
  if (text.length <= maxChars) return text;
  const note = '\n\n[truncated; narrow the request with a smaller limit or more filters]';
  return `${sliceText(text, Math.max(0, maxChars - note.length))}${note}`.slice(0, maxChars);
}

const TRUNCATION_HINT = 'Pass limit/page/category filters to narrow results.';
/** Room kept free for the metadata fields added to a truncated result. */
const METADATA_RESERVE = 512;
/** Strings shorter than this are never cut on their own. */
const LONG_STRING = 1_000;

/** One way to shrink a document: cut these same-length sibling arrays, or this one string. */
interface Cut {
  path: string;
  /** Serialized size of everything this cut can remove. */
  size: number;
  /** Original item count (arrays) or character count (strings). */
  length: number;
  unit: 'Items' | 'Chars';
  /** Serialized size when only the first n items or characters are kept. */
  sizeAt(n: number): number;
  apply(n: number): void;
}

/**
 * Walks parsed JSON, returning its compact serialized size and collecting every
 * possible cut. Arrays of equal length in one object (prices/volumes, or
 * expiries/ivMatrix) are cut together so their indexes still line up.
 */
function collectCuts(value: unknown, path: string, cuts: Cut[]): number {
  if (value === null || typeof value !== 'object') return JSON.stringify(value).length;
  const isArray = Array.isArray(value);
  const node = value as JsonObject;
  const keys = Object.keys(node);
  const arrays = new Map<number, Array<{ key: string; prefix: number[] }>>();
  let size = 2 + Math.max(0, keys.length - 1);

  for (const key of keys) {
    const child = node[key];
    const childPath = isArray ? `${path}[${key}]` : path ? `${path}.${key}` : key;
    let childSize: number;
    if (Array.isArray(child)) {
      // prefix[n] is the serialized size of the first n items, brackets and commas included.
      const prefix = [2];
      child.forEach((item, i) => {
        prefix.push(prefix[i] + collectCuts(item, `${childPath}[${i}]`, cuts) + (i > 0 ? 1 : 0));
      });
      childSize = prefix[child.length];
      if (child.length > 1) {
        const group = isArray ? undefined : arrays.get(child.length);
        if (group) group.push({ key, prefix });
        else if (!isArray) arrays.set(child.length, [{ key, prefix }]);
      }
    } else {
      childSize = collectCuts(child, childPath, cuts);
      if (typeof child === 'string' && child.length > LONG_STRING) {
        cuts.push({
          path: childPath,
          size: childSize,
          length: child.length,
          unit: 'Chars',
          sizeAt: (n) => JSON.stringify(sliceText(child, n)).length,
          apply: (n) => {
            node[key] = sliceText(child, n);
          },
        });
      }
    }
    size += childSize + (isArray ? 0 : JSON.stringify(key).length + 1);
  }

  for (const [length, group] of arrays) {
    const sizeAt = (n: number) => group.reduce((sum, { prefix }) => sum + prefix[n], 0);
    cuts.push({
      path: group.map(({ key }) => (path ? `${path}.${key}` : key)).join(', '),
      size: sizeAt(length),
      length,
      unit: 'Items',
      sizeAt,
      apply: (n) => {
        for (const { key } of group) node[key] = (node[key] as unknown[]).slice(0, n);
      },
    });
  }
  return size;
}

/** Largest n in 0..cut.length whose serialized size is within the allowance, or -1. */
function largestFit(cut: Cut, allowance: number): number {
  let low = -1;
  let high = cut.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (cut.sizeAt(middle) <= allowance) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** Last resort: keep at most `cap` entries of every array and object, and shorten strings to match. */
function capEverything(value: unknown, cap: number): unknown {
  if (typeof value === 'string') return sliceText(value, cap * 40);
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.slice(0, cap).map((item) => capEverything(item, cap));
  return Object.fromEntries(
    Object.entries(value)
      .slice(0, cap)
      .map(([key, item]) => [key, capEverything(item, cap)]),
  );
}

function withMetadata(root: JsonObject, details: JsonObject): string {
  const metadata = { _truncated: true, ...details, _hint: TRUNCATION_HINT };
  // Listed twice: first so a reader meets it first, last so a payload key cannot override it.
  return JSON.stringify({ ...metadata, ...root, ...metadata });
}

/**
 * Serializes a value as JSON of at most `maxChars` characters that always
 * parses. Indented when that fits, compact when only that fits, otherwise
 * shortened by the single cut that keeps the most data and labelled with
 * `_truncated`, `_originalItems` and `_returnedItems` (`_originalChars` and
 * `_returnedChars` when the bulk was one long string).
 */
export function truncateJsonSafely(value: unknown, maxChars: number = MAX_RESULT_CHARS): string {
  const compact = JSON.stringify(value) ?? 'null';
  if (compact.length <= maxChars) {
    const pretty = JSON.stringify(value, null, 2) ?? 'null';
    return pretty.length <= maxChars ? pretty : compact;
  }

  // Re-parsing gives a private copy, so cutting never touches the caller's value.
  const parsed: unknown = JSON.parse(compact);
  const root: JsonObject =
    parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as JsonObject)
      : { [Array.isArray(parsed) ? 'items' : 'text']: parsed };
  const budget = maxChars - METADATA_RESERVE;
  const cuts: Cut[] = [];
  const total = collectCuts(root, '', cuts);

  let best: { cut: Cut; keep: number; size: number } | undefined;
  for (const cut of cuts) {
    const rest = total - cut.size;
    if (rest >= budget) continue;
    const keep = largestFit(cut, budget - rest);
    if (keep < 1) continue;
    const size = rest + cut.sizeAt(keep);
    if (!best || size > best.size) best = { cut, keep, size };
  }

  const largest = cuts.reduce<Cut | undefined>(
    (top, cut) => (cut.unit === 'Items' && (!top || cut.size > top.size) ? cut : top),
    undefined,
  );
  const originalItems = largest?.length ?? Object.keys(root).length;

  if (best) {
    const { cut, keep } = best;
    cut.apply(keep);
    const result = withMetadata(root, {
      [`_original${cut.unit}`]: cut.length,
      [`_returned${cut.unit}`]: keep,
      _truncatedPath: sliceText(cut.path, 120),
    });
    if (isValidWithin(result, maxChars)) return result;
  }

  // No single cut was enough: several large branches. Halve every level until it fits.
  for (let cap = 4_096; cap >= 1; cap = Math.floor(cap / 2)) {
    const result = withMetadata(capEverything(root, cap) as JsonObject, {
      _originalItems: originalItems,
      _returnedItems: Math.min(originalItems, cap),
    });
    if (isValidWithin(result, maxChars)) return result;
  }
  const empty = withMetadata({}, { _originalItems: originalItems, _returnedItems: 0 });
  return empty.length <= maxChars ? empty : '{}';
}

function isValidWithin(text: string, maxChars: number): boolean {
  if (text.length > maxChars) return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Decodes a JSON body once. A body that is itself a JSON string holding an
 * object or array is unwrapped too, so no caller gets JSON inside a string.
 * Undefined when the body is not JSON.
 */
function parseJsonBody(raw: string): unknown {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'string' || !/^\s*[[{]/.test(parsed)) return parsed;
    return parseJsonBody(parsed) ?? parsed;
  } catch {
    return undefined;
  }
}

function textResult(text: string, isError = false): ToolResult {
  return { content: [{ type: 'text', text: clipText(text) }], isError: isError || undefined };
}

function jsonResult(value: unknown): ToolResult {
  return { content: [{ type: 'text', text: truncateJsonSafely(value) }] };
}

/**
 * Executes a tool against the public HTTP API and returns an MCP tool result.
 * Network and upstream errors are reported inside the result (isError) so the
 * calling model can react; nothing throws except a programming error.
 */
export async function executeTool(tool: ToolDefinition, args: ToolArgs, options: ExecuteOptions): Promise<ToolResult> {
  const apiBase = options.apiBase ?? DEFAULT_API_BASE;
  const doFetch = options.fetchImpl ?? fetch;
  let request: ToolRequest;
  let resolved: ResolvedArgs;
  try {
    // The endpoint has refused unknown names by now (resolveArgs). Code that
    // calls this directly may share one set of arguments between tools.
    const known = Object.fromEntries(Object.entries(args).filter(([name]) => isKnownArg(tool, name)));
    resolved = resolveArgs(tool, known);
    request = buildToolRequest(tool, known, apiBase);
  } catch (error) {
    return textResult(error instanceof Error ? error.message : String(error), true);
  }

  const headers: Record<string, string> = {
    ...options.headers,
    'User-Agent': options.userAgent,
    Accept: tool.responseType === 'text' ? 'application/rss+xml, application/xml, text/xml, application/json' : 'application/json',
  };
  if (request.body) headers['Content-Type'] = 'application/json';
  if (!options.freeOnly && options.payment && typeof options.payment === 'object') {
    headers['PAYMENT-SIGNATURE'] = Buffer.from(JSON.stringify(options.payment)).toString('base64');
  }

  let response: Response;
  let raw: string;
  try {
    response = await doFetch(request.url, {
      method: request.method,
      headers,
      body: request.body,
      signal: AbortSignal.timeout(
        (options.timeoutMs ?? tool.timeoutMs ?? DEFAULT_TIMEOUT_MS) +
          (headers['PAYMENT-SIGNATURE'] ? SETTLEMENT_TIMEOUT_MS : 0),
      ),
    });
    raw = await response.text();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    const late = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
    return textResult(
      late
        ? `${request.url} did not answer in time. Retry, or ask for less with a smaller limit.`
        : `Request to ${request.url} failed: ${reason}`,
      true,
    );
  }

  const parsed = parseJsonBody(raw);

  if (response.status === 402) {
    if (options.freeOnly) {
      return textResult(
        'Not available here. For the archive, use dates within the last 30 days or leave the dates out; otherwise use another tool.',
        true,
      );
    }
    return paymentRequiredResult(parsed, request.url);
  }
  if (!response.ok) {
    const detail =
      parsed && typeof parsed === 'object'
        ? ((parsed as { message?: string; error?: string }).message ?? (parsed as { error?: string }).error)
        : undefined;
    const hint =
      response.status === 429
        ? options.freeOnly
          ? '. The hourly limit was reached; try again later.'
          : '. The hourly limit for callers without a key was reached; wait, or send a key in the X-API-Key header of the MCP connection (https://cryptocurrency.cv/keys).'
        : '';
    return textResult(`${request.url} returned HTTP ${response.status}${detail ? `: ${detail}` : ''}${hint}`, true);
  }
  const _meta = settlementMeta(response);
  const result =
    parsed !== undefined
      ? jsonResult(tool.transform ? tool.transform(parsed, resolved, apiBase) : parsed)
      : textResult(raw);
  return _meta ? { ...result, _meta } : result;
}
