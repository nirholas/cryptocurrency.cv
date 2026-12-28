/**
 * Crypto Fear & Greed readings with their 7 and 30 day trend, from the
 * pipeline cache, Alternative.me, or the provider chain when that is down.
 */

import { getPipelineFearGreed } from '@/lib/data-pipeline';
import type { FearGreedIndex } from '@/lib/providers/adapters/fear-greed';
import { registry } from '@/lib/providers/registry';
import { resilientFetchResponse } from '@/lib/resilient-fetch';

export interface FearGreedReading {
  value: number;
  valueClassification: 'Extreme Fear' | 'Fear' | 'Neutral' | 'Greed' | 'Extreme Greed';
  timestamp: number;
  timeUntilUpdate: string;
}

export interface FearGreedTrend {
  direction: 'improving' | 'worsening' | 'stable';
  /** Points gained or lost; null when no reading that old is known. */
  change7d: number | null;
  change30d: number | null;
  averageValue7d: number | null;
  averageValue30d: number | null;
}

export interface FearGreedReport {
  current: FearGreedReading;
  /** Newest first, at most the number of days asked for. */
  historical: FearGreedReading[];
  trend: FearGreedTrend;
  source: 'pipeline' | 'alternative.me' | 'provider';
}

const DAY_MS = 86_400_000;

/** A change over 30 days needs 31 daily readings, however few the caller asks to see. */
const TREND_READINGS = 31;

export function classifyFearGreed(value: number): FearGreedReading['valueClassification'] {
  if (value <= 20) return 'Extreme Fear';
  if (value <= 40) return 'Fear';
  if (value <= 60) return 'Neutral';
  if (value <= 80) return 'Greed';
  return 'Extreme Greed';
}

/** Trend of daily readings, newest first. */
export function fearGreedTrend(readings: Array<Pick<FearGreedReading, 'value'>>): FearGreedTrend {
  const change = (days: number) => (readings[days] ? readings[0].value - readings[days].value : null);
  const average = (days: number) =>
    readings.length < days
      ? null
      : Math.round(readings.slice(0, days).reduce((sum, { value }) => sum + value, 0) / days);
  return trendOf(change(7), change(30), average(7), average(30));
}

function trendOf(
  change7d: number | null,
  change30d: number | null,
  averageValue7d: number | null = null,
  averageValue30d: number | null = null,
): FearGreedTrend {
  const move = change7d ?? 0;
  return {
    direction: move > 5 ? 'improving' : move < -5 ? 'worsening' : 'stable',
    change7d,
    change30d,
    averageValue7d,
    averageValue30d,
  };
}

const reading = (value: number, timestamp: number, timeUntilUpdate = ''): FearGreedReading => ({
  value,
  valueClassification: classifyFearGreed(value),
  timestamp,
  timeUntilUpdate,
});

function report(readings: FearGreedReading[], days: number, source: FearGreedReport['source']): FearGreedReport {
  const [first] = readings;
  const current = { ...first, timeUntilUpdate: first.timeUntilUpdate || 'Unknown' };
  return { current, historical: readings.slice(0, days), trend: fearGreedTrend(readings), source };
}

async function fromPipeline(days: number): Promise<FearGreedReport | null> {
  if (days > 30) return null;
  const cached = (await getPipelineFearGreed()) as { historical?: FearGreedReading[] } | null;
  if (!cached?.historical || cached.historical.length < TREND_READINGS) return null;
  return report(
    cached.historical.map((item) => reading(item.value, item.timestamp, item.timeUntilUpdate)),
    days,
    'pipeline',
  );
}

async function fromAlternativeMe(days: number): Promise<FearGreedReport> {
  const response = await resilientFetchResponse(
    `https://api.alternative.me/fng/?limit=${Math.max(days, TREND_READINGS)}`,
    { service: 'alternative-me', timeoutMs: 8000, retries: 1, next: { revalidate: 300 } },
  );
  if (!response.ok) throw new Error(`Alternative.me answered ${response.status}`);
  const { data } = (await response.json()) as {
    data?: Array<{ value: string; timestamp: string; time_until_update?: string }>;
  };
  if (!data?.length) throw new Error('Alternative.me sent no readings');
  return report(
    data.map((item) =>
      reading(Number.parseInt(item.value, 10), Number.parseInt(item.timestamp, 10) * 1000, item.time_until_update),
    ),
    days,
    'alternative.me',
  );
}

/** The provider chain knows today, yesterday, a week ago and a month ago. */
async function fromProviders(days: number): Promise<FearGreedReport> {
  const { data } = await registry.fetch<FearGreedIndex>('fear-greed', { limit: days });
  const now = new Date(data.timestamp).getTime();
  const past: Array<[number | null | undefined, number]> = [
    [data.previousClose, 1],
    [data.weekAgo, 7],
    [data.monthAgo, 30],
  ];
  const known = past.flatMap(([value, age]) =>
    typeof value === 'number' && age < days ? [reading(value, now - age * DAY_MS)] : [],
  );
  const change = (value: number | null | undefined) => (typeof value === 'number' ? data.value - value : null);
  const current = reading(data.value, now, 'Unknown');
  return {
    current,
    historical: [current, ...known],
    trend: trendOf(change(data.weekAgo), change(data.monthAgo)),
    source: 'provider',
  };
}

export async function getFearGreed(days: number): Promise<FearGreedReport> {
  const cached = await fromPipeline(days).catch(() => null);
  if (cached) return cached;
  try {
    return await fromAlternativeMe(days);
  } catch (err) {
    console.warn('[fear-greed] Alternative.me failed, trying the provider chain', err);
    return fromProviders(days);
  }
}
