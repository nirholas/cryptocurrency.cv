import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/data-pipeline', () => ({ getPipelineFearGreed: vi.fn(async () => null) }));
vi.mock('@/lib/resilient-fetch', () => ({ resilientFetchResponse: vi.fn() }));
vi.mock('@/lib/providers/registry', () => ({ registry: { fetch: vi.fn() } }));

import { getPipelineFearGreed } from '@/lib/data-pipeline';
import { fearGreedTrend, getFearGreed } from '@/lib/fear-greed';
import { registry } from '@/lib/providers/registry';
import { resilientFetchResponse } from '@/lib/resilient-fetch';

/** Daily readings that fall by one point a day going back: today 50, a week ago 43. */
const readings = (count: number) => Array.from({ length: count }, (_, day) => ({ value: 50 - day, timestamp: 1_000 - day }));

const answer = (count: number) =>
  new Response(JSON.stringify({ data: readings(count).map(({ value, timestamp }) => ({ value: `${value}`, timestamp: `${timestamp}` })) }));

describe('getFearGreed', () => {
  beforeEach(() => {
    vi.mocked(getPipelineFearGreed).mockResolvedValue(null);
    vi.mocked(resilientFetchResponse).mockReset().mockImplementation(async (url) => answer(Number(new URL(`${url}`).searchParams.get('limit'))));
  });

  it.each([1, 2, 7, 30])('reports the 30-day change when asked for %i days', async (days) => {
    const { historical, trend } = await getFearGreed(days);
    expect(historical).toHaveLength(days);
    expect(trend).toEqual({ direction: 'improving', change7d: 7, change30d: 30, averageValue7d: 47, averageValue30d: 36 });
  });

  it('computes the trend for cached readings too', async () => {
    vi.mocked(getPipelineFearGreed).mockResolvedValue({ historical: readings(31) });
    const { source, historical, trend } = await getFearGreed(7);
    expect(source).toBe('pipeline');
    expect(historical).toHaveLength(7);
    expect(historical[0].valueClassification).toBe('Neutral');
    expect(trend.change30d).toBe(30);
  });

  it('uses the week and month readings of the provider chain when the index is down', async () => {
    vi.mocked(resilientFetchResponse).mockRejectedValue(new Error('down'));
    vi.mocked(registry.fetch).mockResolvedValue({
      data: { value: 20, timestamp: '2026-12-28T00:00:00Z', previousClose: 22, weekAgo: 40, monthAgo: null },
    } as never);
    const { source, historical, trend } = await getFearGreed(7);
    expect(source).toBe('provider');
    expect(historical.map(({ value }) => value)).toEqual([20, 22]);
    expect(trend).toEqual({ direction: 'worsening', change7d: -20, change30d: null, averageValue7d: null, averageValue30d: null });
  });
});

it('does not invent a change without old readings', () => {
  expect(fearGreedTrend([{ value: 13 }, { value: 16 }])).toMatchObject({ change7d: null, change30d: null, averageValue7d: null });
});
