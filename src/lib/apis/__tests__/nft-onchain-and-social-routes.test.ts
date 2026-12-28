/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

// @vitest-environment node

import { NextRequest } from 'next/server';
import { encodeAbiParameters, encodeEventTopics, pad, parseAbi, toHex, type Address } from 'viem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getLatestNews = vi.hoisted(() => vi.fn());
vi.mock('@/lib/crypto-news', () => ({ getLatestNews }));
// The real client throws as soon as Vitest touches it without credentials.
vi.mock('@vercel/kv', () => ({ kv: {} }));

const ZERO: Address = '0x0000000000000000000000000000000000000000';
const WETH: Address = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2';
const USDC: Address = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const OPENSEA_FEE: Address = '0x0000a26b00c1F0DF003000390027140000fAa719';
const APES: Address = '0xBC4CA0EdA7647A8aB7C2061c2E118A18a936f13D';
const SELLER: Address = '0x1111111111111111111111111111111111111111';
const BUYER: Address = '0x2222222222222222222222222222222222222222';
const ROUTER: Address = '0x3333333333333333333333333333333333333333';
const HEAD = { number: 1_000_000, timestamp: 1_798_430_000 };

interface Item {
  type: number;
  token: Address;
  id?: bigint;
  amount: bigint;
  to?: Address;
}
const eth = (n: number, to: Address = SELLER): Item => ({ type: 0, token: ZERO, amount: BigInt(Math.round(n * 1e6)) * 10n ** 12n, to });
const weth = (n: number, to: Address = SELLER): Item => ({ ...eth(n, to), type: 1, token: WETH });
const ape = (id: number, to: Address = BUYER): Item => ({ type: 2, token: APES, id: BigInt(id), amount: 1n, to });

const ITEM = [
  { name: 'itemType', type: 'uint8' },
  { name: 'token', type: 'address' },
  { name: 'identifier', type: 'uint256' },
  { name: 'amount', type: 'uint256' },
] as const;

function fill({ offerer, recipient, offer, consideration, tx = '0xaa', blocksAgo = 10 }: {
  offerer: Address; recipient: Address; offer: Item[]; consideration: Item[]; tx?: string; blocksAgo?: number;
}) {
  const plain = (i: Item) => ({ itemType: i.type, token: i.token, identifier: i.id ?? 0n, amount: i.amount });
  return {
    address: '0x0000000000000068f116a894984e2db1123eb395',
    topics: ['0x9d9af8e38d66c62e2c12f0225249fd9d721c54b83f48d9352c97c6cacdcb6f31', pad(offerer), pad(ZERO)],
    data: encodeAbiParameters(
      [
        { type: 'bytes32' },
        { type: 'address' },
        { type: 'tuple[]', components: ITEM },
        { type: 'tuple[]', components: [...ITEM, { name: 'recipient', type: 'address' }] },
      ],
      [pad('0x01'), recipient, offer.map(plain), consideration.map((i) => ({ ...plain(i), recipient: i.to ?? ZERO }))],
    ),
    blockNumber: toHex(HEAD.number - blocksAgo),
    transactionHash: tx,
  };
}

function transfer(id: number, from: Address, to: Address, tx: string) {
  const abi = parseAbi(['event Transfer(address indexed from, address indexed to, uint256 indexed id)']);
  return {
    address: APES.toLowerCase(),
    topics: encodeEventTopics({ abi, eventName: 'Transfer', args: { from, to, id: BigInt(id) } }),
    data: '0x',
    blockNumber: toHex(HEAD.number - 5),
    transactionHash: tx,
  };
}

const project = (name: string, extra: object = {}, volume = 2000) => ({
  name,
  slug: name.toLowerCase().replace(/ /g, '-'),
  blockchain: 'ethereum',
  nativeCurrency: 'eth',
  providerCollectionId: name.toLowerCase().replace(/ /g, ''),
  stats: {
    totalSupply: 100,
    floorInfo: { currentFloorNative: 1, currentFloorUsd: 2000 },
    salesTemporalityUsd: { volume: { val24h: volume, val7d: volume * 7 }, count: { val24h: 1 } },
  },
  ...extra,
});

type Rpc = (method: string, params: never[]) => unknown;
let rpc: Rpc;
let deadRpcs: string[];
let details: object | undefined;
let stocktwits: object[];

const nameResult = (name: string) => encodeAbiParameters([{ type: 'string' }], [name]);
const head = { number: toHex(HEAD.number), timestamp: toHex(HEAD.timestamp) };
/** An Ethereum node that knows these logs and receipts; every contract is called `name`. */
function chain({ fills = [], transfers = [], receipts = {}, name = 'BoredApeYachtClub' }: {
  fills?: object[]; transfers?: object[]; receipts?: Record<string, object[]>; name?: string;
}): Rpc {
  return (method, params) => {
    if (method === 'eth_getBlockByNumber') return head;
    if (method === 'eth_call') return nameResult(name);
    if (method === 'eth_getTransactionReceipt') return { logs: receipts[params[0]] ?? [] };
    const { address } = params[0] as { address: string };
    return address === APES.toLowerCase() ? transfers : fills;
  };
}

async function call(path: string, params: Record<string, string> = {}, query = '') {
  const routes: Record<string, () => Promise<unknown>> = {
    '/nft/sales/recent': () => import('@/app/api/nft/sales/recent/route'),
    '/nft/market': () => import('@/app/api/nft/market/route'),
    '/nft/collections/search': () => import('@/app/api/nft/collections/search/route'),
    '/nft/collections/[slug]': () => import('@/app/api/nft/collections/[slug]/route'),
    '/nft/collections/[slug]/stats': () => import('@/app/api/nft/collections/[slug]/stats/route'),
    '/nft/collections/[slug]/activity': () => import('@/app/api/nft/collections/[slug]/activity/route'),
    '/social': () => import('@/app/api/social/route'),
    '/social/coins': () => import('@/app/api/social/coins/route'),
    '/social/coins/[symbol]': () => import('@/app/api/social/coins/[symbol]/route'),
    '/social/coins/[symbol]/feed': () => import('@/app/api/social/coins/[symbol]/feed/route'),
    '/social/topics/trending': () => import('@/app/api/social/topics/trending/route'),
    '/social/influencers': () => import('@/app/api/social/influencers/route'),
    '/social/influencer-score': () => import('@/app/api/social/influencer-score/route'),
  };
  const { GET } = (await routes[path]()) as { GET: (r: NextRequest, c: unknown) => Promise<Response> };
  const response = await GET(new NextRequest(`https://cryptocurrency.cv/api${path}${query}`), { params: Promise.resolve(params) });
  return { status: response.status, body: await response.json() };
}

beforeEach(() => {
  vi.resetModules();
  for (const key of ['LUNARCRUSH_API_KEY', 'OPENSEA_API_KEY', 'RESERVOIR_API_KEY', 'SANTIMENT_API_KEY', 'ETHEREUM_RPC_URL', 'KV_REST_API_URL']) {
    vi.stubEnv(key, '');
  }
  rpc = chain({});
  deadRpcs = [];
  details = undefined;
  stocktwits = [];
  getLatestNews.mockResolvedValue({ articles: [] });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
      if (/publicnode|cloudflare-eth/.test(url.hostname)) {
        if (deadRpcs.includes(url.hostname)) return json({}, 403);
        const calls = JSON.parse(String(init?.body)) as Array<{ id: number; method: string; params: never[] }>;
        return json(calls.map(({ id, method, params }) => ({ jsonrpc: '2.0', id, result: rpc(method, params) })));
      }
      if (url.hostname === 'api-bff.nftpricefloor.com') {
        if (url.pathname !== '/projects') return details ? json({ details }) : json({}, 404);
        return json([
          project('Bored Ape Yacht Club'),
          project('CryptoPunks', {}, 9000),
          project('V1 Punks'),
          project('Trading Cards', { blockchain: 'polygon' }),
        ]);
      }
      if (url.hostname === 'api.stocktwits.com' && url.pathname.includes('/BTC.X')) return json({ messages: stocktwits });
      return json({}, 404);
    }),
  );
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('on-chain NFT sales', () => {
  it('reads a bought listing: price includes fees, and the name links to a collection', async () => {
    rpc = chain({
      fills: [fill({ offerer: SELLER, recipient: BUYER, offer: [ape(7)], consideration: [eth(6.9), eth(0.1, OPENSEA_FEE)] })],
    });
    const { body } = await call('/nft/sales/recent');
    expect(body).toHaveLength(1);
    expect(body[0]).toMatchObject({
      tokenId: '7', collectionSlug: 'bored-ape-yacht-club', collectionName: 'Bored Ape Yacht Club',
      currency: 'ETH', marketplace: 'OpenSea', seller: SELLER, buyer: BUYER,
      timestamp: new Date((HEAD.timestamp - 120) * 1000).toISOString(),
    });
    expect(body[0].price).toBeCloseTo(7);
    expect(body[0].priceUsd).toBeCloseTo(14_000);
  });

  it('reads an accepted offer without counting its fees twice', async () => {
    rpc = chain({
      fills: [fill({ offerer: BUYER, recipient: SELLER, offer: [weth(5)], consideration: [ape(8), weth(0.05, OPENSEA_FEE)] })],
    });
    const { body } = await call('/nft/sales/recent');
    expect(body[0]).toMatchObject({ currency: 'WETH', seller: SELLER, buyer: BUYER });
    expect(body[0].price).toBeCloseTo(5);
  });

  it('merges matched orders, splits bundles and finds the buyer behind a router', async () => {
    rpc = chain({
      fills: [
        fill({ tx: '0x01', offerer: SELLER, recipient: ZERO, offer: [ape(1)], consideration: [weth(2)] }),
        fill({ tx: '0x01', offerer: BUYER, recipient: ZERO, offer: [weth(2)], consideration: [ape(1)] }),
        fill({ tx: '0x02', blocksAgo: 20, offerer: SELLER, recipient: BUYER, offer: [ape(2), ape(3)], consideration: [eth(4)] }),
        fill({ tx: '0x03', blocksAgo: 30, offerer: ROUTER, recipient: ROUTER, offer: [ape(4)], consideration: [eth(1, ROUTER), ape(4, BUYER)] }),
      ],
    });
    const { body } = await call('/nft/sales/recent');
    expect(body.map((s: { tokenId: string; price: number }) => [s.tokenId, s.price])).toEqual([['1', 2], ['2', 2], ['3', 2], ['4', 1]]);
    expect(body[0]).toMatchObject({ seller: SELLER, buyer: BUYER });
    expect(body[3]).toMatchObject({ seller: ROUTER, buyer: BUYER });
  });

  it('skips swaps, free fills, unknown tokens and undecodable logs, and strips markup from names', async () => {
    const good = fill({ tx: '0x09', offerer: SELLER, recipient: BUYER, offer: [ape(9)], consideration: [{ type: 1, token: USDC, amount: 25_000_000n, to: SELLER }] });
    rpc = chain({
      name: '<img src=x>Free\u0000Mint',
      fills: [
        good,
        fill({ tx: '0x10', offerer: SELLER, recipient: BUYER, offer: [ape(1)], consideration: [ape(2)] }),
        fill({ tx: '0x11', offerer: SELLER, recipient: BUYER, offer: [ape(1)], consideration: [eth(0)] }),
        fill({ tx: '0x12', offerer: SELLER, recipient: BUYER, offer: [ape(1)], consideration: [{ type: 1, token: ROUTER, amount: 5n }] }),
        { ...good, transactionHash: '0x13', data: '0x1234' },
      ],
    });
    const { body } = await call('/nft/sales/recent');
    expect(body).toHaveLength(1);
    expect(body[0]).toMatchObject({ price: 25, priceUsd: 25, currency: 'USDC', collectionName: 'img src=xFreeMint', collectionSlug: APES.toLowerCase() });
  });

  it('tries the next node when one refuses, and adds the sales to the market overview', async () => {
    deadRpcs = ['ethereum-rpc.publicnode.com'];
    rpc = chain({ fills: [fill({ offerer: SELLER, recipient: BUYER, offer: [ape(7)], consideration: [eth(1)] })] });
    const { body } = await call('/nft/market');
    expect(body.recentSales).toHaveLength(1);
    expect(body.volumeByMarketplace.Seaport).toBeCloseTo(2000);
  });
});

describe('NFT collections without marketplace keys', () => {
  it('finds a collection by slug or marketplace slug, with checked links and no third-party HTML', async () => {
    details = {
      contract: APES, releaseDate: '2021-04-30', textEn: '<img src=x onerror="alert(1)">',
      socialMedia: [{ name: 'website', url: 'javascript:alert(1)' }, { name: 'twitter', url: 'https://twitter.com/BoredApeYC' }],
    };
    const { status, body } = await call('/nft/collections/[slug]', { slug: 'boredapeyachtclub' });
    expect(status).toBe(200);
    expect(body).toMatchObject({ slug: 'bored-ape-yacht-club', contractAddress: APES, twitterUsername: 'BoredApeYC', createdDate: '2021-04-30', description: '' });
    expect(body.externalUrl).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain('onerror');
    expect((await call('/nft/collections/[slug]', { slug: 'nope' })).status).toBe(404);
  });

  it('serves stats and ranks search results', async () => {
    const stats = await call('/nft/collections/[slug]/stats', { slug: 'cryptopunks' });
    expect(stats.body).toMatchObject({ floorPrice: 1, volume24h: 4.5, totalSupply: 100 });
    const search = await call('/nft/collections/search', {}, '?q=Punks');
    expect(search.body.map((c: { name: string }) => c.name)).toEqual(['CryptoPunks', 'V1 Punks']);
  });

  it('separates sales from plain transfers in the activity feed', async () => {
    details = { contract: APES };
    rpc = chain({
      transfers: [transfer(1, SELLER, BUYER, '0xs'), transfer(2, SELLER, ROUTER, '0xt')],
      receipts: { '0xs': [fill({ tx: '0xs', offerer: SELLER, recipient: BUYER, offer: [ape(1)], consideration: [eth(3)] })] },
    });
    const { body } = await call('/nft/collections/[slug]/activity', { slug: 'bored-ape-yacht-club' });
    expect(body.transfers.map((t: { tokenId: string }) => t.tokenId)).toEqual(['1', '2']);
    expect(body.sales).toHaveLength(1);
    expect(body.sales[0]).toMatchObject({ tokenId: '1', price: 3, collectionSlug: 'bored-ape-yacht-club' });
  });

  it('does not look on Ethereum for a collection on another chain', async () => {
    const { body } = await call('/nft/collections/[slug]/activity', { slug: 'trading-cards' });
    expect(body).toEqual({ sales: [], bids: [], listings: [], transfers: [] });
  });
});

describe('social endpoints without a LunarCrush key', () => {
  const message = (id: number, username: string, followers: number, basic: string, body = '$BTC.X it&#39;s time') => ({
    id, body, created_at: new Date(Date.UTC(2026, 11, 28, 4, id)).toISOString(),
    user: { username, followers }, likes: { total: 4 }, entities: { sentiment: { basic } }, symbols: [{ symbol: 'BTC.X' }],
  });
  beforeEach(() => {
    stocktwits = [message(1, 'small', 10, 'Bullish'), message(2, 'big', 5000, 'Bullish'), message(3, 'big', 5000, 'Bearish')];
  });

  it('fills coins, one coin, topics and influencers', async () => {
    expect((await call('/social/coins')).body[0]).toMatchObject({ symbol: 'BTC', mentions: 3, stocktwitsPosts: 3 });
    expect((await call('/social/coins/[symbol]', { symbol: 'btc' })).body.symbol).toBe('BTC');
    expect((await call('/social/coins/[symbol]', { symbol: 'nope' })).status).toBe(404);
    const { body } = await call('/social/influencers');
    expect(body[0]).toMatchObject({ displayName: 'big', followers: 5000, influencerRank: 1, postCount: 2, avgLikes: 4, bullishPercent: 50 });
  });

  it('returns a readable feed, newest first, with links to the posts', async () => {
    const { body } = await call('/social/coins/[symbol]/feed', { symbol: 'btc' }, '?limit=1');
    expect(body.totalPosts).toBe(3);
    expect(body.posts).toHaveLength(1);
    expect(body.posts[0]).toMatchObject({
      platform: 'stocktwits', author: 'big', content: "$BTC it's time", sentiment: 1, url: 'https://stocktwits.com/big/message/3',
    });
  });

  it('derives trends from counted mentions and leaves unknown changes out', async () => {
    const { body } = await call('/social', {}, '?view=trends');
    expect(body.data.trends[0]).toMatchObject({
      ticker: 'BTC', mentions: 3, topChannels: [{ name: 'stocktwits', platform: 'stocktwits', mentions: 3 }],
    });
    expect(body.data.trends[0]).not.toHaveProperty('mentionChange24h');
  });

  it('answers 503, not an empty list, when no source responds', async () => {
    stocktwits = [];
    expect((await call('/social/coins')).status).toBe(503);
    expect((await call('/social/topics/trending')).status).toBe(503);
    expect((await call('/social/influencer-score')).body.code).toBe('NOT_CONFIGURED');
  });
});
