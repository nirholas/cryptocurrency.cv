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
 * Options Flow Tracking Service
 * 
 * Real-time crypto options data aggregation from free public sources.
 * Tracks unusual activity, large trades, and market positioning.
 * 
 * Data Sources (All Free):
 * - Deribit public API (largest crypto options exchange)
 * - OKX options public data
 * - Bybit options market data
 * - Greeks.live aggregated data
 * 
 * @module lib/options-flow
 */

import { cache } from './cache';
import { resilientFetchResponse } from '@/lib/resilient-fetch';

// =============================================================================
// Types
// =============================================================================

export interface OptionContract {
  symbol: string;
  underlying: string;
  strike: number;
  expiry: string;
  expiryTimestamp: number;
  type: 'call' | 'put';
  exchange: string;
}

export interface OptionTicker {
  contract: OptionContract;
  markPrice: number;
  markIV: number;
  bidPrice: number;
  bidSize: number;
  bidIV: number;
  askPrice: number;
  askSize: number;
  askIV: number;
  lastPrice: number;
  lastSize: number;
  volume24h: number;
  openInterest: number;
  delta: number;
  gamma: number;
  theta: number;
  vega: number;
  underlyingPrice: number;
  timestamp: number;
}

export interface OptionTrade {
  id: string;
  contract: OptionContract;
  price: number;
  size: number;
  side: 'buy' | 'sell';
  timestamp: number;
  notionalValue: number;
  premium: number;
  impliedVolatility: number;
  isBlock: boolean;
  isUnusual: boolean;
  unusualReason?: string[];
}

export interface OptionsFlow {
  trades: OptionTrade[];
  summary: {
    totalVolume: number;
    totalPremium: number;
    callVolume: number;
    putVolume: number;
    callPremium: number;
    putPremium: number;
    putCallRatio: number;
    avgIV: number;
    blockTrades: number;
    unusualTrades: number;
  };
  topTrades: OptionTrade[];
  byExpiry: Record<string, { calls: number; puts: number; premium: number }>;
  byStrike: { strike: number; calls: number; puts: number; premium: number }[];
  timestamp: string;
}

export interface VolatilitySurface {
  underlying: string;
  spotPrice: number;
  strikes: number[];
  expiries: string[];
  ivMatrix: number[][]; // [expiry][strike]
  atmIV: Record<string, number>;
  skew: Record<string, number>;
  termStructure: { days: number; iv: number }[];
  timestamp: string;
}

export interface MaxPainAnalysis {
  underlying: string;
  expiry: string;
  maxPainPrice: number;
  currentPrice: number;
  distanceToMaxPain: number;
  distancePercent: number;
  callOI: { strike: number; oi: number }[];
  putOI: { strike: number; oi: number }[];
  totalCallOI: number;
  totalPutOI: number;
  putCallOIRatio: number;
}

/**
 * Gamma exposure in USD per 1% move, under the usual assumption that dealers
 * are long the calls and short the puts that customers trade. Who really holds
 * which side is not public, so this is an estimate.
 */
export interface GammaExposure {
  underlying: string;
  spotPrice: number;
  netGamma: number;
  /** Price nearest spot where net gamma changes sign, or null if none within 30%. */
  gammaFlipPrice: number | null;
  gammaByStrike: { strike: number; gamma: number }[];
  totalDealerGamma: number;
  marketMakerPositioning: 'long_gamma' | 'short_gamma' | 'neutral';
  expectedVolatility: 'low' | 'medium' | 'high';
  /** False when no contract had an implied volatility: gamma is then zero for want of data. */
  greeksAvailable: boolean;
}

// =============================================================================
// Configuration
// =============================================================================

const DERIBIT_API = 'https://www.deribit.com/api/v2/public';

const CACHE_TTL = {
  tickers: 10,
  trades: 5,
  flow: 30,
  surface: 60,
  maxPain: 300,
  gamma: 60,
};

// Block trade threshold (notional value in USD)
const BLOCK_TRADE_THRESHOLD = 100000;
const UNUSUAL_SIZE_MULTIPLIER = 5; // 5x average = unusual

// =============================================================================
// Greeks
// =============================================================================

const YEAR_MS = 365 * 24 * 60 * 60 * 1000;
const DERIBIT_EXPIRY_HOUR_MS = 8 * 60 * 60 * 1000; // 08:00 UTC

const normalPdf = (x: number) => Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI);

/** Abramowitz and Stegun 26.2.17, within 7.5e-8. */
function normalCdf(x: number): number {
  const k = 1 / (1 + 0.2316419 * Math.abs(x));
  const tail = normalPdf(x) * k *
    (0.31938153 + k * (-0.356563782 + k * (1.781477937 + k * (-1.821255978 + k * 1.330274429))));
  return x >= 0 ? 1 - tail : tail;
}

export interface Greeks {
  delta: number;
  /** Change in delta per $1 move. */
  gamma: number;
  /** USD per day. */
  theta: number;
  /** USD per volatility point. */
  vega: number;
}

/**
 * Black-76 Greeks per contract, from the forward price and mark IV Deribit
 * publishes. Its bulk endpoint leaves the Greeks out, and asking for them one
 * contract at a time would take about 900 requests. All zero without an IV or
 * after expiry.
 */
export function black76Greeks(
  type: 'call' | 'put',
  forward: number,
  strike: number,
  ivPercent: number,
  years: number
): Greeks {
  if (!(forward > 0 && strike > 0 && ivPercent > 0 && years > 0)) {
    return { delta: 0, gamma: 0, theta: 0, vega: 0 };
  }
  const iv = ivPercent / 100;
  const deviation = iv * Math.sqrt(years);
  const d1 = (Math.log(forward / strike) + (deviation * deviation) / 2) / deviation;
  const density = normalPdf(d1);
  return {
    delta: type === 'call' ? normalCdf(d1) : normalCdf(d1) - 1,
    gamma: density / (forward * deviation),
    theta: -(forward * density * iv) / (2 * Math.sqrt(years)) / 365,
    vega: (forward * density * Math.sqrt(years)) / 100,
  };
}

/** Forward price of the first expiry: the closest to spot, as later ones carry more interest. */
function nearestForward(tickers: OptionTicker[]): number {
  return tickers.reduce((first, t) =>
    t.contract.expiryTimestamp < first.contract.expiryTimestamp ? t : first
  ).underlyingPrice;
}

function yearsToExpiry(contract: OptionContract, now: number): number {
  return (contract.expiryTimestamp + DERIBIT_EXPIRY_HOUR_MS - now) / YEAR_MS;
}

// =============================================================================
// Deribit API Functions
// =============================================================================

async function fetchDeribitTickers(currency: string = 'BTC'): Promise<OptionTicker[]> {
  const cacheKey = `deribit:tickers:${currency}`;
  const cached = cache.get<OptionTicker[]>(cacheKey);
  if (cached) return cached;

  try {
    // Get book summary for all options
    const response = await resilientFetchResponse(
      `${DERIBIT_API}/get_book_summary_by_currency?currency=${currency}&kind=option`,
      { service: 'deribit', timeoutMs: 8000, retries: 1 },
    );
    
    if (!response.ok) throw new Error(`Deribit API error: ${response.status}`);
    
    const result = await response.json();
    const summaries = result.result || [];
    
    const now = Date.now();
    const tickers: OptionTicker[] = summaries.map((s: {
      instrument_name: string;
      mark_price: number;
      mark_iv: number;
      bid_price: number;
      ask_price: number;
      last: number;
      volume: number;
      open_interest: number;
      underlying_price: number;
    }) => {
      // Parse instrument name: BTC-26JAN26-100000-C
      const parts = s.instrument_name.split('-');
      const strike = parseFloat(parts[2]);
      const type = parts[3] === 'C' ? 'call' : 'put';
      const expiry = parseExpiryDate(parts[1]);
      if (!expiry) return null;
      
      const contract: OptionContract = {
        symbol: s.instrument_name,
        underlying: currency,
        strike,
        expiry,
        expiryTimestamp: new Date(expiry).getTime(),
        type,
        exchange: 'deribit',
      };
      
      return {
        contract,
        markPrice: s.mark_price * s.underlying_price, // Convert from BTC to USD
        markIV: s.mark_iv,
        bidPrice: (s.bid_price || 0) * s.underlying_price,
        bidSize: 0,
        bidIV: 0,
        askPrice: (s.ask_price || 0) * s.underlying_price,
        askSize: 0,
        askIV: 0,
        lastPrice: (s.last || 0) * s.underlying_price,
        lastSize: 0,
        volume24h: s.volume || 0,
        openInterest: s.open_interest || 0,
        ...black76Greeks(type, s.underlying_price, strike, s.mark_iv, yearsToExpiry(contract, now)),
        underlyingPrice: s.underlying_price,
        timestamp: now,
      };
    }).filter((ticker: OptionTicker | null): ticker is OptionTicker => ticker !== null);

    cache.set(cacheKey, tickers, CACHE_TTL.tickers);
    return tickers;
  } catch (error) {
    console.error('Deribit tickers fetch error:', error);
    return [];
  }
}

async function fetchDeribitTrades(currency: string = 'BTC', count: number = 100): Promise<OptionTrade[]> {
  const cacheKey = `deribit:trades:${currency}:${count}`;
  const cached = cache.get<OptionTrade[]>(cacheKey);
  if (cached) return cached;

  try {
    const response = await resilientFetchResponse(
      `${DERIBIT_API}/get_last_trades_by_currency?currency=${currency}&kind=option&count=${count}`,
      { service: 'deribit', timeoutMs: 8000, retries: 1 },
    );
    
    if (!response.ok) throw new Error(`Deribit API error: ${response.status}`);
    
    const result = await response.json();
    const rawTrades = result.result?.trades || [];
    
    // Calculate average trade size for unusual detection
    const avgSize = rawTrades.length > 0
      ? rawTrades.reduce((sum: number, t: { amount: number }) => sum + t.amount, 0) / rawTrades.length
      : 0;
    
    const trades: OptionTrade[] = rawTrades.map((t: {
      trade_id: string;
      instrument_name: string;
      price: number;
      amount: number;
      direction: string;
      timestamp: number;
      iv: number;
      index_price: number;
    }) => {
      const parts = t.instrument_name.split('-');
      const strike = parseFloat(parts[2]);
      const type = parts[3] === 'C' ? 'call' : 'put';
      const expiry = parseExpiryDate(parts[1]);
      if (!expiry) return null;
      
      const notionalValue = t.amount * t.index_price;
      const premium = t.price * t.amount * t.index_price;
      const isBlock = notionalValue >= BLOCK_TRADE_THRESHOLD;
      const isUnusual = t.amount > avgSize * UNUSUAL_SIZE_MULTIPLIER;
      
      const unusualReason: string[] = [];
      if (isBlock) unusualReason.push('Block trade');
      if (isUnusual) unusualReason.push('Size significantly above average');
      if (t.iv > 100) unusualReason.push('High IV trade');
      
      return {
        id: t.trade_id,
        contract: {
          symbol: t.instrument_name,
          underlying: currency,
          strike,
          expiry,
          expiryTimestamp: new Date(expiry).getTime(),
          type,
          exchange: 'deribit',
        },
        price: t.price * t.index_price,
        size: t.amount,
        side: t.direction as 'buy' | 'sell',
        timestamp: t.timestamp,
        notionalValue,
        premium,
        impliedVolatility: t.iv,
        isBlock,
        isUnusual: isUnusual || isBlock,
        unusualReason: unusualReason.length > 0 ? unusualReason : undefined,
      };
    }).filter((trade: OptionTrade | null): trade is OptionTrade => trade !== null);

    cache.set(cacheKey, trades, CACHE_TTL.trades);
    return trades;
  } catch (error) {
    console.error('Deribit trades fetch error:', error);
    return [];
  }
}

// =============================================================================
// Helper Functions
// =============================================================================

const EXPIRY_MONTHS: Record<string, string> = {
  JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06',
  JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12',
};

/**
 * Parse a Deribit expiry code to YYYY-MM-DD: `26JAN26` -> `2026-01-26`.
 * Deribit writes single-digit days without padding (`3OCT26`); slicing fixed
 * offsets turned those into "206-undefined-3O". Returns null for anything
 * that is not a valid expiry code.
 */
export function parseExpiryDate(expiryStr: string): string | null {
  const match = /^(\d{1,2})([A-Z]{3})(\d{2})$/.exec(expiryStr);
  const month = match && EXPIRY_MONTHS[match[2]];
  if (!match || !month) return null;
  return `20${match[3]}-${month}-${match[1].padStart(2, '0')}`;
}

// =============================================================================
// Options Flow Aggregation
// =============================================================================

export async function getOptionsFlow(
  underlying: string = 'BTC',
  limit: number = 100
): Promise<OptionsFlow> {
  const cacheKey = `options:flow:${underlying}:${limit}`;
  const cached = cache.get<OptionsFlow>(cacheKey);
  if (cached) return cached;

  // Fetch trades from Deribit (primary source)
  const trades = await fetchDeribitTrades(underlying, limit);
  
  // Calculate summary statistics
  let totalVolume = 0;
  let totalPremium = 0;
  let callVolume = 0;
  let putVolume = 0;
  let callPremium = 0;
  let putPremium = 0;
  let totalIV = 0;
  let blockTrades = 0;
  let unusualTrades = 0;
  
  const byExpiry: Record<string, { calls: number; puts: number; premium: number }> = {};
  const byStrikeMap = new Map<number, { calls: number; puts: number; premium: number }>();

  for (const trade of trades) {
    totalVolume += trade.size;
    totalPremium += trade.premium;
    totalIV += trade.impliedVolatility;
    
    if (trade.contract.type === 'call') {
      callVolume += trade.size;
      callPremium += trade.premium;
    } else {
      putVolume += trade.size;
      putPremium += trade.premium;
    }
    
    if (trade.isBlock) blockTrades++;
    if (trade.isUnusual) unusualTrades++;
    
    // By expiry
    const expiry = trade.contract.expiry;
    if (!byExpiry[expiry]) {
      byExpiry[expiry] = { calls: 0, puts: 0, premium: 0 };
    }
    byExpiry[expiry].premium += trade.premium;
    if (trade.contract.type === 'call') {
      byExpiry[expiry].calls += trade.size;
    } else {
      byExpiry[expiry].puts += trade.size;
    }
    
    // By strike
    const strike = trade.contract.strike;
    if (!byStrikeMap.has(strike)) {
      byStrikeMap.set(strike, { calls: 0, puts: 0, premium: 0 });
    }
    const strikeData = byStrikeMap.get(strike)!;
    strikeData.premium += trade.premium;
    if (trade.contract.type === 'call') {
      strikeData.calls += trade.size;
    } else {
      strikeData.puts += trade.size;
    }
  }

  const byStrike = Array.from(byStrikeMap.entries())
    .map(([strike, data]) => ({ strike, ...data }))
    .sort((a, b) => a.strike - b.strike);

  const flow: OptionsFlow = {
    trades,
    summary: {
      totalVolume,
      totalPremium,
      callVolume,
      putVolume,
      callPremium,
      putPremium,
      putCallRatio: callVolume > 0 ? putVolume / callVolume : 0,
      avgIV: trades.length > 0 ? totalIV / trades.length : 0,
      blockTrades,
      unusualTrades,
    },
    topTrades: trades
      .filter(t => t.isUnusual)
      .sort((a, b) => b.notionalValue - a.notionalValue)
      .slice(0, 10),
    byExpiry,
    byStrike,
    timestamp: new Date().toISOString(),
  };

  cache.set(cacheKey, flow, CACHE_TTL.flow);
  return flow;
}

// =============================================================================
// Volatility Surface
// =============================================================================

export async function getVolatilitySurface(underlying: string = 'BTC'): Promise<VolatilitySurface> {
  const cacheKey = `options:surface:${underlying}`;
  const cached = cache.get<VolatilitySurface>(cacheKey);
  if (cached) return cached;

  const tickers = await fetchDeribitTickers(underlying);
  
  if (tickers.length === 0) {
    throw new Error('No options data available');
  }

  // Get unique strikes and expiries
  const strikeSet = new Set<number>();
  const expirySet = new Set<string>();
  const spotPrice = nearestForward(tickers);
  
  for (const ticker of tickers) {
    strikeSet.add(ticker.contract.strike);
    expirySet.add(ticker.contract.expiry);
  }
  
  const strikes = Array.from(strikeSet).sort((a, b) => a - b);
  const expiries = Array.from(expirySet).sort();
  
  // Build IV matrix
  const ivMatrix: number[][] = [];
  const atmIV: Record<string, number> = {};
  const skew: Record<string, number> = {};
  
  // Create lookup map
  const ivMap = new Map<string, number>();
  for (const ticker of tickers) {
    if (ticker.markIV > 0) {
      const key = `${ticker.contract.expiry}-${ticker.contract.strike}-${ticker.contract.type}`;
      ivMap.set(key, ticker.markIV);
    }
  }
  
  for (const expiry of expiries) {
    const row: number[] = [];
    
    for (const strike of strikes) {
      // Use call IV for above spot, put IV for below
      const type = strike >= spotPrice ? 'call' : 'put';
      const key = `${expiry}-${strike}-${type}`;
      const iv = ivMap.get(key) || 0;
      row.push(iv);
    }
    ivMatrix.push(row);
    
    // Each expiry lists its own strikes, so look for the nearest one it has
    const nearestIV = (target: number, type: 'call' | 'put'): number => {
      let nearest: number | null = null;
      for (const strike of strikes) {
        if (!ivMap.has(`${expiry}-${strike}-${type}`)) continue;
        if (nearest === null || Math.abs(strike - target) < Math.abs(nearest - target)) nearest = strike;
      }
      return nearest === null ? 0 : ivMap.get(`${expiry}-${nearest}-${type}`) ?? 0;
    };
    atmIV[expiry] = nearestIV(spotPrice, 'call');
    
    // Skew: IV of a put 10% below spot minus IV of a call 10% above it
    skew[expiry] = nearestIV(spotPrice * 0.9, 'put') - nearestIV(spotPrice * 1.1, 'call');
  }
  
  // Build term structure
  const now = Date.now();
  const termStructure = expiries.map(expiry => ({
    days: Math.ceil((new Date(expiry).getTime() - now) / (1000 * 60 * 60 * 24)),
    iv: atmIV[expiry] || 0,
  })).filter(t => t.days > 0);

  const surface: VolatilitySurface = {
    underlying,
    spotPrice,
    strikes,
    expiries,
    ivMatrix,
    atmIV,
    skew,
    termStructure,
    timestamp: new Date().toISOString(),
  };

  cache.set(cacheKey, surface, CACHE_TTL.surface);
  return surface;
}

// =============================================================================
// Max Pain Calculation
// =============================================================================

export async function getMaxPain(
  underlying: string = 'BTC',
  expiry?: string
): Promise<MaxPainAnalysis> {
  const tickers = await fetchDeribitTickers(underlying);
  
  if (tickers.length === 0) {
    throw new Error('No options data available');
  }

  // Get closest expiry if not specified
  const expiries = [...new Set(tickers.map(t => t.contract.expiry))].sort();
  const targetExpiry = expiry || expiries[0];
  
  // Filter tickers for target expiry
  const expiryTickers = tickers.filter(t => t.contract.expiry === targetExpiry);
  
  // Get spot price
  const spotPrice = expiryTickers[0]?.underlyingPrice || 0;
  
  // Get all strikes
  const strikes = [...new Set(expiryTickers.map(t => t.contract.strike))].sort((a, b) => a - b);
  
  // Build OI data
  const callOI: { strike: number; oi: number }[] = [];
  const putOI: { strike: number; oi: number }[] = [];
  let totalCallOI = 0;
  let totalPutOI = 0;
  
  for (const strike of strikes) {
    const callTicker = expiryTickers.find(
      t => t.contract.strike === strike && t.contract.type === 'call'
    );
    const putTicker = expiryTickers.find(
      t => t.contract.strike === strike && t.contract.type === 'put'
    );
    
    const callOIVal = callTicker?.openInterest || 0;
    const putOIVal = putTicker?.openInterest || 0;
    
    callOI.push({ strike, oi: callOIVal });
    putOI.push({ strike, oi: putOIVal });
    totalCallOI += callOIVal;
    totalPutOI += putOIVal;
  }
  
  // Calculate max pain (price at which total option value is minimized)
  let minPain = Infinity;
  let maxPainPrice = spotPrice;
  
  for (const testPrice of strikes) {
    let pain = 0;
    
    // Call pain: For each call with strike < testPrice, add (testPrice - strike) * OI
    for (const call of callOI) {
      if (call.strike < testPrice) {
        pain += (testPrice - call.strike) * call.oi;
      }
    }
    
    // Put pain: For each put with strike > testPrice, add (strike - testPrice) * OI
    for (const put of putOI) {
      if (put.strike > testPrice) {
        pain += (put.strike - testPrice) * put.oi;
      }
    }
    
    if (pain < minPain) {
      minPain = pain;
      maxPainPrice = testPrice;
    }
  }

  const result: MaxPainAnalysis = {
    underlying,
    expiry: targetExpiry,
    maxPainPrice,
    currentPrice: spotPrice,
    distanceToMaxPain: maxPainPrice - spotPrice,
    distancePercent: spotPrice > 0 ? ((maxPainPrice - spotPrice) / spotPrice) * 100 : 0,
    callOI,
    putOI,
    totalCallOI,
    totalPutOI,
    putCallOIRatio: totalCallOI > 0 ? totalPutOI / totalCallOI : 0,
  };

  return result;
}

// =============================================================================
// Gamma Exposure Analysis
// =============================================================================

export async function getGammaExposure(underlying: string = 'BTC'): Promise<GammaExposure> {
  const cacheKey = `options:gamma:${underlying}`;
  const cached = cache.get<GammaExposure>(cacheKey);
  if (cached) return cached;

  const tickers = await fetchDeribitTickers(underlying);
  
  if (tickers.length === 0) {
    throw new Error('No options data available');
  }

  const spotPrice = nearestForward(tickers);
  
  const now = Date.now();
  // Gamma per $1 times price is per 100% move; times price again is in USD
  const exposure = (gamma: number, ticker: OptionTicker, price: number) =>
    (ticker.contract.type === 'call' ? 1 : -1) * gamma * ticker.openInterest * price * price * 0.01;

  // Aggregate gamma by strike
  const gammaMap = new Map<number, number>();
  let netGamma = 0;
  
  for (const ticker of tickers) {
    const dealerGamma = exposure(ticker.gamma, ticker, spotPrice);
    netGamma += dealerGamma;
    
    const existing = gammaMap.get(ticker.contract.strike) || 0;
    gammaMap.set(ticker.contract.strike, existing + dealerGamma);
  }
  
  const gammaByStrike = Array.from(gammaMap.entries())
    .map(([strike, gamma]) => ({ strike, gamma }))
    .sort((a, b) => a.strike - b.strike);
  
  // Gamma flip: revalue every contract with the price moved in 1% steps
  const open = tickers.filter(t => t.openInterest > 0 && t.markIV > 0);
  const netGammaAt = (move: number) => {
    const price = spotPrice * (1 + move);
    return open.reduce((sum, t) => {
      const { gamma } = black76Greeks(
        t.contract.type,
        t.underlyingPrice * (1 + move),
        t.contract.strike,
        t.markIV,
        yearsToExpiry(t.contract, now)
      );
      return sum + exposure(gamma, t, price);
    }, 0);
  };
  let gammaFlipPrice: number | null = null;
  const atSpot = netGammaAt(0);
  let up = atSpot;
  let down = atSpot;
  for (let step = 1; step <= 30 && atSpot !== 0 && gammaFlipPrice === null; step++) {
    const nextUp = netGammaAt(step / 100);
    const nextDown = netGammaAt(-step / 100);
    // Linear between the two steps around the sign change
    if (up * nextUp < 0) {
      gammaFlipPrice = spotPrice * (1 + (step - 1 + up / (up - nextUp)) / 100);
    } else if (down * nextDown < 0) {
      gammaFlipPrice = spotPrice * (1 - (step - 1 + down / (down - nextDown)) / 100);
    }
    up = nextUp;
    down = nextDown;
  }
  
  const positioning = netGamma > 1000000 ? 'long_gamma' : 
                      netGamma < -1000000 ? 'short_gamma' : 'neutral';
  
  const expectedVolatility = positioning === 'short_gamma' ? 'high' :
                             positioning === 'long_gamma' ? 'low' : 'medium';

  const result: GammaExposure = {
    underlying,
    spotPrice,
    netGamma,
    gammaFlipPrice,
    gammaByStrike,
    totalDealerGamma: netGamma,
    marketMakerPositioning: positioning,
    expectedVolatility,
    greeksAvailable: tickers.some(t => t.gamma !== 0),
  };

  cache.set(cacheKey, result, CACHE_TTL.gamma);
  return result;
}

// =============================================================================
// Full Options Dashboard
// =============================================================================

export interface OptionsDashboard {
  flow: OptionsFlow;
  surface: VolatilitySurface;
  maxPain: MaxPainAnalysis;
  gamma: GammaExposure;
  alerts: OptionsAlert[];
  lastUpdated: string;
}

export interface OptionsAlert {
  type: 'unusual_activity' | 'high_volume' | 'iv_spike' | 'gamma_flip' | 'max_pain';
  severity: 'info' | 'warning' | 'critical';
  message: string;
  data: Record<string, unknown>;
  timestamp: number;
}

export async function getOptionsDashboard(underlying: string = 'BTC'): Promise<OptionsDashboard> {
  const [flow, surface, maxPain, gamma] = await Promise.all([
    getOptionsFlow(underlying, 100),
    getVolatilitySurface(underlying),
    getMaxPain(underlying),
    getGammaExposure(underlying),
  ]);
  
  // Generate alerts
  const alerts: OptionsAlert[] = [];
  const now = Date.now();
  
  // Unusual activity alerts
  if (flow.summary.unusualTrades > 5) {
    alerts.push({
      type: 'unusual_activity',
      severity: 'warning',
      message: `${flow.summary.unusualTrades} unusual options trades detected`,
      data: { count: flow.summary.unusualTrades, topTrades: flow.topTrades.slice(0, 3) },
      timestamp: now,
    });
  }
  
  // High put/call ratio
  if (flow.summary.putCallRatio > 1.5) {
    alerts.push({
      type: 'high_volume',
      severity: 'warning',
      message: `Elevated put/call ratio: ${flow.summary.putCallRatio.toFixed(2)}`,
      data: { ratio: flow.summary.putCallRatio },
      timestamp: now,
    });
  }
  
  // Max pain distance
  if (Math.abs(maxPain.distancePercent) > 5) {
    alerts.push({
      type: 'max_pain',
      severity: 'info',
      message: `Price ${maxPain.distancePercent > 0 ? 'below' : 'above'} max pain by ${Math.abs(maxPain.distancePercent).toFixed(1)}%`,
      data: { maxPain: maxPain.maxPainPrice, current: maxPain.currentPrice },
      timestamp: now,
    });
  }
  
  // Short gamma warning
  if (gamma.marketMakerPositioning === 'short_gamma') {
    alerts.push({
      type: 'gamma_flip',
      severity: 'warning',
      message: 'Market makers are estimated to be short gamma - expect increased volatility',
      data: { netGamma: gamma.netGamma, flipPrice: gamma.gammaFlipPrice },
      timestamp: now,
    });
  }

  return {
    flow,
    surface,
    maxPain,
    gamma,
    alerts,
    lastUpdated: new Date().toISOString(),
  };
}

// =============================================================================
// Compact Summary
// =============================================================================

export interface OptionsTradeRow {
  instrument: string;
  side: 'buy' | 'sell';
  size: number;
  priceUsd: number;
  premiumUsd: number;
  notionalUsd: number;
  iv: number;
  time: string;
}

export interface OptionsContractRow {
  instrument: string;
  volume24h: number;
  openInterest: number;
  markPriceUsd: number;
  iv: number;
}

export interface OptionsSummary {
  underlying: string;
  spotPrice: number;
  flow: {
    /** Totals over the last 100 trades, whatever `limit` is. */
    summary: OptionsFlow['summary'];
    byExpiry: OptionsFlow['byExpiry'];
    /** Largest premiums first. */
    trades: OptionsTradeRow[];
  };
  /** Highest 24h volume first, then open interest. */
  topContracts: OptionsContractRow[];
  /** Block trades and trades over 5x the average size, largest notional first. */
  unusualActivity: OptionsTradeRow[];
  surface: Pick<VolatilitySurface, 'atmIV' | 'skew' | 'termStructure'>;
  maxPain: Omit<MaxPainAnalysis, 'callOI' | 'putOI'>;
  gamma: Omit<GammaExposure, 'gammaByStrike'>;
  alerts: Omit<OptionsAlert, 'data'>[];
  lastUpdated: string;
}

const round = (value: number, digits = 2): number => {
  const factor = 10 ** digits;
  return Math.round((value || 0) * factor) / factor;
};

function toTradeRow(t: OptionTrade): OptionsTradeRow {
  return {
    instrument: t.contract.symbol,
    side: t.side,
    size: t.size,
    priceUsd: round(t.price),
    premiumUsd: round(t.premium),
    notionalUsd: round(t.notionalValue, 0),
    iv: round(t.impliedVolatility, 1),
    time: new Date(t.timestamp).toISOString(),
  };
}

/**
 * The dashboard without its bulk: every aggregate, and at most `limit` rows in
 * each list. The full dashboard is over 60 KB, which MCP clients cut off
 * partway through.
 */
export async function getOptionsSummary(
  underlying: string = 'BTC',
  limit: number = 25
): Promise<OptionsSummary> {
  const [dashboard, tickers] = await Promise.all([
    getOptionsDashboard(underlying),
    fetchDeribitTickers(underlying),
  ]);
  const { flow, surface, alerts, lastUpdated } = dashboard;
  const { callOI: _callOI, putOI: _putOI, ...maxPain } = dashboard.maxPain;
  const { gammaByStrike: _gammaByStrike, ...gamma } = dashboard.gamma;

  return {
    underlying,
    spotPrice: surface.spotPrice,
    flow: {
      summary: flow.summary,
      byExpiry: flow.byExpiry,
      trades: [...flow.trades]
        .sort((a, b) => b.premium - a.premium)
        .slice(0, limit)
        .map(toTradeRow),
    },
    topContracts: [...tickers]
      .sort((a, b) => b.volume24h - a.volume24h || b.openInterest - a.openInterest)
      .slice(0, limit)
      .map(t => ({
        instrument: t.contract.symbol,
        volume24h: t.volume24h,
        openInterest: t.openInterest,
        markPriceUsd: round(t.markPrice),
        iv: round(t.markIV, 1),
      })),
    unusualActivity: flow.trades
      .filter(t => t.isUnusual)
      .sort((a, b) => b.notionalValue - a.notionalValue)
      .slice(0, limit)
      .map(toTradeRow),
    surface: {
      atmIV: surface.atmIV,
      skew: surface.skew,
      termStructure: surface.termStructure,
    },
    maxPain,
    gamma,
    alerts: alerts.map(({ data: _data, ...alert }) => alert),
    lastUpdated,
  };
}
