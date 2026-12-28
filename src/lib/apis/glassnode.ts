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

export type OnChainSource = 'glassnode' | 'coinmetrics' | 'exchanges';

/*
 * In the shapes below `null` means no configured source publishes the figure.
 * It is never reported as 0, which would read as a measurement.
 */

export interface OnChainMetrics {
  asset: string;
  // Market Value to Realized Value
  mvrv: number | null;
  mvrvZScore: number | null;
  // Spent Output Profit Ratio
  sopr: number | null;
  soprAdjusted: number | null;
  // Network Value to Transactions
  nvt: number | null;
  nvtSignal: number | null;
  // Active Addresses
  activeAddresses: number | null;
  activeAddresses24hChange: number | null;
  // Transaction Count
  transactionCount: number | null;
  transactionVolume: number | null;
  // Realized Price
  realizedPrice: number | null;
  realizedCap: number | null;
  // Supply Metrics
  supplyInProfit: number | null;
  supplyInLoss: number | null;
  profitSupplyPercent: number | null;
  timestamp: string;
  source: OnChainSource;
}

export interface MinerMetrics {
  asset: string;
  hashRate: number | null;
  hashRateChange24h: number | null;
  difficulty: number | null;
  minerRevenue: number | null;
  minerRevenueUSD: number | null;
  minersBalance: number | null;
  minerNetflow: number | null;
  puellMultiple: number | null;
  timestamp: string;
  source: OnChainSource;
}

export interface LongTermHolderMetrics {
  asset: string;
  lthSupply: number | null;
  lthSupplyPercent: number | null;
  sthSupply: number | null;
  sthSupplyPercent: number | null;
  lthNetChange: number | null;
  lthSopr: number | null;
  sthSopr: number | null;
  accumulationTrendScore: number | null;
  timestamp: string;
  source: OnChainSource;
}

export interface WhaleMetrics {
  asset: string;
  whaleCount: number | null; // Addresses with 1000+ BTC
  whaleBalance: number | null;
  whaleNetChange: number | null;
  top1PercentSupply: number | null;
  top10PercentSupply: number | null;
  timestamp: string;
  source: OnChainSource;
}

export interface FundingData {
  asset: string;
  fundingRate: number | null;
  fundingRatePerpetual: number | null;
  openInterest: number | null;
  openInterestChange24h: number | null;
  longLiquidations: number | null;
  shortLiquidations: number | null;
  timestamp: string;
  source: OnChainSource;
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

/** Newest value of a time series, or null when the series is missing. */
function latest(data: SeriesPoint[] | null): number | null {
  const value = data?.at(-1)?.v;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Newest value minus the one before it, or null without two values. */
function dailyChange(data: SeriesPoint[] | null): number | null {
  const now = latest(data);
  const before = data?.at(-2)?.v;
  return now !== null && typeof before === 'number' ? now - before : null;
}

function dailyChangePercent(data: SeriesPoint[] | null): number | null {
  const change = dailyChange(data);
  const before = data?.at(-2)?.v;
  return change !== null && before ? (change / before) * 100 : null;
}

const percent = (ratio: number | null) => (ratio === null ? null : ratio * 100);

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

const seriesCache = new Map<string, { data: Record<string, SeriesPoint[]>; fetchedAt: number }>();

/**
 * Daily series from the keyless CoinMetrics Community API, oldest first. The
 * newest day is left out until every requested metric has been published.
 */
async function coinMetricsSeries(
  asset: 'BTC' | 'ETH',
  metrics: string[],
  days: number,
): Promise<Record<string, SeriesPoint[]> | null> {
  const key = `${asset}:${metrics.join(',')}:${days}`;
  const cached = seriesCache.get(key);
  if (cached && Date.now() - cached.fetchedAt < FLOWS_CACHE_MS) return cached.data;

  try {
    const url = `${COINMETRICS_URL}?assets=${asset.toLowerCase()}&metrics=${metrics.join(',')}&frequency=1d&page_size=${days}&paging_from=end`;
    const response = await resilientFetchResponse(url, {
      service: 'coinmetrics',
      timeoutMs: 8000,
      retries: 1,
      cache: 'no-store',
    });
    if (!response.ok) throw new Error(`CoinMetrics HTTP ${response.status}`);

    const body = (await response.json()) as { data?: Array<Record<string, string>> };
    const rows = (body.data ?? [])
      .map((row) => ({
        day: Date.parse(row.time.slice(0, 10)),
        values: metrics.map((m) => (row[m] ? Number(row[m]) : NaN)),
      }))
      .filter((row) => row.values.every(Number.isFinite))
      .sort((a, b) => a.day - b.day);
    const newest = rows.at(-1);
    if (newest && Date.now() - newest.day <= FLOWS_MAX_AGE_MS) {
      const data = Object.fromEntries(
        metrics.map((m, i) => [m, rows.map((row) => ({ t: row.day / 1000, v: row.values[i] }))]),
      );
      seriesCache.set(key, { data, fetchedAt: Date.now() });
      return data;
    }
  } catch (error) {
    console.error('[onchain] CoinMetrics failed:', (error as Error).message);
  }
  return cached && Date.now() - cached.fetchedAt < FLOWS_STALE_MS ? cached.data : null;
}

/** Enough days to hold every daily market cap since 2010. */
const WHOLE_HISTORY_DAYS = 10_000;

/**
 * MVRV Z-score: market cap less realized cap, over the standard deviation of
 * market cap across the asset's whole history. Null when that history is out of
 * reach; a few recent days would give a different number under the same name.
 */
async function mvrvZScoreFromHistory(
  asset: 'BTC' | 'ETH',
  marketCap: number,
  realizedCap: number,
): Promise<number | null> {
  const series = await coinMetricsSeries(asset, ['CapMrktCurUSD'], WHOLE_HISTORY_DAYS);
  const caps = series?.CapMrktCurUSD.map((p) => p.v) ?? [];
  if (caps.length < 1000) return null;
  const mean = caps.reduce((sum, cap) => sum + cap, 0) / caps.length;
  const deviation = Math.sqrt(caps.reduce((sum, cap) => sum + (cap - mean) ** 2, 0) / caps.length);
  return deviation > 0 ? (marketCap - realizedCap) / deviation : null;
}

let difficultyCache: { value: number; fetchedAt: number } | null = null;

/** Current Bitcoin mining difficulty, from mempool.space. It changes every two weeks. */
async function getMiningDifficulty(): Promise<number | null> {
  if (difficultyCache && Date.now() - difficultyCache.fetchedAt < FLOWS_CACHE_MS) {
    return difficultyCache.value;
  }
  try {
    const response = await resilientFetchResponse('https://mempool.space/api/v1/mining/hashrate/3d', {
      service: 'mempool-space',
      timeoutMs: 8000,
      retries: 1,
      cache: 'no-store',
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const { currentDifficulty: value } = (await response.json()) as { currentDifficulty?: number };
    if (!value || !Number.isFinite(value)) throw new Error('no difficulty in the answer');
    difficultyCache = { value, fetchedAt: Date.now() };
    return value;
  } catch (error) {
    console.error('[onchain] mempool.space failed:', (error as Error).message);
    return null;
  }
}

/**
 * Valuation and activity metrics: Glassnode when a key is configured, otherwise
 * the subset CoinMetrics publishes for free. Null when neither has data.
 */
export async function getOnChainMetrics(asset: 'BTC' | 'ETH' = 'BTC'): Promise<OnChainMetrics | null> {
  if (isGlassnodeConfigured()) {
    const params = { a: asset, i: '24h' };
    const [mvrv, mvrvZScore, sopr, nvt, active, txCount, realizedPrice, supplyProfit] = await Promise.all(
      [
        '/metrics/market/mvrv',
        '/metrics/market/mvrv_z_score',
        '/metrics/indicators/sopr',
        '/metrics/indicators/nvt',
        '/metrics/addresses/active_count',
        '/metrics/transactions/count',
        '/metrics/market/price_realized_usd',
        '/metrics/supply/profit_relative',
      ].map((endpoint) => glassnodeFetch<SeriesPoint[]>(endpoint, params)),
    );
    const inProfit = latest(supplyProfit);
    if (latest(mvrv) !== null || latest(active) !== null) {
      return {
        asset,
        mvrv: latest(mvrv),
        mvrvZScore: latest(mvrvZScore),
        sopr: latest(sopr),
        soprAdjusted: null,
        nvt: latest(nvt),
        nvtSignal: null,
        activeAddresses: latest(active),
        activeAddresses24hChange: dailyChangePercent(active),
        transactionCount: latest(txCount),
        transactionVolume: null,
        realizedPrice: latest(realizedPrice),
        realizedCap: null,
        supplyInProfit: percent(inProfit),
        supplyInLoss: inProfit === null ? null : (1 - inProfit) * 100,
        profitSupplyPercent: percent(inProfit),
        timestamp: new Date().toISOString(),
        source: 'glassnode',
      };
    }
  }

  const series = await coinMetricsSeries(
    asset,
    ['CapMVRVCur', 'CapMrktCurUSD', 'PriceUSD', 'AdrActCnt', 'TxCnt'],
    5,
  );
  const mvrv = latest(series?.CapMVRVCur ?? null);
  if (!series || !mvrv) return null;
  // MVRV is market value divided by realized value
  const marketCap = latest(series.CapMrktCurUSD)!;
  const realizedCap = marketCap / mvrv;

  return {
    asset,
    mvrv,
    mvrvZScore: await mvrvZScoreFromHistory(asset, marketCap, realizedCap),
    sopr: null,
    soprAdjusted: null,
    nvt: null,
    nvtSignal: null,
    activeAddresses: latest(series.AdrActCnt),
    activeAddresses24hChange: dailyChangePercent(series.AdrActCnt),
    transactionCount: latest(series.TxCnt),
    transactionVolume: null,
    realizedPrice: latest(series.PriceUSD)! / mvrv,
    realizedCap,
    supplyInProfit: null,
    supplyInLoss: null,
    profitSupplyPercent: null,
    timestamp: new Date().toISOString(),
    source: 'coinmetrics',
  };
}

/** Miner metrics (Bitcoin only). `hashRate` is in hashes per second. */
export async function getMinerMetrics(): Promise<MinerMetrics | null> {
  if (isGlassnodeConfigured()) {
    const params = { a: 'BTC', i: '24h' };
    const [hashRate, difficulty, revenue, balance, puell] = await Promise.all(
      [
        '/metrics/mining/hash_rate_mean',
        '/metrics/mining/difficulty_latest',
        '/metrics/mining/revenue_sum',
        '/metrics/mining/miners_balance',
        '/metrics/indicators/puell_multiple',
      ].map((endpoint) => glassnodeFetch<SeriesPoint[]>(endpoint, params)),
    );
    if (latest(hashRate) !== null) {
      return {
        asset: 'BTC',
        hashRate: latest(hashRate),
        hashRateChange24h: dailyChangePercent(hashRate),
        difficulty: latest(difficulty),
        minerRevenue: latest(revenue),
        minerRevenueUSD: null,
        minersBalance: latest(balance),
        minerNetflow: dailyChange(balance),
        puellMultiple: latest(puell),
        timestamp: new Date().toISOString(),
        source: 'glassnode',
      };
    }
  }

  const [series, difficulty] = await Promise.all([
    coinMetricsSeries('BTC', ['HashRate', 'IssTotNtv', 'IssTotUSD', 'FeeTotNtv', 'PriceUSD'], 366),
    getMiningDifficulty(),
  ]);
  const teraHashes = latest(series?.HashRate ?? null);
  if (!series || teraHashes === null) return null;

  const revenue = latest(series.IssTotNtv)! + latest(series.FeeTotNtv)!;
  // Puell multiple: today's issuance in USD against its average over the last year
  const issuance = series.IssTotUSD.slice(-365).map((p) => p.v);
  const yearlyMean = issuance.reduce((sum, v) => sum + v, 0) / issuance.length;

  return {
    asset: 'BTC',
    hashRate: teraHashes * 1e12,
    hashRateChange24h: dailyChangePercent(series.HashRate),
    difficulty,
    minerRevenue: revenue,
    minerRevenueUSD: revenue * latest(series.PriceUSD)!,
    minersBalance: null,
    minerNetflow: null,
    puellMultiple: issuance.length >= 365 ? issuance.at(-1)! / yearlyMean : null,
    timestamp: new Date().toISOString(),
    source: 'coinmetrics',
  };
}

/** Long-term holder metrics. Glassnode only: no free source publishes them. */
export async function getLongTermHolderMetrics(asset: 'BTC' | 'ETH' = 'BTC'): Promise<LongTermHolderMetrics | null> {
  if (!isGlassnodeConfigured()) return null;
  const params = { a: asset, i: '24h' };
  const [lthSupply, sthSupply, sthSopr, lthSopr, accumulation] = await Promise.all(
    [
      '/metrics/supply/lth_sum',
      '/metrics/supply/sth_sum',
      // Coins younger than 155 days belong to short-term holders
      '/metrics/indicators/sopr_less_155',
      '/metrics/indicators/sopr_more_155',
      '/metrics/supply/accumulation_trend_score',
    ].map((endpoint) => glassnodeFetch<SeriesPoint[]>(endpoint, params)),
  );
  const lth = latest(lthSupply);
  const sth = latest(sthSupply);
  if (lth === null && sth === null && latest(accumulation) === null) return null;
  const total = lth !== null && sth !== null && lth + sth > 0 ? lth + sth : null;

  return {
    asset,
    lthSupply: lth,
    lthSupplyPercent: total && (lth! / total) * 100,
    sthSupply: sth,
    sthSupplyPercent: total && (sth! / total) * 100,
    lthNetChange: dailyChange(lthSupply),
    lthSopr: latest(lthSopr),
    sthSopr: latest(sthSopr),
    accumulationTrendScore: latest(accumulation),
    timestamp: new Date().toISOString(),
    source: 'glassnode',
  };
}

/** Whale address metrics. Glassnode only: no free source publishes them. */
export async function getWhaleMetrics(asset: 'BTC' | 'ETH' = 'BTC'): Promise<WhaleMetrics | null> {
  if (!isGlassnodeConfigured()) return null;
  const params = { a: asset, i: '24h' };
  const [whaleCount, top1Percent] = await Promise.all([
    glassnodeFetch<SeriesPoint[]>('/metrics/addresses/min_1k_count', params),
    glassnodeFetch<SeriesPoint[]>('/metrics/distribution/balance_1pct_holders', params),
  ]);
  if (latest(whaleCount) === null && latest(top1Percent) === null) return null;

  return {
    asset,
    whaleCount: latest(whaleCount),
    whaleBalance: null,
    whaleNetChange: dailyChange(whaleCount),
    top1PercentSupply: latest(top1Percent),
    top10PercentSupply: null,
    timestamp: new Date().toISOString(),
    source: 'glassnode',
  };
}

/**
 * Perpetual funding and open interest: Glassnode when a key is configured,
 * otherwise the venues themselves, with the rate weighted by open interest.
 * `fundingRate` is a decimal per 8 hours (0.0001 = 0.01%).
 */
export async function getFundingMetrics(asset: 'BTC' | 'ETH' = 'BTC'): Promise<FundingData | null> {
  if (isGlassnodeConfigured()) {
    const params = { a: asset, i: '24h' };
    const [fundingRate, openInterest, longLiq, shortLiq] = await Promise.all(
      [
        '/metrics/derivatives/funding_rate_perpetual_all',
        '/metrics/derivatives/futures_open_interest_sum',
        '/metrics/derivatives/futures_liquidated_volume_long_sum',
        '/metrics/derivatives/futures_liquidated_volume_short_sum',
      ].map((endpoint) => glassnodeFetch<SeriesPoint[]>(endpoint, params)),
    );
    if (latest(fundingRate) !== null) {
      return {
        asset,
        fundingRate: latest(fundingRate),
        fundingRatePerpetual: latest(fundingRate),
        openInterest: latest(openInterest),
        openInterestChange24h: dailyChangePercent(openInterest),
        longLiquidations: latest(longLiq),
        shortLiquidations: latest(shortLiq),
        timestamp: new Date().toISOString(),
        source: 'glassnode',
      };
    }
  }

  const { getFundingRates } = await import('@/lib/funding-rates');
  const rates = (await getFundingRates({ symbol: asset })).filter((r) => r.openInterest > 0);
  const openInterest = rates.reduce((sum, r) => sum + r.openInterest, 0);
  if (openInterest === 0) return null;
  const rate = rates.reduce((sum, r) => sum + r.fundingRate8h * r.openInterest, 0) / openInterest / 100;

  return {
    asset,
    fundingRate: rate,
    fundingRatePerpetual: rate,
    openInterest,
    openInterestChange24h: null,
    longLiquidations: null,
    shortLiquidations: null,
    timestamp: new Date().toISOString(),
    source: 'exchanges',
  };
}

type Signal = 'bullish' | 'bearish' | 'neutral';

/** Bullish below `low`, bearish above `high`. */
const contrarian = (value: number, low: number, high: number): Signal =>
  value < low ? 'bullish' : value > high ? 'bearish' : 'neutral';

/**
 * On-chain health score from the metrics that are really available. Missing
 * ones are left out of the score, not counted as neutral. Null when fewer than
 * two are available, because one signal is not an assessment.
 */
export async function getOnChainHealthAssessment(asset: 'BTC' | 'ETH' = 'BTC'): Promise<{
  overallScore: number;
  signals: Array<{ metric: string; value: number; signal: Signal; weight: number }>;
  summary: string;
} | null> {
  const [metrics, exchangeFlows, lthMetrics] = await Promise.all([
    getOnChainMetrics(asset),
    getExchangeFlows(asset),
    getLongTermHolderMetrics(asset),
  ]);

  const signals: Array<{ metric: string; value: number; signal: Signal; weight: number }> = [];
  const add = (metric: string, value: number | null | undefined, weight: number, judge: (v: number) => Signal) => {
    if (value !== null && value !== undefined) signals.push({ metric, value, signal: judge(value), weight });
  };

  if (metrics?.mvrvZScore != null) {
    add('MVRV Z-Score', metrics.mvrvZScore, 25, (v) => contrarian(v, 0, 7));
  } else {
    // Below 1 the average coin is held at a loss; tops have formed above about 3.5
    add('MVRV', metrics?.mvrv, 25, (v) => contrarian(v, 1, 3.5));
  }
  add('SOPR', metrics?.sopr, 20, (v) => contrarian(v, 1, 1.05));
  add('Supply in Profit', metrics?.profitSupplyPercent, 15, (v) => contrarian(v, 50, 95));
  // Coins leaving exchanges are bullish
  add('Exchange Netflow', exchangeFlows?.exchangeNetflow, 20, (v) => contrarian(v, 0, 0));
  add('Accumulation Trend', lthMetrics?.accumulationTrendScore, 20, (v) =>
    v > 0.5 ? 'bullish' : v < -0.5 ? 'bearish' : 'neutral',
  );

  if (signals.length < 2) return null;

  const totalWeight = signals.reduce((sum, s) => sum + s.weight, 0);
  const weighted = signals.reduce(
    (sum, s) => sum + (s.signal === 'bullish' ? s.weight : s.signal === 'neutral' ? s.weight * 0.5 : 0),
    0,
  );
  const overallScore = Math.round((weighted / totalWeight) * 1000) / 10;
  const count = (signal: Signal) => signals.filter((s) => s.signal === signal).length;

  let summary: string;
  if (signals.length < 3) {
    const lean = overallScore >= 70 ? 'lean bullish' : overallScore >= 50 ? 'are mixed' : 'lean bearish';
    summary = `On-chain signals for ${asset} ${lean}, but only ${signals.length} of 5 metrics are available, so treat this as a weak reading.`;
  } else if (overallScore >= 70) {
    summary = `Strong bullish on-chain signals for ${asset}. ${count('bullish')} of ${signals.length} metrics indicate accumulation.`;
  } else if (overallScore >= 50) {
    summary = `Mixed on-chain signals for ${asset}. Market structure is neutral with ${count('bullish')} bullish and ${count('bearish')} bearish indicators.`;
  } else {
    summary = `Cautionary on-chain signals for ${asset}. ${count('bearish')} of ${signals.length} metrics suggest distribution.`;
  }

  return { overallScore, signals, summary };
}
