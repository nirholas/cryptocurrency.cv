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
 * Market data: prices, coins, candles and exchanges.
 *
 * Run: node market.js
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

/** Prices by CoinGecko id, comma-separated. At most 3 coins without a key. */
function getPrices(coins) {
  return request('GET', '/api/prices', { coins });
}

/** Coins by market cap. Options: limit, type. */
function getCoins(options = {}) {
  return request('GET', '/api/market/coins', options);
}

/** Candles for a coin over 1 to 365 days. Options: days. */
function getOhlc(coinId, options = {}) {
  return request('GET', `/api/market/ohlc/${encodeURIComponent(coinId)}`, options);
}

/** Price, market cap and volume series. Options: days, interval. */
function getPriceHistory(coinId, options = {}) {
  return request('GET', `/api/market/history/${encodeURIComponent(coinId)}`, options);
}

/** A coin on a past date, given as DD-MM-YYYY. */
function getCoinSnapshot(coinId, date) {
  return request('GET', `/api/market/snapshot/${encodeURIComponent(coinId)}`, { date });
}

/** Exchange tickers for a coin. Options: page. */
function getCoinTickers(coinId, options = {}) {
  return request('GET', `/api/market/tickers/${encodeURIComponent(coinId)}`, options);
}

/** Followers, subscribers and developer activity of a coin. */
function getSocialStats(coinId) {
  return request('GET', `/api/market/social/${encodeURIComponent(coinId)}`);
}

/** Coins side by side. ids is comma-separated. */
function compareCoins(ids) {
  return request('GET', '/api/market/compare', { ids });
}

/** Coin ids for a name or ticker. */
function searchCoins(q) {
  return request('GET', '/api/market/search', { q });
}

/** Best performers over 1h, 24h or 7d. Options: timeframe, limit. */
function getGainers(options = {}) {
  return request('GET', '/api/market/gainers', options);
}

/** Worst performers over 1h, 24h or 7d. Options: timeframe, limit. */
function getLosers(options = {}) {
  return request('GET', '/api/market/losers', options);
}

/** Share of total market cap per coin. */
function getDominance() {
  return request('GET', '/api/market/dominance');
}

/** Coin categories. */
function getCategories() {
  return request('GET', '/api/market/categories');
}

/** Coins in one category. Options: page, per_page. */
function getCategoryCoins(id, options = {}) {
  return request('GET', `/api/market/categories/${encodeURIComponent(id)}`, options);
}

/** Exchanges by volume and trust score. Options: page, per_page. */
function getExchanges(options = {}) {
  return request('GET', '/api/market/exchanges', options);
}

/** One exchange. */
function getExchange(id) {
  return request('GET', `/api/market/exchanges/${encodeURIComponent(id)}`);
}

/** Total market cap, volume and dominance. */
function getGlobal() {
  return request('GET', '/api/global');
}

/** Fear and Greed Index with history. Options: days. */
function getFearGreed(options = {}) {
  return request('GET', '/api/fear-greed', options);
}

module.exports = {
  getPrices,
  getCoins,
  getOhlc,
  getPriceHistory,
  getCoinSnapshot,
  getCoinTickers,
  getSocialStats,
  compareCoins,
  searchCoins,
  getGainers,
  getLosers,
  getDominance,
  getCategories,
  getCategoryCoins,
  getExchanges,
  getExchange,
  getGlobal,
  getFearGreed,
};

async function main() {
  const prices = await getPrices('bitcoin,ethereum');
  for (const [id, p] of Object.entries(prices)) {
    console.log(`${id}: $${p.usd} (${p.usd_24h_change.toFixed(2)}% in 24h)`);
  }

  const { current } = await getFearGreed({ days: 7 });
  console.log(`Fear and Greed: ${current.value} (${current.valueClassification})`);

  const candles = await getOhlc('bitcoin', { days: 7 });
  console.log('Last candle:', candles.at(-1));
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
