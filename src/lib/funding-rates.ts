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
 * Funding Rate Dashboard Service
 * 
 * Real-time funding rate aggregation across major perpetual exchanges.
 * Provides arbitrage opportunities, historical analysis, and predictive signals.
 * 
 * Exchanges Supported:
 * - Binance Futures
 * - Bybit
 * - OKX
 * - Bitget
 * - dYdX
 * - Hyperliquid
 *
 * Binance and Bybit refuse servers in some countries, the US among them. The
 * other four answer from anywhere, so a refusal never empties the dashboard.
 * 
 * @module lib/funding-rates
 */

import { cache } from './cache';
import { EXTERNAL_APIS, CACHE_TTL } from './external-apis';
import { resilientFetchResponse } from '@/lib/resilient-fetch';
import { normalizeBaseSymbol } from '@/lib/orderbook-aggregator';
import { logSafe } from '@/lib/log-safe';

// =============================================================================
// Types
// =============================================================================

export interface FundingRateData {
  symbol: string;
  baseAsset: string;
  exchange: string;
  /** Percent per `fundingInterval`. */
  fundingRate: number;
  /** The same rate per 8 hours, comparable between venues with different intervals. */
  fundingRate8h: number;
  fundingRateAnnualized: number;
  predictedRate?: number;
  markPrice: number;
  indexPrice: number;
  nextFundingTime: number;
  timeUntilFunding: number;
  openInterest: number;
  volume24h: number;
  fundingInterval: number; // hours
  lastUpdated: number;
}

export interface CrossExchangeFunding {
  symbol: string;
  baseAsset: string;
  exchanges: {
    exchange: string;
    rate: number;
    rate8h: number;
    fundingInterval: number;
    annualized: number;
    nextFunding: number;
    markPrice: number;
    openInterest: number;
  }[];
  /** Highest minus lowest rate, in percent per 8 hours. */
  spread: number;
  spreadAnnualized: number;
  arbitrageOpportunity: boolean;
  direction: 'long-short' | 'short-long' | 'neutral';
  bestLong: string;
  bestShort: string;
  timestamp: number;
}

export interface FundingHistory {
  symbol: string;
  exchange: string;
  history: {
    timestamp: number;
    rate: number;
    markPrice: number;
  }[];
  averageRate: number;
  maxRate: number;
  minRate: number;
  volatility: number;
  positiveRatio: number;
}

export interface FundingArbitrage {
  symbol: string;
  longExchange: string;
  shortExchange: string;
  /** Percent per 8 hours. */
  longRate: number;
  shortRate: number;
  spread: number;
  annualizedYield: number;
  estimatedDailyYield: number;
  riskScore: number;
  liquidityScore: number;
  combinedScore: number;
  notes: string[];
}

export interface FundingDashboard {
  topPositive: FundingRateData[];
  topNegative: FundingRateData[];
  arbitrageOpportunities: FundingArbitrage[];
  crossExchange: CrossExchangeFunding[];
  marketSummary: {
    /** Averages are in percent per 8 hours. */
    averageRate: number;
    totalOpenInterest: number;
    bullishBias: number;
    exchangeBreakdown: Record<string, { avgRate: number; totalOI: number }>;
  };
  lastUpdated: string;
}

// =============================================================================
// Configuration
// =============================================================================

/** Hours between payments, for contracts whose venue does not state it. */
const FUNDING_INTERVALS: Record<string, number> = {
  binance: 8,
  bybit: 8,
  okx: 8,
  bitget: 8,
  dydx: 1,
  hyperliquid: 1,
};

const STANDARD_SYMBOLS = [
  'BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'DOGEUSDT',
  'ADAUSDT', 'AVAXUSDT', 'DOTUSDT', 'LINKUSDT', 'MATICUSDT',
  'UNIUSDT', 'LTCUSDT', 'ATOMUSDT', 'APTUSDT', 'ARBUSDT',
  'OPUSDT', 'SUIUSDT', 'SEIUSDT', 'TIAUSDT', 'INJUSDT',
];

/** One slow venue must not hold up the others. */
const VENUE_TIMEOUT_MS = 3000;

function venueFetch(
  service: string,
  url: string,
  init: Omit<RequestInit, 'signal'> = {}
): Promise<Response> {
  return resilientFetchResponse(url, { ...init, service, timeoutMs: VENUE_TIMEOUT_MS, retries: 0 });
}

function rateFields(
  rate: number,
  intervalHours: number
): Pick<FundingRateData, 'fundingRate' | 'fundingRate8h' | 'fundingRateAnnualized' | 'fundingInterval'> {
  const percent = rate * 100;
  return {
    fundingRate: percent,
    fundingRate8h: percent * (8 / intervalHours),
    fundingRateAnnualized: percent * (24 / intervalHours) * 365,
    fundingInterval: intervalHours,
  };
}

// =============================================================================
// Binance Futures Funding
// =============================================================================

interface BinancePremiumIndex {
  symbol: string;
  markPrice: string;
  indexPrice: string;
  estimatedSettlePrice: string;
  lastFundingRate: string;
  nextFundingTime: number;
  interestRate: string;
  time: number;
}

async function fetchBinanceFundingRates(): Promise<FundingRateData[]> {
  const cacheKey = 'funding:binance:all';
  const cached = cache.get<FundingRateData[]>(cacheKey);
  if (cached) return cached;

  try {
    const premiumResponse = await venueFetch('binance-futures', `${EXTERNAL_APIS.BINANCE_FUTURES}/fapi/v1/premiumIndex`);

    if (!premiumResponse.ok) {
      console.warn(`Binance funding API returned ${premiumResponse.status} (likely geo-restricted from this region)`);
      return cache.get<FundingRateData[]>('funding:binance:stale') ?? [];
    }

    const premiumData: BinancePremiumIndex[] = await premiumResponse.json();
    
    // Fetch open interest and 24h volume for top symbols
    const oiMap = new Map<string, number>();
    const volMap = new Map<string, number>();

    // Fetch 24h ticker data for volume (single API call for all symbols)
    try {
      const tickerRes = await venueFetch('binance-futures', `${EXTERNAL_APIS.BINANCE_FUTURES}/fapi/v1/ticker/24hr`);
      if (tickerRes.ok) {
        const tickers = await tickerRes.json();
        for (const t of tickers) {
          if (t.symbol && t.quoteVolume) {
            volMap.set(t.symbol, parseFloat(t.quoteVolume) || 0);
          }
        }
      }
    } catch { /* volume fetch failed — will use 0 */ }

    const oiPromises = STANDARD_SYMBOLS.slice(0, 20).map(async (symbol) => {
      try {
        const res = await venueFetch('binance-futures', `${EXTERNAL_APIS.BINANCE_FUTURES}/fapi/v1/openInterest?symbol=${symbol}`);
        if (res.ok) {
          const data = await res.json();
          oiMap.set(symbol, parseFloat(data.openInterest) * parseFloat(
            premiumData.find(p => p.symbol === symbol)?.markPrice || '0'
          ));
        }
      } catch { /* ignore individual failures */ }
    });
    await Promise.all(oiPromises);

    const now = Date.now();
    const rates: FundingRateData[] = premiumData
      .filter(p => p.symbol.endsWith('USDT') && !p.symbol.includes('_'))
      .map(p => {
        const markPrice = parseFloat(p.markPrice);
        const indexPrice = parseFloat(p.indexPrice);
        
        return {
          symbol: p.symbol,
          baseAsset: p.symbol.replace('USDT', ''),
          exchange: 'binance',
          ...rateFields(parseFloat(p.lastFundingRate) || 0, FUNDING_INTERVALS.binance),
          markPrice,
          indexPrice,
          nextFundingTime: p.nextFundingTime,
          timeUntilFunding: Math.max(0, p.nextFundingTime - now),
          openInterest: oiMap.get(p.symbol) || 0,
          volume24h: volMap.get(p.symbol) || 0,
          lastUpdated: now,
        };
      });

    cache.set(cacheKey, rates, CACHE_TTL.funding);
    cache.set('funding:binance:stale', rates, 3600); // 1hr stale fallback
    return rates;
  } catch (error) {
    console.warn('Binance funding fetch failed (geo-restriction or network issue):', error instanceof Error ? error.message : error);
    return cache.get<FundingRateData[]>('funding:binance:stale') ?? [];
  }
}

// =============================================================================
// Bybit Funding
// =============================================================================

interface BybitFundingTicker {
  symbol: string;
  lastPrice: string;
  indexPrice: string;
  markPrice: string;
  fundingRate: string;
  fundingIntervalHour?: string;
  nextFundingTime: string;
  openInterest: string;
  openInterestValue: string;
  volume24h: string;
  turnover24h: string;
}

async function fetchBybitFundingRates(): Promise<FundingRateData[]> {
  const cacheKey = 'funding:bybit:all';
  const cached = cache.get<FundingRateData[]>(cacheKey);
  if (cached) return cached;

  try {
    const response = await venueFetch('bybit', `${EXTERNAL_APIS.BYBIT}/market/tickers?category=linear`);
    
    if (!response.ok) {
      console.warn(`Bybit funding API returned ${response.status} (likely geo-restricted from this region)`);
      return cache.get<FundingRateData[]>('funding:bybit:stale') ?? [];
    }

    const result = await response.json();
    const tickers: BybitFundingTicker[] = result.result?.list || [];
    
    const now = Date.now();
    const rates: FundingRateData[] = tickers
      .filter(t => t.symbol.endsWith('USDT'))
      .map(t => {
        const nextFunding = parseInt(t.nextFundingTime);
        
        return {
          symbol: t.symbol,
          baseAsset: t.symbol.replace('USDT', ''),
          exchange: 'bybit',
          ...rateFields(
            parseFloat(t.fundingRate) || 0,
            Number(t.fundingIntervalHour) || FUNDING_INTERVALS.bybit
          ),
          markPrice: parseFloat(t.markPrice),
          indexPrice: parseFloat(t.indexPrice),
          nextFundingTime: nextFunding,
          timeUntilFunding: Math.max(0, nextFunding - now),
          openInterest: parseFloat(t.openInterestValue),
          volume24h: parseFloat(t.turnover24h),
          lastUpdated: now,
        };
      });

    cache.set(cacheKey, rates, CACHE_TTL.funding);
    cache.set('funding:bybit:stale', rates, 3600); // 1hr stale fallback
    return rates;
  } catch (error) {
    console.warn('Bybit funding fetch failed (geo-restriction or network issue):', error instanceof Error ? error.message : error);
    return cache.get<FundingRateData[]>('funding:bybit:stale') ?? [];
  }
}

// =============================================================================
// OKX Funding
// =============================================================================

interface OKXFundingInfo {
  instId: string;
  instType: string;
  fundingRate: string;
  nextFundingRate: string;
  /** The coming payment; `nextFundingTime` is the one after it. */
  fundingTime: string;
  nextFundingTime: string;
}

interface OKXOpenInterest {
  instId: string;
  oiUsd: string;
}

interface OKXTicker {
  instId: string;
  last: string;
  open24h: string;
  high24h: string;
  low24h: string;
  vol24h: string;
  volCcy24h: string;
}

/**
 * Funding for every OKX swap. The endpoint needs an `instId`; `ANY` returns
 * all of them. If OKX stops accepting it, ask for the major contracts singly.
 */
async function fetchOKXFundingInfo(): Promise<OKXFundingInfo[]> {
  const request = async (instId: string): Promise<OKXFundingInfo[]> => {
    const response = await venueFetch('okx', `${EXTERNAL_APIS.OKX}/public/funding-rate?instId=${instId}`);
    if (!response.ok) throw new Error(`OKX funding API returned ${response.status}`);
    const result = await response.json();
    return result.code === '0' && Array.isArray(result.data) ? result.data : [];
  };

  const all = await request('ANY');
  if (all.length > 0) return all;

  const singles = await Promise.allSettled(
    STANDARD_SYMBOLS.map(symbol => request(`${normalizeBaseSymbol(symbol)}-USDT-SWAP`))
  );
  return singles.flatMap(r => (r.status === 'fulfilled' ? r.value : []));
}

/** `data` of an OKX reply, or an empty list when the request failed. */
async function fetchOKXList<T>(path: string): Promise<T[]> {
  try {
    const response = await venueFetch('okx', `${EXTERNAL_APIS.OKX}${path}`);
    if (!response.ok) return [];
    const result = await response.json();
    return Array.isArray(result.data) ? result.data : [];
  } catch {
    return [];
  }
}

async function fetchOKXFundingRates(): Promise<FundingRateData[]> {
  const cacheKey = 'funding:okx:all';
  const cached = cache.get<FundingRateData[]>(cacheKey);
  if (cached) return cached;

  try {
    const [fundingData, tickers, openInterest] = await Promise.all([
      fetchOKXFundingInfo(),
      fetchOKXList<OKXTicker>('/market/tickers?instType=SWAP'),
      fetchOKXList<OKXOpenInterest>('/public/open-interest?instType=SWAP'),
    ]);
    if (fundingData.length === 0) throw new Error('OKX returned no funding rates');

    const tickerMap = new Map(tickers.map(t => [t.instId, t]));
    const oiMap = new Map(openInterest.map(o => [o.instId, parseFloat(o.oiUsd) || 0]));

    const now = Date.now();
    const rates: FundingRateData[] = fundingData
      .filter(f => f.instId.endsWith('-USDT-SWAP'))
      .map(f => {
        const nextFunding = parseInt(f.fundingTime);
        const intervalHours = (parseInt(f.nextFundingTime) - nextFunding) / 3600000;
        const predicted = parseFloat(f.nextFundingRate);
        const ticker = tickerMap.get(f.instId);
        const lastPrice = ticker ? parseFloat(ticker.last) || 0 : 0;
        
        // Convert OKX symbol format (BTC-USDT-SWAP -> BTCUSDT)
        const symbol = f.instId.replace('-USDT-SWAP', 'USDT');
        
        return {
          symbol,
          baseAsset: symbol.replace('USDT', ''),
          exchange: 'okx',
          ...rateFields(
            parseFloat(f.fundingRate) || 0,
            intervalHours > 0 ? intervalHours : FUNDING_INTERVALS.okx
          ),
          // OKX leaves this empty for contracts that settle on the current period
          predictedRate: Number.isFinite(predicted) ? predicted * 100 : undefined,
          markPrice: lastPrice,
          indexPrice: lastPrice,
          nextFundingTime: nextFunding,
          timeUntilFunding: Math.max(0, nextFunding - now),
          openInterest: oiMap.get(f.instId) ?? 0,
          volume24h: ticker ? (parseFloat(ticker.volCcy24h) || 0) * lastPrice : 0,
          lastUpdated: now,
        };
      });

    cache.set(cacheKey, rates, CACHE_TTL.funding);
    cache.set('funding:okx:stale', rates, 3600); // 1hr stale fallback
    return rates;
  } catch (error) {
    console.warn('OKX funding fetch failed (geo-restriction or network issue):', error instanceof Error ? error.message : error);
    return cache.get<FundingRateData[]>('funding:okx:stale') ?? [];
  }
}

// =============================================================================
// Hyperliquid Funding
// =============================================================================

interface HyperliquidMeta {
  universe: {
    name: string;
    szDecimals: number;
    isDelisted?: boolean;
  }[];
}

interface HyperliquidAssetCtx {
  dayNtlVlm: string;
  funding: string;
  impactPxs: [string, string];
  markPx: string;
  midPx: string;
  openInterest: string;
  oraclePx: string;
  premium: string;
}

/** Hyperliquid and dYdX pay funding at the top of every hour. */
function nextFullHour(now: number): number {
  return (Math.floor(now / 3600000) + 1) * 3600000;
}

async function fetchHyperliquidFundingRates(): Promise<FundingRateData[]> {
  const cacheKey = 'funding:hyperliquid:all';
  const cached = cache.get<FundingRateData[]>(cacheKey);
  if (cached) return cached;

  try {
    const response = await venueFetch('hyperliquid', 'https://api.hyperliquid.xyz/info', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'metaAndAssetCtxs' }),
    });
    if (!response.ok) throw new Error(`Hyperliquid API returned ${response.status}`);

    const [meta, contexts]: [HyperliquidMeta, HyperliquidAssetCtx[]] = await response.json();
    
    const now = Date.now();
    const rates: FundingRateData[] = [];
    
    meta.universe.forEach((asset, index) => {
      const ctx = contexts[index];
      if (!ctx || asset.isDelisted) return;
      
      const markPrice = parseFloat(ctx.markPx);
      
      rates.push({
        symbol: `${asset.name}USDT`,
        baseAsset: asset.name,
        exchange: 'hyperliquid',
        ...rateFields(parseFloat(ctx.funding) || 0, FUNDING_INTERVALS.hyperliquid),
        markPrice,
        indexPrice: parseFloat(ctx.oraclePx),
        nextFundingTime: nextFullHour(now),
        timeUntilFunding: nextFullHour(now) - now,
        openInterest: parseFloat(ctx.openInterest) * markPrice,
        volume24h: parseFloat(ctx.dayNtlVlm),
        lastUpdated: now,
      });
    });

    cache.set(cacheKey, rates, CACHE_TTL.funding);
    cache.set('funding:hyperliquid:stale', rates, 3600);
    return rates;
  } catch (error) {
    console.warn('Hyperliquid funding fetch failed:', error instanceof Error ? error.message : error);
    return cache.get<FundingRateData[]>('funding:hyperliquid:stale') ?? [];
  }
}

// =============================================================================
// Bitget Funding
// =============================================================================

interface BitgetFundRate {
  symbol: string;
  fundingRate: string;
  fundingRateInterval: string;
  nextUpdate: string;
}

interface BitgetTicker {
  symbol: string;
  markPrice: string;
  indexPrice: string;
  holdingAmount: string;
  usdtVolume: string;
}

async function fetchBitgetFundingRates(): Promise<FundingRateData[]> {
  const cacheKey = 'funding:bitget:all';
  const cached = cache.get<FundingRateData[]>(cacheKey);
  if (cached) return cached;

  try {
    const base = 'https://api.bitget.com/api/v2/mix/market';
    const [rateResponse, tickers] = await Promise.all([
      venueFetch('bitget', `${base}/current-fund-rate?productType=USDT-FUTURES`),
      venueFetch('bitget', `${base}/tickers?productType=USDT-FUTURES`)
        .then(async (res): Promise<BitgetTicker[]> => (res.ok ? (await res.json()).data ?? [] : []))
        .catch((): BitgetTicker[] => []),
    ]);
    if (!rateResponse.ok) throw new Error(`Bitget funding API returned ${rateResponse.status}`);

    const result = await rateResponse.json();
    const fundRates: BitgetFundRate[] = result.data ?? [];
    if (fundRates.length === 0) throw new Error(`Bitget returned no funding rates (${result.code})`);

    const tickerMap = new Map(tickers.map(t => [t.symbol, t]));
    const now = Date.now();
    const rates: FundingRateData[] = fundRates
      .filter(f => f.symbol.endsWith('USDT'))
      .map(f => {
        const ticker = tickerMap.get(f.symbol);
        const markPrice = parseFloat(ticker?.markPrice ?? '') || 0;
        const nextFunding = parseInt(f.nextUpdate) || 0;

        return {
          symbol: f.symbol,
          baseAsset: f.symbol.replace(/USDT$/, ''),
          exchange: 'bitget',
          ...rateFields(
            parseFloat(f.fundingRate) || 0,
            Number(f.fundingRateInterval) || FUNDING_INTERVALS.bitget
          ),
          markPrice,
          indexPrice: parseFloat(ticker?.indexPrice ?? '') || 0,
          nextFundingTime: nextFunding,
          timeUntilFunding: Math.max(0, nextFunding - now),
          openInterest: (parseFloat(ticker?.holdingAmount ?? '') || 0) * markPrice,
          volume24h: parseFloat(ticker?.usdtVolume ?? '') || 0,
          lastUpdated: now,
        };
      });

    cache.set(cacheKey, rates, CACHE_TTL.funding);
    cache.set('funding:bitget:stale', rates, 3600);
    return rates;
  } catch (error) {
    console.warn('Bitget funding fetch failed:', error instanceof Error ? error.message : error);
    return cache.get<FundingRateData[]>('funding:bitget:stale') ?? [];
  }
}

// =============================================================================
// dYdX Funding
// =============================================================================

interface DydxPerpetualMarket {
  ticker: string;
  status: string;
  oraclePrice: string;
  volume24H: string;
  nextFundingRate: string;
  openInterest: string;
}

async function fetchDydxFundingRates(): Promise<FundingRateData[]> {
  const cacheKey = 'funding:dydx:all';
  const cached = cache.get<FundingRateData[]>(cacheKey);
  if (cached) return cached;

  try {
    // The v4 indexer; the v3 API that EXTERNAL_APIS.DYDX points to is shut down
    const response = await venueFetch('dydx', 'https://indexer.dydx.trade/v4/perpetualMarkets');
    if (!response.ok) throw new Error(`dYdX indexer returned ${response.status}`);

    const result = await response.json();
    const markets = Object.values((result.markets ?? {}) as Record<string, DydxPerpetualMarket>);
    if (markets.length === 0) throw new Error('dYdX returned no markets');

    const now = Date.now();
    const rates: FundingRateData[] = markets
      .filter(m => m.status === 'ACTIVE')
      .map(m => {
        // Permissionless markets carry their source: `FARTCOIN,RAYDIUM,<mint>-USD`
        const baseAsset = m.ticker.replace(/-USD$/, '').split(',')[0];
        const oraclePrice = parseFloat(m.oraclePrice) || 0;

        return {
          symbol: `${baseAsset}USDT`,
          baseAsset,
          exchange: 'dydx',
          ...rateFields(parseFloat(m.nextFundingRate) || 0, FUNDING_INTERVALS.dydx),
          markPrice: oraclePrice,
          indexPrice: oraclePrice,
          nextFundingTime: nextFullHour(now),
          timeUntilFunding: nextFullHour(now) - now,
          openInterest: (parseFloat(m.openInterest) || 0) * oraclePrice,
          volume24h: parseFloat(m.volume24H) || 0,
          lastUpdated: now,
        };
      });

    cache.set(cacheKey, rates, CACHE_TTL.funding);
    cache.set('funding:dydx:stale', rates, 3600);
    return rates;
  } catch (error) {
    console.warn('dYdX funding fetch failed:', error instanceof Error ? error.message : error);
    return cache.get<FundingRateData[]>('funding:dydx:stale') ?? [];
  }
}

// =============================================================================
// Cross-Exchange Analysis
// =============================================================================

function calculateCrossExchangeFunding(
  allRates: FundingRateData[]
): CrossExchangeFunding[] {
  // Group by base asset
  const byAsset = new Map<string, FundingRateData[]>();
  
  for (const rate of allRates) {
    const existing = byAsset.get(rate.baseAsset) || [];
    existing.push(rate);
    byAsset.set(rate.baseAsset, existing);
  }

  const crossExchange: CrossExchangeFunding[] = [];

  for (const [asset, rates] of byAsset.entries()) {
    if (rates.length < 2) continue;
    
    // Compared per 8 hours: an hourly rate next to an 8-hour one looks 8x too small
    const sorted = [...rates].sort((a, b) => a.fundingRate8h - b.fundingRate8h);
    const lowest = sorted[0];
    const highest = sorted[sorted.length - 1];
    
    const spread = highest.fundingRate8h - lowest.fundingRate8h;
    const spreadAnnualized = spread * 3 * 365;
    
    crossExchange.push({
      symbol: `${asset}USDT`,
      baseAsset: asset,
      exchanges: rates.map(r => ({
        exchange: r.exchange,
        rate: r.fundingRate,
        rate8h: r.fundingRate8h,
        fundingInterval: r.fundingInterval,
        annualized: r.fundingRateAnnualized,
        nextFunding: r.nextFundingTime,
        markPrice: r.markPrice,
        openInterest: r.openInterest,
      })),
      spread,
      spreadAnnualized,
      arbitrageOpportunity: spread > 0.01, // 0.01% threshold
      direction: spread > 0.005 ? 'long-short' : spread < -0.005 ? 'short-long' : 'neutral',
      bestLong: lowest.exchange,
      bestShort: highest.exchange,
      timestamp: Date.now(),
    });
  }

  return crossExchange.sort((a, b) => Math.abs(b.spread) - Math.abs(a.spread));
}

function findArbitrageOpportunities(
  crossExchange: CrossExchangeFunding[]
): FundingArbitrage[] {
  const opportunities: FundingArbitrage[] = [];

  for (const item of crossExchange) {
    if (!item.arbitrageOpportunity) continue;
    
    const longExchange = item.exchanges.reduce((min, e) => 
      e.rate8h < min.rate8h ? e : min
    );
    const shortExchange = item.exchanges.reduce((max, e) => 
      e.rate8h > max.rate8h ? e : max
    );
    
    const spread = shortExchange.rate8h - longExchange.rate8h;
    const annualizedYield = spread * 3 * 365;
    const dailyYield = spread * 3;
    
    // Calculate risk and liquidity scores
    const combinedOI = longExchange.openInterest + shortExchange.openInterest;
    const liquidityScore = Math.min(100, combinedOI / 10000000); // $10M = 100
    
    // Risk factors
    const riskFactors: string[] = [];
    if (combinedOI < 1000000) riskFactors.push('Low liquidity');
    if (Math.abs(spread) > 0.1) riskFactors.push('Extreme spread - may be volatile');
    if (longExchange.fundingInterval !== shortExchange.fundingInterval) {
      riskFactors.push(
        `Different funding intervals (${longExchange.fundingInterval}h and ${shortExchange.fundingInterval}h) - higher execution complexity`
      );
    }
    
    const riskScore = Math.max(0, 100 - riskFactors.length * 20);
    const combinedScore = (annualizedYield * 0.4 + liquidityScore * 0.3 + riskScore * 0.3);

    opportunities.push({
      symbol: item.symbol,
      longExchange: longExchange.exchange,
      shortExchange: shortExchange.exchange,
      longRate: longExchange.rate8h,
      shortRate: shortExchange.rate8h,
      spread,
      annualizedYield,
      estimatedDailyYield: dailyYield,
      riskScore,
      liquidityScore,
      combinedScore,
      notes: riskFactors.length > 0 ? riskFactors : ['Healthy arbitrage opportunity'],
    });
  }

  return opportunities.sort((a, b) => b.combinedScore - a.combinedScore);
}

// =============================================================================
// Historical Funding Analysis
// =============================================================================

export async function getFundingHistory(
  requestedSymbol: string,
  exchange: string,
  limit = 100
): Promise<FundingHistory> {
  const symbol = `${normalizeBaseSymbol(requestedSymbol)}USDT`;
  const cacheKey = `funding:history:${exchange}:${symbol}:${limit}`;
  const cached = cache.get<FundingHistory>(cacheKey);
  if (cached) return cached;

  const history: { timestamp: number; rate: number; markPrice: number }[] = [];

  try {
    switch (exchange) {
      case 'binance': {
        const response = await resilientFetchResponse(
          `${EXTERNAL_APIS.BINANCE_FUTURES}/fapi/v1/fundingRate?symbol=${symbol}&limit=${limit}`,
      { service: 'binance-futures', timeoutMs: 8000, retries: 1 },
    );
        if (response.ok) {
          const data = await response.json();
          for (const item of data) {
            history.push({
              timestamp: item.fundingTime,
              rate: parseFloat(item.fundingRate) * 100,
              markPrice: parseFloat(item.markPrice || '0'),
            });
          }
        }
        break;
      }
      case 'bybit': {
        const response = await resilientFetchResponse(
          `${EXTERNAL_APIS.BYBIT}/market/funding/history?category=linear&symbol=${symbol}&limit=${limit}`,
      { service: 'bybit', timeoutMs: 8000, retries: 1 },
    );
        if (response.ok) {
          const result = await response.json();
          for (const item of result.result?.list || []) {
            history.push({
              timestamp: parseInt(item.fundingRateTimestamp),
              rate: parseFloat(item.fundingRate) * 100,
              markPrice: 0,
            });
          }
        }
        break;
      }
      default:
        throw new Error(`History not available for ${exchange}`);
    }
  } catch (error) {
    console.error('Funding history fetch error for %s:%s:', logSafe(exchange), logSafe(symbol), logSafe(error));
  }

  // Calculate statistics
  const rates = history.map(h => h.rate);
  const averageRate = rates.length > 0 
    ? rates.reduce((a, b) => a + b, 0) / rates.length 
    : 0;
  const maxRate = Math.max(...rates, 0);
  const minRate = Math.min(...rates, 0);
  
  // Volatility (standard deviation)
  const variance = rates.length > 0
    ? rates.reduce((sum, r) => sum + Math.pow(r - averageRate, 2), 0) / rates.length
    : 0;
  const volatility = Math.sqrt(variance);
  
  // Positive ratio
  const positiveCount = rates.filter(r => r > 0).length;
  const positiveRatio = rates.length > 0 ? positiveCount / rates.length : 0.5;

  const result: FundingHistory = {
    symbol,
    exchange,
    history: history.sort((a, b) => b.timestamp - a.timestamp),
    averageRate,
    maxRate,
    minRate,
    volatility,
    positiveRatio,
  };

  cache.set(cacheKey, result, CACHE_TTL.historical_7d);
  return result;
}

// =============================================================================
// Main Dashboard Function
// =============================================================================

const VENUES: Record<string, () => Promise<FundingRateData[]>> = {
  binance: fetchBinanceFundingRates,
  bybit: fetchBybitFundingRates,
  okx: fetchOKXFundingRates,
  bitget: fetchBitgetFundingRates,
  hyperliquid: fetchHyperliquidFundingRates,
  dydx: fetchDydxFundingRates,
};

/**
 * A venue's rates, or its last known ones once the timeout passes. The request
 * timeout alone is not enough: it stops at the response headers, and Binance
 * needs a second round of requests.
 */
function withinVenueTimeout(
  exchange: string,
  request: Promise<FundingRateData[]>
): Promise<FundingRateData[]> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<FundingRateData[]>(resolve => {
    timer = setTimeout(
      () => resolve(cache.get<FundingRateData[]>(`funding:${exchange}:stale`) ?? []),
      VENUE_TIMEOUT_MS
    );
  });
  return Promise.race([request, timeout]).finally(() => clearTimeout(timer));
}

export interface FundingFilter {
  /** Any spelling `normalizeBaseSymbol` accepts. */
  symbol?: string | null;
  exchange?: string | null;
}

/** Current rates from every venue that answers, largest open interest first. */
export async function getFundingRates(filter: FundingFilter = {}): Promise<FundingRateData[]> {
  const byVenue = await Promise.all(
    Object.entries(VENUES).map(([exchange, fetchRates]) => withinVenueTimeout(exchange, fetchRates()))
  );
  const base = filter.symbol ? normalizeBaseSymbol(filter.symbol) : null;
  const exchange = filter.exchange?.toLowerCase();

  return byVenue
    .flat()
    .filter(r => !base || normalizeBaseSymbol(r.symbol) === base)
    .filter(r => !exchange || r.exchange === exchange)
    .sort((a, b) => b.openInterest - a.openInterest);
}

/**
 * Funding dashboard, for the whole market or for the rates that match `filter`.
 * The filter applies before the top-20 and top-50 cuts; filtering the finished
 * dashboard instead loses every symbol that is not extreme, BTC included.
 */
export async function getFundingDashboard(filter: FundingFilter = {}): Promise<FundingDashboard> {
  const base = filter.symbol ? normalizeBaseSymbol(filter.symbol) : '';
  const exchange = filter.exchange?.toLowerCase() ?? '';
  const cacheKey = `funding:dashboard:${exchange}:${base}`;
  const cached = cache.get<FundingDashboard>(cacheKey);
  if (cached) return cached;

  // Spreads need every venue, so the exchange filter is applied to them afterwards
  const symbolRates = await getFundingRates({ symbol: base });
  const allRates = exchange ? symbolRates.filter(r => r.exchange === exchange) : symbolRates;

  // Sort for top positive/negative
  const sortedByRate = [...allRates].sort((a, b) => b.fundingRate8h - a.fundingRate8h);
  const topPositive = sortedByRate.filter(r => r.fundingRate > 0).slice(0, 20);
  const topNegative = sortedByRate.filter(r => r.fundingRate < 0).slice(-20).reverse();

  // Cross-exchange analysis
  const crossExchange = calculateCrossExchangeFunding(symbolRates).filter(
    c => !exchange || c.exchanges.some(e => e.exchange === exchange)
  );
  const arbitrageOpportunities = findArbitrageOpportunities(crossExchange).filter(
    a => !exchange || a.longExchange === exchange || a.shortExchange === exchange
  );

  // Market summary
  const averageRate = (rates: FundingRateData[]) =>
    rates.length > 0 ? rates.reduce((sum, r) => sum + r.fundingRate8h, 0) / rates.length : 0;
  const totalOI = (rates: FundingRateData[]) => rates.reduce((sum, r) => sum + r.openInterest, 0);

  const exchangeBreakdown: Record<string, { avgRate: number; totalOI: number }> = {};
  for (const venue of Object.keys(VENUES)) {
    const venueRates = allRates.filter(r => r.exchange === venue);
    if (venueRates.length > 0) {
      exchangeBreakdown[venue] = { avgRate: averageRate(venueRates), totalOI: totalOI(venueRates) };
    }
  }

  const dashboard: FundingDashboard = {
    topPositive,
    topNegative,
    arbitrageOpportunities: arbitrageOpportunities.slice(0, 50),
    crossExchange: crossExchange.slice(0, 50),
    marketSummary: {
      averageRate: averageRate(allRates),
      totalOpenInterest: totalOI(allRates),
      bullishBias: allRates.length > 0 ? allRates.filter(r => r.fundingRate > 0).length / allRates.length : 0.5,
      exchangeBreakdown,
    },
    lastUpdated: new Date().toISOString(),
  };

  // Empty when every venue failed or nothing matched; neither is worth keeping
  if (allRates.length > 0) cache.set(cacheKey, dashboard, CACHE_TTL.funding);
  return dashboard;
}

// =============================================================================
// Funding Rate Alerts
// =============================================================================

export interface FundingAlert {
  symbol: string;
  exchange: string;
  alertType: 'extreme_positive' | 'extreme_negative' | 'arbitrage' | 'reversal';
  currentRate: number;
  threshold: number;
  message: string;
  severity: 'info' | 'warning' | 'critical';
  timestamp: number;
}

export function generateFundingAlerts(dashboard: FundingDashboard): FundingAlert[] {
  const alerts: FundingAlert[] = [];
  const now = Date.now();

  // Check for extreme funding rates
  for (const rate of dashboard.topPositive) {
    if (rate.fundingRate8h > 0.1) { // > 0.1% per 8hr
      alerts.push({
        symbol: rate.symbol,
        exchange: rate.exchange,
        alertType: 'extreme_positive',
        currentRate: rate.fundingRate8h,
        threshold: 0.1,
        message: `Extreme positive funding on ${rate.exchange}: ${rate.fundingRate8h.toFixed(4)}% per 8h (${rate.fundingRateAnnualized.toFixed(1)}% APR)`,
        severity: rate.fundingRate8h > 0.2 ? 'critical' : 'warning',
        timestamp: now,
      });
    }
  }

  for (const rate of dashboard.topNegative) {
    if (rate.fundingRate8h < -0.1) {
      alerts.push({
        symbol: rate.symbol,
        exchange: rate.exchange,
        alertType: 'extreme_negative',
        currentRate: rate.fundingRate8h,
        threshold: -0.1,
        message: `Extreme negative funding on ${rate.exchange}: ${rate.fundingRate8h.toFixed(4)}% per 8h (${rate.fundingRateAnnualized.toFixed(1)}% APR)`,
        severity: rate.fundingRate8h < -0.2 ? 'critical' : 'warning',
        timestamp: now,
      });
    }
  }

  // Check for arbitrage opportunities
  for (const arb of dashboard.arbitrageOpportunities.slice(0, 5)) {
    if (arb.annualizedYield > 50) { // > 50% APR
      alerts.push({
        symbol: arb.symbol,
        exchange: `${arb.longExchange}/${arb.shortExchange}`,
        alertType: 'arbitrage',
        currentRate: arb.spread,
        threshold: 0.05,
        message: `Funding arbitrage: Long ${arb.longExchange} (${arb.longRate.toFixed(4)}%) / Short ${arb.shortExchange} (${arb.shortRate.toFixed(4)}%) = ${arb.annualizedYield.toFixed(1)}% APR`,
        severity: arb.annualizedYield > 100 ? 'critical' : 'warning',
        timestamp: now,
      });
    }
  }

  return alerts.sort((a, b) => {
    const severityOrder = { critical: 0, warning: 1, info: 2 };
    return severityOrder[a.severity] - severityOrder[b.severity];
  });
}
