/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

import { type NextRequest, NextResponse } from 'next/server';
import { newsCache, withCache } from '@/lib/cache';
import { intParam } from '@/lib/query-params';
import { resilientFetchResponse } from '@/lib/resilient-fetch';

export const dynamic = 'force-dynamic';

const SOURCE_URL =
  'https://gamma-api.polymarket.com/events?tag_slug=crypto&closed=false&limit=50&order=volume24hr&ascending=false';
const CACHE_SECONDS = 300;

interface PolymarketEvent {
  slug: string;
  title: string;
  tags?: { slug: string }[];
  markets?: {
    id: string;
    question: string;
    description?: string;
    outcomes?: string;
    outcomePrices?: string;
    volumeNum?: number;
    volume24hr?: number;
    liquidityNum?: number;
    startDate?: string;
    endDate?: string;
    closed?: boolean;
  }[];
}

interface Market {
  id: string;
  question: string;
  description: string;
  event: string;
  tags: string[];
  status: 'open';
  createdAt: string | null;
  resolvesAt: string | null;
  /** What the market pays for, with its price as a probability from 0 to 1. */
  outcomes: { name: string; probability: number }[];
  totalVolume: number;
  volume24h: number;
  liquidity: number;
  url: string;
}

const parseList = (json: string | undefined): string[] => {
  try {
    const value: unknown = JSON.parse(json ?? '[]');
    return Array.isArray(value) ? value.map(String) : [];
  } catch {
    return [];
  }
};

async function fetchMarkets(): Promise<Market[]> {
  const response = await resilientFetchResponse(SOURCE_URL, {
    service: 'polymarket',
    timeoutMs: 8000,
    retries: 1,
  });
  if (!response.ok) throw new Error(`Polymarket answered ${response.status}`);
  const events = (await response.json()) as PolymarketEvent[];

  return events
    .flatMap((event) =>
      (event.markets ?? [])
        .filter((market) => !market.closed)
        .map((market): Market => {
          const prices = parseList(market.outcomePrices).map(Number);
          return {
            id: market.id,
            question: market.question,
            description: (market.description ?? '').slice(0, 500),
            event: event.title,
            tags: (event.tags ?? []).map((tag) => tag.slug),
            status: 'open',
            createdAt: market.startDate ?? null,
            resolvesAt: market.endDate ?? null,
            outcomes: parseList(market.outcomes)
              .map((name, index) => ({ name, probability: prices[index] }))
              .filter((outcome) => Number.isFinite(outcome.probability)),
            totalVolume: Math.round(market.volumeNum ?? 0),
            volume24h: Math.round(market.volume24hr ?? 0),
            liquidity: Math.round(market.liquidityNum ?? 0),
            url: `https://polymarket.com/event/${event.slug}`,
          };
        }),
    )
    .filter((market) => market.outcomes.length > 0)
    .sort((a, b) => b.volume24h - a.volume24h);
}

/**
 * GET /api/predictions/markets
 *
 * Open crypto prediction markets on Polymarket, most traded today first.
 * Read-only: this API takes no bets.
 *
 * Query params: id, tag (such as bitcoin or ethereum), limit (1-200, default 50)
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const { searchParams } = request.nextUrl;
  if (searchParams.has('action')) return notOffered();

  let markets: Market[];
  try {
    markets = await withCache(newsCache, 'polymarket:crypto', CACHE_SECONDS, fetchMarkets);
  } catch (error) {
    console.error('[predictions/markets] source failed:', error);
    return NextResponse.json(
      { error: 'Prediction markets are temporarily unavailable' },
      { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '60' } },
    );
  }

  const headers = { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600' };
  const id = searchParams.get('id');
  if (id) {
    const market = markets.find((m) => m.id === id);
    return market
      ? NextResponse.json({ success: true, market, source: 'polymarket' }, { headers })
      : NextResponse.json({ error: 'No open market with this id' }, { status: 404 });
  }

  const tag = searchParams.get('tag')?.toLowerCase();
  const limit = intParam(searchParams, 'limit', { fallback: 50, min: 1, max: 200 });
  const matching = tag ? markets.filter((m) => m.tags.includes(tag)) : markets;

  return NextResponse.json(
    {
      success: true,
      markets: matching.slice(0, limit),
      stats: {
        openMarkets: matching.length,
        volume24h: matching.reduce((sum, m) => sum + m.volume24h, 0),
      },
      source: 'polymarket',
    },
    { headers },
  );
}

/** Bets, user markets and leaderboards were never backed by anything. */
function notOffered(): NextResponse {
  return NextResponse.json(
    {
      error: 'Not offered',
      message: 'This endpoint lists prediction markets. It takes no bets and has no leaderboard.',
    },
    { status: 410 },
  );
}

export const POST = notOffered;
