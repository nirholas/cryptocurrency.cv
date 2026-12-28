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
 * Feeds, archive and export: RSS, Atom, OPML, the archive from 2017 and file exports.
 *
 * Run: node feeds.js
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

/** Feed names for getRss and getAtom. */
function listFeeds() {
  return request('GET', '/api/feeds');
}

/** RSS feed (XML text). Options: feed, limit. */
function getRss(options = {}) {
  return request('GET', '/api/rss', options);
}

/** Atom feed (XML text). Options: feed, limit. */
function getAtom(options = {}) {
  return request('GET', '/api/atom', options);
}

/** All feeds as OPML, for a feed reader. */
function getOpml() {
  return request('GET', '/api/opml');
}

/**
 * Archived news. Give both dates (YYYY-MM-DD); it runs from September 2017 to December 2025.
 * Options: start_date, end_date, q, ticker, source, sentiment, limit, offset.
 */
function getArchive(options = {}) {
  return request('GET', '/api/archive', options);
}

/** Size and coverage of the archive. */
function getArchiveStats() {
  return request('GET', '/api/archive?stats=true');
}

/** News as a file. Formats: json, csv, ndjson. Options: format, from, to, limit. */
function exportNews(options = {}) {
  return request('GET', '/api/export?type=news&download=true', options);
}

/** Short API description for language models. */
function getLlmsTxt() {
  return request('GET', '/api/llms.txt');
}

module.exports = {
  listFeeds,
  getRss,
  getAtom,
  getOpml,
  getArchive,
  getArchiveStats,
  exportNews,
  getLlmsTxt,
};

async function main() {
  const rss = await getRss({ feed: 'bitcoin', limit: 5 });
  console.log(rss.slice(0, 200));

  const page = await getArchive({
    start_date: '2024-01-01',
    end_date: '2024-01-31',
    ticker: 'BTC',
    limit: 5,
  });
  console.log(`${page.total} archived BTC articles in January 2024`);
  for (const a of page.articles) console.log(`${a.pub_date.slice(0, 10)} ${a.title}`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
