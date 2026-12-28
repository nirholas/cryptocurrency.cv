/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

/** Prices, a price chart, Fear and Greed and the largest coins. */

import { useState } from 'react';

import { percent, Result, usd, useApi } from './use-api.jsx';

/** Takes CoinGecko ids. At most 3 coins without a key. */
export function Prices({ coins = ['bitcoin', 'ethereum', 'solana'] }) {
  const prices = useApi(`/api/prices?coins=${coins.join(',')}`, { refreshMs: 5 * 60_000 });
  return (
    <Result result={prices}>
      {(data) => (
        <ul>
          {Object.entries(data).map(([id, price]) => (
            <li key={id}>
              {id}: {usd(price.usd, 2)} ({percent(price.usd_24h_change)} in 24h)
            </li>
          ))}
        </ul>
      )}
    </Result>
  );
}

export function PriceChart({ coin = 'bitcoin' }) {
  const [days, setDays] = useState(30);
  const candles = useApi(`/api/market/ohlc/${coin}?days=${days}`);
  return (
    <div>
      {[7, 30, 90, 365].map((n) => (
        <button key={n} onClick={() => setDays(n)} disabled={n === days}>
          {n} days
        </button>
      ))}
      <Result result={candles}>{(data) => <Line values={data.map((c) => c.close)} />}</Result>
    </div>
  );
}

function Line({ values }) {
  const low = Math.min(...values);
  const range = Math.max(...values) - low || 1;
  const points = values.map(
    (value, i) => `${(i / (values.length - 1)) * 600},${190 - ((value - low) / range) * 180}`,
  );
  return (
    <svg viewBox="0 0 600 200" width="100%" role="img" aria-label="Closing prices">
      <polyline points={points.join(' ')} fill="none" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

export function FearAndGreed() {
  const index = useApi('/api/fear-greed?days=7');
  return (
    <Result result={index}>
      {({ current }) => (
        <p>
          Fear and Greed: <meter min="0" max="100" value={current.value} /> {current.value} (
          {current.valueClassification})
        </p>
      )}
    </Result>
  );
}

export function TopCoins({ limit = 10 }) {
  const coins = useApi(`/api/market/coins?limit=${limit}`);
  return (
    <Result result={coins}>
      {(data) => (
        <table>
          <thead>
            <tr>
              <th>Coin</th>
              <th>Price</th>
              <th>24h</th>
              <th>Market cap</th>
            </tr>
          </thead>
          <tbody>
            {data.coins.map((coin) => (
              <tr key={coin.id}>
                <td>{coin.name}</td>
                <td>{usd(coin.current_price, 2)}</td>
                <td>{percent(coin.price_change_percentage_24h)}</td>
                <td>{usd(coin.market_cap)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Result>
  );
}
