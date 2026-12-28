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
 * DeFi: value locked, yields, stablecoins and DEX volume.
 *
 * Run: node defi.js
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

/** Total value locked, top protocols and yields. */
function getDefiSummary() {
  return request('GET', '/api/defi/summary');
}

/** Health score of a protocol. Options: protocol, category, chain. */
function getProtocolHealth(options = {}) {
  return request('GET', '/api/defi/protocol-health', options);
}

/** Yield pools. Options: chain, project, stable, limit. */
function getYields(options = {}) {
  return request('GET', '/api/defi/yields', options);
}

/** Yield pools matching a word. */
function searchYields(q) {
  return request('GET', '/api/defi/yields/search', { q });
}

/** Summary of all pools. */
function getYieldStats() {
  return request('GET', '/api/defi/yields/stats');
}

/** Median yields. */
function getMedianYields() {
  return request('GET', '/api/defi/yields/median');
}

/** History of one pool. Ids come from getYields. */
function getPoolChart(poolId) {
  return request('GET', `/api/defi/yields/${encodeURIComponent(poolId)}/chart`);
}

/** Stablecoins by supply. Options: limit. */
function getStablecoins(options = {}) {
  return request('GET', '/api/stablecoins', options);
}

/** One stablecoin. */
function getStablecoin(symbol) {
  return request('GET', `/api/stablecoins/${encodeURIComponent(symbol)}`);
}

/** Stablecoins away from their peg. */
function getStablecoinDepegs() {
  return request('GET', '/api/stablecoins/depeg');
}

/** Share of supply per stablecoin. */
function getStablecoinDominance() {
  return request('GET', '/api/stablecoins/dominance');
}

/** Changes in stablecoin supply. */
function getStablecoinFlows() {
  return request('GET', '/api/stablecoins/flows');
}

/** DEX volume by protocol. Options: chain, top. */
function getDexVolumes(options = {}) {
  return request('GET', '/api/dex-volumes', options);
}

/** Bridges and their volume. Options: bridgeId. */
function getBridges(options = {}) {
  return request('GET', '/api/bridges', options);
}

module.exports = {
  getDefiSummary,
  getProtocolHealth,
  getYields,
  searchYields,
  getYieldStats,
  getMedianYields,
  getPoolChart,
  getStablecoins,
  getStablecoin,
  getStablecoinDepegs,
  getStablecoinDominance,
  getStablecoinFlows,
  getDexVolumes,
  getBridges,
};

async function main() {
  const summary = await getDefiSummary();
  console.log(`Value locked: $${(summary.totalTvl / 1e9).toFixed(1)}B`);
  for (const p of summary.topProtocols.slice(0, 5)) {
    console.log(`  ${p.name}: $${(p.tvl / 1e9).toFixed(1)}B`);
  }

  const pools = await getYields({ stable: true, limit: 5 });
  for (const p of pools) console.log(`${p.project} ${p.symbol} on ${p.chain}: ${p.apy.toFixed(2)}%`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
