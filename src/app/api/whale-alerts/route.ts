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
 * @fileoverview Whale Alerts API
 * Large BTC and ETH transfers from the chains' newest blocks.
 * See lib/whale-transfers for the sources and what is counted.
 */

import { type NextRequest, NextResponse } from 'next/server';
import { intParam } from '@/lib/query-params';
import {
  chainsFromParam,
  getWhaleTransfers,
  MIN_WHALE_USD,
  summarizeWhaleAlerts,
  toWhaleAlert,
} from '@/lib/whale-transfers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const chains = chainsFromParam(searchParams.get('blockchain'));
  const minUsd = intParam(searchParams, 'minValue', {
    fallback: MIN_WHALE_USD,
    min: 0,
    max: Number.MAX_SAFE_INTEGER,
  });
  const limit = intParam(searchParams, 'limit', { fallback: 50, min: 1, max: 200 });

  if (chains.length === 0) {
    return NextResponse.json(
      { error: 'Unknown blockchain. Use bitcoin, ethereum or all.' },
      { status: 400 },
    );
  }

  try {
    const { transfers, coverage } = await getWhaleTransfers({ minUsd, chains });
    const alerts = transfers.slice(0, limit).map(toWhaleAlert);
    return NextResponse.json({
      alerts,
      summary: summarizeWhaleAlerts(alerts),
      coverage,
      lastUpdated: new Date().toISOString(),
    });
  } catch (error) {
    console.error('Whale alerts error:', error);
    return NextResponse.json(
      { error: 'Whale alert sources are temporarily unavailable. Please retry shortly.' },
      { status: 503, headers: { 'Retry-After': '60' } },
    );
  }
}
