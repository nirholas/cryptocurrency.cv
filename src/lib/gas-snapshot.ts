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
 * Ethereum gas snapshot shared by `/api/gas` and the `/gas` page.
 *
 * The page used to fetch `/api/gas` over the public internet, which put every
 * server render behind the anonymous rate limit of the server's own egress IP
 * (and, past that, the repeat-429 block). Both now call this directly.
 *
 * Sources, in order: pipeline cache → eth_feeHistory raced across public RPCs →
 * provider framework (Etherscan → eth_feeHistory → Owlracle). A cached answer
 * older than MAX_SNAPSHOT_AGE_MS is skipped, whichever source it came from.
 * Every source answers in one shape: `low` / `medium` / `high` ({ gwei, usd })
 * plus the provider fields (`slow`, `standard`, `fast`, `instant`, `baseFee`).
 *
 * @module lib/gas-snapshot
 */

import { getPipelineGas } from '@/lib/data-pipeline';
import { registry } from '@/lib/providers/registry';
import type { GasPrice } from '@/lib/providers/adapters/gas';
import {
  estimateFromFeeHistory,
  type FeeHistoryResult,
} from '@/lib/providers/adapters/gas/fee-history.adapter';
import { resilientFetchResponse } from '@/lib/resilient-fetch';

/** Gas for a standard ETH transfer, used for the USD figures. */
const TRANSFER_GAS_UNITS = 21_000;
/** No cached snapshot older than this is served. */
const MAX_SNAPSHOT_AGE_MS = 120_000;
/** How long one live read is reused, so a burst of requests is one RPC round. */
const LIVE_CACHE_MS = 10_000;
const PRICE_CACHE_MS = 60_000;
/** Through a price outage, the last real price is still a fair USD estimate. */
const PRICE_STALE_MS = 10 * 60_000;
const RPC_TIMEOUT_MS = 5000;

const ETHEREUM_RPCS = [
  'https://ethereum-rpc.publicnode.com',
  'https://eth.llamarpc.com',
  'https://1rpc.io/eth',
  'https://eth.drpc.org',
];

export interface GasLevel {
  gwei: number;
  /** Cost of a 21,000-gas transfer; null only when every price source is down. */
  usd: number | null;
}

/** The fields every source provides; the gas page reads only these. */
export interface GasSnapshotCore {
  network: string;
  baseFee: number | null;
  low: GasLevel;
  medium: GasLevel;
  high: GasLevel;
  /**
   * Block number as an integer; null only when no node would report one.
   * Typed `any` because the gas page declares this field as `string | null` in
   * its own props type and only prints it.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  lastBlock: any;
  timestamp: string;
  source: string;
}

export type EthereumGasSnapshot = GasSnapshotCore &
  GasPrice & {
    _cache: 'pipeline' | 'provider' | 'direct';
    _provider?: string;
    _confidence?: number;
  };

let liveCache: { snapshot: EthereumGasSnapshot; at: number } | null = null;
let liveInFlight: Promise<EthereumGasSnapshot> | null = null;
let priceCache: { usd: number; at: number } | null = null;

/**
 * Current Ethereum gas, or null when every source is down. Never invents
 * numbers: a null is the caller's cue to show an outage, not a guess.
 */
export async function getEthereumGasSnapshot(): Promise<EthereumGasSnapshot | null> {
  const failures: string[] = [];
  for (const source of [fromPipeline, fromLiveRpcs, fromProviders]) {
    try {
      const snapshot = await source();
      if (snapshot) return snapshot;
    } catch (error) {
      failures.push(`${source.name}: ${(error as Error).message}`);
    }
  }
  console.error('[gas] every source failed:', failures.join('; '));
  return null;
}

// ─── Sources ────────────────────────────────────────────────────────────────

async function fromPipeline(): Promise<EthereumGasSnapshot | null> {
  // The pipeline stores the GasSnapshotCore shape (see fetchGas in data-pipeline).
  const cached = (await getPipelineGas()) as unknown as GasSnapshotCore | null;
  if (!cached || !isFresh(cached.timestamp)) return null;

  const tiers = [cached.low?.gwei, cached.medium?.gwei, cached.high?.gwei];
  if (!tiers.every((gwei) => Number.isFinite(gwei) && gwei > 0)) return null;
  const [slow, standard, fast] = tiers;

  const gas: GasPrice = {
    chain: 'ethereum',
    chainId: 1,
    slow,
    standard,
    fast,
    instant: fast * 1.2, // same headroom as the Etherscan adapter
    baseFee: cached.baseFee,
    unit: 'gwei',
    lastUpdated: cached.timestamp,
  };
  const block = parseBlock(cached.lastBlock) ?? fetchBlockNumber();
  return { ...(await toSnapshot(gas, cached.source, block)), _cache: 'pipeline' };
}

async function fromLiveRpcs(): Promise<EthereumGasSnapshot> {
  if (liveCache && Date.now() - liveCache.at < LIVE_CACHE_MS) return liveCache.snapshot;
  liveInFlight ??= readLiveRpcs().finally(() => {
    liveInFlight = null;
  });
  return liveInFlight;
}

async function readLiveRpcs(): Promise<EthereumGasSnapshot> {
  const pricePromise = getEthPriceUsd(); // runs alongside the RPC race
  const { gas, block, host } = await raceRpcs(async (url) => {
    const history = await rpcCall<FeeHistoryResult>(url, 'eth_feeHistory', [
      '0x14', // 20 blocks
      'latest',
      [10, 50, 90, 99], // the percentiles estimateFromFeeHistory expects
    ]);
    const estimate = estimateFromFeeHistory('ethereum', history);
    const block = parseBlock(estimate.blockNumber);
    if (block === null || !(estimate.slow > 0)) throw new Error('unusable eth_feeHistory');
    const gas: GasPrice = {
      chain: estimate.chain,
      chainId: estimate.chainId,
      slow: estimate.slow,
      standard: estimate.standard,
      fast: estimate.fast,
      instant: estimate.instant,
      baseFee: estimate.baseFee,
      unit: estimate.unit,
      lastUpdated: new Date().toISOString(),
    };
    return { gas, block, host: new URL(url).host };
  });

  const snapshot: EthereumGasSnapshot = {
    ...(await toSnapshot(gas, 'eth-feehistory', block, pricePromise)),
    _cache: 'direct',
    _provider: host,
  };
  liveCache = { snapshot, at: Date.now() };
  return snapshot;
}

async function fromProviders(): Promise<EthereumGasSnapshot> {
  const { data, lineage } = await registry.fetch<GasPrice>('gas-fees');
  // The chain answers with its last value, however old, when all providers fail.
  if (!isFresh(data.lastUpdated)) throw new Error(`stale since ${data.lastUpdated}`);
  return {
    ...(await toSnapshot(data, lineage.provider, fetchBlockNumber())),
    _cache: 'provider',
    _provider: lineage.provider,
    _confidence: lineage.confidence,
  };
}

async function toSnapshot(
  gas: GasPrice,
  source: string,
  lastBlock: number | Promise<number | null>,
  price: Promise<number | null> = getEthPriceUsd(),
) {
  const [ethPriceUsd, block] = await Promise.all([price, lastBlock]);
  const level = (gwei: number): GasLevel => ({
    gwei,
    usd:
      ethPriceUsd !== null
        ? Number((gwei * TRANSFER_GAS_UNITS * 1e-9 * ethPriceUsd).toFixed(4))
        : null,
  });
  return {
    ...gas,
    network: gas.chain,
    low: level(gas.slow),
    medium: level(gas.standard),
    high: level(gas.fast),
    lastBlock: block,
    timestamp: gas.lastUpdated,
    source,
  };
}

/** True for a timestamp within MAX_SNAPSHOT_AGE_MS of now (invalid dates fail). */
function isFresh(timestamp: string): boolean {
  return Math.abs(Date.now() - Date.parse(timestamp)) <= MAX_SNAPSHOT_AGE_MS;
}

/** A block number from an integer or a decimal/0x-hex string, else null. */
function parseBlock(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const block = Number(value);
  return Number.isSafeInteger(block) && block > 0 ? block : null;
}

// ─── Ethereum RPC ───────────────────────────────────────────────────────────

/** Ask every RPC at once and take the first good answer. */
function raceRpcs<T>(ask: (url: string) => Promise<T>): Promise<T> {
  const preferred = process.env.ETHEREUM_RPC_URL?.trim();
  const urls = new Set(preferred ? [preferred, ...ETHEREUM_RPCS] : ETHEREUM_RPCS);
  return Promise.any([...urls].map(ask));
}

async function fetchBlockNumber(): Promise<number | null> {
  try {
    return await raceRpcs(async (url) => {
      const block = parseBlock(await rpcCall<string>(url, 'eth_blockNumber', []));
      if (block === null) throw new Error('invalid block number');
      return block;
    });
  } catch {
    return null;
  }
}

async function rpcCall<T>(url: string, method: string, params: unknown[]): Promise<T> {
  const response = await resilientFetchResponse(url, {
    service: `rpc:${new URL(url).host}`,
    timeoutMs: RPC_TIMEOUT_MS,
    retries: 0, // the other RPCs in the race are the retry
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body = (await response.json()) as { result?: T; error?: { message?: string } };
  if (body.error || !body.result) throw new Error(body.error?.message ?? 'empty JSON-RPC result');
  return body.result;
}

// ─── ETH price ──────────────────────────────────────────────────────────────

interface PriceBody {
  price?: string; // Binance
  quotes?: { USD?: { price?: number } }; // CoinPaprika
  data?: { amount?: string }; // Coinbase
}

const PRICE_SOURCES: Array<{
  service: string;
  url: string;
  read: (body: PriceBody) => string | number | undefined;
}> = [
  {
    // Binance's public mirror: api.binance.com answers 451 to US servers.
    service: 'binance-vision',
    url: 'https://data-api.binance.vision/api/v3/ticker/price?symbol=ETHUSDT',
    read: (body) => body.price,
  },
  {
    service: 'coinpaprika',
    url: 'https://api.coinpaprika.com/v1/tickers/eth-ethereum',
    read: (body) => body.quotes?.USD?.price,
  },
  {
    service: 'coinbase-spot',
    url: 'https://api.coinbase.com/v2/prices/ETH-USD/spot',
    read: (body) => body.data?.amount,
  },
];

/** Live ETH/USD, or null when every source is down and no recent price is held. */
async function getEthPriceUsd(): Promise<number | null> {
  if (priceCache && Date.now() - priceCache.at < PRICE_CACHE_MS) return priceCache.usd;

  for (const { service, url, read } of PRICE_SOURCES) {
    try {
      const res = await resilientFetchResponse(url, { service, timeoutMs: 3000, retries: 0 });
      if (!res.ok) continue;
      const usd = Number(read((await res.json()) as PriceBody));
      if (Number.isFinite(usd) && usd > 0) {
        priceCache = { usd, at: Date.now() };
        return usd;
      }
    } catch {
      /* try the next source */
    }
  }
  return priceCache && Date.now() - priceCache.at < PRICE_STALE_MS ? priceCache.usd : null;
}
