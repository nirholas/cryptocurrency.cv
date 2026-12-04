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
 * OKX perpetual-swap liquidations over the public REST API (no key).
 *
 * `GET /api/v5/public/liquidation-orders` returns the latest filled liquidations of one
 * instrument family. Sizes are in contracts, so each family's contract value is read from
 * `GET /api/v5/public/instruments` to convert them to USD.
 *
 * Docs: https://www.okx.com/docs-v5/en/#public-data-rest-api-get-liquidation-orders
 *
 * @module liquidations/okx
 */

import { resilientFetchResponse } from '@/lib/resilient-fetch';

import type { LiquidationEvent } from './events';

const OKX_PUBLIC = 'https://www.okx.com/api/v5/public';
const CONTRACT_VALUE_TTL_MS = 6 * 60 * 60_000;

/** USDT-margined perpetual families queried by default. */
export const OKX_LIQUIDATION_FAMILIES = [
  'BTC-USDT',
  'ETH-USDT',
  'SOL-USDT',
  'XRP-USDT',
  'DOGE-USDT',
];

interface OkxEnvelope<T> {
  code: string;
  msg: string;
  data: T[];
}

interface OkxInstrument {
  instFamily: string;
  ctVal: string;
  ctType: string;
}

interface OkxLiquidationGroup {
  instId: string;
  instFamily: string;
  details: Array<{
    bkPx: string;
    side: string;
    sz: string;
    ts: string;
  }>;
}

const contractValues = new Map<string, { value: number; fetchedAt: number }>();

async function okxGet<T>(path: string): Promise<T[]> {
  const response = await resilientFetchResponse(`${OKX_PUBLIC}${path}`, {
    service: 'okx',
    timeoutMs: 8000,
    retries: 1,
    headers: { Accept: 'application/json' },
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(`OKX ${path} responded with HTTP ${response.status}`);
  const body = (await response.json()) as OkxEnvelope<T>;
  if (body.code !== '0') throw new Error(`OKX ${path} failed: ${body.code} ${body.msg}`);
  return body.data;
}

/** Base-asset units per contract for a linear swap family (0.01 BTC for BTC-USDT). */
async function getContractValue(family: string): Promise<number> {
  const cached = contractValues.get(family);
  if (cached && Date.now() - cached.fetchedAt < CONTRACT_VALUE_TTL_MS) return cached.value;

  const instruments = await okxGet<OkxInstrument>(
    `/instruments?instType=SWAP&instFamily=${encodeURIComponent(family)}`,
  );
  const instrument = instruments.find((item) => item.instFamily === family);
  const value = Number(instrument?.ctVal);
  if (!instrument || instrument.ctType !== 'linear' || !(value > 0)) {
    throw new Error(`OKX has no linear swap contract value for ${family}`);
  }
  contractValues.set(family, { value, fetchedAt: Date.now() });
  return value;
}

async function fetchFamily(family: string): Promise<LiquidationEvent[]> {
  const [contractValue, groups] = await Promise.all([
    getContractValue(family),
    okxGet<OkxLiquidationGroup>(
      `/liquidation-orders?instType=SWAP&instFamily=${encodeURIComponent(family)}&state=filled`,
    ),
  ]);

  const symbol = family.split('-')[0];
  const events: LiquidationEvent[] = [];

  for (const group of groups) {
    for (const detail of group.details ?? []) {
      const price = Number(detail.bkPx);
      const contracts = Number(detail.sz);
      const timestamp = Number(detail.ts);
      if (!(price > 0) || !(contracts > 0) || !Number.isFinite(timestamp)) continue;
      if (detail.side !== 'sell' && detail.side !== 'buy') continue;

      events.push({
        id: `okx-${group.instId}-${timestamp}-${detail.side}-${detail.sz}-${detail.bkPx}`,
        exchange: 'OKX',
        symbol,
        // The liquidation order sells out a long position and buys back a short one.
        // `posSide` is not used: it reads `net` for accounts in one-way mode.
        side: detail.side === 'sell' ? 'long' : 'short',
        amount: contracts * contractValue * price,
        price,
        timestamp,
      });
    }
  }

  return events;
}

/**
 * Latest filled liquidations for the given swap families, newest first.
 * A family that fails is logged and skipped, so one bad instrument does not empty the feed.
 */
export async function fetchOkxLiquidations(
  families: string[] = OKX_LIQUIDATION_FAMILIES,
): Promise<LiquidationEvent[]> {
  const results = await Promise.allSettled(families.map((family) => fetchFamily(family)));

  const events: LiquidationEvent[] = [];
  results.forEach((result, index) => {
    if (result.status === 'fulfilled') {
      events.push(...result.value);
    } else {
      console.error(`[liquidations] OKX ${families[index]} failed:`, result.reason);
    }
  });

  return events.sort((a, b) => b.timestamp - a.timestamp);
}
