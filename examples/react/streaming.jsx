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
 * Live news and prices over Server-Sent Events. The hosted API has no WebSocket endpoint.
 *
 * EventSource connects again by itself when the server closes the stream.
 */

import { useEffect, useState } from 'react';

import { BASE_URL, percent, usd } from './use-api.jsx';
import { ArticleList } from './basic.jsx';

/** Listen to a stream. handlers maps event names to functions and must not change. */
export function useEventStream(path, handlers) {
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    const source = new EventSource(BASE_URL + path);
    source.onopen = () => setConnected(true);
    source.onerror = () => setConnected(false);
    for (const [name, handler] of Object.entries(handlers)) {
      source.addEventListener(name, (event) => handler(JSON.parse(event.data)));
    }
    return () => source.close();
  }, [path, handlers]);

  return connected;
}

/** Articles from /api/sse, which checks for new ones every 60 seconds. */
export function LiveNews({ max = 50 }) {
  const [articles, setArticles] = useState([]);
  const [handlers] = useState(() => {
    const add = (data) =>
      setArticles((old) => {
        const seen = new Set(old.map((a) => a.link));
        return [...data.articles.filter((a) => !seen.has(a.link)), ...old].slice(0, max);
      });
    return { news: add, breaking: add };
  });
  const connected = useEventStream('/api/sse', handlers);

  return (
    <div>
      <p>{connected ? 'Connected' : 'Connecting'}</p>
      <ArticleList articles={articles} />
    </div>
  );
}

/** Prices from /api/prices/stream. Takes CoinGecko ids. */
export function LivePrices({ coins = ['bitcoin', 'ethereum'] }) {
  const [prices, setPrices] = useState([]);
  const [handlers] = useState({ price: setPrices });
  const connected = useEventStream(`/api/prices/stream?symbols=${coins.join(',')}`, handlers);

  return (
    <div>
      <p>{connected ? 'Connected' : 'Connecting'}</p>
      <ul>
        {prices.map((p) => (
          <li key={p.symbol}>
            {p.symbol}: {usd(p.price, 2)} ({percent(p.change24h)} in 24h)
          </li>
        ))}
      </ul>
    </div>
  );
}
