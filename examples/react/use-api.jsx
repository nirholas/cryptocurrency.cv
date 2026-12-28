/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

import { useCallback, useEffect, useState } from 'react';

/** Set VITE_CRYPTO_NEWS_URL to use your own server. */
export const BASE_URL = import.meta.env?.VITE_CRYPTO_NEWS_URL || 'https://cryptocurrency.cv';

/**
 * Load a GET endpoint. Pass null as the path to load nothing yet.
 *
 * No API key here: anything in browser code is public. When you have a key, call the API
 * from your own server and point BASE_URL at that server.
 *
 * refreshMs repeats the request while the page is open. Without a key, news and market
 * endpoints allow 120 requests an hour and most others 10 an hour from a browser, so keep
 * it at several minutes.
 */
export function useApi(path, { refreshMs = 0 } = {}) {
  const [state, setState] = useState({ data: null, error: null, loading: path !== null });

  const load = useCallback(
    async (signal) => {
      if (path === null) return;
      setState((s) => ({ ...s, loading: true }));
      try {
        const response = await fetch(BASE_URL + path, { signal });
        if (!response.ok) throw new Error(`The API answered ${response.status}`);
        const data = await response.json();
        setState({ data, error: null, loading: false });
      } catch (error) {
        if (!signal?.aborted) setState((s) => ({ ...s, error, loading: false }));
      }
    },
    [path],
  );

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    const timer = refreshMs > 0 && setInterval(() => load(controller.signal), refreshMs);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [load, refreshMs]);

  return { ...state, reload: () => load() };
}

/** Show loading and error states, then render children(data). */
export function Result({ result, children }) {
  if (result.data) return children(result.data);
  if (result.error) return <p role="alert">{result.error.message}</p>;
  return result.loading ? <p>Loading</p> : null;
}

export const usd = (value, digits = 0) =>
  value == null
    ? '-'
    : value.toLocaleString('en-US', {
        style: 'currency',
        currency: 'USD',
        notation: Math.abs(value) >= 1e6 ? 'compact' : 'standard',
        maximumFractionDigits: Math.abs(value) >= 1e6 ? 1 : digits,
      });

export const percent = (value) =>
  value == null ? '-' : `${value > 0 ? '+' : ''}${value.toFixed(2)}%`;
