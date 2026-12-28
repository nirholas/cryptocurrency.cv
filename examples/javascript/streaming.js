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
 * Streaming: news, prices and market figures over Server-Sent Events.
 * The hosted API has no WebSocket endpoint.
 *
 * Run: node streaming.js [news|prices|market]
 */

const BASE_URL = process.env.CRYPTO_NEWS_URL || 'https://cryptocurrency.cv';
// Optional. Raises the limits; sold at https://cryptocurrency.cv/keys
const API_KEY = process.env.CRYPTO_NEWS_API_KEY;

/**
 * Read an event stream and call onEvent(name, data) for each event.
 * Resolves when the server closes the stream or the signal aborts.
 */
async function stream(path, onEvent, { signal } = {}) {
  const headers = { Accept: 'text/event-stream' };
  if (API_KEY) headers['X-API-Key'] = API_KEY;
  const response = await fetch(new URL(path, BASE_URL), { headers, signal });
  if (!response.ok) throw new Error(`${response.status} ${path}`);

  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for await (const chunk of response.body) {
      buffer += decoder.decode(chunk, { stream: true });
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop();
      for (const block of blocks) {
        const lines = block.split('\n');
        const name = lines.find((l) => l.startsWith('event:'))?.slice(6).trim() || 'message';
        const data = lines.filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).join('\n');
        if (data) onEvent(name, JSON.parse(data));
      }
    }
  } catch (error) {
    if (!signal?.aborted) throw error;
  }
}

/** Same as stream, but connects again after the server closes or the network drops. */
async function keepStreaming(path, onEvent, { signal, delayMs = 5000 } = {}) {
  while (!signal?.aborted) {
    try {
      await stream(path, onEvent, { signal });
    } catch (error) {
      if (signal?.aborted) return;
      console.error(`Stream lost: ${error.message}`);
    }
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
}

/** New articles, checked every 60 seconds. categories is an array, for example ['bitcoin']. */
function streamNews(onArticles, { categories = [], signal } = {}) {
  const query = categories.length ? `?categories=${categories.join(',')}` : '';
  return keepStreaming(
    `/api/sse${query}`,
    (name, data) => {
      if (name === 'news' || name === 'breaking') onArticles(data.articles, name);
    },
    { signal },
  );
}

/** Prices every 5 seconds: [{ symbol, price, change24h, timestamp }]. Takes CoinGecko ids. */
function streamPrices(coins, onPrices, { signal } = {}) {
  return keepStreaming(
    `/api/prices/stream?symbols=${coins.join(',')}`,
    (name, data) => name === 'price' && onPrices(data),
    { signal },
  );
}

/** Market cap, dominance, Fear and Greed and top coins every 30 seconds. */
function streamMarket(onMarket, { signal } = {}) {
  return keepStreaming(
    '/api/market/stream',
    (name, data) => name === 'market' && onMarket(data),
    { signal },
  );
}

module.exports = { stream, keepStreaming, streamNews, streamPrices, streamMarket };

if (require.main === module) {
  const controller = new AbortController();
  process.once('SIGINT', () => {
    controller.abort();
    process.exit(0);
  });
  const { signal } = controller;
  const kind = process.argv[2] || 'news';

  if (kind === 'prices') {
    streamPrices(['bitcoin', 'ethereum'], console.log, { signal });
  } else if (kind === 'market') {
    streamMarket(console.log, { signal });
  } else {
    streamNews(
      (articles, name) => {
        for (const a of articles) console.log(`[${name}] ${a.source}: ${a.title}`);
      },
      { signal },
    );
  }
}
