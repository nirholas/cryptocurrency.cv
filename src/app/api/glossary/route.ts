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
 * Glossary API
 * GET /api/glossary — returns crypto glossary terms
 *
 * Query params:
 *   ?term=, ?q= or ?search=  — case-insensitive search of terms and definitions,
 *                              best match on the term itself first
 *   ?category=defi           — filter by category
 *   ?limit=100               — number of results (default 100, max 1000)
 */

import { type NextRequest, NextResponse } from 'next/server';
import { intParam } from '@/lib/query-params';

const TERMS = [
  { term: 'HODL', definition: 'A misspelling of "hold" that became crypto slang for holding assets long-term rather than selling during volatility.', category: 'Culture' },
  { term: 'DeFi', definition: 'Decentralized Finance — financial services built on blockchain that operate without traditional intermediaries like banks.', category: 'DeFi' },
  { term: 'Gas', definition: 'The fee paid to process transactions on a blockchain network like Ethereum. Measured in gwei on Ethereum.', category: 'Blockchain' },
  { term: 'Wallet', definition: 'Software or hardware that stores your private keys and lets you send, receive, and manage cryptocurrency.', category: 'Basics' },
  { term: 'Staking', definition: 'Locking up cryptocurrency to support a proof-of-stake blockchain network in exchange for rewards.', category: 'DeFi' },
  { term: 'Yield Farming', definition: 'Providing liquidity to DeFi protocols in exchange for token rewards, often optimized across multiple platforms.', category: 'DeFi' },
  { term: 'TVL', definition: 'Total Value Locked — the total amount of assets deposited in a DeFi protocol, used as a measure of protocol adoption.', category: 'DeFi' },
  { term: 'Impermanent Loss', definition: 'Temporary loss from providing liquidity in an AMM when the price ratio of deposited tokens changes compared to simply holding.', category: 'DeFi' },
  { term: 'NFT', definition: 'Non-Fungible Token — a unique digital asset on the blockchain representing ownership of art, collectibles, or other unique items.', category: 'NFTs' },
  { term: 'DAO', definition: 'Decentralized Autonomous Organization — a community-governed organization where decisions are made through token-based voting.', category: 'Governance' },
  { term: 'Hash Rate', definition: 'The total computational power being used to mine and process transactions on a proof-of-work blockchain.', category: 'Mining' },
  { term: 'Cold Storage', definition: 'Keeping private keys completely offline on hardware devices or paper to protect against hacking.', category: 'Security' },
  { term: 'Liquidity Pool', definition: 'A pool of tokens locked in a smart contract that enables decentralized trading, lending, and other DeFi functions.', category: 'DeFi' },
  { term: 'Market Cap', definition: 'The total value of a cryptocurrency calculated by multiplying the current price by the total circulating supply.', category: 'Trading' },
  { term: 'Slippage', definition: 'The difference between the expected price of a trade and the actual executed price, common in low-liquidity markets.', category: 'Trading' },
  { term: 'Mempool', definition: 'The waiting area for unconfirmed transactions before they are added to a block by miners or validators.', category: 'Blockchain' },
  { term: 'MEV', definition: 'Maximal Extractable Value — profit validators can make by reordering, inserting, or censoring transactions within a block.', category: 'Blockchain' },
  { term: 'Airdrop', definition: 'Free distribution of tokens to wallet addresses, often as a marketing strategy or reward for early users.', category: 'Basics' },
  { term: 'Bridge', definition: 'A protocol that enables transferring assets between different blockchain networks.', category: 'Blockchain' },
  { term: 'Oracle', definition: 'A service that provides external real-world data to smart contracts on the blockchain (e.g., Chainlink).', category: 'Blockchain' },
  { term: 'Whale', definition: 'An individual or entity that holds a very large amount of cryptocurrency, capable of influencing market prices.', category: 'Trading' },
  { term: 'Rug Pull', definition: 'A scam where developers abandon a project and run away with investor funds, common in DeFi.', category: 'Security' },
  { term: 'Layer 2', definition: 'Scaling solutions built on top of a base blockchain (Layer 1) to improve transaction speed and reduce costs (e.g., Optimism, Arbitrum).', category: 'Blockchain' },
  { term: 'Seed Phrase', definition: 'A set of 12 or 24 words that serves as a backup to recover your crypto wallet. Must be kept secret and safe.', category: 'Security' },
  { term: 'Smart Contract', definition: 'Self-executing code stored on a blockchain that automatically enforces the terms of an agreement when conditions are met.', category: 'Blockchain' },
  { term: 'AMM', definition: 'Automated Market Maker — a decentralized exchange design that prices trades from the token balances in a liquidity pool instead of an order book.', category: 'DeFi' },
  { term: 'DEX', definition: 'Decentralized Exchange — a trading venue run by smart contracts where users trade from their own wallets.', category: 'DeFi' },
  { term: 'Stablecoin', definition: 'A token designed to hold a steady value, usually one US dollar, backed by reserves, crypto collateral or an algorithm.', category: 'DeFi' },
  { term: 'Liquidation', definition: 'The forced sale of collateral when a loan or leveraged position falls below its required margin.', category: 'DeFi' },
  { term: 'Collateral', definition: 'Assets locked to secure a loan or position, which can be sold if the borrower falls below the required ratio.', category: 'DeFi' },
  { term: 'Flash Loan', definition: 'An uncollateralized loan that must be borrowed and repaid within a single transaction, or the whole transaction reverts.', category: 'DeFi' },
  { term: 'Liquid Staking', definition: 'Staking through a protocol that issues a tradable token for the staked asset, so it can still be used elsewhere.', category: 'DeFi' },
  { term: 'APY', definition: 'Annual Percentage Yield — the yearly return on an asset including the effect of compounding.', category: 'DeFi' },
  { term: 'Token Unlock', definition: 'The scheduled release of previously locked tokens to a team, investors or the community, which increases circulating supply.', category: 'Trading' },
  { term: 'Circulating Supply', definition: 'The number of tokens currently available to trade, excluding locked and unissued tokens.', category: 'Trading' },
  { term: 'FDV', definition: 'Fully Diluted Valuation — the token price multiplied by the maximum supply, as if every token were already circulating.', category: 'Trading' },
  { term: 'Perpetual Futures', definition: 'Derivative contracts with no expiry date that track an asset price through regular funding payments between longs and shorts.', category: 'Trading' },
  { term: 'Funding Rate', definition: 'The periodic payment between long and short holders of perpetual futures that keeps the contract close to the spot price.', category: 'Trading' },
  { term: 'ATH', definition: 'All-Time High — the highest price an asset has ever reached.', category: 'Trading' },
  { term: 'Halving', definition: 'The event every 210,000 Bitcoin blocks, about four years, that cuts the block reward for miners in half.', category: 'Mining' },
  { term: 'Proof of Work', definition: 'A consensus mechanism in which miners spend computing power to add blocks, securing networks such as Bitcoin.', category: 'Mining' },
  { term: 'Proof of Stake', definition: 'A consensus mechanism in which validators lock up tokens to propose and confirm blocks, securing networks such as Ethereum.', category: 'Blockchain' },
  { term: 'Validator', definition: 'A participant in a proof-of-stake network that proposes and confirms blocks and can lose stake for misbehaving.', category: 'Blockchain' },
  { term: 'Hard Fork', definition: 'A protocol change that is not backward compatible, so every node must upgrade to stay on the same chain.', category: 'Blockchain' },
  { term: 'Rollup', definition: 'A layer 2 that executes transactions off the main chain and posts their data or proofs back to it.', category: 'Blockchain' },
  { term: 'Private Key', definition: 'The secret number that controls a crypto address. Anyone who has it can spend the funds.', category: 'Security' },
  { term: 'FUD', definition: 'Fear, Uncertainty and Doubt — negative information, often exaggerated, that pushes people to sell.', category: 'Culture' },
  { term: 'FOMO', definition: 'Fear Of Missing Out — buying because the price is rising and others appear to be profiting.', category: 'Culture' },
];

/** Category names used by API clients that differ from the ones above. */
const CATEGORY_ALIASES: Record<string, string> = { nft: 'nfts', general: 'basics' };

/** 0 = exact term, 1 = term prefix, 2 = inside the term, 3 = definition only, null = no match. */
function matchRank(entry: { term: string; definition: string }, query: string): number | null {
  const term = entry.term.toLowerCase();
  if (term === query) return 0;
  if (term.startsWith(query)) return 1;
  if (term.includes(query)) return 2;
  return entry.definition.toLowerCase().includes(query) ? 3 : null;
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const requested = searchParams.get('category')?.trim().toLowerCase();
  const category = requested && (CATEGORY_ALIASES[requested] ?? requested);
  const search = (searchParams.get('term') || searchParams.get('q') || searchParams.get('search') || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
  const limit = intParam(searchParams, 'limit', { fallback: 100, min: 1, max: 1000 });

  let filtered = [...TERMS];

  if (category && category !== 'all') {
    filtered = filtered.filter(t => t.category.toLowerCase() === category);
  }

  if (search) {
    filtered = filtered
      .map(entry => ({ entry, rank: matchRank(entry, search) }))
      .filter((m): m is { entry: (typeof TERMS)[number]; rank: number } => m.rank !== null)
      .sort((a, b) => a.rank - b.rank)
      .map(m => m.entry);
  }

  filtered = filtered.slice(0, limit);

  return NextResponse.json({
    terms: filtered,
    total: filtered.length,
    categories: [...new Set(TERMS.map(t => t.category))],
  }, {
    headers: {
      'Cache-Control': 'public, s-maxage=86400, stale-while-revalidate=172800',
      'Access-Control-Allow-Origin': '*',
    },
  });
}
