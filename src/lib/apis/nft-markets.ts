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
 * NFT Market APIs Integration
 * 
 * Collection stats, floor prices, sales volume, and trending data.
 *
 * OpenSea and Reservoir are used when a key is configured. The market overview
 * and the trending list otherwise come from public tables that need no key:
 * DefiLlama, then NFTPriceFloor, then CoinGecko. Sales and transfers are read
 * from Ethereum (see nft-sales).
 *
 * @see https://docs.opensea.io/
 * @module lib/apis/nft-markets
 */

import { cache, withCache } from '@/lib/cache';
import { getOnchainActivity, getOnchainSales, type OnchainSale } from '@/lib/apis/nft-sales';
import { resilientFetchResponse } from '@/lib/resilient-fetch';

const OPENSEA_URL = 'https://api.opensea.io/api/v2';
const RESERVOIR_URL = 'https://api.reservoir.tools';
const OPENSEA_API_KEY = process.env.OPENSEA_API_KEY || '';
const RESERVOIR_API_KEY = process.env.RESERVOIR_API_KEY || '';
const USER_AGENT = 'FreeCryptoNews/1.0 (+https://cryptocurrency.cv)';
const CONTRACT_ADDRESS = /^0x[0-9a-f]{40}$/i;

// =============================================================================
// Types
// =============================================================================

export interface NFTCollection {
  slug: string;
  name: string;
  description: string;
  imageUrl: string;
  bannerImageUrl?: string;
  externalUrl?: string;
  twitterUsername?: string;
  discordUrl?: string;
  contractAddress: string;
  chain: string;
  createdDate: string;
  stats: CollectionStats;
  verified: boolean;
}

export interface CollectionStats {
  floorPrice: number;
  floorPriceChange24h: number;
  floorPriceChange7d: number;
  volume24h: number;
  volumeChange24h: number;
  volume7d: number;
  volumeTotal: number;
  sales24h: number;
  salesChange24h: number;
  averagePrice24h: number;
  numOwners: number;
  totalSupply: number;
  listedCount: number;
  marketCap: number;
}

export interface NFTSale {
  id: string;
  tokenId: string;
  collectionSlug: string;
  collectionName: string;
  price: number;
  currency: string;
  priceUsd: number;
  marketplace: string;
  seller: string;
  buyer: string;
  timestamp: string;
  txHash: string;
}

export interface TrendingCollection {
  rank: number;
  collection: NFTCollection;
  volume24h: number;
  volumeChange: number;
  salesCount: number;
  trendScore: number;
}

export interface NFTMarketOverview {
  totalVolume24h: number;
  /** null when the provider has no 7-day figures */
  totalVolume7d: number | null;
  totalSales24h: number;
  /** Median floor of the 50 most traded collections: one 1,500 ETH floor would swamp a mean */
  averageFloorPrice: number;
  topCollections: TrendingCollection[];
  recentSales: NFTSale[];
  volumeByChain: Record<string, number>;
  /** USD, over the last 100 sales read (`recentSales` lists the newest 20) */
  volumeByMarketplace: Record<string, number>;
  timestamp: string;
  /** Unit of every price and volume above */
  currency: 'ETH';
  /** null when the provider reports no USD figures */
  totalVolume24hUsd: number | null;
  /** How many collections had a sale in the last 24h; the totals cover all of them */
  collectionsTraded24h: number;
  /** null when every provider failed; the figures above are then unknown, not zero */
  source: NFTDataSource | null;
}

export interface CollectionActivity {
  sales: NFTSale[];
  bids: Array<{
    tokenId: string;
    price: number;
    currency: string;
    bidder: string;
    timestamp: string;
    expiration: string;
  }>;
  listings: Array<{
    tokenId: string;
    price: number;
    currency: string;
    seller: string;
    timestamp: string;
    expiration?: string;
    marketplace: string;
  }>;
  transfers: Array<{
    tokenId: string;
    from: string;
    to: string;
    timestamp: string;
    txHash: string;
  }>;
}

// =============================================================================
// API Functions
// =============================================================================

/**
 * Fetch from OpenSea API
 */
async function openseaFetch<T>(endpoint: string, params?: Record<string, string>): Promise<T | null> {
  if (!OPENSEA_API_KEY) {
    console.warn('OpenSea API key not configured');
    return null;
  }

  try {
    const url = new URL(`${OPENSEA_URL}${endpoint}`);
    if (params) {
      Object.entries(params).forEach(([key, value]) => {
        url.searchParams.append(key, value);
      });
    }

    const response = await resilientFetchResponse(url.toString(), {
      service: 'opensea', timeoutMs: 8000, retries: 1,
      headers: {
        'X-API-KEY': OPENSEA_API_KEY,
        'Accept': 'application/json',
      },
      next: { revalidate: 60 }, // Cache for 1 minute
    });

    if (!response.ok) {
      console.error(`OpenSea API error: ${response.status}`);
      return null;
    }

    return await response.json();
  } catch (error) {
    console.error('OpenSea API request failed:', error);
    return null;
  }
}

/**
 * Fetch from Reservoir API. Skipped without a key: the public host is gone.
 */
async function reservoirFetch<T>(endpoint: string, params?: Record<string, string>): Promise<T | null> {
  if (!RESERVOIR_API_KEY) return null;

  try {
    const url = new URL(`${RESERVOIR_URL}${endpoint}`);
    if (params) {
      Object.entries(params).forEach(([key, value]) => {
        url.searchParams.append(key, value);
      });
    }

    const headers: Record<string, string> = {
      'Accept': 'application/json',
      'x-api-key': RESERVOIR_API_KEY,
    };

    const response = await resilientFetchResponse(url.toString(), {
      service: 'reservoir', timeoutMs: 8000, retries: 1,
      headers,
      next: { revalidate: 60 },
    });

    if (!response.ok) {
      console.error(`Reservoir API error: ${response.status}`);
      return null;
    }

    return await response.json();
  } catch (error) {
    console.error('Reservoir API request failed:', error);
    return null;
  }
}

/**
 * Get collection details from OpenSea, or from the public tables without a key.
 * Accepts a slug or, where known, a contract address.
 */
export async function getCollection(slug: string): Promise<NFTCollection | null> {
  const data = await openseaFetch<{
    collection: {
      collection: string;
      name: string;
      description: string;
      image_url: string;
      banner_image_url: string;
      external_url: string;
      twitter_username: string;
      discord_url: string;
      contracts: Array<{ address: string; chain: string }>;
      created_date: string;
      safelist_status: string;
    };
  }>(`/collections/${slug}`);

  if (!data?.collection) {
    const row = findRow(await tryBoard(), slug);
    if (!row) return null;
    const profile = await getCollectionProfile(row.slug);
    return {
      ...rowCollection(row),
      ...profile,
      contractAddress: profile?.contractAddress || row.contractAddress,
    };
  }

  const stats = await getCollectionStats(slug);

  const c = data.collection;
  return {
    slug: c.collection,
    name: c.name,
    description: c.description,
    imageUrl: c.image_url,
    bannerImageUrl: c.banner_image_url,
    externalUrl: c.external_url,
    twitterUsername: c.twitter_username,
    discordUrl: c.discord_url,
    contractAddress: c.contracts?.[0]?.address || '',
    chain: c.contracts?.[0]?.chain || 'ethereum',
    createdDate: c.created_date,
    stats: stats || getEmptyStats(),
    verified: c.safelist_status === 'verified',
  };
}

/**
 * Get collection stats from Reservoir, else from the public tables
 */
export async function getCollectionStats(slugOrAddress: string): Promise<CollectionStats | null> {
  const fromReservoir = await getReservoirStats(slugOrAddress);
  if (fromReservoir) return fromReservoir;
  const row = findRow(await tryBoard(), slugOrAddress);
  return row ? rowStats(row) : null;
}

async function getReservoirStats(slugOrAddress: string): Promise<CollectionStats | null> {
  const data = await reservoirFetch<{
    collections: Array<{
      id: string;
      slug: string;
      name: string;
      floorAsk: { price: { amount: { native: number } } };
      volume: {
        '1day': number;
        '7day': number;
        allTime: number;
      };
      volumeChange: { '1day': number; '7day': number };
      floorSaleChange: { '1day': number; '7day': number };
      salesCount: { '1day': number };
      ownerCount: number;
      tokenCount: string;
      onSaleCount: string;
    }>;
  }>('/collections/v6', { slug: slugOrAddress });

  if (!data?.collections?.[0]) {
    // Try by contract address
    const byContract = await reservoirFetch<typeof data>('/collections/v6', { 
      contract: slugOrAddress 
    });
    if (!byContract?.collections?.[0]) return null;
    
    const c = byContract.collections[0];
    return mapReservoirStats(c);
  }

  const c = data.collections[0];
  return mapReservoirStats(c);
}

function mapReservoirStats(c: {
  floorAsk?: { price?: { amount?: { native?: number } } };
  volume?: { '1day'?: number; '7day'?: number; allTime?: number };
  volumeChange?: { '1day'?: number; '7day'?: number };
  floorSaleChange?: { '1day'?: number; '7day'?: number };
  salesCount?: { '1day'?: number };
  ownerCount?: number;
  tokenCount?: string;
  onSaleCount?: string;
}): CollectionStats {
  const floorPrice = c.floorAsk?.price?.amount?.native || 0;
  const volume24h = c.volume?.['1day'] || 0;
  const totalSupply = parseInt(c.tokenCount || '0');

  return {
    floorPrice,
    floorPriceChange24h: c.floorSaleChange?.['1day'] || 0,
    floorPriceChange7d: c.floorSaleChange?.['7day'] || 0,
    volume24h,
    volumeChange24h: c.volumeChange?.['1day'] || 0,
    volume7d: c.volume?.['7day'] || 0,
    volumeTotal: c.volume?.allTime || 0,
    sales24h: c.salesCount?.['1day'] || 0,
    salesChange24h: 0,
    averagePrice24h: volume24h / Math.max(c.salesCount?.['1day'] || 1, 1),
    numOwners: c.ownerCount || 0,
    totalSupply,
    listedCount: parseInt(c.onSaleCount || '0'),
    marketCap: floorPrice * totalSupply,
  };
}

function getEmptyStats(): CollectionStats {
  return {
    floorPrice: 0,
    floorPriceChange24h: 0,
    floorPriceChange7d: 0,
    volume24h: 0,
    volumeChange24h: 0,
    volume7d: 0,
    volumeTotal: 0,
    sales24h: 0,
    salesChange24h: 0,
    averagePrice24h: 0,
    numOwners: 0,
    totalSupply: 0,
    listedCount: 0,
    marketCap: 0,
  };
}

// =============================================================================
// Keyless collection board
// =============================================================================
//
// OpenSea needs a key and Reservoir has shut down, so the market overview and
// the trending list are built from public collection tables. Everything is
// expressed in ETH, the unit the rest of this module uses.

export type NFTDataSource = 'reservoir' | 'defillama' | 'nftpricefloor' | 'coingecko';

interface BoardRow {
  slug: string;
  /** The provider's marketplace slug, when it differs from `slug` */
  marketSlug?: string;
  name: string;
  imageUrl: string;
  contractAddress: string;
  chain: string;
  floorEth: number;
  floorChange24h: number;
  floorChange7d: number;
  volume24hEth: number;
  volume24hUsd: number | null;
  volumeChange24h: number;
  /** null when the provider has no 7-day figure */
  volume7dEth: number | null;
  volumeChange7d: number;
  sales24h: number;
  sales7d: number;
  owners: number;
  supply: number;
  listed: number;
}

interface CollectionBoard {
  source: Exclude<NFTDataSource, 'reservoir'>;
  rows: BoardRow[];
  /** ETH price implied by the rows, or null */
  ethUsd: number | null;
}

const BOARD_TTL_SECONDS = 300;
/** A provider that fails is left alone this long, so its timeout is not paid on every refresh. */
const PROVIDER_COOLDOWN_MS = 10 * 60_000;
const providerSkipUntil = new Map<string, number>();

/** Finite number from a JSON number or numeric string, else 0. */
function num(value: unknown): number {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) ? n : 0;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

async function boardFetch<T>(
  service: string,
  url: string,
  headers: Record<string, string> = {},
  timeoutMs = 4000,
): Promise<T> {
  const response = await resilientFetchResponse(url, {
    service,
    timeoutMs,
    retries: 0,
    headers: { Accept: 'application/json', 'User-Agent': USER_AGENT, ...headers },
    next: { revalidate: BOARD_TTL_SECONDS },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return (await response.json()) as T;
}

interface LlamaCollection {
  collectionId?: string;
  name?: string;
  image?: string;
  floor?: number;
  floorPrice?: number;
  floorPricePctChange1Day?: number;
  floorPricePctChange7Day?: number;
  volume1d?: number;
  volume7d?: number;
  salesCount1d?: number;
  salesCount7d?: number;
  totalSupply?: number;
  onSaleCount?: number;
}

/** DefiLlama: volumes and floors are in ETH. */
async function fetchLlamaRows(): Promise<BoardRow[]> {
  const body = await boardFetch<LlamaCollection[] | { data?: LlamaCollection[] }>(
    'defillama-nft',
    'https://nft.llama.fi/collections',
  );
  const list = Array.isArray(body) ? body : (body?.data ?? []);
  return list
    .filter((c) => c?.name)
    .map((c) => ({
      slug: c.collectionId ?? '',
      name: c.name ?? '',
      imageUrl: c.image ?? '',
      contractAddress: CONTRACT_ADDRESS.test(c.collectionId ?? '') ? (c.collectionId ?? '') : '',
      chain: 'ethereum',
      floorEth: num(c.floor ?? c.floorPrice),
      floorChange24h: num(c.floorPricePctChange1Day),
      floorChange7d: num(c.floorPricePctChange7Day),
      volume24hEth: num(c.volume1d),
      volume24hUsd: null,
      volumeChange24h: 0,
      volume7dEth: num(c.volume7d),
      volumeChange7d: 0,
      sales24h: num(c.salesCount1d),
      sales7d: num(c.salesCount7d),
      owners: 0,
      supply: num(c.totalSupply),
      listed: num(c.onSaleCount),
    }));
}

interface PeriodStats {
  val24h?: number;
  diff24h?: number;
  val7d?: number;
  diff7d?: number;
}

interface PriceFloorProject {
  name?: string;
  slug?: string;
  blockchain?: string;
  nativeCurrency?: string;
  providerCollectionId?: string;
  stats?: {
    totalSupply?: number;
    listedCount?: number;
    totalOwners?: number;
    floorInfo?: { currentFloorNative?: number; currentFloorUsd?: number };
    floorTemporalityUsd?: { diff24h?: number; diff7d?: number };
    salesTemporalityUsd?: { volume?: PeriodStats; count?: PeriodStats };
  };
}

/**
 * NFTPriceFloor: about 1,800 collections on every major chain. Native amounts
 * come in ETH, MATIC, SOL, BTC and others (and are sometimes missing), so
 * everything is converted from USD with the ETH price the same payload implies.
 */
async function fetchPriceFloorRows(): Promise<BoardRow[]> {
  const list = await boardFetch<PriceFloorProject[]>(
    'nftpricefloor',
    'https://api-bff.nftpricefloor.com/projects',
  );
  if (!Array.isArray(list)) return [];

  const ethUsd = median(
    list
      .filter((p) => p?.nativeCurrency === 'eth')
      .map((p) => {
        const native = num(p.stats?.floorInfo?.currentFloorNative);
        // Dust floors are rounded too coarsely to imply a price.
        return native >= 0.05 ? num(p.stats?.floorInfo?.currentFloorUsd) / native : 0;
      })
      .filter((price) => price > 0),
  );
  if (ethUsd <= 0) return [];

  return list
    .filter((p) => p?.name && p.stats)
    .map((p) => {
      const { stats } = p;
      const volume = stats?.salesTemporalityUsd?.volume;
      const count = stats?.salesTemporalityUsd?.count;
      const id = p.providerCollectionId ?? '';
      return {
        slug: p.slug ?? '',
        marketSlug: id,
        name: p.name ?? '',
        imageUrl: '',
        contractAddress: CONTRACT_ADDRESS.test(id) ? id : '',
        chain: p.blockchain ?? 'ethereum',
        floorEth: num(stats?.floorInfo?.currentFloorUsd) / ethUsd,
        floorChange24h: num(stats?.floorTemporalityUsd?.diff24h),
        floorChange7d: num(stats?.floorTemporalityUsd?.diff7d),
        volume24hEth: num(volume?.val24h) / ethUsd,
        volume24hUsd: num(volume?.val24h),
        volumeChange24h: num(volume?.diff24h),
        volume7dEth: num(volume?.val7d) / ethUsd,
        volumeChange7d: num(volume?.diff7d),
        sales24h: num(count?.val24h),
        sales7d: num(count?.val7d),
        owners: num(stats?.totalOwners),
        supply: num(stats?.totalSupply),
        listed: num(stats?.listedCount),
      };
    });
}

/** CoinGecko's keyless tier has no volume ranking, so ask for the largest collections one by one. */
const COINGECKO_COLLECTIONS = [
  'cryptopunks',
  'bored-ape-yacht-club',
  'mutant-ape-yacht-club',
  'pudgy-penguins',
  'lilpudgys',
  'azuki',
  'milady-maker',
  'moonbirds',
];

interface CoinGeckoCollection {
  id?: string;
  name?: string;
  contract_address?: string;
  asset_platform_id?: string;
  image?: { small?: string };
  floor_price?: { native_currency?: number };
  floor_price_24h_percentage_change?: { native_currency?: number };
  floor_price_7d_percentage_change?: { native_currency?: number };
  volume_24h?: { native_currency?: number; usd?: number };
  volume_24h_percentage_change?: { native_currency?: number };
  one_day_sales?: number;
  number_of_unique_addresses?: number;
  total_supply?: number;
}

async function fetchCoinGeckoRows(): Promise<BoardRow[]> {
  const headers: Record<string, string> = process.env.COINGECKO_API_KEY
    ? { 'x-cg-demo-api-key': process.env.COINGECKO_API_KEY }
    : {};
  const results = await Promise.allSettled(
    COINGECKO_COLLECTIONS.map((id) =>
      boardFetch<CoinGeckoCollection>('coingecko-nft', `https://api.coingecko.com/api/v3/nfts/${id}`, headers),
    ),
  );
  return results
    .flatMap((r) => (r.status === 'fulfilled' && r.value?.name ? [r.value] : []))
    .map((c) => ({
      slug: c.id ?? '',
      name: c.name ?? '',
      imageUrl: c.image?.small ?? '',
      contractAddress: c.contract_address ?? '',
      chain: c.asset_platform_id ?? 'ethereum',
      floorEth: num(c.floor_price?.native_currency),
      floorChange24h: num(c.floor_price_24h_percentage_change?.native_currency),
      floorChange7d: num(c.floor_price_7d_percentage_change?.native_currency),
      volume24hEth: num(c.volume_24h?.native_currency),
      volume24hUsd: num(c.volume_24h?.usd),
      volumeChange24h: num(c.volume_24h_percentage_change?.native_currency),
      volume7dEth: null,
      volumeChange7d: 0,
      sales24h: num(c.one_day_sales),
      sales7d: 0,
      owners: num(c.number_of_unique_addresses),
      supply: num(c.total_supply),
      listed: 0,
    }));
}

const BOARD_PROVIDERS: Array<{ source: CollectionBoard['source']; load: () => Promise<BoardRow[]> }> = [
  { source: 'defillama', load: fetchLlamaRows },
  { source: 'nftpricefloor', load: fetchPriceFloorRows },
  { source: 'coingecko', load: fetchCoinGeckoRows },
];

/**
 * First provider that reports any 24h volume. Cached for five minutes; if all
 * of them fail, the last good board is served for up to an hour, then it throws.
 */
async function getCollectionBoard(): Promise<CollectionBoard> {
  return withCache(cache, 'nft:collection-board', BOARD_TTL_SECONDS, async () => {
    const failures: string[] = [];
    for (const { source, load } of BOARD_PROVIDERS) {
      if (Date.now() < (providerSkipUntil.get(source) ?? 0)) {
        failures.push(`${source}: cooling down`);
        continue;
      }
      try {
        const rows = await load();
        if (rows.some((row) => row.volume24hEth > 0)) {
          const prices = rows.flatMap((row) =>
            row.volume24hUsd && row.volume24hEth > 0 ? [row.volume24hUsd / row.volume24hEth] : [],
          );
          return { source, rows, ethUsd: median(prices) || null };
        }
        failures.push(`${source}: no volume data`);
      } catch (error) {
        failures.push(`${source}: ${error instanceof Error ? error.message : String(error)}`);
      }
      providerSkipUntil.set(source, Date.now() + PROVIDER_COOLDOWN_MS);
    }
    throw new Error(`No NFT market provider available (${failures.join('; ')})`);
  });
}

function rowStats(row: BoardRow): CollectionStats {
  return {
    ...getEmptyStats(),
    floorPrice: row.floorEth,
    floorPriceChange24h: row.floorChange24h,
    floorPriceChange7d: row.floorChange7d,
    volume24h: row.volume24hEth,
    volumeChange24h: row.volumeChange24h,
    volume7d: row.volume7dEth ?? 0,
    sales24h: row.sales24h,
    averagePrice24h: row.sales24h > 0 ? row.volume24hEth / row.sales24h : 0,
    numOwners: row.owners,
    totalSupply: row.supply,
    listedCount: row.listed,
    marketCap: row.floorEth * row.supply,
  };
}

function rowCollection(row: BoardRow): NFTCollection {
  return {
    slug: row.slug,
    name: row.name,
    description: '',
    imageUrl: row.imageUrl,
    contractAddress: row.contractAddress,
    chain: row.chain,
    createdDate: '',
    stats: rowStats(row),
    verified: false,
  };
}

/** Highest volume first; equal volumes are ordered by floor change. */
function rankBoard(rows: BoardRow[], period: '24h' | '7d'): TrendingCollection[] {
  const volumeOf = (row: BoardRow) => (period === '7d' ? (row.volume7dEth ?? 0) : row.volume24hEth);
  const floorChangeOf = (row: BoardRow) => (period === '7d' ? row.floorChange7d : row.floorChange24h);

  return rows
    .filter((row) => volumeOf(row) > 0)
    .sort((a, b) => volumeOf(b) - volumeOf(a) || floorChangeOf(b) - floorChangeOf(a))
    .map((row, index) => {
      const volumeChange = period === '7d' ? row.volumeChange7d : row.volumeChange24h;
      return {
        rank: index + 1,
        collection: rowCollection(row),
        volume24h: volumeOf(row),
        volumeChange,
        salesCount: period === '7d' ? row.sales7d : row.sales24h,
        // Log scale and a capped change keep one-sale collections with a
        // four-digit percentage from outranking the active ones.
        trendScore:
          Math.log10(1 + volumeOf(row)) * 25 + Math.max(-50, Math.min(50, volumeChange)) * 0.5,
      };
    });
}

/** Lower case, letters and digits only: "BoredApeYachtClub" and "Bored Ape Yacht Club" match. */
function normalizeName(name: string): string {
  return name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

/** The board, or null when every provider is down. */
async function tryBoard(): Promise<CollectionBoard | null> {
  try {
    return await getCollectionBoard();
  } catch (error) {
    console.error('NFT collection board unavailable:', error);
    return null;
  }
}

function findRow(board: CollectionBoard | null, slugOrAddress: string): BoardRow | undefined {
  const key = slugOrAddress.toLowerCase();
  const matches = (value?: string) => value?.toLowerCase() === key;
  return (
    board?.rows.find((row) => matches(row.slug)) ??
    board?.rows.find((row) => matches(row.marketSlug) || matches(row.contractAddress))
  );
}

interface CollectionProfile {
  contractAddress: string;
  externalUrl?: string;
  twitterUsername?: string;
  createdDate: string;
}

/**
 * Contract, links and release date from NFTPriceFloor. Its description is left
 * out on purpose: it is third-party HTML, and at least one carries a script.
 */
async function getCollectionProfile(slug: string): Promise<CollectionProfile | null> {
  if (!/^[a-z0-9][a-z0-9-]{0,99}$/i.test(slug)) return null;
  try {
    return await withCache(cache, `nft:profile:${slug}`, 3600, async () => {
      const { details } = await boardFetch<{
        details?: { contract?: string; releaseDate?: string; socialMedia?: Array<{ name?: string; url?: string }> };
      }>('nftpricefloor', `https://api-bff.nftpricefloor.com/projects/${slug}`, {}, 8000);
      const link = (name: string) => {
        const url = details?.socialMedia?.find((entry) => entry?.name === name)?.url ?? '';
        return /^https:\/\/[^\s"'<>]+$/.test(url) ? url : undefined;
      };
      const contract = details?.contract ?? '';
      const released = details?.releaseDate ?? '';
      return {
        contractAddress: CONTRACT_ADDRESS.test(contract) ? contract : '',
        externalUrl: link('website'),
        twitterUsername: link('twitter')?.match(/^https:\/\/(?:www\.)?(?:twitter|x)\.com\/(\w{1,15})\/?$/)?.[1],
        createdDate: /^\d{4}-\d{2}-\d{2}/.test(released) ? released : '',
      };
    });
  } catch {
    return null;
  }
}

/** Trending collections from Reservoir; empty without a key or when it fails. */
async function getReservoirTrending(
  period: '1h' | '6h' | '24h' | '7d',
  limit: number
): Promise<TrendingCollection[]> {
  const data = await reservoirFetch<{
    collections: Array<{
      id: string;
      slug: string;
      name: string;
      image: string;
      primaryContract: string;
      floorAsk: { price: { amount: { native: number } } };
      volume: { [key: string]: number };
      volumeChange: { [key: string]: number };
      salesCount: { [key: string]: number };
      ownerCount: number;
      tokenCount: string;
      onSaleCount: string;
    }>;
  }>('/collections/trending/v1', {
    period,
    limit: String(limit),
  });

  if (!data?.collections) return [];

  return data.collections.map((c, index) => ({
    rank: index + 1,
    collection: {
      slug: c.slug,
      name: c.name,
      description: '',
      imageUrl: c.image,
      contractAddress: c.primaryContract,
      chain: 'ethereum',
      createdDate: '',
      stats: {
        floorPrice: c.floorAsk?.price?.amount?.native || 0,
        floorPriceChange24h: 0,
        floorPriceChange7d: 0,
        volume24h: c.volume?.['1day'] || 0,
        volumeChange24h: c.volumeChange?.['1day'] || 0,
        volume7d: c.volume?.['7day'] || 0,
        volumeTotal: 0,
        sales24h: c.salesCount?.['1day'] || 0,
        salesChange24h: 0,
        averagePrice24h: 0,
        numOwners: c.ownerCount || 0,
        totalSupply: parseInt(c.tokenCount || '0'),
        listedCount: parseInt(c.onSaleCount || '0'),
        marketCap: 0,
      },
      verified: true,
    },
    volume24h: c.volume?.[period === '24h' ? '1day' : period] || 0,
    volumeChange: c.volumeChange?.[period === '24h' ? '1day' : period] || 0,
    salesCount: c.salesCount?.[period === '24h' ? '1day' : period] || 0,
    trendScore: (c.volumeChange?.['1day'] || 0) * 0.5 + (c.salesCount?.['1day'] || 0) * 0.3,
  }));
}

/**
 * Get trending collections, highest volume first. The keyless providers only
 * have daily and weekly figures, so `1h` and `6h` return the daily ranking.
 */
export async function getTrendingCollections(
  period: '1h' | '6h' | '24h' | '7d' = '24h',
  limit: number = 25
): Promise<TrendingCollection[]> {
  const fromReservoir = await getReservoirTrending(period, limit);
  if (fromReservoir.length > 0) return fromReservoir;

  try {
    const board = await getCollectionBoard();
    return rankBoard(board.rows, period === '7d' ? '7d' : '24h').slice(0, limit);
  } catch (error) {
    console.error('NFT trending collections unavailable:', error);
    return [];
  }
}

/** Give on-chain sales a USD price and, when the name matches the table, a slug. */
function toSales(sales: OnchainSale[], board: CollectionBoard | null): NFTSale[] {
  const byName = new Map((board?.rows ?? []).filter((r) => r.chain === 'ethereum').map((r) => [normalizeName(r.name), r]));
  return sales.map(({ contract, tokenId, collectionName, price, currency, ...rest }) => {
    const row = collectionName ? byName.get(normalizeName(collectionName)) : undefined;
    const isEth = currency === 'ETH' || currency === 'WETH';
    return {
      id: `${rest.txHash}:${contract}:${tokenId}`,
      tokenId,
      collectionSlug: row?.slug ?? contract,
      collectionName: row?.name ?? collectionName,
      price,
      currency,
      priceUsd: isEth ? price * (board?.ethUsd ?? 0) : price,
      ...rest,
    };
  });
}

/**
 * Get recent sales across all collections. Without a Reservoir key these are
 * Ethereum sales settled on Seaport (OpenSea and others), read from the chain.
 */
export async function getRecentSales(limit: number = 50): Promise<NFTSale[]> {
  const fromReservoir = await getReservoirSales(limit);
  if (fromReservoir.length > 0) return fromReservoir;

  try {
    const [sales, board] = await Promise.all([getOnchainSales(limit), tryBoard()]);
    return toSales(sales, board);
  } catch (error) {
    console.error('On-chain NFT sales unavailable:', error);
    return [];
  }
}

async function getReservoirSales(limit: number): Promise<NFTSale[]> {
  const data = await reservoirFetch<{
    sales: Array<{
      id: string;
      token: {
        tokenId: string;
        collection: { id: string; name: string };
      };
      price: { amount: { native: number; usd: number }; currency: { symbol: string } };
      orderSource: string;
      from: string;
      to: string;
      timestamp: number;
      txHash: string;
    }>;
  }>('/sales/v4', {
    limit: String(limit),
    includeTokenMetadata: 'true',
  });

  if (!data?.sales) return [];

  return data.sales.map(sale => ({
    id: sale.id,
    tokenId: sale.token?.tokenId || '',
    collectionSlug: sale.token?.collection?.id || '',
    collectionName: sale.token?.collection?.name || '',
    price: sale.price?.amount?.native || 0,
    currency: sale.price?.currency?.symbol || 'ETH',
    priceUsd: sale.price?.amount?.usd || 0,
    marketplace: sale.orderSource || 'Unknown',
    seller: sale.from,
    buyer: sale.to,
    timestamp: new Date(sale.timestamp * 1000).toISOString(),
    txHash: sale.txHash,
  }));
}

/**
 * A day of sales and transfers from Ethereum. Bids and listings are signed
 * off-chain and only marketplaces hold them, so those two stay empty, as does
 * everything for a collection on another chain.
 */
async function getPublicActivity(slugOrAddress: string, limit: number): Promise<CollectionActivity> {
  const empty: CollectionActivity = { sales: [], bids: [], listings: [], transfers: [] };
  let contract = CONTRACT_ADDRESS.test(slugOrAddress) ? slugOrAddress : '';
  const board = await tryBoard();
  if (!contract) {
    const row = findRow(board, slugOrAddress);
    if (row?.chain !== 'ethereum') return empty;
    contract = row.contractAddress || (await getCollectionProfile(row.slug))?.contractAddress || '';
  }
  if (!contract) return empty;

  try {
    const { sales, transfers } = await getOnchainActivity(contract, limit);
    return { ...empty, sales: toSales(sales, board), transfers };
  } catch (error) {
    console.error('On-chain NFT activity unavailable:', error);
    return empty;
  }
}

/**
 * Get collection activity
 */
export async function getCollectionActivity(
  slugOrAddress: string,
  limit: number = 50
): Promise<CollectionActivity> {
  const [salesData, ordersData] = await Promise.all([
    reservoirFetch<{
      activities: Array<{
        type: string;
        token: { tokenId: string };
        price: { amount: { native: number }; currency: { symbol: string } };
        from: string;
        to: string;
        timestamp: number;
        txHash: string;
        order?: { source: string };
      }>;
    }>('/collections/activity/v6', {
      collection: slugOrAddress,
      limit: String(limit),
    }),
    reservoirFetch<{
      orders: Array<{
        id: string;
        kind: string;
        side: 'buy' | 'sell';
        tokenSetId: string;
        price: { amount: { native: number }; currency: { symbol: string } };
        maker: string;
        createdAt: string;
        expiration: number;
        source: { name: string };
      }>;
    }>('/orders/asks/v5', {
      collection: slugOrAddress,
      limit: String(Math.floor(limit / 2)),
    }),
  ]);

  if (!salesData && !ordersData) return getPublicActivity(slugOrAddress, limit);

  const activities = salesData?.activities || [];
  const orders = ordersData?.orders || [];

  return {
    sales: activities
      .filter(a => a.type === 'sale')
      .map(a => ({
        id: a.txHash,
        tokenId: a.token?.tokenId || '',
        collectionSlug: slugOrAddress,
        collectionName: '',
        price: a.price?.amount?.native || 0,
        currency: a.price?.currency?.symbol || 'ETH',
        priceUsd: 0,
        marketplace: a.order?.source || 'Unknown',
        seller: a.from,
        buyer: a.to,
        timestamp: new Date(a.timestamp * 1000).toISOString(),
        txHash: a.txHash,
      })),
    bids: orders
      .filter(o => o.side === 'buy')
      .map(o => ({
        tokenId: o.tokenSetId,
        price: o.price?.amount?.native || 0,
        currency: o.price?.currency?.symbol || 'ETH',
        bidder: o.maker,
        timestamp: o.createdAt,
        expiration: new Date(o.expiration * 1000).toISOString(),
      })),
    listings: orders
      .filter(o => o.side === 'sell')
      .map(o => ({
        tokenId: o.tokenSetId,
        price: o.price?.amount?.native || 0,
        currency: o.price?.currency?.symbol || 'ETH',
        seller: o.maker,
        timestamp: o.createdAt,
        expiration: o.expiration ? new Date(o.expiration * 1000).toISOString() : undefined,
        marketplace: o.source?.name || 'Unknown',
      })),
    transfers: activities
      .filter(a => a.type === 'transfer')
      .map(a => ({
        tokenId: a.token?.tokenId || '',
        from: a.from,
        to: a.to,
        timestamp: new Date(a.timestamp * 1000).toISOString(),
        txHash: a.txHash,
      })),
  };
}

/**
 * Get NFT market overview. `includeSales` adds the recent on-chain sales; leave
 * it out in statically rendered pages, because those reads are never cached by
 * Next and would make the page dynamic.
 */
export async function getNFTMarketOverview({ includeSales = false } = {}): Promise<NFTMarketOverview> {
  const [reservoir, recentSales] = await Promise.all([
    getReservoirTrending('24h', 50),
    includeSales ? getRecentSales(100) : [],
  ]);

  // Volume by marketplace
  const volumeByMarketplace: Record<string, number> = {};
  recentSales.forEach(sale => {
    volumeByMarketplace[sale.marketplace] = (volumeByMarketplace[sale.marketplace] || 0) + sale.priceUsd;
  });

  let source: NFTDataSource | null = reservoir.length > 0 ? 'reservoir' : null;
  let traded = reservoir;
  let totalVolume24hUsd: number | null = null;
  let totalVolume7d: number | null =
    reservoir.length > 0 ? reservoir.reduce((sum, t) => sum + t.collection.stats.volume7d, 0) : null;

  if (!source) {
    try {
      const board = await getCollectionBoard();
      source = board.source;
      traded = rankBoard(board.rows, '24h');
      totalVolume24hUsd = board.rows.some(row => row.volume24hUsd !== null)
        ? board.rows.reduce((sum, row) => sum + (row.volume24hUsd ?? 0), 0)
        : null;
      totalVolume7d = board.rows.some(row => row.volume7dEth !== null)
        ? board.rows.reduce((sum, row) => sum + (row.volume7dEth ?? 0), 0)
        : null;
    } catch (error) {
      console.error('NFT market overview unavailable:', error);
    }
  }

  const volumeByChain: Record<string, number> = {};
  for (const { collection, volume24h } of traded) {
    volumeByChain[collection.chain] = (volumeByChain[collection.chain] || 0) + volume24h;
  }

  const floors = traded.slice(0, 50).map(t => t.collection.stats.floorPrice).filter(floor => floor > 0);

  return {
    totalVolume24h: traded.reduce((sum, t) => sum + t.volume24h, 0),
    totalVolume7d,
    totalSales24h: traded.reduce((sum, t) => sum + t.salesCount, 0),
    averageFloorPrice: median(floors),
    topCollections: traded.slice(0, 20),
    recentSales: recentSales.slice(0, 20),
    volumeByChain,
    volumeByMarketplace,
    timestamp: new Date().toISOString(),
    currency: 'ETH',
    totalVolume24hUsd,
    collectionsTraded24h: traded.length,
    source,
  };
}

/**
 * Search collections by name or slug: exact name first, then by weekly volume
 */
export async function searchCollections(query: string, limit: number = 20): Promise<NFTCollection[]> {
  const data = await reservoirFetch<{
    collections: Array<{
      id: string;
      slug: string;
      name: string;
      image: string;
      primaryContract: string;
      floorAsk?: { price?: { amount?: { native?: number } } };
      volume?: { '1day'?: number; '7day'?: number; allTime?: number };
      ownerCount?: number;
      tokenCount?: string;
      onSaleCount?: string;
    }>;
  }>('/search/collections/v2', {
    name: query,
    limit: String(limit),
  });

  if (!data?.collections) {
    const wanted = normalizeName(query);
    if (!wanted) return [];
    const rows = (await tryBoard())?.rows ?? [];
    return rows
      .filter((row) => normalizeName(row.name).includes(wanted) || normalizeName(row.slug).includes(wanted))
      .sort(
        (a, b) =>
          Number(normalizeName(b.name) === wanted) - Number(normalizeName(a.name) === wanted) ||
          (b.volume7dEth ?? b.volume24hEth) - (a.volume7dEth ?? a.volume24hEth) ||
          b.floorEth * b.supply - a.floorEth * a.supply,
      )
      .slice(0, limit)
      .map(rowCollection);
  }

  return data.collections.map(c => ({
    slug: c.slug,
    name: c.name,
    description: '',
    imageUrl: c.image,
    contractAddress: c.primaryContract,
    chain: 'ethereum',
    createdDate: '',
    stats: {
      floorPrice: c.floorAsk?.price?.amount?.native || 0,
      floorPriceChange24h: 0,
      floorPriceChange7d: 0,
      volume24h: c.volume?.['1day'] || 0,
      volumeChange24h: 0,
      volume7d: c.volume?.['7day'] || 0,
      volumeTotal: c.volume?.allTime || 0,
      sales24h: 0,
      salesChange24h: 0,
      averagePrice24h: 0,
      numOwners: c.ownerCount || 0,
      totalSupply: parseInt(c.tokenCount || '0'),
      listedCount: parseInt(c.onSaleCount || '0'),
      marketCap: 0,
    },
    verified: true,
  }));
}
