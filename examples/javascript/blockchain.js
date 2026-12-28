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
 * Blockchain data: fees, Bitcoin, layer 2, Solana, NFTs and airdrops.
 *
 * Run: node blockchain.js
 */

const BASE_URL = process.env.CRYPTO_NEWS_URL || 'https://cryptocurrency.cv';
// Optional. Raises the limits; sold at https://cryptocurrency.cv/keys
const API_KEY = process.env.CRYPTO_NEWS_API_KEY;

async function request(method, path, values = {}) {
  const url = new URL(path, BASE_URL);
  const headers = API_KEY ? { 'X-API-Key': API_KEY } : {};
  let body;
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(values);
  } else {
    for (const [name, value] of Object.entries(values)) {
      if (value !== undefined) url.searchParams.set(name, value);
    }
  }
  const response = await fetch(url, { method, headers, body });
  if (!response.ok) {
    throw new Error(`${response.status} ${url.pathname}: ${await response.text()}`);
  }
  const type = response.headers.get('content-type') || '';
  return type.includes('json') ? response.json() : response.text();
}

/** Ethereum gas prices. */
function getGas() {
  return request('GET', '/api/gas');
}

/** Cost of common transactions. Options: network. */
function getGasEstimate(options = {}) {
  return request('GET', '/api/gas/estimate', options);
}

/** Past gas prices. Options: network. */
function getGasHistory(options = {}) {
  return request('GET', '/api/gas/history', options);
}

/** Bitcoin network statistics. */
function getBitcoinStats() {
  return request('GET', '/api/bitcoin/stats');
}

/** Recent blocks, or those before a height. Options: start_height. */
function getBitcoinBlocks(options = {}) {
  return request('GET', '/api/bitcoin/blocks', options);
}

/** Recommended fees. */
function getBitcoinFees() {
  return request('GET', '/api/bitcoin/mempool/fees');
}

/** State of the mempool. */
function getMempoolInfo() {
  return request('GET', '/api/bitcoin/mempool/info');
}

/** Mining difficulty and next adjustment. */
function getDifficulty() {
  return request('GET', '/api/bitcoin/difficulty');
}

/** Coins moving in and out of exchanges, for btc or eth. Options: coin. */
function getExchangeFlows(options = {}) {
  return request('GET', '/api/onchain/exchange-flows', options);
}

/** Large BTC and ETH transfers. min_usd is in USD. Options: coin, min_usd, limit. */
function getWhales(options = {}) {
  return request('GET', '/api/whales', options);
}

/** Layer 2 totals. */
function getLayer2() {
  return request('GET', '/api/l2');
}

/** Layer 2 projects. Options: limit. */
function getLayer2Projects(options = {}) {
  return request('GET', '/api/l2/projects', options);
}

/** Layer 2 risk ratings. Options: sort. */
function getLayer2Risk(options = {}) {
  return request('GET', '/api/l2/risk', options);
}

/** Tokens held by a Solana address. */
function getSolanaTokens(owner) {
  return request('GET', '/api/solana/tokens', { owner });
}

/** NFTs held by a Solana address. */
function getSolanaNfts(address) {
  return request('GET', '/api/solana/nfts', { address });
}

/** NFT market totals. */
function getNftMarket() {
  return request('GET', '/api/nft/market');
}

/** Trending NFT collections. */
function getNftTrending() {
  return request('GET', '/api/nft/collections/trending');
}

/** One NFT collection. */
function getNftCollection(slug) {
  return request('GET', `/api/nft/collections/${encodeURIComponent(slug)}`);
}

/** Recent NFT sales. */
function getNftSales() {
  return request('GET', '/api/nft/sales/recent');
}

/** Airdrops. Status: upcoming, active, ended. Options: status, limit. */
function getAirdrops(options = {}) {
  return request('GET', '/api/airdrops', options);
}

/** Validator statistics. Options: view. */
function getValidators(options = {}) {
  return request('GET', '/api/validators', options);
}

module.exports = {
  getGas,
  getGasEstimate,
  getGasHistory,
  getBitcoinStats,
  getBitcoinBlocks,
  getBitcoinFees,
  getMempoolInfo,
  getDifficulty,
  getExchangeFlows,
  getWhales,
  getLayer2,
  getLayer2Projects,
  getLayer2Risk,
  getSolanaTokens,
  getSolanaNfts,
  getNftMarket,
  getNftTrending,
  getNftCollection,
  getNftSales,
  getAirdrops,
  getValidators,
};

async function main() {
  const gas = await getGas();
  console.log(`Gas: ${gas.low.gwei} / ${gas.medium.gwei} / ${gas.high.gwei} gwei`);

  const l2 = await getLayer2();
  for (const p of l2.topProjects.slice(0, 5)) {
    console.log(`${p.name}: $${(p.tvl / 1e9).toFixed(1)}B`);
  }

  const flow = await getExchangeFlows({ coin: 'btc' });
  console.log(`BTC exchange net flow: ${flow.exchangeNetflow}`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
