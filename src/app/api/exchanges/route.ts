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
 * Exchanges API
 * GET /api/exchanges - ranked exchanges with live 24h volume and trust scores.
 *
 * This route used to answer with six hardcoded rows whose volumes were strings
 * frozen at whatever they were the day someone typed them ("$2.1B" for
 * Coinbase). Two things were wrong with that: the figures were invented, and a
 * string where the exchange table expects a number is what put six "$NaN"
 * cells on /exchanges. It now serves the same live ranking that
 * /api/market/exchanges does, converted to USD. CoinPaprika and CoinLore stand
 * in for CoinGecko; they have no trust score, so those rows carry null.
 *
 * Query parameters:
 * - limit: rows to return (default 50, max 250)
 * - sort:  'trust' (default) | 'volume' | 'name'
 */

import { type NextRequest, NextResponse } from 'next/server';
import { getExchangePage } from '@/lib/market-data';
import {
  type ExchangeSortKey,
  rankingsFromCoinGecko,
  sortRankings,
} from '@/lib/exchange-rankings';
import { fetchCoinGecko } from '@/lib/coingecko';
import { COINGECKO_BASE } from '@/lib/constants';
import { createRequestLogger } from '@/lib/logger';
import { ApiError } from '@/lib/api-error';

export const dynamic = 'force-dynamic';

/**
 * CoinGecko reports exchange volume in BTC. Rendering that as dollars would
 * understate every exchange by five orders of magnitude, so convert with the
 * live BTC price and, when that lookup fails, omit the figure rather than
 * publish a wrong one.
 */
async function getBtcPriceUsd(): Promise<number | null> {
  const data = await fetchCoinGecko<Record<string, { usd?: number }>>(
    `${COINGECKO_BASE}/simple/price?ids=bitcoin&vs_currencies=usd`,
    { revalidate: 300 },
  );
  const price = data?.bitcoin?.usd;
  return typeof price === 'number' && Number.isFinite(price) ? price : null;
}

export async function GET(request: NextRequest) {
  const logger = createRequestLogger(request);
  const { searchParams } = new URL(request.url);

  const sort = (searchParams.get('sort') ?? 'trust') as ExchangeSortKey;
  const limitRaw = parseInt(searchParams.get('limit') ?? '50', 10);
  const limit = Math.min(Number.isNaN(limitRaw) ? 50 : Math.max(1, limitRaw), 250);

  try {
    const [page, btcUsd] = await Promise.all([getExchangePage(limit, 1), getBtcPriceUsd()]);
    if (!page) {
      return ApiError.serviceUnavailable('Exchange rankings are temporarily unavailable');
    }

    const { exchanges: rows, source, _stale: stale } = page;
    const exchanges = rankingsFromCoinGecko(rows, btcUsd).map((ranking, i) => ({
      ...ranking,
      url: ranking.url || null,
      image: ranking.image || null,
      trustScore: rows[i].trust_score,
      volume24h: rows[i].trade_volume_24h_usd ?? ranking.volume24h,
    }));

    sortRankings(exchanges, sort);

    return NextResponse.json(
      {
        exchanges,
        total: exchanges.length,
        currency: 'usd',
        btcPriceUsd: btcUsd,
        source,
        fetchedAt: new Date().toISOString(),
        ...(stale && { _stale: true }),
      },
      {
        headers: {
          'Cache-Control': stale
            ? 'public, s-maxage=15'
            : source === 'CoinGecko'
              ? 'public, s-maxage=3600, stale-while-revalidate=7200'
              : 'public, s-maxage=300, stale-while-revalidate=7200',
          'Access-Control-Allow-Origin': '*',
        },
      },
    );
  } catch (error) {
    logger.error('Failed to fetch exchanges', error);
    return ApiError.internal('Failed to fetch exchanges', error);
  }
}
