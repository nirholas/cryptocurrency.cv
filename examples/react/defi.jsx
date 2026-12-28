/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

/** Value locked, yields, stablecoins and DEX volume. */

import { percent, Result, usd, useApi } from './use-api.jsx';

export function DefiSummary() {
  const summary = useApi('/api/defi/summary');
  return (
    <Result result={summary}>
      {(data) => (
        <div>
          <p>Value locked: {usd(data.totalTvl)}</p>
          <ol>
            {data.topProtocols.slice(0, 10).map((protocol) => (
              <li key={protocol.name}>
                {protocol.name}: {usd(protocol.tvl)}
              </li>
            ))}
          </ol>
        </div>
      )}
    </Result>
  );
}

export function Yields({ stablecoinsOnly = false }) {
  const pools = useApi(`/api/defi/yields?limit=10${stablecoinsOnly ? '&stable=true' : ''}`);
  return (
    <Result result={pools}>
      {(data) => (
        <ul>
          {data.map((pool) => (
            <li key={pool.pool ?? `${pool.project}-${pool.chain}-${pool.symbol}`}>
              {pool.project} {pool.symbol} on {pool.chain}: {percent(pool.apy)}
            </li>
          ))}
        </ul>
      )}
    </Result>
  );
}

export function Stablecoins() {
  const stablecoins = useApi('/api/stablecoins?limit=10');
  return (
    <Result result={stablecoins}>
      {({ data }) => (
        <ul>
          {data.map((coin) => (
            <li key={coin.symbol}>
              {coin.symbol}: {usd(coin.price, 4)}, {usd(coin.circulatingUsd)} in circulation
            </li>
          ))}
        </ul>
      )}
    </Result>
  );
}

export function DexVolumes() {
  const volumes = useApi('/api/dex-volumes?limit=10');
  return (
    <Result result={volumes}>
      {(data) => (
        <div>
          <p>DEX volume in 24h: {usd(data.totalVolume24h)}</p>
          <ol>
            {data.protocols.map((dex) => (
              <li key={dex.defiLlamaId}>
                {dex.displayName}: {usd(dex.total24h)}
              </li>
            ))}
          </ol>
        </div>
      )}
    </Result>
  );
}
