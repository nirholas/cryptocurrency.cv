/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * Risk appetite score shared by the macro adapters.
 *
 * @module providers/adapters/macro/risk-appetite
 */

import type { MacroData } from './types';

type RiskAppetite = NonNullable<MacroData['riskAppetite']>;

const WEIGHTS = { vix: 0.3, dxy: 0.2, yieldSpread: 0.2, equityMomentum: 0.3 };

export const clampScore = (value: number) => Math.max(0, Math.min(100, value));

/** 100 at a VIX of 10 or less, 0 at 50. */
export const vixScore = (vix: number) => clampScore(100 - (vix - 10) * 2.5);

/** 50 for a flat day, 10 points per percent of the S&P 500. */
export const equityScore = (changePercent: number) => clampScore(50 + changePercent * 10);

/**
 * Weighted mean of the components (0 risk-off to 100 risk-on) that are known. A
 * missing one is null and left out: counting it as a neutral 50 pulled every
 * score to the middle and showed a reading nobody had made. Undefined when
 * nothing is known.
 */
export function riskAppetite(components: RiskAppetite['components']): RiskAppetite | undefined {
  let total = 0;
  let weight = 0;
  for (const key of Object.keys(WEIGHTS) as Array<keyof typeof WEIGHTS>) {
    const value = components[key];
    if (value === null) continue;
    total += value * WEIGHTS[key];
    weight += WEIGHTS[key];
  }
  if (weight === 0) return undefined;
  const score = Math.round(total / weight);
  return {
    score,
    label: score < 35 ? 'risk-off' : score > 65 ? 'risk-on' : 'neutral',
    components,
  };
}
