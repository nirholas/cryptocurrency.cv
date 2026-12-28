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
 * News: headlines, search, sources and topics.
 *
 * Run: node news.js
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

/**
 * Latest headlines. At most 3 without a key. Options: limit, page, category, source, from, to,
 * sort, lang.
 */
function getNews(options = {}) {
  return request('GET', '/api/news', options);
}

/**
 * Headlines in other languages, for example language "ko". Options: language, region,
 * translate, limit.
 */
function getInternationalNews(options = {}) {
  return request('GET', '/api/news/international', options);
}

/** News categories with their source counts. */
function getCategories() {
  return request('GET', '/api/news/categories');
}

/** Bitcoin headlines. Options: limit, lang. */
function getBitcoinNews(options = {}) {
  return request('GET', '/api/bitcoin', options);
}

/** DeFi headlines. Options: limit, lang. */
function getDefiNews(options = {}) {
  return request('GET', '/api/defi', options);
}

/** Articles from the last two hours. Options: limit, priority, lang. */
function getBreakingNews(options = {}) {
  return request('GET', '/api/breaking', options);
}

/**
 * Search recent headlines and descriptions. Past dates are in the archive. Options: limit,
 * semantic, lang.
 */
function searchNews(q, options = {}) {
  return request('GET', '/api/search', { q, ...options });
}

/** Topics by number of mentions. Options: limit, hours. */
function getTrending(options = {}) {
  return request('GET', '/api/trending', options);
}

/**
 * News sources. Use a source's key as the source filter. Options: category, tier, search, page,
 * limit.
 */
function getSources(options = {}) {
  return request('GET', '/api/sources', options);
}

/** Digest of the last 6h, 12h or 24h. Options: period, format. */
function getDigest(options = {}) {
  return request('GET', '/api/digest', options);
}

/** Topic tags. Options: category, sort. */
function getTags(options = {}) {
  return request('GET', '/api/tags', options);
}

/** Articles for one tag. */
function getTagArticles(slug) {
  return request('GET', `/api/tags/${encodeURIComponent(slug)}`);
}

/** Title, author and date read from an article page. */
function extractArticle(url) {
  return request('POST', '/api/news/extract', { url });
}

module.exports = {
  getNews,
  getInternationalNews,
  getCategories,
  getBitcoinNews,
  getDefiNews,
  getBreakingNews,
  searchNews,
  getTrending,
  getSources,
  getDigest,
  getTags,
  getTagArticles,
  extractArticle,
};

async function main() {
  const { articles } = await getNews({ limit: 3 });
  for (const a of articles) console.log(`${a.source}: ${a.title}\n  ${a.link}`);

  const { trending } = await getTrending({ limit: 5 });
  console.log('Trending:', trending.map((t) => `${t.topic} (${t.count})`).join(', '));

  const found = await searchNews('ethereum etf', { limit: 3 });
  console.log(`Search: ${found.totalCount} articles about "ethereum etf"`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
