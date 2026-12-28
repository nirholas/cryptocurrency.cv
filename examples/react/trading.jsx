/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

/** News signals, funding rates, liquidations, order book and large transfers. */

import { percent, Result, usd, useApi } from './use-api.jsx';

/** Signals read from recent news. Not financial advice. */
export function Signals() {
  const signals = useApi('/api/signals?limit=20');
  return (
    <Result result={signals}>
      {(data) =>
        data.signals.length === 0 ? (
          <p>No signals right now</p>
        ) : (
          <ul>
            {data.signals.map((s) => (
              <li key={s.ticker}>
                {s.ticker}: {s.signal} ({s.confidence}%, {s.timeframe}). {s.reasoning}
              </li>
            ))}
          </ul>
        )
      }
    </Result>
  );
}

/** Funding rates of one perpetual contract on each exchange. */
export function FundingRates({ symbol = 'BTCUSDT' }) {
  const funding = useApi(`/api/funding?symbol=${symbol}`);
  return (
    <Result result={funding}>
      {({ data }) => (
        <ul>
          {data.rates.map((rate) => (
            <li key={rate.exchange}>
              {rate.exchange}: {percent(rate.fundingRateAnnualized)} a year
            </li>
          ))}
        </ul>
      )}
    </Result>
  );
}

export function Liquidations() {
  const liquidations = useApi('/api/liquidations');
  return (
    <Result result={liquidations}>
      {({ totals }) => (
        <p>
          Liquidated: {usd(totals.totalLongs)} long, {usd(totals.totalShorts)} short
        </p>
      )}
    </Result>
  );
}

/** Order book merged from several exchanges. */
export function OrderBook({ symbol = 'BTCUSDT', depth = 10 }) {
  const book = useApi(`/api/trading/orderbook?symbol=${symbol}&depth=${depth}`);
  return (
    <Result result={book}>
      {({ data }) => (
        <table>
          <caption>
            {data.symbol}, spread {data.spreadPercent.toFixed(3)}%
          </caption>
          <thead>
            <tr>
              <th>Bid size</th>
              <th>Bid</th>
              <th>Ask</th>
              <th>Ask size</th>
            </tr>
          </thead>
          <tbody>
            {data.bids.slice(0, depth).map((bid, i) => (
              <tr key={bid.price}>
                <td>{bid.quantity.toFixed(4)}</td>
                <td>{usd(bid.price, 2)}</td>
                <td>{usd(data.asks[i]?.price, 2)}</td>
                <td>{data.asks[i]?.quantity.toFixed(4)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Result>
  );
}

export function WhaleAlerts({ minUsd = 1_000_000 }) {
  const whales = useApi(`/api/whale-alerts?minValue=${minUsd}&limit=10`);
  return (
    <Result result={whales}>
      {(data) => (
        <ul>
          {data.alerts.map((alert) => (
            <li key={alert.id}>
              {alert.amount.toLocaleString('en-US')} {alert.symbol} ({usd(alert.amountUsd)}) from{' '}
              {alert.from.ownerType} to {alert.to.ownerType}
            </li>
          ))}
        </ul>
      )}
    </Result>
  );
}
