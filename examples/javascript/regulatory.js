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
 * Regulation: rules, agencies and deadlines.
 *
 * Run: node regulatory.js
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
 * Regulatory events. Agencies: sec, cftc, esma, fca and others. Options: jurisdiction, agency,
 * impact, sector, days, limit, offset.
 */
function getEvents(options = {}) {
  return request('GET', '/api/regulatory', options);
}

/** Profile of every tracked jurisdiction. */
function getJurisdictions() {
  return request('GET', '/api/regulatory?action=jurisdictions');
}

/** Agencies that are tracked. */
function getAgencies() {
  return request('GET', '/api/regulatory?action=agencies');
}

/** Upcoming compliance deadlines. */
function getDeadlines() {
  return request('GET', '/api/regulatory?action=deadlines');
}

/** Overview of recent regulation. */
function getSummary() {
  return request('GET', '/api/regulatory?action=summary');
}

module.exports = {
  getEvents,
  getJurisdictions,
  getAgencies,
  getDeadlines,
  getSummary,
};

async function main() {
  const { data } = await getEvents({ agency: 'sec', days: 30, limit: 5 });
  console.log(`${data.pagination.total} SEC events in the last 30 days`);
  for (const e of data.events) console.log(`  [${e.impactLevel}] ${e.title}`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
