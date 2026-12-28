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
 * Macro: rates, currencies, global figures and predictions.
 *
 * Run: node macro.js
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

/** Headline indicators with a risk-appetite reading. */
function getMacro() {
  return request('GET', '/api/macro');
}

/** Selected indicators, comma-separated. Options: indicators, period. */
function getIndicators(options = {}) {
  return request('GET', '/api/macro/indicators', options);
}

/** Federal Reserve data. */
function getFedData() {
  return request('GET', '/api/macro/fed');
}

/** US dollar index. Options: days. */
function getDxy(options = {}) {
  return request('GET', '/api/macro/dxy', options);
}

/** How crypto moves with other markets. */
function getMacroCorrelations() {
  return request('GET', '/api/macro/correlations');
}

/** Risk-on or risk-off reading. */
function getRiskAppetite() {
  return request('GET', '/api/macro/risk-appetite');
}

/** Exchange rates against BTC. */
function getExchangeRates() {
  return request('GET', '/api/exchange-rates');
}

/** Convert an amount. Options: amount. */
function convertCurrency(from, to, options = {}) {
  return request('GET', '/api/exchange-rates/convert', { from, to, ...options });
}

/**
 * Upcoming events. Categories: conference, upgrade, macro, halving, unlock. Options: days,
 * category, importance, limit.
 */
function getEvents(options = {}) {
  return request('GET', '/api/events', options);
}

/** Prediction market questions about a coin. Options: coin, timeframe. */
function getPredictions(options = {}) {
  return request('GET', '/api/predictions', options);
}

/** Forecast for a coin. Horizons: 1h, 4h, 1d, 3d, 1w, 2w, 1m. Options: horizon. */
function getForecast(asset, options = {}) {
  return request('GET', '/api/forecast', { asset, ...options });
}

module.exports = {
  getMacro,
  getIndicators,
  getFedData,
  getDxy,
  getMacroCorrelations,
  getRiskAppetite,
  getExchangeRates,
  convertCurrency,
  getEvents,
  getPredictions,
  getForecast,
};

async function main() {
  const { indicators, riskAppetite } = await getMacro();
  for (const i of indicators) console.log(`${i.name}: ${i.value} ${i.unit}`);
  console.log(`Risk appetite: ${riskAppetite.label} (${riskAppetite.score})`);

  const { events } = await getEvents({ days: 60, limit: 5 });
  for (const e of events) console.log(`${e.date.slice(0, 10)} ${e.title}`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
