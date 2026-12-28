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
 * Free Crypto News API Client for React Native
 */

const BASE_URL = 'https://cryptocurrency.cv';

export interface Article {
  title: string;
  link: string;
  description?: string;
  pubDate: string;
  source: string;
  timeAgo: string;
  ticker?: string;
  image?: string;
}

export interface NewsResponse {
  articles: Article[];
  totalCount: number;
  fetchedAt: string;
}

export interface Sentiment {
  overall: string;
  score: number;
  label: 'bullish' | 'bearish' | 'neutral';
}

export interface MarketCoin {
  id: string;
  symbol: string;
  name: string;
  price: number;
  change24h: number;
  marketCap: number;
  volume24h: number;
  image?: string;
}

export interface FearGreed {
  value: number;
  classification: string;
  timestamp: string;
}

export interface ChartDataPoint {
  timestamp: number;
  price: number;
  volume: number;
}

export interface ChartResponse {
  coin: string;
  range: string;
  priceData: ChartDataPoint[];
  stats: {
    high: number;
    low: number;
    open: number;
    close: number;
    changePercent: number;
  };
}

type ApiNews = Omit<NewsResponse, 'articles'> & { articles: Array<Article & { imageUrl?: string }> };

interface ApiCoin {
  id: string;
  symbol: string;
  name: string;
  image?: string;
  current_price: number;
  market_cap: number;
  total_volume: number;
  price_change_percentage_24h: number | null;
}

const toNews = (news: ApiNews): NewsResponse => ({
  ...news,
  articles: news.articles.map((article) => ({ ...article, image: article.imageUrl })),
});

const toCoin = (coin: ApiCoin): MarketCoin => ({
  id: coin.id,
  symbol: coin.symbol.toUpperCase(),
  name: coin.name,
  image: coin.image,
  price: coin.current_price,
  change24h: coin.price_change_percentage_24h ?? 0,
  marketCap: coin.market_cap,
  volume24h: coin.total_volume,
});

class CryptoNewsClient {
  private baseUrl: string;
  private coinIds = new Map<string, string>();

  constructor(baseUrl: string = BASE_URL) {
    this.baseUrl = baseUrl;
  }

  private async fetch<T>(endpoint: string, params?: Record<string, string>): Promise<T> {
    const url = new URL(`${this.baseUrl}${endpoint}`);
    if (params) {
      Object.entries(params).forEach(([key, value]) => {
        url.searchParams.append(key, value);
      });
    }

    const response = await fetch(url.toString(), {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'CryptoNews-Mobile/1.0',
      },
    });

    if (!response.ok) {
      throw new Error(`API Error: ${response.status}`);
    }

    return response.json() as Promise<T>;
  }

  // News endpoints
  async getNews(limit: number = 20, source?: string, ticker?: string, page: number = 1): Promise<NewsResponse> {
    if (ticker) return this.search(ticker, limit);
    const params: Record<string, string> = { limit: limit.toString(), page: page.toString() };
    if (source) params.source = source;
    return toNews(await this.fetch<ApiNews>('/api/news', params));
  }

  async getBreakingNews(limit: number = 10): Promise<NewsResponse> {
    return toNews(await this.fetch<ApiNews>('/api/breaking', { limit: limit.toString() }));
  }

  /** The stories with the highest impact. /api/trending lists topics, not articles. */
  async getTrending(limit: number = 10): Promise<NewsResponse> {
    return toNews(await this.fetch<ApiNews>('/api/news', { sort: 'impact', limit: limit.toString() }));
  }

  async search(query: string, limit: number = 20): Promise<NewsResponse> {
    return toNews(await this.fetch<ApiNews>('/api/search', { q: query, type: 'news', limit: limit.toString() }));
  }

  // AI endpoints
  async getSentiment(asset?: string): Promise<Sentiment> {
    const { market } = await this.fetch<{ market: { overall: string; score: number } }>(
      '/api/sentiment',
      asset ? { asset } : undefined,
    );
    const label = market.overall.includes('bullish')
      ? 'bullish'
      : market.overall.includes('bearish')
        ? 'bearish'
        : 'neutral';
    return { overall: market.overall, score: market.score, label };
  }

  // Market endpoints
  async getMarketCoins(limit: number = 20): Promise<{ coins: MarketCoin[] }> {
    const { coins } = await this.fetch<{ coins: ApiCoin[] }>('/api/market/coins', { limit: limit.toString() });
    return { coins: coins.map(toCoin) };
  }

  async getFearGreed(): Promise<FearGreed> {
    const { current } = await this.fetch<{
      current: { value: number; valueClassification: string; timestamp: number };
    }>('/api/fear-greed', { days: '1' });
    return {
      value: current.value,
      classification: current.valueClassification,
      timestamp: new Date(current.timestamp).toISOString(),
    };
  }

  async getCoinPrice(symbol: string): Promise<MarketCoin> {
    const ids = await this.coinId(symbol);
    const { coins } = await this.fetch<{ coins: ApiCoin[] }>('/api/market/compare', { ids });
    if (!coins[0]) throw new Error(`No market data for ${symbol}`);
    return toCoin(coins[0]);
  }

  async getChartData(symbol: string, range: string = '24h'): Promise<ChartResponse> {
    const coin = await this.coinId(symbol);
    const { prices, stats } = await this.fetch<{ prices: ChartDataPoint[]; stats: ChartResponse['stats'] }>(
      '/api/charts',
      { coin, range },
    );
    return { coin, range, priceData: prices, stats };
  }

  /** Market routes take ids such as `bitcoin`; the app knows coins by ticker. */
  private async coinId(symbol: string): Promise<string> {
    const ticker = symbol.toLowerCase();
    const known = this.coinIds.get(ticker);
    if (known) return known;
    const { coins } = await this.fetch<{ coins: Array<{ id: string; symbol: string }> }>('/api/market/search', {
      q: ticker,
    });
    const match = coins.find((coin) => coin.symbol.toLowerCase() === ticker);
    if (!match) throw new Error(`Unknown coin ${symbol}`);
    this.coinIds.set(ticker, match.id);
    return match.id;
  }

  // Utility
  async healthCheck(): Promise<{ status: string }> {
    return this.fetch('/api/health');
  }
}

export const api = new CryptoNewsClient();
export default api;
