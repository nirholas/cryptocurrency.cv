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
 * NFT sales read from Ethereum
 *
 * Seaport is the exchange contract OpenSea and several other marketplaces
 * settle on. Each fill emits `OrderFulfilled` with the NFTs and the payment, so
 * recent sales need no marketplace API or key. Sales settled by other contracts
 * (Blur's own exchange, CryptoPunks) are not included.
 *
 * @module lib/apis/nft-sales
 */

import { decodeEventLog, decodeFunctionResult, parseAbi, type Hex } from 'viem';
import { cache, withCache } from '@/lib/cache';
import { resilientFetchResponse } from '@/lib/resilient-fetch';

export interface OnchainSale {
  contract: string;
  tokenId: string;
  /** The contract's own `name()`, or '' */
  collectionName: string;
  price: number;
  currency: string;
  marketplace: string;
  seller: string;
  buyer: string;
  timestamp: string;
  txHash: string;
}

export interface OnchainTransfer {
  tokenId: string;
  from: string;
  to: string;
  timestamp: string;
  txHash: string;
}

interface RpcLog {
  address: string;
  topics: Hex[];
  data: Hex;
  blockNumber: Hex;
  /** Not every node includes it */
  blockTimestamp?: Hex;
  transactionHash: string;
}

interface BlockHead {
  number: number;
  timestamp: number;
}

const RPC_URLS = ['https://ethereum-rpc.publicnode.com', 'https://cloudflare-eth.com'];
const SEAPORT = '0x0000000000000068f116a894984e2db1123eb395';
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';
const OPENSEA_FEE_RECIPIENT = '0x0000a26b00c1f0df003000390027140000faa719';

const ORDER_FULFILLED_TOPIC = '0x9d9af8e38d66c62e2c12f0225249fd9d721c54b83f48d9352c97c6cacdcb6f31';
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const TRANSFER_SINGLE_TOPIC = '0xc3d58168c5ae7397731d063d5bbf3d657854427343f4c083240f7aacaa2d0f62';

const BLOCK_SECONDS = 12;
/** About three hours: some 700 fills on a quiet day. */
const RECENT_SALES_BLOCKS = 1000;
/** About a day, for one collection. */
const ACTIVITY_BLOCKS = 7200;
/** Transactions looked up per activity request to tell sales from plain transfers. */
const MAX_RECEIPTS = 40;

const SEAPORT_ABI = parseAbi([
  'struct SpentItem { uint8 itemType; address token; uint256 identifier; uint256 amount; }',
  'struct ReceivedItem { uint8 itemType; address token; uint256 identifier; uint256 amount; address recipient; }',
  'event OrderFulfilled(bytes32 orderHash, address indexed offerer, address indexed zone, address recipient, SpentItem[] offer, ReceivedItem[] consideration)',
]);
const NAME_ABI = parseAbi(['function name() view returns (string)']);

/** Payment tokens whose price needs no lookup. Fills paid in anything else are skipped. */
const PAYMENT_TOKENS: Record<string, { symbol: string; decimals: number }> = {
  [ZERO_ADDRESS]: { symbol: 'ETH', decimals: 18 },
  '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2': { symbol: 'WETH', decimals: 18 },
  '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48': { symbol: 'USDC', decimals: 6 },
  '0xdac17f958d2ee523a2206206994597c13d831ec7': { symbol: 'USDT', decimals: 6 },
  '0x6b175474e89094c44da98b954eedeac495271d0f': { symbol: 'DAI', decimals: 18 },
};

const isNft = (item: { itemType: number }) => item.itemType === 2 || item.itemType === 3;
const isPayment = (item: { itemType: number }) => item.itemType === 0 || item.itemType === 1;

// ─── JSON-RPC ───────────────────────────────────────────────────────────────

interface RpcCall {
  method: string;
  params: unknown[];
}

/**
 * Send calls as one batch, trying each node in turn. A failed call yields null;
 * a node that answers none of them is skipped.
 */
async function rpcBatch(calls: RpcCall[]): Promise<unknown[]> {
  const preferred = process.env.ETHEREUM_RPC_URL?.trim();
  const urls = [...new Set(preferred ? [preferred, ...RPC_URLS] : RPC_URLS)];
  const body = JSON.stringify(calls.map((call, id) => ({ jsonrpc: '2.0', id, ...call })));

  let lastError: unknown = new Error('No Ethereum RPC configured');
  for (const url of urls) {
    try {
      const response = await resilientFetchResponse(url, {
        service: `nft-rpc:${new URL(url).hostname}`,
        timeoutMs: 6000,
        retries: 0,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        // Every request names a new block range, so a stored copy is never reused.
        cache: 'no-store',
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const replies = (await response.json()) as Array<{ id: number; result?: unknown }>;
      if (!Array.isArray(replies)) throw new Error('Batch refused');
      const byId = new Map(replies.map((reply) => [reply.id, reply.result ?? null]));
      const results = calls.map((_, id) => byId.get(id) ?? null);
      if (results.every((result) => result === null)) throw new Error('No results');
      return results;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

async function getHead(): Promise<BlockHead> {
  const [block] = (await rpcBatch([{ method: 'eth_getBlockByNumber', params: ['latest', false] }])) as [
    { number: Hex; timestamp: Hex },
  ];
  return { number: Number(block.number), timestamp: Number(block.timestamp) };
}

async function getLogs(filter: { address: string; topics: unknown[] }, head: BlockHead, span: number): Promise<RpcLog[]> {
  const [logs] = await rpcBatch([
    {
      method: 'eth_getLogs',
      params: [{ ...filter, fromBlock: `0x${(head.number - span).toString(16)}`, toBlock: `0x${head.number.toString(16)}` }],
    },
  ]);
  return Array.isArray(logs) ? (logs as RpcLog[]) : [];
}

function logTime(log: RpcLog, head: BlockHead): string {
  const seconds = log.blockTimestamp
    ? Number(log.blockTimestamp)
    : head.timestamp - (head.number - Number(log.blockNumber)) * BLOCK_SECONDS;
  return new Date(seconds * 1000).toISOString();
}

// ─── Decoding ───────────────────────────────────────────────────────────────

/** The sales in one fill: a listing being bought, or an offer being accepted. */
function decodeFill(log: RpcLog, head: BlockHead): OnchainSale[] {
  let args;
  try {
    ({ args } = decodeEventLog({
      abi: SEAPORT_ABI,
      eventName: 'OrderFulfilled',
      topics: log.topics as [Hex, ...Hex[]],
      data: log.data,
    }));
  } catch {
    return [];
  }

  const isListing = args.offer.some(isNft);
  const nfts = (isListing ? args.offer : args.consideration).filter(isNft);
  // A buyer's offer already includes the fees that show up again in its consideration.
  const payments = (isListing ? args.consideration : args.offer).filter(isPayment);
  if (nfts.length === 0 || payments.length === 0) return [];

  const token = payments[0].token.toLowerCase();
  const payment = PAYMENT_TOKENS[token];
  if (!payment || payments.some((item) => item.token.toLowerCase() !== token)) return [];

  const total = payments.reduce((sum, item) => sum + item.amount, BigInt(0));
  const price = Number(total) / 10 ** payment.decimals / nfts.length;
  if (price <= 0) return [];

  const offerer = args.offerer.toLowerCase();
  // Zero when two orders were matched by a third party; mergeFills fills it in.
  const recipient = args.recipient.toLowerCase() === ZERO_ADDRESS ? '' : args.recipient.toLowerCase();
  const paidOpenSea = args.consideration.some((item) => item.recipient.toLowerCase() === OPENSEA_FEE_RECIPIENT);

  // A router can fill its own order and pass the NFT on: the consideration then
  // names the real buyer.
  const deliveredTo = (nft: { token: string; identifier: bigint }) =>
    args.consideration
      .find((item) => isNft(item) && item.token === nft.token && item.identifier === nft.identifier)
      ?.recipient.toLowerCase();

  return nfts.map((nft) => ({
    contract: nft.token.toLowerCase(),
    tokenId: nft.identifier.toString(),
    collectionName: '',
    price,
    currency: payment.symbol,
    marketplace: paidOpenSea ? 'OpenSea' : 'Seaport',
    seller: isListing ? offerer : recipient,
    buyer: isListing ? (deliveredTo(nft) ?? recipient) : offerer,
    timestamp: logTime(log, head),
    txHash: log.transactionHash,
  }));
}

/** Matched orders emit one event per side for the same NFT: keep one sale, with both parties. */
function mergeFills(sales: OnchainSale[]): OnchainSale[] {
  const merged = new Map<string, OnchainSale>();
  for (const sale of sales) {
    const key = `${sale.txHash}:${sale.contract}:${sale.tokenId}`;
    const seen = merged.get(key);
    if (!seen) {
      merged.set(key, sale);
      continue;
    }
    seen.seller ||= sale.seller;
    seen.buyer ||= sale.buyer;
    if (sale.marketplace === 'OpenSea') seen.marketplace = 'OpenSea';
  }
  return [...merged.values()];
}

/** Names are set by whoever deployed the contract, so strip markup and control characters. */
function cleanName(name: string): string {
  return name
    .replace(/[<>\p{C}]/gu, '')
    .trim()
    .slice(0, 80);
}

async function withNames(sales: OnchainSale[]): Promise<OnchainSale[]> {
  const nameKey = (contract: string) => `nft:contract-name:${contract}`;
  const unknown = [...new Set(sales.map((sale) => sale.contract))].filter((c) => cache.get<string>(nameKey(c)) === null);

  if (unknown.length > 0) {
    const results = await rpcBatch(
      unknown.map((to) => ({ method: 'eth_call', params: [{ to, data: '0x06fdde03' }, 'latest'] })),
    ).catch(() => []);
    results.forEach((data, i) => {
      let name = '';
      try {
        name = cleanName(decodeFunctionResult({ abi: NAME_ABI, functionName: 'name', data: data as Hex }));
      } catch {
        // ERC-1155 contracts often have no name().
      }
      cache.set(nameKey(unknown[i]), name, 24 * 3600);
    });
  }
  return sales.map((sale) => ({ ...sale, collectionName: cache.get<string>(nameKey(sale.contract)) ?? '' }));
}

const newestFirst = (a: { timestamp: string }, b: { timestamp: string }) => b.timestamp.localeCompare(a.timestamp);

// ─── Public API ─────────────────────────────────────────────────────────────

/** Seaport sales of the last three hours or so, newest first. Throws when no node answers. */
export async function getOnchainSales(limit: number): Promise<OnchainSale[]> {
  const sales = await withCache(cache, 'nft:onchain-sales', 60, async () => {
    const head = await getHead();
    const logs = await getLogs({ address: SEAPORT, topics: [ORDER_FULFILLED_TOPIC] }, head, RECENT_SALES_BLOCKS);
    return withNames(mergeFills(logs.flatMap((log) => decodeFill(log, head))).sort(newestFirst).slice(0, 200));
  });
  return sales.slice(0, limit);
}

/** One contract's transfers over the last day, and which of the newest were Seaport sales. */
export async function getOnchainActivity(
  contract: string,
  limit: number,
): Promise<{ sales: OnchainSale[]; transfers: OnchainTransfer[] }> {
  const address = contract.toLowerCase();
  const activity = await withCache(cache, `nft:onchain-activity:${address}`, 60, async () => {
    const head = await getHead();
    const logs = await getLogs({ address, topics: [[TRANSFER_TOPIC, TRANSFER_SINGLE_TOPIC]] }, head, ACTIVITY_BLOCKS);
    const asAddress = (topic: Hex) => `0x${topic.slice(-40)}`;

    const transfers = logs
      .flatMap((log): OnchainTransfer[] => {
        // ERC-721 indexes from, to and id; ERC-1155 indexes operator, from and to.
        if (log.topics.length !== 4) return [];
        const single = log.topics[0] === TRANSFER_SINGLE_TOPIC;
        return [
          {
            tokenId: BigInt(single ? log.data.slice(0, 66) : log.topics[3]).toString(),
            from: asAddress(log.topics[single ? 2 : 1]),
            to: asAddress(log.topics[single ? 3 : 2]),
            timestamp: logTime(log, head),
            txHash: log.transactionHash,
          },
        ];
      })
      .sort(newestFirst);

    const hashes = [...new Set(transfers.map((transfer) => transfer.txHash))].slice(0, MAX_RECEIPTS);
    const receipts =
      hashes.length > 0
        ? ((await rpcBatch(hashes.map((hash) => ({ method: 'eth_getTransactionReceipt', params: [hash] }))).catch(
            () => [],
          )) as Array<{ logs?: RpcLog[] } | null>)
        : [];
    const fills = receipts
      .flatMap((receipt) => receipt?.logs ?? [])
      .filter((log) => log.address.toLowerCase() === SEAPORT && log.topics[0] === ORDER_FULFILLED_TOPIC)
      .flatMap((log) => decodeFill(log, head))
      .filter((sale) => sale.contract === address);

    return { sales: await withNames(mergeFills(fills).sort(newestFirst)), transfers };
  });
  return { sales: activity.sales.slice(0, limit), transfers: activity.transfers.slice(0, limit) };
}
