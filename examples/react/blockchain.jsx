/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

/** Ethereum gas, layer 2 networks, Bitcoin and token unlocks. */

import { percent, Result, usd, useApi } from './use-api.jsx';

export function GasPrices() {
  const gas = useApi('/api/gas', { refreshMs: 10 * 60_000 });
  return (
    <Result result={gas}>
      {(data) => (
        <ul>
          {['low', 'medium', 'high'].map((speed) => (
            <li key={speed}>
              {speed}: {data[speed].gwei.toFixed(2)} gwei
            </li>
          ))}
        </ul>
      )}
    </Result>
  );
}

export function Layer2() {
  const l2 = useApi('/api/l2');
  return (
    <Result result={l2}>
      {(data) => (
        <div>
          <p>Value on layer 2: {usd(data.totalTvl)}</p>
          <ul>
            {data.topProjects.map((project) => (
              <li key={project.id}>
                {project.name}: {usd(project.tvl)} ({percent(project.tvlChange7d)} in 7 days)
              </li>
            ))}
          </ul>
        </div>
      )}
    </Result>
  );
}

export function TokenUnlocks() {
  const unlocks = useApi('/api/unlocks?limit=10');
  return (
    <Result result={unlocks}>
      {(data) => (
        <ul>
          {data.unlocks.map(({ id, name, nextUnlock }) => (
            <li key={id}>
              {name}: {usd(nextUnlock.valueUsd)} on{' '}
              {new Date(nextUnlock.date).toLocaleDateString()}
            </li>
          ))}
        </ul>
      )}
    </Result>
  );
}
