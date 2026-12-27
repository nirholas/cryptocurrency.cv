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
 * Multi-source NFT market data from OpenSea and Reservoir Protocol, with a
 * keyless fallback chain (DefiLlama -> NFTPriceFloor -> CoinGecko) for market
 * totals and trending collections. All prices and volumes are in ETH.
 * 
 * @see https://docs.opensea.io/
 * @see https://docs.reservoir.tools/
 * @module lib/apis/nft-markets
 */

import { resilientFetchResponse } from '@/lib/resilient-fetch';

const OPENSEA_URL = 'https://api.opensea.io/api/v2';
const RESERVOIR_URL = 'https://api.reservoir.tools';
const OPENSEA_API_KEY = process.env.OPENSEA_API_KEY || '';
const RESERVOIR_API_KEY = process.env.RESERVOIR_API_KEY || '';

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
  totalVolume7d: number;
  totalSales24h: number;
  averageFloorPrice: number;
  topCollections: TrendingCollection[];
  recentSales: NFTSale[];
  volumeByChain: Record<string, number>;
  volumeByMarketplace: Record<string, number>;
  /** Provider the figures came from; 'unavailable' when every provider failed. */
  source: NFTMarketSource;
  timestamp: string;
}

export type NFTMarketSource =
  | 'reservoir'
  | 'defillama'
  | 'nftpricefloor'
  | 'coingecko'
  | 'unavailable';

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
 * Fetch from Reservoir API
 */
async function reservoirFetch<T>(endpoint: string, params?: Record<string, string>): Promise<T | null> {
  // Reservoir no longer answers keyless requests; don't wait on a dead host.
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
 * Get collection details from OpenSea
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

  if (!data?.collection) return null;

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
 * Get collection stats from Reservoir (more reliable)
 */
export async function getCollectionStats(slugOrAddress: string): Promise<CollectionStats | null> {
  // Try Reservoir first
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
// Keyless market fallbacks
// =============================================================================

interface MarketSnapshot {
  source: NFTMarketSource;
  /** Every collection with volume, sorted by 24h volume, in ETH. */
  collections: NFTCollection[];
}

const SNAPSHOT_TTL_MS = 5 * 60_000;
const SNAPSHOT_FAILURE_TTL_MS = 30_000;
const SNAPSHOT_MAX_STALE_MS = 6 * 60 * 60_000;

let snapshotCache: { value: MarketSnapshot; fetchedAt: number } | null = null;
let snapshotFailedAt = 0;
let snapshotInFlight: Promise<MarketSnapshot | null> | null = null;

function num(value: unknown): number {
  const n = typeof value === 'string' ? parseFloat(value.replace(/,/g, '')) : value;
  return typeof n === 'number' && Number.isFinite(n) ? n : 0;
}

async function fetchPublicJson<T>(service: string, url: string): Promise<T | null> {
  try {
    const response = await resilientFetchResponse(url, {
      service, timeoutMs: 6000, retries: 0,
      headers: { 'Accept': 'application/json' },
      next: { revalidate: 300 },
    });
    if (!response.ok) {
      console.warn(`NFT market source ${service} returned ${response.status}`);
      return null;
    }
    return await response.json();
  } catch (error) {
    console.warn(`NFT market source ${service} failed:`, error);
    return null;
  }
}

function buildCollection(
  base: Pick<NFTCollection, 'slug' | 'name'> &
    Partial<Pick<NFTCollection, 'imageUrl' | 'contractAddress' | 'chain'>>,
  stats: Partial<CollectionStats>,
): NFTCollection {
  const merged = { ...getEmptyStats(), ...stats };
  return {
    slug: base.slug,
    name: base.name,
    description: '',
    imageUrl: base.imageUrl || '',
    contractAddress: base.contractAddress || '',
    chain: base.chain || 'ethereum',
    createdDate: '',
    stats: {
      ...merged,
      averagePrice24h: merged.sales24h > 0 ? merged.volume24h / merged.sales24h : 0,
      marketCap: merged.floorPrice * merged.totalSupply,
    },
    verified: false,
  };
}

/** DefiLlama NFT collections. Figures are already in ETH. */
async function fetchDefiLlamaCollections(): Promise<NFTCollection[]> {
  const data = await fetchPublicJson<Array<{
    collectionId?: string;
    name?: string;
    image?: string;
    chain?: string;
    floor?: number;
    floorPrice?: number;
    floorPricePctChange1Day?: number;
    floorPricePctChange7Day?: number;
    volume1d?: number;
    volume7d?: number;
    totalSupply?: number;
    onSaleCount?: number;
  }>>('defillama-nft', 'https://nft.llama.fi/collections');
  if (!Array.isArray(data)) return [];

  return data
    .filter(c => c.collectionId && c.name)
    .map(c => buildCollection(
      {
        slug: c.collectionId!,
        name: c.name!,
        imageUrl: c.image,
        contractAddress: c.collectionId,
        chain: c.chain?.toLowerCase(),
      },
      {
        floorPrice: num(c.floor ?? c.floorPrice),
        floorPriceChange24h: num(c.floorPricePctChange1Day),
        floorPriceChange7d: num(c.floorPricePctChange7Day),
        volume24h: num(c.volume1d),
        volume7d: num(c.volume7d),
        totalSupply: num(c.totalSupply),
        listedCount: num(c.onSaleCount),
      },
    ));
}

interface PriceFloorMetric {
  val24h?: number | null;
  diff24h?: number | null;
  val7d?: number | null;
}

interface PriceFloorProject {
  name?: string;
  slug?: string;
  blockchain?: string;
  providerCollectionId?: string;
  stats?: {
    totalSupply?: number | null;
    totalOwners?: number | null;
    listedCount?: number | null;
    floorInfo?: {
      currentFloorNative?: number | null;
      currentFloorUsd?: number | null;
      nativeCurrency?: string | null;
    } | null;
    floorTemporalityNative?: { diff24h?: number | null; diff7d?: number | null } | null;
    salesTemporalityUsd?: { volume?: PriceFloorMetric; count?: PriceFloorMetric } | null;
  } | null;
}

/**
 * NFTPriceFloor. Collections settle in several currencies (ETH, POL, APE...),
 * so everything is converted from USD to ETH, using the ETH price implied by
 * the ETH-denominated floors in the same payload.
 */
async function fetchPriceFloorCollections(): Promise<NFTCollection[]> {
  const data = await fetchPublicJson<PriceFloorProject[]>(
    'nftpricefloor',
    'https://api-bff.nftpricefloor.com/projects',
  );
  if (!Array.isArray(data)) return [];

  const ethPrices = data
    .map(p => p.stats?.floorInfo)
    .filter(f => f?.nativeCurrency === 'eth' && num(f.currentFloorNative) > 0 && num(f.currentFloorUsd) > 0)
    .map(f => num(f!.currentFloorUsd) / num(f!.currentFloorNative))
    .sort((a, b) => a - b);
  const ethUsd = ethPrices[Math.floor(ethPrices.length / 2)];
  if (!ethUsd) return [];

  return data
    .filter(p => p.slug && p.name && p.stats)
    .map(p => {
      const stats = p.stats!;
      const volume = stats.salesTemporalityUsd?.volume;
      const count = stats.salesTemporalityUsd?.count;
      const contract = p.providerCollectionId || '';
      return buildCollection(
        {
          slug: p.slug!,
          name: p.name!,
          contractAddress: contract.startsWith('0x') ? contract : '',
          chain: p.blockchain?.toLowerCase(),
        },
        {
          floorPrice: num(stats.floorInfo?.currentFloorUsd) / ethUsd,
          floorPriceChange24h: num(stats.floorTemporalityNative?.diff24h),
          floorPriceChange7d: num(stats.floorTemporalityNative?.diff7d),
          volume24h: num(volume?.val24h) / ethUsd,
          volumeChange24h: num(volume?.diff24h),
          volume7d: num(volume?.val7d) / ethUsd,
          sales24h: num(count?.val24h),
          salesChange24h: num(count?.diff24h),
          numOwners: num(stats.totalOwners),
          totalSupply: num(stats.totalSupply),
          listedCount: num(stats.listedCount),
        },
      );
    });
}

/** CoinGecko trending NFTs: only a handful of collections, so a last resort. */
async function fetchCoinGeckoCollections(): Promise<NFTCollection[]> {
  const data = await fetchPublicJson<{
    nfts?: Array<{
      id: string;
      name: string;
      thumb?: string;
      native_currency_symbol?: string;
      floor_price_in_native_currency?: number;
      floor_price_24h_percentage_change?: number;
      data?: { h24_volume?: string };
    }>;
  }>('coingecko', 'https://api.coingecko.com/api/v3/search/trending');

  return (data?.nfts ?? [])
    // Volumes are quoted in each collection's own currency; keep the ETH ones.
    .filter(n => n.native_currency_symbol?.toLowerCase() === 'eth')
    .map(n => buildCollection(
      { slug: n.id, name: n.name, imageUrl: n.thumb },
      {
        floorPrice: num(n.floor_price_in_native_currency),
        floorPriceChange24h: num(n.floor_price_24h_percentage_change),
        volume24h: num(n.data?.h24_volume),
      },
    ));
}

const FALLBACK_SOURCES: Array<[NFTMarketSource, () => Promise<NFTCollection[]>]> = [
  ['defillama', fetchDefiLlamaCollections],
  ['nftpricefloor', fetchPriceFloorCollections],
  ['coingecko', fetchCoinGeckoCollections],
];

async function loadSnapshot(): Promise<MarketSnapshot | null> {
  for (const [source, load] of FALLBACK_SOURCES) {
    const collections = (await load())
      .filter(c => c.stats.volume24h > 0)
      .sort((a, b) => b.stats.volume24h - a.stats.volume24h);
    if (collections.length > 0) return { source, collections };
  }
  return null;
}

/**
 * Keyless market snapshot, shared by every caller for five minutes. If all
 * sources fail, the last good snapshot is served for up to six hours.
 */
async function getFallbackSnapshot(): Promise<MarketSnapshot | null> {
  const now = Date.now();
  if (snapshotCache && now - snapshotCache.fetchedAt < SNAPSHOT_TTL_MS) return snapshotCache.value;

  const stale =
    snapshotCache && now - snapshotCache.fetchedAt < SNAPSHOT_MAX_STALE_MS ? snapshotCache.value : null;
  if (now - snapshotFailedAt < SNAPSHOT_FAILURE_TTL_MS) return stale;

  snapshotInFlight ??= loadSnapshot().finally(() => {
    snapshotInFlight = null;
  });
  const fresh = await snapshotInFlight;
  if (!fresh) {
    snapshotFailedAt = Date.now();
    return stale;
  }
  snapshotCache = { value: fresh, fetchedAt: Date.now() };
  return fresh;
}

function toTrending(collections: NFTCollection[], period: '1h' | '6h' | '24h' | '7d'): TrendingCollection[] {
  const weekly = period === '7d';
  const volumeOf = (c: NFTCollection) => (weekly ? c.stats.volume7d : c.stats.volume24h);
  // The keyless sources have no sub-daily figures, so 1h and 6h use 24h data.
  return [...collections]
    .sort((a, b) => volumeOf(b) - volumeOf(a))
    .map((collection, index) => ({
      rank: index + 1,
      collection,
      volume24h: volumeOf(collection),
      volumeChange: collection.stats.volumeChange24h,
      salesCount: collection.stats.sales24h,
      // Volume-weighted momentum, so a one-sale collection can't outrank a busy one.
      trendScore:
        Math.log10(1 + collection.stats.volume24h) *
        (1 + Math.max(-90, Math.min(collection.stats.floorPriceChange24h, 100)) / 100),
    }));
}

/**
 * Get trending collections, by volume. Uses Reservoir when a key is set and it
 * answers, otherwise the keyless fallback chain.
 */
export async function getTrendingCollections(
  period: '1h' | '6h' | '24h' | '7d' = '24h',
  limit: number = 25
): Promise<TrendingCollection[]> {
  const primary = await getReservoirTrending(period, limit);
  if (primary.some(t => t.volume24h > 0)) return primary;

  const snapshot = await getFallbackSnapshot();
  return snapshot ? toTrending(snapshot.collections, period).slice(0, limit) : [];
}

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
 * Get recent sales across all collections
 */
export async function getRecentSales(limit: number = 50): Promise<NFTSale[]> {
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
 * Get NFT market overview
 */
export async function getNFTMarketOverview(): Promise<NFTMarketOverview> {
  const [primary, recentSales] = await Promise.all([
    getReservoirTrending('24h', 50),
    getRecentSales(100),
  ]);

  let source: NFTMarketSource = 'reservoir';
  let collections = primary;
  if (!primary.some(t => t.volume24h > 0)) {
    const snapshot = await getFallbackSnapshot();
    source = snapshot?.source ?? 'unavailable';
    collections = snapshot ? toTrending(snapshot.collections, '24h') : [];
  }

  // Floor average over the leading collections only: the long tail of
  // near-zero floors would otherwise swamp it.
  const floors = collections
    .slice(0, 50)
    .map(t => t.collection.stats.floorPrice)
    .filter(floor => floor > 0);

  const volumeByChain: Record<string, number> = {};
  collections.forEach(t => {
    const { chain } = t.collection;
    volumeByChain[chain] = (volumeByChain[chain] || 0) + t.volume24h;
  });

  const volumeByMarketplace: Record<string, number> = {};
  recentSales.forEach(sale => {
    volumeByMarketplace[sale.marketplace] = (volumeByMarketplace[sale.marketplace] || 0) + sale.priceUsd;
  });

  return {
    totalVolume24h: collections.reduce((sum, t) => sum + t.volume24h, 0),
    totalVolume7d: collections.reduce((sum, t) => sum + t.collection.stats.volume7d, 0),
    totalSales24h: collections.reduce((sum, t) => sum + t.salesCount, 0),
    averageFloorPrice: floors.reduce((sum, floor) => sum + floor, 0) / Math.max(floors.length, 1),
    topCollections: collections.slice(0, 20),
    recentSales: recentSales.slice(0, 20),
    volumeByChain,
    volumeByMarketplace,
    source,
    timestamp: new Date().toISOString(),
  };
}

/**
 * Search collections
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

  if (!data?.collections) return [];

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
