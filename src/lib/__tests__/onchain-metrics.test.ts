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
 * Without a Glassnode key these routes used to answer 200 with zeros, and the
 * health score rated those zeros. They must use CoinMetrics' free figures,
 * report the rest as null, and answer 503 when there is nothing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const getFundingRates = vi.hoisted(() => vi.fn());
vi.mock('@/lib/funding-rates', () => ({ getFundingRates }));

const NOW = new Date('2026-12-28T05:00:00.000Z');
const DAY = 86_400_000;

/** CoinMetrics rows, newest last. Values follow the live response of 2026-12-28. */
function coinMetrics(url: string): Response {
  const params = new URL(url).searchParams;
  const size = Number(params.get('page_size'));
  const values: Record<string, (age: number) => string> = {
    CapMVRVCur: () => '0.99458318562308289',
    // Half the days before today at 600 billion, half at 400
    CapMrktCurUSD: (age) =>
      age === 0 ? '989660012791.96' : age % 2 ? '600000000000' : '400000000000',
    PriceUSD: () => '49161.37',
    AdrActCnt: (age) => (age === 0 ? '529949' : '518072'),
    TxCnt: () => '883095',
    HashRate: (age) => (age === 0 ? '962757177.28' : '964049694.80'),
    IssTotNtv: () => '450',
    IssTotUSD: (age) => (age === 0 ? '20000000' : '40000000'),
    FeeTotNtv: () => '2',
    FlowInExNtv: () => '8910.57',
    FlowOutExNtv: () => '11559.09',
    SplyExNtv: () => '2388064.57',
  };
  const data = Array.from({ length: size }, (_, i) => {
    const age = size - 1 - i;
    const day = new Date(Date.parse('2026-12-27') - age * DAY).toISOString().slice(0, 10);
    const row: Record<string, string> = { asset: 'btc', time: `${day}T00:00:00.000000000Z` };
    for (const metric of params.get('metrics')!.split(',')) row[metric] = values[metric](age);
    return row;
  });
  return new Response(JSON.stringify({ data }));
}

let upstreamUp = true;
const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
  const url = String(input);
  if (!upstreamUp) return new Response('down', { status: 500 });
  if (url.includes('mempool.space')) return Response.json({ currentDifficulty: 131_000_000_000_000 });
  if (!url.includes('coinmetrics')) return new Response('down', { status: 500 });
  return coinMetrics(url);
});

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('GLASSNODE_API_KEY', '');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  upstreamUp = true;
  getFundingRates.mockReset().mockResolvedValue([]);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const call = async (route: string, query = '') => {
  const { GET } = (await import(`../../app/api/onchain/${route}/route.ts`)) as {
    GET: (request: NextRequest) => Promise<Response>;
  };
  const response = await GET(new NextRequest(`http://localhost/api/onchain/${route}${query}`));
  return { status: response.status, body: await response.json(), headers: response.headers };
};

describe('/api/onchain without a Glassnode key', () => {
  it('metrics: real CoinMetrics figures, null for the ones it does not publish', async () => {
    const { status, body } = await call('metrics');
    expect(status).toBe(200);
    expect(body).toMatchObject({
      source: 'coinmetrics',
      activeAddresses: 529949,
      transactionCount: 883095,
      sopr: null,
      supplyInProfit: null,
    });
    // Realized cap is 995.05 billion; market cap has varied by about 100 billion
    expect(body.mvrvZScore).toBeCloseTo((989.66 - 989.66 / 0.994583) / 100, 2);
    expect(body.realizedPrice).toBeCloseTo(49161.37 / 0.99458318562308289);
    expect(body.activeAddresses24hChange).toBeCloseTo(((529949 - 518072) / 518072) * 100);
    expect(Object.values(body)).not.toContain(0);
  });

  it('miner-metrics: hash rate in H/s and a one-year Puell multiple', async () => {
    const { status, body } = await call('miner-metrics');
    expect(status).toBe(200);
    expect(body.hashRate).toBeCloseTo(962757177.28e12, -15);
    expect(body.minerRevenue).toBe(452);
    expect(body.minerRevenueUSD).toBeCloseTo(452 * 49161.37);
    // Today's issuance is worth half of what it was on the other 364 days
    expect(body.puellMultiple).toBeCloseTo(0.5007, 3);
    expect(body.difficulty).toBe(131_000_000_000_000);
    expect(body.minersBalance).toBeNull();
  });

  it('health: scores only the signals that exist', async () => {
    const { status, body } = await call('health');
    expect(status).toBe(200);
    expect(body.signals.map((s: { metric: string }) => s.metric)).toEqual(['MVRV Z-Score', 'Exchange Netflow']);
    expect(body.score).toBe(100);
    expect(body.summary).toContain('only 2 of 5 metrics');
  });

  it('funding-metrics: weights the venues by open interest', async () => {
    getFundingRates.mockResolvedValue([
      { fundingRate8h: 0.01, openInterest: 3_000 },
      { fundingRate8h: 0.03, openInterest: 1_000 },
    ]);
    const { status, body } = await call('funding-metrics', '?asset=eth');
    expect(status).toBe(200);
    expect(getFundingRates).toHaveBeenCalledWith({ symbol: 'ETH' });
    expect(body.fundingRate).toBeCloseTo(0.00015);
    expect(body).toMatchObject({ openInterest: 4_000, longLiquidations: null, source: 'exchanges' });
  });

  it.each(['whale-metrics', 'lth-metrics'])('%s: 503 that names the missing key', async (route) => {
    const { status, body, headers } = await call(route);
    expect(status).toBe(503);
    expect(body.error).toContain('Glassnode API key');
    expect(headers.get('cache-control')).toBe('no-store');
  });

  it.each(['metrics', 'miner-metrics', 'health', 'funding-metrics'])(
    '%s: 503, not zeros, when the sources are down',
    async (route) => {
      upstreamUp = false;
      const { status, headers } = await call(route);
      expect(status).toBe(503);
      expect(headers.get('cache-control')).toBe('no-store');
    },
  );
});

describe('headline terms', () => {
  it('match words, not fragments of other words', async () => {
    const { calculateSentiment, sentimentTerms } = await import('@/lib/headline-tracker');
    for (const neutral of ['Bank opens crypto window', 'Hackathon glossary', 'Launchpad recording']) {
      expect(sentimentTerms(neutral), neutral).toEqual({ positive: [], negative: [] });
      expect(calculateSentiment(neutral)).toBe(0);
    }
    expect(sentimentTerms('Hackers banned, losses rallied').negative).toEqual(['loss', 'hack', 'ban']);
    expect(sentimentTerms('Profitable miners surging, winning').positive).toEqual(['surge', 'profit', 'win']);
  });
});
