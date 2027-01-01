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
 * Whale Tracking Service
 *
 * Track large cryptocurrency transactions and smart money movements.
 * This is a high-value premium feature that traders will pay for.
 */

import { type NextRequest, NextResponse } from 'next/server';
import { PREMIUM_PRICING } from '@/lib/x402';
import { intParam } from '@/lib/query-params';
import {
  chainsFromParam,
  getWhaleTransfers,
  summarizeWhaleAlerts,
  toWhaleAlert,
  transferDirection,
  type WhaleFeed,
  type WhaleTransfer,
} from '@/lib/whale-transfers';

// Whale transaction threshold in USD
const WHALE_THRESHOLD = 1_000_000; // $1M+

const TYPES = ['transfer', 'exchange_inflow', 'exchange_outflow'] as const;
type TransferType = (typeof TYPES)[number];

interface WhaleTransaction {
  id: string;
  hash: string;
  blockchain: string;
  timestamp: string;
  from: {
    address: string;
    label?: string;
    isExchange: boolean;
  };
  to: {
    address: string;
    label?: string;
    isExchange: boolean;
  };
  amount: number;
  amountUsd: number;
  token: {
    symbol: string;
    name: string;
  };
  type: TransferType;
  significance: 'high' | 'medium' | 'low';
}

function toWhaleTransaction(t: WhaleTransfer): WhaleTransaction {
  const side = ({ address, owner }: WhaleTransfer['from']) => ({
    address,
    label: owner,
    isExchange: owner !== undefined,
  });
  const direction = transferDirection(t);
  return {
    id: `${t.symbol.toLowerCase()}-${t.hash}`,
    hash: t.hash,
    blockchain: t.chain,
    timestamp: new Date(t.timestamp).toISOString(),
    from: side(t.from),
    to: side(t.to),
    amount: t.amount,
    amountUsd: t.amountUsd,
    token: { symbol: t.symbol, name: t.symbol === 'BTC' ? 'Bitcoin' : 'Ethereum' },
    type:
      direction === 'exchange_deposit'
        ? 'exchange_inflow'
        : direction === 'exchange_withdrawal'
          ? 'exchange_outflow'
          : 'transfer',
    significance:
      t.amountUsd > 10_000_000 ? 'high' : t.amountUsd > 5_000_000 ? 'medium' : 'low',
  };
}

/** Recent transfers, largest first. Throws when no chain can be read. */
async function largestTransfers(
  minUsd: number,
  token?: string,
  chain?: string,
): Promise<{ transactions: WhaleTransaction[]; coverage: WhaleFeed['coverage'] }> {
  const { transfers, coverage } = await getWhaleTransfers({
    minUsd,
    chains: chainsFromParam(chain),
  });
  return {
    transactions: transfers
      .filter((t) => !token || t.symbol === token)
      .sort((a, b) => b.amountUsd - a.amountUsd)
      .map(toWhaleTransaction),
    coverage,
  };
}

function unavailable(what: string, error: unknown): NextResponse {
  console.error(`[premium-whales] ${what} failed:`, error);
  return NextResponse.json(
    { error: `${what} is temporarily unavailable. Please retry shortly.` },
    { status: 503, headers: { 'Retry-After': '60' } },
  );
}

/**
 * Get recent whale transactions
 */
export async function getWhaleTransactions(request: NextRequest): Promise<NextResponse> {
  const searchParams = request.nextUrl.searchParams;
  const limit = intParam(searchParams, 'limit', { fallback: 50, min: 1, max: 100 });
  const minAmount = intParam(searchParams, 'minAmount', {
    fallback: WHALE_THRESHOLD,
    min: 0,
    max: Number.MAX_SAFE_INTEGER,
  });
  const token = searchParams.get('token')?.toUpperCase();
  const chain = searchParams.get('chain')?.toLowerCase();
  const type = searchParams.get('type') as TransferType | null;

  if (chainsFromParam(chain).length === 0) {
    return NextResponse.json({ error: 'Unknown chain. Use bitcoin or ethereum.' }, { status: 400 });
  }

  try {
    const recent = await largestTransfers(minAmount, token, chain);
    let transactions = recent.transactions;

    // Apply type filter if specified
    if (type) {
      transactions = transactions.filter((tx) => tx.type === type);
    }

    // Limit results
    transactions = transactions.slice(0, limit);

    // Calculate aggregates
    const aggregates = {
      totalVolume: transactions.reduce((sum, tx) => sum + tx.amountUsd, 0),
      exchangeInflow: transactions
        .filter((tx) => tx.type === 'exchange_inflow')
        .reduce((sum, tx) => sum + tx.amountUsd, 0),
      exchangeOutflow: transactions
        .filter((tx) => tx.type === 'exchange_outflow')
        .reduce((sum, tx) => sum + tx.amountUsd, 0),
      netFlow: 0,
      topTokens: {} as Record<string, number>,
    };

    aggregates.netFlow = aggregates.exchangeOutflow - aggregates.exchangeInflow;

    transactions.forEach((tx) => {
      aggregates.topTokens[tx.token.symbol] =
        (aggregates.topTokens[tx.token.symbol] || 0) + tx.amountUsd;
    });

    return NextResponse.json({
      transactions,
      aggregates,
      coverage: recent.coverage,
      filters: { minAmount, token, chain, type },
      meta: {
        fetchedAt: new Date().toISOString(),
        count: transactions.length,
        endpoint: '/api/premium/whales/transactions',
        price: PREMIUM_PRICING['/api/premium/whales/transactions'].price,
      },
    });
  } catch (error) {
    return unavailable('Whale transaction data', error);
  }
}

/**
 * Get smart money movements
 */
export async function getSmartMoney(request: NextRequest): Promise<NextResponse> {
  const searchParams = request.nextUrl.searchParams;
  const token = searchParams.get('token')?.toUpperCase();

  try {
    const { transactions, coverage } = await largestTransfers(WHALE_THRESHOLD, token);

    // Analyze transactions to derive smart money signals
    const inflowTxs = transactions.filter(tx => tx.type === 'exchange_inflow');
    const outflowTxs = transactions.filter(tx => tx.type === 'exchange_outflow');

    const ethInflow = inflowTxs.filter(tx => tx.token.symbol === 'ETH').reduce((sum, tx) => sum + tx.amount, 0);
    const ethOutflow = outflowTxs.filter(tx => tx.token.symbol === 'ETH').reduce((sum, tx) => sum + tx.amount, 0);
    const btcInflow = inflowTxs.filter(tx => tx.token.symbol === 'BTC').reduce((sum, tx) => sum + tx.amount, 0);
    const btcOutflow = outflowTxs.filter(tx => tx.token.symbol === 'BTC').reduce((sum, tx) => sum + tx.amount, 0);

    const totalInflowUsd = inflowTxs.reduce((sum, tx) => sum + tx.amountUsd, 0);
    const totalOutflowUsd = outflowTxs.reduce((sum, tx) => sum + tx.amountUsd, 0);

    // Only transfers with a known exchange on one side say anything about
    // buying or selling. With none of those there is no direction to report.
    const netFlow = totalOutflowUsd - totalInflowUsd;
    const direction = netFlow > 0 ? 'accumulation' : netFlow < 0 ? 'distribution' : 'neutral';

    // The payment gate does not charge for an answer marked `degraded`.
    const exchangeTransactions = inflowTxs.length + outflowTxs.length;
    const noSignal =
      exchangeTransactions > 0
        ? null
        : transactions.length > 0
          ? `None of the ${transactions.length} whale transfers in the period covered involved a known exchange wallet, so there is no flow to report.`
          : `No ${token ? `${token} ` : ''}transfers of $1M or more in the period covered, so there is no flow to report.`;

    // Find largest transactions
    const largestBuy = outflowTxs.sort((a, b) => b.amountUsd - a.amountUsd)[0];
    const largestSell = inflowTxs.sort((a, b) => b.amountUsd - a.amountUsd)[0];

    // Analyze by token
    const tokenFlows: Record<string, { inflow: number; outflow: number }> = {};
    transactions.forEach(tx => {
      const symbol = tx.token.symbol;
      if (!tokenFlows[symbol]) {
        tokenFlows[symbol] = { inflow: 0, outflow: 0 };
      }
      if (tx.type === 'exchange_inflow') {
        tokenFlows[symbol].inflow += tx.amountUsd;
      } else if (tx.type === 'exchange_outflow') {
        tokenFlows[symbol].outflow += tx.amountUsd;
      }
    });

    // Determine accumulating vs distributing tokens
    const accumulating: string[] = [];
    const distributing: string[] = [];
    const neutral: string[] = [];

    Object.entries(tokenFlows).forEach(([symbol, flow]) => {
      const net = flow.outflow - flow.inflow;
      if (net > flow.inflow * 0.2) {
        accumulating.push(symbol);
      } else if (net < -flow.outflow * 0.2) {
        distributing.push(symbol);
      } else {
        neutral.push(symbol);
      }
    });

    const smartMoneyData = {
      // Institution activity derived from whale transactions
      institutions: {
        netBuying: direction === 'neutral' ? null : direction === 'accumulation',
        volume: totalInflowUsd + totalOutflowUsd,
        topBuys: outflowTxs.slice(0, 3).map(tx => ({
          token: tx.token.symbol,
          amount: tx.amount,
          usd: tx.amountUsd,
        })),
        topSells: inflowTxs.slice(0, 3).map(tx => ({
          token: tx.token.symbol,
          amount: tx.amount,
          usd: tx.amountUsd,
        })),
      },

      // Whale accumulation/distribution
      whaleActivity: {
        accumulationPhase: direction === 'neutral' ? null : direction === 'accumulation',
        distribution: {
          accumulating,
          distributing,
          neutral,
        },
        largestBuy: largestBuy ? {
          token: largestBuy.token.symbol,
          amount: largestBuy.amount,
          usd: largestBuy.amountUsd,
          wallet: largestBuy.to.address.slice(0, 10) + '...',
        } : null,
        largestSell: largestSell ? {
          token: largestSell.token.symbol,
          amount: largestSell.amount,
          usd: largestSell.amountUsd,
          wallet: largestSell.from.address.slice(0, 10) + '...',
        } : null,
      },

      // Exchange netflow
      exchangeFlow: {
        btc: { inflow: btcInflow, outflow: btcOutflow, net: btcOutflow - btcInflow },
        eth: { inflow: ethInflow, outflow: ethOutflow, net: ethOutflow - ethInflow },
        total: { inflow: totalInflowUsd, outflow: totalOutflowUsd, net: netFlow },
      },

      // Signals
      signals: {
        overallSentiment: direction,
        keyInsights: [
          netFlow === 0
            ? 'No net flow to or from known exchange wallets'
            : netFlow > 0
            ? `Net ${(netFlow / 1e6).toFixed(1)}M USD flowing out of exchanges (bullish)`
            : `Net ${(Math.abs(netFlow) / 1e6).toFixed(1)}M USD flowing into exchanges (bearish)`,
          accumulating.length > 0 
            ? `Accumulation detected in: ${accumulating.join(', ')}`
            : 'No significant accumulation detected',
          transactions.length > 0
            ? `${transactions.length} whale transactions analyzed`
            : 'No whale transactions in the period covered',
        ].filter(Boolean),
      },

      // Data quality indicator
      dataQuality: {
        transactionsAnalyzed: transactions.length,
        exchangeTransactions,
        ...(noSignal && { reason: noSignal }),
        coverage,
        dataSource: 'Ethereum RPC, mempool.space',
        lastUpdated: new Date().toISOString(),
      },
    };

    return NextResponse.json({
      ...smartMoneyData,
      ...(noSignal && { degraded: true, reason: noSignal }),
      token,
      meta: {
        ...(noSignal && { degraded: true }),
        fetchedAt: new Date().toISOString(),
        endpoint: '/api/premium/smart-money',
        price: PREMIUM_PRICING['/api/premium/smart-money'].price,
        disclaimer: 'Data for informational purposes only. Not financial advice.',
      },
    });
  } catch (error) {
    return unavailable('Smart money data', error);
  }
}

/**
 * The newest whale transfers, for polling.
 *
 * This used to accept a webhook and charge for it, but nothing ever called the
 * webhook. It now does what the documentation describes.
 */
export async function getWhaleAlertStream(request: NextRequest): Promise<NextResponse> {
  const { searchParams } = request.nextUrl;
  const limit = intParam(searchParams, 'limit', { fallback: 50, min: 1, max: 200 });
  const minUsd = intParam(searchParams, 'minAmount', {
    fallback: WHALE_THRESHOLD,
    min: 0,
    max: Number.MAX_SAFE_INTEGER,
  });
  // Pass the previous answer's `latest` to receive only what came after it.
  const since = intParam(searchParams, 'since', { fallback: 0, min: 0, max: Number.MAX_SAFE_INTEGER });

  try {
    const { transfers, coverage } = await getWhaleTransfers({ minUsd });
    const fresh = transfers.filter((t) => t.timestamp > since);
    const alerts = fresh.slice(0, limit).map(toWhaleAlert);
    return NextResponse.json({
      alerts,
      summary: summarizeWhaleAlerts(alerts),
      latest: alerts[0]?.timestamp ?? since,
      coverage,
      meta: {
        fetchedAt: new Date().toISOString(),
        endpoint: '/api/premium/whales/alerts',
        price: PREMIUM_PRICING['/api/premium/whales/alerts'].price,
      },
    });
  } catch (error) {
    return unavailable('Whale alert data', error);
  }
}
