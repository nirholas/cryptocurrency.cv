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
 * Live news with EventSource and /api/sse.
 *
 * Runs in a browser as it is. In Node.js run `npm install eventsource` first, or use
 * javascript/streaming.js, which needs no package.
 *
 * The server checks for new articles every 60 seconds and closes long connections.
 * EventSource connects again by itself.
 */

const API_URL = 'https://cryptocurrency.cv';

function connect(EventSourceClass, { categories = [], onNews, onBreaking }) {
  const query = categories.length ? `?categories=${categories.join(',')}` : '';
  const events = new EventSourceClass(`${API_URL}/api/sse${query}`);

  events.addEventListener('connected', () => console.log('Connected'));
  // Both events carry { articles, timestamp }. The breaking list is sent again on every check.
  events.addEventListener('news', (e) => onNews(JSON.parse(e.data).articles));
  events.addEventListener('breaking', (e) => onBreaking(JSON.parse(e.data).articles));
  events.onerror = () => console.log('Connection lost, retrying');
  return events;
}

async function main() {
  const EventSourceClass = globalThis.EventSource ?? (await import('eventsource')).EventSource;
  const seen = new Set();
  const print = (label) => (articles) => {
    for (const article of articles) {
      if (seen.has(article.link)) continue;
      seen.add(article.link);
      console.log(`${label} ${article.source}: ${article.title}\n  ${article.link}`);
    }
  };
  connect(EventSourceClass, { onNews: print('News'), onBreaking: print('Breaking') });
}

main().catch(console.error);
