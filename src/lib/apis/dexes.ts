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
 * DefiLlama DEX Volumes API
 *
 * Decentralised exchange trading volumes aggregated across all chains.
 * Free API with no authentication required.
 *
 * @see https://defillama.com/docs/api
 * @module lib/apis/dexes
 */

import { getLlamaDexOverview, type LlamaOverview } from '@/lib/apis/llama-bulk';

// =============================================================================
// Types
// =============================================================================

export interface DexProtocol {
  defiLlamaId: string;
  name: string;
  displayName: string;
  logo?: string;
  chains: string[];
  total24h: number;
  total48hto24h: number;
  total7d: number;
  total30d: number;
  totalAllTime: number;
  change_1d: number;
  change_7d: number;
  change_1m: number;
  methodology?: string;
  category?: string;
  module?: string;
}

export interface DexChainVolume {
  chain: string;
  total24h: number;
  total7d: number;
  total30d: number;
  change_1d: number;
  change_7d: number;
  protocols: number;
}

export interface DexVolumesSummary {
  totalVolume24h: number;
  totalVolume7d: number;
  totalChange24h: number;
  protocols: DexProtocol[];
  timestamp: string;
}

export interface TopDex {
  name: string;
  logo?: string;
  chains: string[];
  volume24h: number;
  volume7d: number;
  volume30d: number;
  change24h: number;
  change7d: number;
  dominance: number;
}

// =============================================================================
// API Functions
// =============================================================================

/**
 * DefiLlama DEX overview (all chains, or one chain) through the shared bulk
 * cache. The all-chains payload is over Next's 2 MB data-cache limit, so it
 * cannot rely on `next.revalidate`. Returns null on failure.
 */
async function dexOverview<P extends object>(chain?: string): Promise<LlamaOverview<P> | null> {
  try {
    return await getLlamaDexOverview<P>(chain);
  } catch (error) {
    console.error('DEX API request failed:', error);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Off-chain venues
// ---------------------------------------------------------------------------

/** Centralized venues that DefiLlama lists beside DEXes, whatever chains it gives them. */
const CENTRALIZED_NAMES = /\bkalshi\b/i;

/**
 * True when volume settles on a blockchain. DefiLlama's DEX overview also
 * carries centralized venues such as Kalshi, a CFTC-regulated exchange, under
 * the chain `Off Chain`. A venue with at least one real chain stays, so
 * Polymarket's Polygon market is kept and its off-chain US one is not.
 */
export function isOnChainDex(p: Pick<DexProtocol, 'name' | 'chains' | 'category'>): boolean {
  if (p.category?.toUpperCase() === 'CEX' || CENTRALIZED_NAMES.test(p.name)) return false;
  return (p.chains ?? []).some((chain) => !/^off[\s-]?chain$/i.test(chain.trim()));
}

/** Upstream total without the excluded venues' share; `null` totals fall back to the sum of the rows. */
function totalWithout(upstream: number | null | undefined, excluded: number, kept: number): number {
  const total = (upstream || 0) - excluded;
  return total > 0 ? total : kept;
}

// ---------------------------------------------------------------------------
// DEX Volume Data
// ---------------------------------------------------------------------------

/**
 * Get all on-chain DEX protocols with volume data. Totals leave out the
 * off-chain venues too, so `dominance` is a share of on-chain volume.
 */
export async function getDexVolumes(): Promise<DexVolumesSummary> {
  const data = await dexOverview<DexProtocol>();

  if (!data?.protocols) {
    return {
      totalVolume24h: 0,
      totalVolume7d: 0,
      totalChange24h: 0,
      protocols: [],
      timestamp: new Date().toISOString(),
    };
  }

  const onChain = data.protocols.filter(isOnChainDex);
  const offChain = data.protocols.filter((p) => !isOnChainDex(p));

  const protocols = onChain
    .map((p) => ({
      defiLlamaId: p.defiLlamaId || p.name,
      name: p.name,
      displayName: p.displayName || p.name,
      logo: p.logo,
      chains: p.chains || [],
      total24h: p.total24h || 0,
      total48hto24h: p.total48hto24h || 0,
      total7d: p.total7d || 0,
      total30d: p.total30d || 0,
      totalAllTime: p.totalAllTime || 0,
      change_1d: p.change_1d || 0,
      change_7d: p.change_7d || 0,
      change_1m: p.change_1m || 0,
      methodology: p.methodology,
      category: p.category,
      module: p.module,
    }))
    .sort((a, b) => b.total24h - a.total24h);

  const sum = (rows: ReadonlyArray<DexProtocol>, key: 'total24h' | 'total48hto24h' | 'total7d') =>
    rows.reduce((total, p) => total + (p[key] || 0), 0);
  const total = (key: 'total24h' | 'total48hto24h' | 'total7d') =>
    totalWithout(data[key], sum(offChain, key), sum(onChain, key));

  const totalVolume24h = total('total24h');
  const previous24h = total('total48hto24h');

  return {
    totalVolume24h,
    totalVolume7d: total('total7d'),
    totalChange24h: previous24h > 0 ? (totalVolume24h / previous24h - 1) * 100 : data.change_1d || 0,
    protocols,
    timestamp: new Date().toISOString(),
  };
}

/**
 * Get DEX volume for a specific chain.
 *
 * @param chain - Chain name (e.g. "ethereum", "bsc", "arbitrum")
 * @returns null for an unknown chain, and for DefiLlama's "Off Chain" bucket
 */
export async function getDexVolumeByChain(chain: string): Promise<DexChainVolume | null> {
  if (/^off[\s-]?chain$/i.test(chain.trim())) return null;
  const data = await dexOverview<{ name: string }>(chain);

  if (!data) return null;

  return {
    chain,
    total24h: data.total24h || 0,
    total7d: data.total7d || 0,
    total30d: data.total30d || 0,
    change_1d: data.change_1d || 0,
    change_7d: data.change_7d || 0,
    protocols: data.protocols?.length || 0,
  };
}

/**
 * Get top DEXes by 24h volume with dominance share.
 *
 * @param limit - Number of DEXes to return (default 20)
 */
export async function getTopDexes(limit: number = 20): Promise<TopDex[]> {
  const summary = await getDexVolumes();

  if (!summary.protocols.length) return [];

  const totalVol = summary.totalVolume24h || 1;

  return summary.protocols.slice(0, limit).map((p) => ({
    name: p.name,
    logo: p.logo,
    chains: p.chains,
    volume24h: p.total24h,
    volume7d: p.total7d,
    volume30d: p.total30d,
    change24h: p.change_1d,
    change7d: p.change_7d,
    dominance: (p.total24h / totalVol) * 100,
  }));
}
