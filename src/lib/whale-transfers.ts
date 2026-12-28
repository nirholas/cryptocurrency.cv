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
 * Recent large BTC and ETH transfers, read from the chains' newest blocks.
 *
 * Shared by every whale endpoint. They used to ask Blockchair for "transactions
 * sorted by value" with no date, which is a list of the largest transfers ever
 * made: the "live" alerts were from 2018 to 2022.
 *
 * - Ethereum: every native ETH transfer in each block, over public RPCs.
 * - Bitcoin: the ten largest transactions of each block, from mempool.space.
 *   Outputs that go back to a sending address are change and are not counted;
 *   without that, one wallet paying out 0.8 BTC at a time reads as a run of
 *   160 BTC transfers.
 *
 * Blocks never change, so each is read once and its transfers are kept for 24
 * hours. A fresh process starts with the last few blocks and builds up from
 * there; `coverage` says how far back the answer really goes.
 *
 * @module lib/whale-transfers
 */

import { getSimplePrices } from '@/lib/market-data';
import { resilientFetchResponse } from '@/lib/resilient-fetch';

export type WhaleChain = 'bitcoin' | 'ethereum';

export interface WhaleTransfer {
  chain: WhaleChain;
  symbol: 'BTC' | 'ETH';
  hash: string;
  amount: number;
  /** At the current price, not the price when it was sent. */
  amountUsd: number;
  from: { address: string; owner?: string };
  to: { address: string; owner?: string };
  /** Block time, in milliseconds. */
  timestamp: number;
}

export interface ChainCoverage {
  blocks: number;
  /** Time of the oldest and newest block read. */
  since: string;
  until: string;
}

export interface WhaleFeed {
  /** Newest first. */
  transfers: WhaleTransfer[];
  /** A chain is missing when none of its blocks could be read. */
  coverage: Partial<Record<WhaleChain, ChainCoverage>>;
}

/** Public exchange wallets. Bitcoin base58 addresses are case-sensitive. */
const EXCHANGE_WALLETS: Record<string, string> = {
  '0x28c6c06298d514db089934071355e5743bf21d60': 'Binance',
  '0x21a31ee1afc51d94c2efccaa2092ad1028285549': 'Binance',
  '0xdfd5293d8e347dfe59e90efd55b2956a1343963d': 'Binance',
  '0x56eddb7aa87536c09ccc2793473599fd21a8b17f': 'Binance',
  '0xf977814e90da44bfa03b6295a0616a897441acec': 'Binance',
  '0xbe0eb53f46cd790cd13851d5eff43d12404d33e8': 'Binance',
  '0xa9d1e08c7793af67e9d92fe308d5697fb81d3e43': 'Coinbase',
  '0x71660c4005ba85c37ccec55d0c4493e66fe775d3': 'Coinbase',
  '0x503828976d22510aad0201ac7ec88293211d23da': 'Coinbase',
  '0xddfabcdc4d8ffc6d5beaf154f18b778f892a0740': 'Coinbase',
  '0x2910543af39aba0cd09dbb2d50200b3e800a63d2': 'Kraken',
  '0x0a869d79a7052c7f1b55a8ebabbea3420f0d1e13': 'Kraken',
  '0x876eabf441b2ee5b5b0554fd502a8e0600950cfa': 'Bitfinex',
  '0xc6cde7c39eb2f0f0095f41570af89efc2c1ea828': 'Bitfinex',
  '0x6cc5f688a315f3dc28a7781717a9a798a59fda7b': 'OKX',
  '0xf89d7b9c864f589bbf53a82105107622b35eaa40': 'Bybit',
  bc1qm34lsc65zpw79lxes69zkqmk6ee3ewf0j77s3h: 'Binance',
  '34xp4vRoCGJym3xR7yCVPFHoCNxv4Twseo': 'Binance',
  '1NDyJtNTjmwk5xPNhjgAMu4HDHigtobu1s': 'Binance',
  '3JZq4atUahhuA9rLhXLMhhTo133J9rF97j': 'Bitfinex',
  bc1qgdjqv0av3q56jvd82tkdjpy7gdp9ut8tlqmgrpmv24sq90ecnvqqjwvw97: 'Bitfinex',
};

export function exchangeName(address: string): string | undefined {
  return EXCHANGE_WALLETS[address.startsWith('0x') ? address.toLowerCase() : address];
}

/** Smaller transfers are not kept, so no caller can ask for them. */
export const MIN_WHALE_USD = 100_000;
const KEEP_MS = 24 * 60 * 60_000;
/** How long one round of block reads is reused. */
const REFRESH_MS = 30_000;
const TIMEOUT_MS = 8000;

const ETHEREUM_RPCS = [
  'https://ethereum-rpc.publicnode.com',
  'https://cloudflare-eth.com',
  'https://eth.drpc.org',
];
/** About five minutes of blocks; more would hold up the first request. */
const ETH_BLOCKS_PER_ROUND = 25;
const MEMPOOL_API = 'https://mempool.space/api';
const BTC_BLOCKS_PER_ROUND = 3;
const BTC_TOP_PER_BLOCK = 10;

type NativeTransfer = Omit<WhaleTransfer, 'amountUsd'>;

interface Block {
  height: number;
  time: number;
  transfers: NativeTransfer[];
}

interface ChainState {
  blocks: Map<number, Block>;
  refreshedAt: number;
  inFlight: Promise<void> | null;
}

const newState = (): ChainState => ({ blocks: new Map(), refreshedAt: 0, inFlight: null });
let state: Record<WhaleChain, ChainState> = { bitcoin: newState(), ethereum: newState() };

/** For tests. */
export function resetWhaleTransfers(): void {
  state = { bitcoin: newState(), ethereum: newState() };
}

/**
 * Transfers worth at least `minUsd`, newest first. Throws when no requested
 * chain can be read, so that an outage is never shown as "no whales today".
 */
export async function getWhaleTransfers({
  minUsd = MIN_WHALE_USD,
  chains = ['bitcoin', 'ethereum'],
}: { minUsd?: number; chains?: WhaleChain[] } = {}): Promise<WhaleFeed> {
  const prices = await getSimplePrices();
  const transfers: WhaleTransfer[] = [];
  const coverage: WhaleFeed['coverage'] = {};
  const failures: string[] = [];

  await Promise.all(
    chains.map(async (chain) => {
      const price = prices[chain]?.usd;
      if (!(price > 0)) {
        failures.push(`${chain}: no price`);
        return;
      }
      await refresh(chain, price).catch((error) => {
        failures.push(`${chain}: ${(error as Error).message}`);
      });

      const blocks = [...state[chain].blocks.values()].filter((b) => b.time > Date.now() - KEEP_MS);
      if (blocks.length === 0) return;
      const times = blocks.map((b) => b.time);
      coverage[chain] = {
        blocks: blocks.length,
        since: new Date(Math.min(...times)).toISOString(),
        until: new Date(Math.max(...times)).toISOString(),
      };
      for (const transfer of blocks.flatMap((b) => b.transfers)) {
        const amountUsd = transfer.amount * price;
        if (amountUsd >= minUsd) transfers.push({ ...transfer, amountUsd });
      }
    }),
  );

  if (failures.length > 0) console.error('[whale-transfers]', failures.join('; '));
  if (Object.keys(coverage).length === 0) {
    throw new Error(`No whale source available (${failures.join('; ')})`);
  }
  transfers.sort((a, b) => b.timestamp - a.timestamp || b.amountUsd - a.amountUsd);
  return { transfers, coverage };
}

async function refresh(chain: WhaleChain, price: number): Promise<void> {
  const chainState = state[chain];
  if (Date.now() - chainState.refreshedAt < REFRESH_MS) return;
  // A little below the limit, so that a small price move does not hide any.
  const minAmount = (MIN_WHALE_USD * 0.8) / price;
  chainState.inFlight ??= (async () => {
    const read = chain === 'bitcoin' ? readBitcoin : readEthereum;
    const { added, failed } = await read(chainState.blocks, minAmount);
    for (const block of added) chainState.blocks.set(block.height, block);
    for (const [height, block] of chainState.blocks) {
      if (block.time < Date.now() - KEEP_MS) chainState.blocks.delete(height);
    }
    // Blocks that failed are asked for again on the next request.
    if (failed.length === 0) chainState.refreshedAt = Date.now();
    else if (added.length === 0) throw failed[0];
  })().finally(() => {
    chainState.inFlight = null;
  });
  return chainState.inFlight;
}

interface ReadResult {
  added: Block[];
  failed: Error[];
}

/** Run `work` over `items`, a few at a time, keeping what succeeds. */
async function readAll<T>(items: T[], size: number, work: (item: T) => Promise<Block>): Promise<ReadResult> {
  const result: ReadResult = { added: [], failed: [] };
  const queue = [...items];
  await Promise.all(
    Array.from({ length: size }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
        try {
          result.added.push(await work(item));
        } catch (error) {
          result.failed.push(error as Error);
        }
      }
    }),
  );
  return result;
}

// ─── Ethereum ───────────────────────────────────────────────────────────────

interface EthBlock {
  number: string;
  timestamp: string;
  transactions: Array<{ hash: string; from: string; to: string | null; value: string }>;
}

async function readEthereum(known: Map<number, Block>, minAmount: number): Promise<ReadResult> {
  const tip = Number(await ethRpc<string>('eth_blockNumber', []));
  if (!Number.isSafeInteger(tip) || tip <= 0) throw new Error('unusable eth_blockNumber');
  const heights = Array.from({ length: ETH_BLOCKS_PER_ROUND }, (_, i) => tip - i).filter(
    (height) => !known.has(height),
  );
  return readAll(heights, 5, async (height) => {
    const block = await ethRpc<EthBlock | null>('eth_getBlockByNumber', [`0x${height.toString(16)}`, true]);
    if (!block) throw new Error(`block ${height} not available`);
    const time = Number(block.timestamp) * 1000;
    const transfers = block.transactions.flatMap((tx): NativeTransfer[] => {
      const amount = Number(BigInt(tx.value)) / 1e18;
      // `to` is null when the transaction creates a contract.
      if (!tx.to || tx.to === tx.from || amount < minAmount) return [];
      return [
        {
          chain: 'ethereum',
          symbol: 'ETH',
          hash: tx.hash,
          amount,
          from: party(tx.from),
          to: party(tx.to),
          timestamp: time,
        },
      ];
    });
    return { height, time, transfers };
  });
}

async function ethRpc<T>(method: string, params: unknown[]): Promise<T> {
  const preferred = process.env.ETHEREUM_RPC_URL?.trim();
  let lastError: Error = new Error('no RPC configured');
  for (const url of preferred ? [preferred, ...ETHEREUM_RPCS] : ETHEREUM_RPCS) {
    try {
      const response = await resilientFetchResponse(url, {
        service: `eth-rpc:${new URL(url).host}`,
        timeoutMs: TIMEOUT_MS,
        retries: 0,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        cache: 'no-store',
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body = (await response.json()) as { result?: T; error?: { message?: string } };
      if (body.result === undefined) throw new Error(body.error?.message ?? 'no result');
      return body.result;
    } catch (error) {
      // Only the host: a private RPC URL can carry a key.
      lastError = new Error(`${new URL(url).host}: ${(error as Error).message}`);
    }
  }
  throw lastError;
}

// ─── Bitcoin ────────────────────────────────────────────────────────────────

interface BtcTx {
  vin: Array<{ prevout: { scriptpubkey_address?: string; value: number } | null }>;
  vout: Array<{ scriptpubkey_address?: string; value: number }>;
}

async function readBitcoin(known: Map<number, Block>, minAmount: number): Promise<ReadResult> {
  const recent = await mempool<Array<{ id: string; height: number; timestamp: number }>>('/v1/blocks');
  const blocks = recent.slice(0, BTC_BLOCKS_PER_ROUND).filter((b) => !known.has(b.height));
  return readAll(blocks, 1, async ({ id, height, timestamp }) => {
    const time = timestamp * 1000;
    const summary = await mempool<Array<{ txid: string; value: number }>>(`/v1/block/${id}/summary`);
    const largest = summary
      .slice(1) // the first transaction pays the miner
      .filter((tx) => tx.value / 1e8 >= minAmount)
      .sort((a, b) => b.value - a.value)
      .slice(0, BTC_TOP_PER_BLOCK);

    const transfers: NativeTransfer[] = [];
    for (let i = 0; i < largest.length; i += 4) {
      const batch = await Promise.all(
        largest.slice(i, i + 4).map(async ({ txid }) => {
          const moved = netBitcoinTransfer(await mempool<BtcTx>(`/tx/${txid}`));
          return moved && moved.amount >= minAmount
            ? [{ chain: 'bitcoin', symbol: 'BTC', hash: txid, ...moved, timestamp: time } as NativeTransfer]
            : [];
        }),
      );
      transfers.push(...batch.flat());
    }
    return { height, time, transfers };
  });
}

/**
 * What a transaction really moved: its outputs less those going back to a
 * sender. `from` and `to` are the parties with the largest share. Null when
 * everything returned to the sender.
 */
export function netBitcoinTransfer(tx: BtcTx): Pick<NativeTransfer, 'amount' | 'from' | 'to'> | null {
  const sent = new Map<string, number>();
  for (const { prevout } of tx.vin) {
    if (prevout?.scriptpubkey_address) add(sent, prevout.scriptpubkey_address, prevout.value);
  }
  const received = new Map<string, number>();
  let total = 0;
  for (const { scriptpubkey_address: address, value } of tx.vout) {
    if (address && sent.has(address)) continue;
    total += value;
    if (address) add(received, address, value);
  }
  if (total === 0) return null;
  return { amount: total / 1e8, from: party(largestKey(sent)), to: party(largestKey(received)) };
}

function add(totals: Map<string, number>, key: string, value: number): void {
  totals.set(key, (totals.get(key) ?? 0) + value);
}

function largestKey(totals: Map<string, number>): string {
  let best = 'unknown';
  let bestValue = -1;
  for (const [key, value] of totals) if (value > bestValue) [best, bestValue] = [key, value];
  return best;
}

function party(address: string): { address: string; owner?: string } {
  const owner = exchangeName(address);
  return owner ? { address, owner } : { address };
}

async function mempool<T>(path: string): Promise<T> {
  const response = await resilientFetchResponse(`${MEMPOOL_API}${path}`, {
    service: 'mempool-space',
    timeoutMs: TIMEOUT_MS,
    retries: 1,
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(`mempool.space HTTP ${response.status}`);
  return response.json() as Promise<T>;
}

// ─── The shape /api/whale-alerts and /api/v1/whale-alerts answer in ─────────

export interface WhaleAlert {
  id: string;
  blockchain: 'Bitcoin' | 'Ethereum';
  symbol: string;
  amount: number;
  amountUsd: number;
  from: { address: string; owner?: string; ownerType: 'exchange' | 'unknown' };
  to: { address: string; owner?: string; ownerType: 'exchange' | 'unknown' };
  hash: string;
  timestamp: number;
  transactionType: 'exchange_deposit' | 'exchange_withdrawal' | 'whale_transfer';
  significance: 'normal' | 'notable' | 'massive';
}

const SIGNIFICANCE_USD = {
  BTC: { notable: 10_000_000, massive: 50_000_000 },
  ETH: { notable: 5_000_000, massive: 25_000_000 },
};

export function toWhaleAlert(t: WhaleTransfer): WhaleAlert {
  const { notable, massive } = SIGNIFICANCE_USD[t.symbol];
  return {
    id: `${t.symbol.toLowerCase()}-${t.hash}`,
    blockchain: t.chain === 'bitcoin' ? 'Bitcoin' : 'Ethereum',
    symbol: t.symbol,
    amount: t.amount,
    amountUsd: t.amountUsd,
    from: { ...t.from, ownerType: t.from.owner ? 'exchange' : 'unknown' },
    to: { ...t.to, ownerType: t.to.owner ? 'exchange' : 'unknown' },
    hash: t.hash,
    timestamp: t.timestamp,
    transactionType: transferDirection(t),
    significance: t.amountUsd >= massive ? 'massive' : t.amountUsd >= notable ? 'notable' : 'normal',
  };
}

export function transferDirection(t: Pick<WhaleTransfer, 'from' | 'to'>): WhaleAlert['transactionType'] {
  if (t.to.owner && !t.from.owner) return 'exchange_deposit';
  if (t.from.owner && !t.to.owner) return 'exchange_withdrawal';
  return 'whale_transfer';
}

export function summarizeWhaleAlerts(alerts: WhaleAlert[]) {
  return {
    totalTransactions: alerts.length,
    totalValueUsd: alerts.reduce((sum, a) => sum + a.amountUsd, 0),
    exchangeDeposits: alerts.filter((a) => a.transactionType === 'exchange_deposit').length,
    exchangeWithdrawals: alerts.filter((a) => a.transactionType === 'exchange_withdrawal').length,
    largestTransaction: alerts.reduce<WhaleAlert | null>(
      (max, a) => (max === null || a.amountUsd > max.amountUsd ? a : max),
      null,
    ),
  };
}

/** The chains a `blockchain` / `chain` parameter names; empty when unknown. */
export function chainsFromParam(value: string | null | undefined): WhaleChain[] {
  const name = value?.trim().toLowerCase();
  if (!name || name === 'all') return ['bitcoin', 'ethereum'];
  if (name === 'bitcoin' || name === 'btc') return ['bitcoin'];
  if (name === 'ethereum' || name === 'eth') return ['ethereum'];
  return [];
}
