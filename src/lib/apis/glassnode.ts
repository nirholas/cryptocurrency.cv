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
 * Glassnode On-Chain Analytics API
 * 
 * Professional on-chain metrics for Bitcoin and Ethereum.
 * Provides institutional-grade blockchain analytics.
 * 
 * @see https://docs.glassnode.com/
 * @module lib/apis/glassnode
 */

import { resilientFetchResponse } from '@/lib/resilient-fetch';

const GLASSNODE_API_KEY = process.env.GLASSNODE_API_KEY || '';
const BASE_URL = 'https://api.glassnode.com/v1';

// =============================================================================
// Types
// =============================================================================

export interface ExchangeFlows {
  asset: string;
  exchangeNetflow: number; // Positive = inflow, negative = outflow
  exchangeInflow: number;
  exchangeOutflow: number;
  exchangeBalance: number;
  exchangeBalanceChange24h: number;
  exchangeBalanceChangePercent: number;
  /** When this server fetched the figures. */
  timestamp: string;
  /** UTC day (YYYY-MM-DD) the daily figures cover. */
  asOf: string;
  source: 'glassnode' | 'coinmetrics';
}

export interface OnChainMetrics {
  asset: string;
  // Market Value to Realized Value
  mvrv: number;
  mvrvZScore: number;
  // Spent Output Profit Ratio
  sopr: number;
  soprAdjusted: number;
  // Network Value to Transactions
  nvt: number;
  nvtSignal: number;
  // Active Addresses
  activeAddresses: number;
  activeAddresses24hChange: number;
  // Transaction Count
  transactionCount: number;
  transactionVolume: number;
  // Realized Price
  realizedPrice: number;
  realizedCap: number;
  // Supply Metrics
  supplyInProfit: number;
  supplyInLoss: number;
  profitSupplyPercent: number;
  timestamp: string;
}

export interface MinerMetrics {
  asset: string;
  hashRate: number;
  hashRateChange24h: number;
  difficulty: number;
  minerRevenue: number;
  minerRevenueUSD: number;
  minersBalance: number;
  minerNetflow: number;
  puellMultiple: number;
  timestamp: string;
}

export interface LongTermHolderMetrics {
  asset: string;
  lthSupply: number;
  lthSupplyPercent: number;
  sthSupply: number;
  sthSupplyPercent: number;
  lthNetChange: number;
  lthSopr: number;
  sthSopr: number;
  accumulationTrendScore: number;
  timestamp: string;
}

export interface WhaleMetrics {
  asset: string;
  whaleCount: number; // Addresses with 1000+ BTC
  whaleBalance: number;
  whaleNetChange: number;
  top1PercentSupply: number;
  top10PercentSupply: number;
  timestamp: string;
}

export interface FundingData {
  asset: string;
  fundingRate: number;
  fundingRatePerpetual: number;
  openInterest: number;
  openInterestChange24h: number;
  longLiquidations: number;
  shortLiquidations: number;
  timestamp: string;
}

// =============================================================================
// API Functions
// =============================================================================

/**
 * Check if Glassnode API is configured
 */
export function isGlassnodeConfigured(): boolean {
  return !!GLASSNODE_API_KEY;
}

/**
 * Make authenticated request to Glassnode API
 */
async function glassnodeFetch<T>(endpoint: string, params: Record<string, string> = {}): Promise<T | null> {
  if (!GLASSNODE_API_KEY) {
    console.warn('Glassnode API key not configured');
    return null;
  }

  const url = new URL(`${BASE_URL}${endpoint}`);
  url.searchParams.append('api_key', GLASSNODE_API_KEY);
  Object.entries(params).forEach(([key, value]) => url.searchParams.append(key, value));

  try {
    const response = await resilientFetchResponse(url.toString(), {
      service: 'glassnode', timeoutMs: 10000, retries: 1,
      next: { revalidate: 300 }, // Cache for 5 minutes
    });

    if (!response.ok) {
      console.error(`Glassnode API error: ${response.status}`);
      return null;
    }

    const data = await response.json();
    return data;
  } catch (error) {
    console.error('Glassnode API request failed:', error);
    return null;
  }
}

/**
 * Get the latest value from a time series
 */
function getLatestValue(data: Array<{ t: number; v: number }> | null): number {
  if (!data || data.length === 0) return 0;
  return data[data.length - 1].v;
}

type SeriesPoint = { t: number; v: number };

/** One UTC day of exchange activity, in native units (BTC or ETH). */
interface ExchangeFlowDay {
  day: number; // epoch ms at 00:00 UTC
  inflow: number;
  outflow: number;
  balance: number;
}

const DAY_MS = 86_400_000;
const FLOWS_CACHE_MS = 10 * 60_000;
/** The figures are daily, so the last good answer stays useful through an outage. */
const FLOWS_STALE_MS = DAY_MS;
/** Older than this, an upstream has stopped publishing and its data is not current. */
const FLOWS_MAX_AGE_MS = 7 * DAY_MS;

const COINMETRICS_URL = 'https://community-api.coinmetrics.io/v4/timeseries/asset-metrics';

const flowsCache = new Map<string, { data: ExchangeFlows; fetchedAt: number }>();

/**
 * Build the public shape from daily rows, or null when they do not hold two
 * consecutive, complete, recent days. A null sends the caller to the next
 * source; a gap in the data never turns into a zero.
 */
function toExchangeFlows(
  asset: 'BTC' | 'ETH',
  days: ExchangeFlowDay[],
  source: ExchangeFlows['source'],
): ExchangeFlows | null {
  const complete = days
    .filter((d) => [d.day, d.inflow, d.outflow, d.balance].every((n) => Number.isFinite(n) && n > 0))
    .sort((a, b) => a.day - b.day);
  const latest = complete.at(-1);
  const previous = complete.at(-2);
  if (!latest || !previous || latest.day - previous.day !== DAY_MS) return null;
  if (Date.now() - latest.day > FLOWS_MAX_AGE_MS) return null;

  const change = latest.balance - previous.balance;
  return {
    asset,
    exchangeNetflow: latest.inflow - latest.outflow,
    exchangeInflow: latest.inflow,
    exchangeOutflow: latest.outflow,
    exchangeBalance: latest.balance,
    exchangeBalanceChange24h: change,
    exchangeBalanceChangePercent: (change / previous.balance) * 100,
    timestamp: new Date().toISOString(),
    asOf: new Date(latest.day).toISOString().slice(0, 10),
    source,
  };
}

async function fetchGlassnodeFlows(asset: 'BTC' | 'ETH'): Promise<ExchangeFlows | null> {
  const params = { a: asset, i: '24h' };
  const [inflow, outflow, balance] = await Promise.all([
    glassnodeFetch<SeriesPoint[]>('/metrics/transactions/transfers_volume_to_exchanges_sum', params),
    glassnodeFetch<SeriesPoint[]>('/metrics/transactions/transfers_volume_from_exchanges_sum', params),
    glassnodeFetch<SeriesPoint[]>('/metrics/distribution/balance_exchanges', params),
  ]);
  if (!inflow || !outflow || !balance) return null;

  // Join on the timestamp: the three series do not always end on the same day.
  const outflowAt = new Map(outflow.map((p) => [p.t, p.v]));
  const balanceAt = new Map(balance.map((p) => [p.t, p.v]));
  const days = inflow.slice(-5).map((p) => ({
    day: p.t * 1000,
    inflow: p.v,
    outflow: outflowAt.get(p.t) ?? NaN,
    balance: balanceAt.get(p.t) ?? NaN,
  }));
  return toExchangeFlows(asset, days, 'glassnode');
}

/**
 * CoinMetrics Community API: keyless daily exchange inflow, outflow and supply.
 *
 * Each metric of a new day is published separately, up to half an hour apart,
 * so this asks for more than two days and uses the newest two complete ones.
 */
async function fetchCoinMetricsFlows(asset: 'BTC' | 'ETH'): Promise<ExchangeFlows | null> {
  const url = `${COINMETRICS_URL}?assets=${asset.toLowerCase()}&metrics=FlowInExNtv,FlowOutExNtv,SplyExNtv&frequency=1d&page_size=5`;
  const response = await resilientFetchResponse(url, {
    service: 'coinmetrics',
    timeoutMs: 8000,
    retries: 1,
    // Next's data cache serves expired entries of any age; flowsCache does not.
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(`CoinMetrics HTTP ${response.status}`);

  const body = (await response.json()) as {
    data?: Array<{ time: string; FlowInExNtv?: string; FlowOutExNtv?: string; SplyExNtv?: string }>;
  };
  const days = (body.data ?? []).map((row) => ({
    // Nanosecond timestamps: keep the date, which is all a daily row carries.
    day: Date.parse(row.time.slice(0, 10)),
    inflow: Number(row.FlowInExNtv),
    outflow: Number(row.FlowOutExNtv),
    balance: Number(row.SplyExNtv),
  }));
  return toExchangeFlows(asset, days, 'coinmetrics');
}

/**
 * Get exchange flow metrics: Glassnode when a key is configured, otherwise (or
 * when it fails) the CoinMetrics Community API. Returns null when no source has
 * data, never a row of zeros.
 */
export async function getExchangeFlows(asset: 'BTC' | 'ETH' = 'BTC'): Promise<ExchangeFlows | null> {
  const cached = flowsCache.get(asset);
  if (cached && Date.now() - cached.fetchedAt < FLOWS_CACHE_MS) return cached.data;

  const sources = isGlassnodeConfigured()
    ? [fetchGlassnodeFlows, fetchCoinMetricsFlows]
    : [fetchCoinMetricsFlows];

  for (const fetchFlows of sources) {
    try {
      const data = await fetchFlows(asset);
      if (data) {
        flowsCache.set(asset, { data, fetchedAt: Date.now() });
        return data;
      }
    } catch (error) {
      console.error(`[exchange-flows] ${fetchFlows.name} failed:`, (error as Error).message);
    }
  }

  return cached && Date.now() - cached.fetchedAt < FLOWS_STALE_MS ? cached.data : null;
}

/**
 * Get comprehensive on-chain metrics
 */
export async function getOnChainMetrics(asset: 'BTC' | 'ETH' = 'BTC'): Promise<OnChainMetrics | null> {
  const [mvrv, mvrvZScore, sopr, nvt, activeAddresses, txCount, realizedPrice, supplyProfit] = await Promise.all([
    glassnodeFetch<Array<{ t: number; v: number }>>('/metrics/market/mvrv', { a: asset, i: '24h' }),
    glassnodeFetch<Array<{ t: number; v: number }>>('/metrics/market/mvrv_z_score', { a: asset, i: '24h' }),
    glassnodeFetch<Array<{ t: number; v: number }>>('/metrics/indicators/sopr', { a: asset, i: '24h' }),
    glassnodeFetch<Array<{ t: number; v: number }>>('/metrics/indicators/nvt', { a: asset, i: '24h' }),
    glassnodeFetch<Array<{ t: number; v: number }>>('/metrics/addresses/active_count', { a: asset, i: '24h' }),
    glassnodeFetch<Array<{ t: number; v: number }>>('/metrics/transactions/count', { a: asset, i: '24h' }),
    glassnodeFetch<Array<{ t: number; v: number }>>('/metrics/market/price_realized_usd', { a: asset, i: '24h' }),
    glassnodeFetch<Array<{ t: number; v: number }>>('/metrics/supply/profit_relative', { a: asset, i: '24h' }),
  ]);

  const activeAddressesVal = getLatestValue(activeAddresses);
  const prevActiveAddresses = activeAddresses && activeAddresses.length > 1 
    ? activeAddresses[activeAddresses.length - 2].v 
    : activeAddressesVal;

  return {
    asset,
    mvrv: getLatestValue(mvrv),
    mvrvZScore: getLatestValue(mvrvZScore),
    sopr: getLatestValue(sopr),
    soprAdjusted: getLatestValue(sopr),
    nvt: getLatestValue(nvt),
    nvtSignal: getLatestValue(nvt),
    activeAddresses: activeAddressesVal,
    activeAddresses24hChange: ((activeAddressesVal - prevActiveAddresses) / prevActiveAddresses) * 100,
    transactionCount: getLatestValue(txCount),
    transactionVolume: 0,
    realizedPrice: getLatestValue(realizedPrice),
    realizedCap: 0,
    supplyInProfit: getLatestValue(supplyProfit) * 100,
    supplyInLoss: (1 - getLatestValue(supplyProfit)) * 100,
    profitSupplyPercent: getLatestValue(supplyProfit) * 100,
    timestamp: new Date().toISOString(),
  };
}

/**
 * Get miner metrics (Bitcoin only)
 */
export async function getMinerMetrics(): Promise<MinerMetrics | null> {
  const [hashRate, difficulty, revenue, balance, puell] = await Promise.all([
    glassnodeFetch<Array<{ t: number; v: number }>>('/metrics/mining/hash_rate_mean', { a: 'BTC', i: '24h' }),
    glassnodeFetch<Array<{ t: number; v: number }>>('/metrics/mining/difficulty_latest', { a: 'BTC', i: '24h' }),
    glassnodeFetch<Array<{ t: number; v: number }>>('/metrics/mining/revenue_sum', { a: 'BTC', i: '24h' }),
    glassnodeFetch<Array<{ t: number; v: number }>>('/metrics/mining/miners_balance', { a: 'BTC', i: '24h' }),
    glassnodeFetch<Array<{ t: number; v: number }>>('/metrics/indicators/puell_multiple', { a: 'BTC', i: '24h' }),
  ]);

  const hashRateVal = getLatestValue(hashRate);
  const prevHashRate = hashRate && hashRate.length > 1 ? hashRate[hashRate.length - 2].v : hashRateVal;
  const balanceVal = getLatestValue(balance);
  const prevBalance = balance && balance.length > 1 ? balance[balance.length - 2].v : balanceVal;

  return {
    asset: 'BTC',
    hashRate: hashRateVal,
    hashRateChange24h: ((hashRateVal - prevHashRate) / prevHashRate) * 100,
    difficulty: getLatestValue(difficulty),
    minerRevenue: getLatestValue(revenue),
    minerRevenueUSD: 0,
    minersBalance: balanceVal,
    minerNetflow: balanceVal - prevBalance,
    puellMultiple: getLatestValue(puell),
    timestamp: new Date().toISOString(),
  };
}

/**
 * Get long-term holder metrics
 */
export async function getLongTermHolderMetrics(asset: 'BTC' | 'ETH' = 'BTC'): Promise<LongTermHolderMetrics | null> {
  const [lthSupply, sthSupply, lthSopr, sthSopr, accumulation] = await Promise.all([
    glassnodeFetch<Array<{ t: number; v: number }>>('/metrics/supply/lth_sum', { a: asset, i: '24h' }),
    glassnodeFetch<Array<{ t: number; v: number }>>('/metrics/supply/sth_sum', { a: asset, i: '24h' }),
    glassnodeFetch<Array<{ t: number; v: number }>>('/metrics/indicators/sopr_less_155', { a: asset, i: '24h' }),
    glassnodeFetch<Array<{ t: number; v: number }>>('/metrics/indicators/sopr_more_155', { a: asset, i: '24h' }),
    glassnodeFetch<Array<{ t: number; v: number }>>('/metrics/supply/accumulation_trend_score', { a: asset, i: '24h' }),
  ]);

  const lthVal = getLatestValue(lthSupply);
  const sthVal = getLatestValue(sthSupply);
  const totalSupply = lthVal + sthVal;
  const prevLth = lthSupply && lthSupply.length > 1 ? lthSupply[lthSupply.length - 2].v : lthVal;

  return {
    asset,
    lthSupply: lthVal,
    lthSupplyPercent: totalSupply > 0 ? (lthVal / totalSupply) * 100 : 0,
    sthSupply: sthVal,
    sthSupplyPercent: totalSupply > 0 ? (sthVal / totalSupply) * 100 : 0,
    lthNetChange: lthVal - prevLth,
    lthSopr: getLatestValue(lthSopr),
    sthSopr: getLatestValue(sthSopr),
    accumulationTrendScore: getLatestValue(accumulation),
    timestamp: new Date().toISOString(),
  };
}

/**
 * Get whale address metrics
 */
export async function getWhaleMetrics(asset: 'BTC' | 'ETH' = 'BTC'): Promise<WhaleMetrics | null> {
  const [whaleCount, top1Percent] = await Promise.all([
    glassnodeFetch<Array<{ t: number; v: number }>>('/metrics/addresses/min_1k_count', { a: asset, i: '24h' }),
    glassnodeFetch<Array<{ t: number; v: number }>>('/metrics/distribution/balance_1pct_holders', { a: asset, i: '24h' }),
  ]);

  const whaleCountVal = getLatestValue(whaleCount);
  const prevWhaleCount = whaleCount && whaleCount.length > 1 ? whaleCount[whaleCount.length - 2].v : whaleCountVal;

  return {
    asset,
    whaleCount: whaleCountVal,
    whaleBalance: 0,
    whaleNetChange: whaleCountVal - prevWhaleCount,
    top1PercentSupply: getLatestValue(top1Percent),
    top10PercentSupply: 0,
    timestamp: new Date().toISOString(),
  };
}

/**
 * Get derivatives/funding metrics
 */
export async function getFundingMetrics(asset: 'BTC' | 'ETH' = 'BTC'): Promise<FundingData | null> {
  const [fundingRate, openInterest, longLiq, shortLiq] = await Promise.all([
    glassnodeFetch<Array<{ t: number; v: number }>>('/metrics/derivatives/funding_rate_perpetual_all', { a: asset, i: '24h' }),
    glassnodeFetch<Array<{ t: number; v: number }>>('/metrics/derivatives/futures_open_interest_sum', { a: asset, i: '24h' }),
    glassnodeFetch<Array<{ t: number; v: number }>>('/metrics/derivatives/futures_liquidated_volume_long_sum', { a: asset, i: '24h' }),
    glassnodeFetch<Array<{ t: number; v: number }>>('/metrics/derivatives/futures_liquidated_volume_short_sum', { a: asset, i: '24h' }),
  ]);

  const oiVal = getLatestValue(openInterest);
  const prevOi = openInterest && openInterest.length > 1 ? openInterest[openInterest.length - 2].v : oiVal;

  return {
    asset,
    fundingRate: getLatestValue(fundingRate),
    fundingRatePerpetual: getLatestValue(fundingRate),
    openInterest: oiVal,
    openInterestChange24h: ((oiVal - prevOi) / prevOi) * 100,
    longLiquidations: getLatestValue(longLiq),
    shortLiquidations: getLatestValue(shortLiq),
    timestamp: new Date().toISOString(),
  };
}

/**
 * Get comprehensive on-chain health assessment
 */
export async function getOnChainHealthAssessment(asset: 'BTC' | 'ETH' = 'BTC'): Promise<{
  overallScore: number;
  signals: Array<{ metric: string; value: number; signal: 'bullish' | 'bearish' | 'neutral'; weight: number }>;
  summary: string;
}> {
  const [metrics, exchangeFlows, lthMetrics] = await Promise.all([
    getOnChainMetrics(asset),
    getExchangeFlows(asset),
    getLongTermHolderMetrics(asset),
  ]);

  const signals: Array<{ metric: string; value: number; signal: 'bullish' | 'bearish' | 'neutral'; weight: number }> = [];

  // MVRV Z-Score analysis
  if (metrics) {
    let mvrvSignal: 'bullish' | 'bearish' | 'neutral' = 'neutral';
    if (metrics.mvrvZScore < 0) mvrvSignal = 'bullish';
    else if (metrics.mvrvZScore > 7) mvrvSignal = 'bearish';
    signals.push({ metric: 'MVRV Z-Score', value: metrics.mvrvZScore, signal: mvrvSignal, weight: 25 });

    // SOPR analysis
    let soprSignal: 'bullish' | 'bearish' | 'neutral' = 'neutral';
    if (metrics.sopr < 1) soprSignal = 'bullish';
    else if (metrics.sopr > 1.05) soprSignal = 'bearish';
    signals.push({ metric: 'SOPR', value: metrics.sopr, signal: soprSignal, weight: 20 });

    // Supply in profit
    let profitSignal: 'bullish' | 'bearish' | 'neutral' = 'neutral';
    if (metrics.profitSupplyPercent < 50) profitSignal = 'bullish';
    else if (metrics.profitSupplyPercent > 95) profitSignal = 'bearish';
    signals.push({ metric: 'Supply in Profit', value: metrics.profitSupplyPercent, signal: profitSignal, weight: 15 });
  }

  // Exchange flows. Without Glassnode every other input here is an empty zero, so
  // a lone real netflow from the fallback source would swing the whole score.
  if (exchangeFlows) {
    const netflow = exchangeFlows.source === 'glassnode' ? exchangeFlows.exchangeNetflow : 0;
    let flowSignal: 'bullish' | 'bearish' | 'neutral' = 'neutral';
    if (netflow < 0) flowSignal = 'bullish'; // Outflows are bullish
    else if (netflow > 0) flowSignal = 'bearish';
    signals.push({ metric: 'Exchange Netflow', value: netflow, signal: flowSignal, weight: 20 });
  }

  // LTH behavior
  if (lthMetrics) {
    let lthSignal: 'bullish' | 'bearish' | 'neutral' = 'neutral';
    if (lthMetrics.accumulationTrendScore > 0.5) lthSignal = 'bullish';
    else if (lthMetrics.accumulationTrendScore < -0.5) lthSignal = 'bearish';
    signals.push({ metric: 'Accumulation Trend', value: lthMetrics.accumulationTrendScore, signal: lthSignal, weight: 20 });
  }

  // Calculate overall score
  let totalWeight = 0;
  let weightedScore = 0;
  for (const signal of signals) {
    totalWeight += signal.weight;
    if (signal.signal === 'bullish') weightedScore += signal.weight;
    else if (signal.signal === 'neutral') weightedScore += signal.weight * 0.5;
  }
  const overallScore = totalWeight > 0 ? (weightedScore / totalWeight) * 100 : 50;

  // Generate summary
  const bullishCount = signals.filter(s => s.signal === 'bullish').length;
  const bearishCount = signals.filter(s => s.signal === 'bearish').length;
  let summary = '';
  if (overallScore >= 70) {
    summary = `Strong bullish on-chain signals for ${asset}. ${bullishCount} of ${signals.length} metrics indicate accumulation.`;
  } else if (overallScore >= 50) {
    summary = `Mixed on-chain signals for ${asset}. Market structure is neutral with ${bullishCount} bullish and ${bearishCount} bearish indicators.`;
  } else {
    summary = `Cautionary on-chain signals for ${asset}. ${bearishCount} of ${signals.length} metrics suggest distribution.`;
  }

  return { overallScore, signals, summary };
}
