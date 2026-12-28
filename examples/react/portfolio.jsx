/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

/** Holdings kept in the browser, valued with live prices, with performance and news. */

import { useEffect, useState } from 'react';

import { BASE_URL, percent, Result, usd, useApi } from './use-api.jsx';
import { ArticleList } from './basic.jsx';

const STORAGE_KEY = 'crypto-news-example-holdings';

const EXAMPLE_HOLDINGS = [
  { coinId: 'bitcoin', symbol: 'BTC', amount: 0.5, buyPrice: 40_000, buyDate: '2024-01-15' },
  { coinId: 'ethereum', symbol: 'ETH', amount: 4, buyPrice: 2_500, buyDate: '2024-01-15' },
];

/** The API does not store portfolios, so they stay in localStorage. */
export function useHoldings() {
  const [holdings, setHoldings] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? EXAMPLE_HOLDINGS;
    } catch {
      return EXAMPLE_HOLDINGS;
    }
  });

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(holdings));
  }, [holdings]);

  return [holdings, setHoldings];
}

/** At most 3 different coins without a key. */
export function PortfolioValue({ holdings }) {
  const ids = [...new Set(holdings.map((h) => h.coinId))];
  const prices = useApi(ids.length ? `/api/prices?coins=${ids.join(',')}` : null);
  return (
    <Result result={prices}>
      {(data) => {
        const rows = holdings.map((h) => ({ ...h, value: h.amount * (data[h.coinId]?.usd ?? NaN) }));
        const value = rows.reduce((sum, row) => sum + row.value, 0);
        const cost = rows.reduce((sum, row) => sum + row.amount * row.buyPrice, 0);
        return (
          <div>
            <ul>
              {rows.map((row) => (
                <li key={row.coinId}>
                  {row.amount} {row.symbol}: {usd(row.value)}
                </li>
              ))}
            </ul>
            <p>
              Total {usd(value)} ({percent((value / cost - 1) * 100)} since purchase)
            </p>
          </div>
        );
      }}
    </Result>
  );
}

/** timeframe: 7d, 30d, 90d, 1y, ytd or all */
export function PortfolioPerformance({ holdings, timeframe = '30d' }) {
  const [result, setResult] = useState({ data: null, error: null, loading: true });
  const body = JSON.stringify({ holdings, timeframe });

  useEffect(() => {
    const controller = new AbortController();
    fetch(`${BASE_URL}/api/portfolio/performance`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      signal: controller.signal,
    })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error);
        setResult({ data, error: null, loading: false });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setResult({ data: null, error, loading: false });
      });
    return () => controller.abort();
  }, [body]);

  return (
    <Result result={result}>
      {(data) => (
        <p>
          {timeframe}: {percent(data.totalChangePercent)}, highest {usd(data.highValue)}, lowest{' '}
          {usd(data.lowValue)}
        </p>
      )}
    </Result>
  );
}

export function PortfolioNews({ holdings }) {
  const symbols = holdings.map((h) => h.symbol.toLowerCase()).join(',');
  const news = useApi(symbols ? `/api/portfolio?coins=${symbols}&limit=10` : null);
  return <Result result={news}>{(data) => <ArticleList articles={data.combinedFeed} />}</Result>;
}

export function Portfolio() {
  const [holdings, setHoldings] = useHoldings();
  return (
    <div>
      <PortfolioValue holdings={holdings} />
      <PortfolioPerformance holdings={holdings} />
      <PortfolioNews holdings={holdings} />
      <button onClick={() => setHoldings(EXAMPLE_HOLDINGS)}>Reset to the example</button>
    </div>
  );
}
