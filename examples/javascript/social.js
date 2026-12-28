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
 * Social data: sentiment, narratives and influencers.
 *
 * Run: node social.js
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

/** Social sentiment for a coin symbol. Options: coin. */
function getSocialSentiment(options = {}) {
  return request('GET', '/api/social/sentiment', options);
}

/** Narratives gaining attention. */
function getTrendingNarratives() {
  return request('GET', '/api/social/trending-narratives');
}

/**
 * Data from every connected social source. Views: full, trends, metrics, messages. Options:
 * view, symbols, platform, limit.
 */
function getSocialOverview(options = {}) {
  return request('GET', '/api/social', options);
}

/** Social metrics of one coin symbol. */
function getSocialCoin(symbol) {
  return request('GET', `/api/social/coins/${encodeURIComponent(symbol)}`);
}

/** Sentiment of the accounts in an X list. Options: list. */
function getXSentiment(options = {}) {
  return request('GET', '/api/social/x/sentiment', options);
}

/** X lists that can be read. */
function getXLists() {
  return request('GET', '/api/social/x/lists');
}

/** Influencers with a track record. Options: platform, ticker, sortBy, minCalls, limit. */
function getInfluencers(options = {}) {
  return request('GET', '/api/influencers', options);
}

/** Community size of a coin. */
function getCoinCommunity(coinId) {
  return request('GET', `/api/market/coins/${encodeURIComponent(coinId)}/community`);
}

/** Developer activity of a coin. */
function getCoinDevelopers(coinId) {
  return request('GET', `/api/market/coins/${encodeURIComponent(coinId)}/developer`);
}

module.exports = {
  getSocialSentiment,
  getTrendingNarratives,
  getSocialOverview,
  getSocialCoin,
  getXSentiment,
  getXLists,
  getInfluencers,
  getCoinCommunity,
  getCoinDevelopers,
};

async function main() {
  const { coin } = await getSocialSentiment({ coin: 'btc' });
  if (coin) console.log(`${coin.symbol}: ${coin.sentimentLabel}, ${coin.mentions} mentions`);

  const { narratives } = await getTrendingNarratives();
  for (const n of narratives) console.log(`${n.label}: ${n.article_count} articles, ${n.momentum}`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
