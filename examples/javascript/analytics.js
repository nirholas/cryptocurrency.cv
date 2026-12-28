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
 * News analytics: volume, sources, headline changes and anomalies.
 *
 * Run: node analytics.js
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

/** Articles per source, category and hour. */
function getStats() {
  return request('GET', '/api/stats');
}

/** Headlines that were rewritten after publication. Options: hours, changesOnly. */
function getHeadlineChanges(options = {}) {
  return request('GET', '/api/analytics/headlines', options);
}

/** Unusual patterns in the news flow. Options: hours, severity. */
function getAnomalies(options = {}) {
  return request('GET', '/api/analytics/anomalies', options);
}

/** Credibility of sources. sortBy: score, accuracy, timeliness. Options: source, sortBy. */
function getCredibility(options = {}) {
  return request('GET', '/api/analytics/credibility', options);
}

/** News next to on-chain events. Options: hours. */
function getNewsOnchain(options = {}) {
  return request('GET', '/api/analytics/news-onchain', options);
}

/** Effect of news events on prices. Options: asset, type, limit. */
function getCausality(options = {}) {
  return request('GET', '/api/analytics/causality', options);
}

/** Topics with little coverage. Periods: 24h, 7d, 30d. Options: period, severity, topic. */
function getCoverageGaps(options = {}) {
  return request('GET', '/api/coverage-gap', options);
}

/** Articles grouped into events, with the outlet that was first. Options: limit, category. */
function getStories(options = {}) {
  return request('GET', '/api/stories', options);
}

/** Outlets ranked by how often they were first. Options: limit, category. */
function getSourceLeaderboard(options = {}) {
  return request('GET', '/api/sources/leaderboard', options);
}

/** Which feeds are answering. Options: status, category. */
function getSourceHealth(options = {}) {
  return request('GET', '/api/sources/health', options);
}

module.exports = {
  getStats,
  getHeadlineChanges,
  getAnomalies,
  getCredibility,
  getNewsOnchain,
  getCausality,
  getCoverageGaps,
  getStories,
  getSourceLeaderboard,
  getSourceHealth,
};

async function main() {
  const { summary, bySource } = await getStats();
  console.log(`${summary.totalArticles} articles from ${summary.activeSources} sources`);
  for (const s of bySource.slice(0, 5)) console.log(`  ${s.source}: ${s.articleCount}`);

  const { stories } = await getStories({ limit: 5 });
  for (const s of stories) {
    const first = s.originator ? s.originator.source : 'unknown';
    console.log(`${s.title}\n  first: ${first}, outlets: ${s.outletCount}`);
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
