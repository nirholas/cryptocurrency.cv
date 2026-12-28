/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 */

/**
 * Pump detection from live Binance spot candles.
 *
 * Scans the most traded and the most moved USDT pairs, and flags a pair when both
 * its price and its traded volume over the last few minutes to hours stand out
 * from its own previous 24 hours.
 *
 * @module lib/pump-detection
 */

import { getFearGreedIndex, getGlobalMarketData } from '@/lib/market-data';
import { resilientFetchResponse } from '@/lib/resilient-fetch';

export interface PumpAlert {
  id: string;
  symbol: string;
  pair: string;
  exchange: string;
  /** Percent over the time frame. */
  priceChange: number;
  /** Percent above the pair's average volume for a window of the same length. */
  volumeChange: number;
  timeFrame: string;
  risk: RiskLevel;
  confidence: number;
  price: number;
  volume24h: number;
  detectedAt: string;
  isFavorite?: boolean;
}

/** Null marks a figure whose source did not answer. */
export interface MarketOverview {
  totalMarketCap: number | null;
  volume24h: number | null;
  btcDominance: number | null;
  fearGreedValue: number | null;
  fearGreedLabel: string | null;
  /** Counts among the scanned pairs. */
  pumpingCoins: number;
  dumpingCoins: number;
  unusualActivity: number;
  lastUpdated: string;
}

export interface PumpScreenerData {
  alerts: PumpAlert[];
  marketOverview: MarketOverview;
  totalAlerts: number;
  scannedPairs: number;
}

export type RiskLevel = 'Low' | 'Medium' | 'High' | 'Very high';

export function calculateRisk(priceChange: number, volumeChange: number): RiskLevel {
  const score = Math.abs(priceChange) * 0.4 + Math.abs(volumeChange / 100) * 0.6;
  if (score > 15) return 'Very high';
  if (score > 10) return 'High';
  if (score > 5) return 'Medium';
  return 'Low';
}

export function calculateConfidence(priceChange: number, volumeChange: number): number {
  const base = Math.min(100, Math.abs(volumeChange / 10) + Math.abs(priceChange) * 3);
  return Math.round(Math.max(20, Math.min(99, base)));
}

/** Binance's public mirror: api.binance.com answers 451 to US servers. */
const BINANCE = 'https://data-api.binance.vision/api/v3';
const EXCHANGE = 'Binance';
const CACHE_MS = 60_000;

/** A day of 5-minute candles, plus the one still open. */
const CANDLE_MINUTES = 5;
const CANDLES = 289;
/** Windows compared with the rest of the day, as a number of candles. */
const WINDOWS = [
  { timeFrame: '5m', candles: 1 },
  { timeFrame: '15m', candles: 3 },
  { timeFrame: '30m', candles: 6 },
  { timeFrame: '1h', candles: 12 },
  { timeFrame: '4h', candles: 48 },
] as const;

/** The screener's lowest filter settings; anything below is ordinary noise. */
const MIN_PRICE_CHANGE = 1;
const MIN_VOLUME_CHANGE = 50;
/** Volume this far above average counts as unusual even without a price move. */
const UNUSUAL_VOLUME_CHANGE = 200;

const MOST_TRADED = 40;
const MOST_MOVED = 40;
const MIN_QUOTE_VOLUME = 500_000; // USDT per day; thinner pairs move on single orders
const PARALLEL_REQUESTS = 20;

/** Pegged to a currency or a metal, so their moves are not pumps. */
const PEGGED = new Set([
  'USDC', 'FDUSD', 'TUSD', 'USDP', 'DAI', 'USDE', 'USD1', 'XUSD', 'BFUSD', 'RLUSD', 'USDS', 'USTC',
  'PYUSD', 'EUR', 'EURI', 'AEUR', 'GBP', 'TRY', 'BRL', 'PAXG', 'XAUT',
]);

export interface Candle {
  openTime: number;
  open: number;
  close: number;
  quoteVolume: number;
}

/**
 * The strongest window that clears both thresholds, or null. `candles` are closed
 * 5-minute candles, oldest first. Each window is compared with the average window
 * of the same length in the candles before it.
 */
export function detectMove(candles: Candle[]) {
  let best: { timeFrame: string; priceChange: number; volumeChange: number; confidence: number } | null = null;
  let maxVolumeChange = 0;

  for (const { timeFrame, candles: size } of WINDOWS) {
    const recent = candles.slice(-size);
    const earlier = candles.slice(0, -size);
    if (recent.length < size || earlier.length < size * 2) continue;

    const sum = (rows: Candle[]) => rows.reduce((total, c) => total + c.quoteVolume, 0);
    const usual = (sum(earlier) / earlier.length) * size;
    if (!(usual > 0) || !(recent[0].open > 0)) continue;

    const volumeChange = (sum(recent) / usual - 1) * 100;
    const priceChange = ((recent[size - 1].close - recent[0].open) / recent[0].open) * 100;
    maxVolumeChange = Math.max(maxVolumeChange, volumeChange);
    if (Math.abs(priceChange) < MIN_PRICE_CHANGE || volumeChange < MIN_VOLUME_CHANGE) continue;

    const confidence = calculateConfidence(priceChange, volumeChange);
    if (!best || confidence > best.confidence) best = { timeFrame, priceChange, volumeChange, confidence };
  }
  return { move: best, unusual: maxVolumeChange >= UNUSUAL_VOLUME_CHANGE };
}

async function binance<T>(path: string): Promise<T> {
  const response = await resilientFetchResponse(`${BINANCE}${path}`, {
    service: 'binance-vision',
    timeoutMs: 6000,
    retries: 1,
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(`Binance HTTP ${response.status}`);
  return (await response.json()) as T;
}

interface Ticker {
  symbol: string;
  openPrice: string;
  lastPrice: string;
  quoteVolume: string;
  closeTime: number;
}

/** The most traded and the most moved USDT pairs of the last 24 hours. */
export function choosePairs(tickers: Ticker[], now = Date.now()) {
  const pairs = tickers
    .filter((t) => t.symbol.endsWith('USDT') && now - t.closeTime < 3_600_000) // halted pairs keep an old close
    .map((t) => ({
      symbol: t.symbol.slice(0, -4),
      price: Number(t.lastPrice),
      volume24h: Number(t.quoteVolume),
      change24h: Math.abs(Number(t.lastPrice) / Number(t.openPrice) - 1),
    }))
    .filter((p) => !PEGGED.has(p.symbol) && p.price > 0 && p.volume24h >= MIN_QUOTE_VOLUME);
  const traded = [...pairs].sort((a, b) => b.volume24h - a.volume24h).slice(0, MOST_TRADED);
  const moved = [...pairs].sort((a, b) => b.change24h - a.change24h).slice(0, MOST_MOVED);
  return [...new Map([...traded, ...moved].map((p) => [p.symbol, p])).values()];
}

async function scan(): Promise<PumpScreenerData> {
  const overviewPromise = Promise.all([
    getGlobalMarketData().catch(() => null),
    getFearGreedIndex().catch(() => null),
  ]);
  const pairs = choosePairs(await binance<Ticker[]>('/ticker/24hr?type=MINI'));

  const alerts: PumpAlert[] = [];
  let scannedPairs = 0;
  let unusualActivity = 0;
  const queue = [...pairs];
  await Promise.all(
    Array.from({ length: PARALLEL_REQUESTS }, async () => {
      for (let pair = queue.shift(); pair; pair = queue.shift()) {
        const rows = await binance<Array<[number, string, string, string, string, string, number, string]>>(
          `/klines?symbol=${encodeURIComponent(pair.symbol)}USDT&interval=${CANDLE_MINUTES}m&limit=${CANDLES}`,
        ).catch(() => null);
        if (!rows) continue;
        scannedPairs++;

        const closed = rows
          .filter((row) => row[6] < Date.now())
          .map((row) => ({
            openTime: row[0],
            open: Number(row[1]),
            close: Number(row[4]),
            quoteVolume: Number(row[7]),
          }));
        const { move, unusual } = detectMove(closed);
        if (unusual) unusualActivity++;
        if (!move) continue;
        alerts.push({
          id: `${pair.symbol}-${EXCHANGE}-${move.timeFrame}`,
          symbol: pair.symbol,
          pair: `${pair.symbol}/USDT`,
          exchange: EXCHANGE,
          ...move,
          risk: calculateRisk(move.priceChange, move.volumeChange),
          price: pair.price,
          volume24h: pair.volume24h,
          detectedAt: new Date((closed.at(-1)?.openTime ?? 0) + CANDLE_MINUTES * 60_000).toISOString(),
        });
      }
    }),
  );
  // "Nothing is pumping" is only true if most of the market was actually read.
  if (scannedPairs === 0 || scannedPairs < pairs.length / 2) {
    throw new Error(`only ${scannedPairs} of ${pairs.length} pairs answered`);
  }
  alerts.sort((a, b) => b.confidence - a.confidence || b.volumeChange - a.volumeChange);

  const [global, fearGreed] = await overviewPromise;
  const fearGreedValue = Number(fearGreed?.value ?? NaN);
  return {
    alerts,
    totalAlerts: alerts.length,
    scannedPairs,
    marketOverview: {
      totalMarketCap: global?.total_market_cap.usd ?? null,
      volume24h: global?.total_volume.usd ?? null,
      btcDominance: global?.market_cap_percentage.btc ?? null,
      fearGreedValue: Number.isFinite(fearGreedValue) ? fearGreedValue : null,
      fearGreedLabel: fearGreed?.value_classification ?? null,
      pumpingCoins: alerts.filter((a) => a.priceChange > 0).length,
      dumpingCoins: alerts.filter((a) => a.priceChange < 0).length,
      unusualActivity,
      lastUpdated: new Date().toISOString(),
    },
  };
}

let latest: { data: PumpScreenerData; at: number } | null = null;
let inFlight: Promise<PumpScreenerData> | null = null;

/** The current scan, at most a minute old. Throws when Binance cannot be read. */
export async function getPumpScreenerData(): Promise<PumpScreenerData> {
  if (latest && Date.now() - latest.at < CACHE_MS) return latest.data;
  inFlight ??= scan()
    .then((data) => {
      latest = { data, at: Date.now() };
      return data;
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}
