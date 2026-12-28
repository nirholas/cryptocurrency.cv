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
 * A tour of the API: one call from most of the example files.
 *
 * Run: node complete-api.js
 *
 * Anonymous callers get 120 requests an hour on news, prices and market routes
 * and 20 an hour on the rest, so run it sparingly without a key.
 */

const { news, ai, market, trading, defi, macro, feeds } = require('./index');

const steps = {
  'Latest news': async () => (await news.getNews({ limit: 3 })).articles.map((a) => a.title),
  'Trending topics': async () => (await news.getTrending({ limit: 5 })).trending.map((t) => t.topic),
  Prices: () => market.getPrices('bitcoin,ethereum'),
  'Fear and Greed': async () => (await market.getFearGreed({ days: 1 })).current,
  'BTC sentiment': async () => (await ai.getSentiment({ asset: 'BTC' })).distribution,
  Signals: async () => (await trading.getSignals()).signals.map((s) => `${s.ticker}: ${s.signal}`),
  'Whale alerts': async () => (await trading.getWhaleAlerts({ limit: 5 })).summary.totalTransactions,
  'DeFi value locked': async () => (await defi.getDefiSummary()).totalTvl,
  'Risk appetite': async () => (await macro.getMacro()).riskAppetite.label,
  'Archive size': async () => (await feeds.getArchiveStats()).stats.total_articles,
};

async function main() {
  for (const [name, run] of Object.entries(steps)) {
    try {
      console.log(`${name}:`, await run());
    } catch (error) {
      console.error(`${name}: ${error.message}`);
    }
  }
}

if (require.main === module) main();
