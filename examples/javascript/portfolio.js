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
 * Portfolio: news and figures for your coins, watchlist and alerts.
 *
 * Run: node portfolio.js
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

/** News for a set of coins, comma-separated. Options: limit, prices. */
function getPortfolioNews(coins, options = {}) {
  return request('GET', '/api/portfolio', { coins, ...options });
}

/**
 * Value over time. holdings: [{coinId, symbol, amount, buyPrice, buyDate}]. Options: timeframe.
 */
function getPerformance(holdings, options = {}) {
  return request('POST', '/api/portfolio/performance', { holdings, ...options });
}

/** Your mix against BTC and ETH. weights add up to 1. Options: days. */
function getBenchmark(coins, weights, options = {}) {
  return request('GET', '/api/portfolio/benchmark', { coins, weights, ...options });
}

/** How your coins move together. Options: days. */
function getCorrelation(coins, options = {}) {
  return request('GET', '/api/portfolio/correlation', { coins, ...options });
}

/**
 * Gains and losses. transactions: [{date, type, asset, amount, price, fee}]. Options: year,
 * method.
 */
function getTaxReport(transactions, options = {}) {
  return request('POST', '/api/portfolio/tax-report', { transactions, ...options });
}

/** Your watchlist. Needs a key. Options: prices. */
function getWatchlist(options = {}) {
  return request('GET', '/api/watchlist', options);
}

/** Add a coin. */
function addToWatchlist(coinId, symbol, name) {
  return request('POST', '/api/watchlist', { coinId, symbol, name });
}

/** Remove a coin. */
function removeFromWatchlist(coinId) {
  return request('DELETE', '/api/watchlist', { coinId });
}

/** Current price moves and breaking news, or your rules. Options: userId. */
function getAlerts(options = {}) {
  return request('GET', '/api/alerts', options);
}

/** Alert on a price. condition: above, below, percent_up, percent_down. */
function createPriceAlert(userId, coinId, condition, threshold) {
  return request('POST', '/api/alerts', { type: 'price', userId, coinId, condition, threshold });
}

/** Alert on words in the news. */
function createKeywordAlert(userId, keywords) {
  return request('POST', '/api/alerts', { type: 'keyword', userId, keywords });
}

/** Delete an alert. */
function deleteAlert(alertId) {
  return request('DELETE', '/api/alerts', { alertId });
}

module.exports = {
  getPortfolioNews,
  getPerformance,
  getBenchmark,
  getCorrelation,
  getTaxReport,
  getWatchlist,
  addToWatchlist,
  removeFromWatchlist,
  getAlerts,
  createPriceAlert,
  createKeywordAlert,
  deleteAlert,
};

async function main() {
  const { portfolio } = await getPortfolioNews('btc,eth', { limit: 5 });
  for (const { token, newsCount } of portfolio) {
    if (token) console.log(`${token.symbol}: $${token.priceUsd}, ${newsCount} articles`);
  }

  const { alerts } = await getAlerts();
  for (const a of alerts.slice(0, 5)) console.log(a.title || a.name);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
