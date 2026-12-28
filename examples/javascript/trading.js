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
 * Trading data: signals, funding, options, order books and large transfers.
 *
 * Run: node trading.js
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

/** Signals read from news. Not financial advice. Options: ticker, min_confidence, limit. */
function getSignals(options = {}) {
  return request('GET', '/api/signals', options);
}

/** Price gaps between exchanges. Options: symbol, exchange, minSpread, minProfit, limit. */
function getArbitrage(options = {}) {
  return request('GET', '/api/arbitrage', options);
}

/** Perpetual funding rates. Options: symbol, exchange, minSpread, limit. */
function getFunding(options = {}) {
  return request('GET', '/api/funding', options);
}

/** Funding history of one pair on one exchange. Options: exchange, limit. */
function getFundingHistory(symbol, options = {}) {
  return request('GET', `/api/funding/history/${encodeURIComponent(symbol)}`, options);
}

/** Funding overview. */
function getFundingDashboard() {
  return request('GET', '/api/funding/dashboard');
}

/** Open interest across exchanges. Options: symbol. */
function getOpenInterest(options = {}) {
  return request('GET', '/api/derivatives/aggregated/open-interest', options);
}

/** Funding and basis opportunities. */
function getDerivativesOpportunities() {
  return request('GET', '/api/derivatives/opportunities');
}

/** Recent forced liquidations. */
function getLiquidations() {
  return request('GET', '/api/liquidations');
}

/**
 * Options for BTC or ETH. Views: summary, dashboard, flow, surface, maxpain, gamma. Options:
 * coin, view, expiry, limit.
 */
function getOptions(options = {}) {
  return request('GET', '/api/options', options);
}

/** Order book merged across exchanges. Options: symbol, exchanges, depth, market. */
function getOrderbook(options = {}) {
  return request('GET', '/api/orderbook', options);
}

/** Large BTC and ETH transfers. minValue is in USD. Options: blockchain, minValue, limit. */
function getWhaleAlerts(options = {}) {
  return request('GET', '/api/whale-alerts', options);
}

/** Upcoming token unlocks. Options: project, days, limit. */
function getUnlocks(options = {}) {
  return request('GET', '/api/unlocks', options);
}

/** Fear and Greed strategy replayed over past prices. Options: strategy, asset, start, end, capital. */
function runBacktest(options = {}) {
  return request('GET', '/api/backtest', options);
}

module.exports = {
  getSignals,
  getArbitrage,
  getFunding,
  getFundingHistory,
  getFundingDashboard,
  getOpenInterest,
  getDerivativesOpportunities,
  getLiquidations,
  getOptions,
  getOrderbook,
  getWhaleAlerts,
  getUnlocks,
  runBacktest,
};

async function main() {
  const { signals } = await getSignals({ limit: 20 });
  for (const s of signals) console.log(`${s.ticker}: ${s.signal} (${s.confidence}%)`);

  const { data } = await getFunding({ symbol: 'BTCUSDT' });
  for (const r of data.rates) {
    console.log(`${r.exchange}: ${r.fundingRateAnnualized.toFixed(2)}% a year`);
  }

  const { totals } = await getLiquidations();
  console.log(`Liquidated: $${Math.round(totals.totalUsd)}`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
