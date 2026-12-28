/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

/**
 * A small typed client for the cryptocurrency.cv API in one file. Copy it into your project.
 *
 *   import { CryptoNewsAPI } from './crypto-news-sdk.js';
 *
 *   const api = new CryptoNewsAPI();
 *   for (const article of await api.news({ limit: 3 })) {
 *     console.log(article.source, article.title);
 *   }
 *
 * Every other endpoint is reachable with api.get(path, params) and api.post(path, body).
 * The full list is at https://cryptocurrency.cv/llms-full.txt. An installable client is in
 * sdk/typescript.
 */

export interface Article {
  title: string;
  link: string;
  description?: string;
  pubDate: string;
  source: string;
  category: string;
  timeAgo: string;
}

export interface ArchivedArticle {
  title: string;
  link: string;
  pub_date: string | null;
  source: string;
  tickers: string[];
}

export interface TrendingTopic {
  topic: string;
  count: number;
  sentiment: string;
  recentHeadlines: string[];
}

export interface Source {
  key: string;
  name: string;
  url: string;
  category: string;
}

export interface Price {
  usd: number;
  usd_market_cap?: number;
  usd_24h_vol?: number;
  usd_24h_change?: number;
}

export interface Coin {
  id: string;
  symbol: string;
  name: string;
  current_price: number;
  market_cap: number;
  price_change_percentage_24h: number;
}

export interface Candle {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface FearGreed {
  value: number;
  valueClassification: string;
  timestamp: number;
}

export interface Signal {
  ticker: string;
  signal: string;
  confidence: number;
  timeframe: string;
  reasoning: string;
}

export interface Answer {
  question: string;
  answer: string;
  citations?: unknown[];
}

export interface WhaleAlert {
  symbol: string;
  amount: number;
  amountUsd: number;
  from: { address: string; ownerType?: string };
  to: { address: string; ownerType?: string };
}

export interface ClientOptions {
  /** Optional. Keys are sold at https://cryptocurrency.cv/keys */
  apiKey?: string;
  baseUrl?: string;
  /** Milliseconds before a request is given up. Default 60000. */
  timeout?: number;
}

type Params = Record<string, string | number | boolean | undefined>;

/** The API answered with an error status. */
export class APIError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(`${status}: ${message}`);
    this.name = 'APIError';
    this.status = status;
  }
}

export class CryptoNewsAPI {
  private readonly baseUrl: string;
  private readonly timeout: number;
  private readonly headers: Record<string, string> = {};

  constructor(options: ClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? 'https://cryptocurrency.cv').replace(/\/+$/, '');
    this.timeout = options.timeout ?? 60_000;
    if (options.apiKey) this.headers['X-API-Key'] = options.apiKey;
  }

  /** GET any endpoint. Parameters set to undefined are left out. */
  get<T = any>(path: string, params: Params = {}): Promise<T> {
    const query = new URLSearchParams();
    for (const [name, value] of Object.entries(params)) {
      if (value !== undefined) query.set(name, String(value));
    }
    const search = query.toString();
    return this.send<T>(path + (search ? `?${search}` : ''), { headers: this.headers });
  }

  /** POST a JSON body to any endpoint. */
  post<T = any>(path: string, body: unknown): Promise<T> {
    return this.send<T>(path, {
      method: 'POST',
      headers: { ...this.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  private async send<T>(path: string, init: RequestInit): Promise<T> {
    const request = () =>
      fetch(this.baseUrl + path, { ...init, signal: AbortSignal.timeout(this.timeout) });
    let response = await request();
    // Wait once when the server names a short delay; the hourly limits need a longer one.
    const wait = Number(response.headers.get('Retry-After') ?? NaN);
    if ((response.status === 429 || response.status === 503) && wait <= 60) {
      await new Promise((resolve) => setTimeout(resolve, wait * 1000));
      response = await request();
    }
    if (!response.ok) {
      throw new APIError(response.status, (await response.text()).slice(0, 300));
    }
    const isJson = response.headers.get('content-type')?.includes('json');
    return (await (isJson ? response.json() : response.text())) as T;
  }

  // News

  /** Latest articles. At most 3 without a key. */
  async news(options: { limit?: number; category?: string; source?: string } = {}) {
    return (await this.get<{ articles: Article[] }>('/api/news', options)).articles;
  }

  /** Recent articles that mention the query. */
  async search(query: string, limit = 10) {
    return (await this.get<{ articles: Article[] }>('/api/search', { q: query, limit })).articles;
  }

  /** Articles from the last two hours. */
  async breaking(limit = 10) {
    return (await this.get<{ articles: Article[] }>('/api/breaking', { limit })).articles;
  }

  /** Topics by number of mentions. */
  async trending(limit = 10) {
    return (await this.get<{ trending: TrendingTopic[] }>('/api/trending', { limit })).trending;
  }

  /** Archived articles between two dates (YYYY-MM-DD), September 2017 to December 2025. */
  archive(options: {
    startDate: string;
    endDate: string;
    ticker?: string;
    query?: string;
    limit?: number;
    offset?: number;
  }) {
    return this.get<{ total: number; count: number; articles: ArchivedArticle[] }>('/api/archive', {
      start_date: options.startDate,
      end_date: options.endDate,
      ticker: options.ticker,
      q: options.query,
      limit: options.limit,
      offset: options.offset,
    });
  }

  /** News sources. The key field goes into news({ source }). */
  async sources(category?: string) {
    return (await this.get<{ sources: Source[] }>('/api/sources', { category })).sources;
  }

  // Market data

  /** Prices by CoinGecko id, for example ['bitcoin']. At most 3 without a key. */
  prices(coins: string[]) {
    return this.get<Record<string, Price>>('/api/prices', { coins: coins.join(',') });
  }

  /** Coins by market cap. */
  async coins(limit = 100) {
    return (await this.get<{ coins: Coin[] }>('/api/market/coins', { limit })).coins;
  }

  /** Open, high, low and close for a coin id. */
  candles(coin: string, days = 30) {
    return this.get<Candle[]>(`/api/market/ohlc/${encodeURIComponent(coin)}`, { days });
  }

  /** Current Fear and Greed Index. */
  async fearGreed() {
    return (await this.get<{ current: FearGreed }>('/api/fear-greed', { days: 1 })).current;
  }

  // Analysis

  /** Sentiment of recent news. A ticker filters articles and distribution, not market. */
  sentiment(asset?: string) {
    return this.get('/api/sentiment', { asset });
  }

  /** Signals read from news. Not financial advice. */
  async signals(ticker?: string) {
    return (await this.get<{ signals: Signal[] }>('/api/signals', { ticker })).signals;
  }

  /** Answer to a question, with the articles it used. */
  ask(question: string) {
    return this.get<Answer>('/api/ask', { q: question });
  }

  /** Large BTC and ETH transfers. */
  async whaleAlerts(options: { minUsd?: number; limit?: number } = {}) {
    const { minUsd = 1_000_000, limit = 20 } = options;
    const result = await this.get<{ alerts: WhaleAlert[] }>('/api/whale-alerts', {
      minValue: minUsd,
      limit,
    });
    return result.alerts;
  }
}

export default CryptoNewsAPI;
