/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

/** Same client as crypto-news-sdk.ts under its older name, plus a short demo. */
import { pathToFileURL } from 'node:url';

import { CryptoNewsAPI } from './crypto-news-sdk.js';

export * from './crypto-news-sdk.js';
export { CryptoNewsAPI as CryptoNewsClient, CryptoNewsAPI as default } from './crypto-news-sdk.js';

/** Run with: npm run build && npm start */
async function main() {
  const api = new CryptoNewsAPI({
    apiKey: process.env.CRYPTO_NEWS_API_KEY,
    baseUrl: process.env.CRYPTO_NEWS_URL,
  });

  for (const article of await api.news({ limit: 3 })) {
    console.log(`${article.source}: ${article.title}`);
  }

  const topics = await api.trending(5);
  console.log('Trending:', topics.map((t) => t.topic).join(', '));

  const prices = await api.prices(['bitcoin', 'ethereum']);
  for (const [coin, price] of Object.entries(prices)) {
    console.log(`${coin}: $${price.usd}`);
  }

  const { value, valueClassification } = await api.fearGreed();
  console.log(`Fear and Greed: ${value} (${valueClassification})`);

  const archive = await api.archive({
    startDate: '2021-11-08',
    endDate: '2021-11-12',
    ticker: 'BTC',
    limit: 1,
  });
  console.log(`BTC articles, 8 to 12 November 2021: ${archive.total}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
