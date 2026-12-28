/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

/**
 * DefiLlama Unlocks Adapter — Token Unlock Schedule Data
 *
 * Cliff unlocks of the next 30 days, from the same download /api/unlocks uses
 * (see getUnlockFeed). DefiLlama's own /emissions endpoints are Pro-only or gone.
 *
 * No API key required.
 *
 * @module providers/adapters/token-unlocks/defillama-unlocks
 */

import type { DataProvider, FetchParams, RateLimitConfig } from "../../types";
import type { TokenUnlockEvent } from "./types";
import { getUnlockFeed } from "@/lib/apis/tokenunlocks";

const WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

const RATE_LIMIT: RateLimitConfig = {
  maxRequests: 30,
  windowMs: 60_000,
};

export const defillamaUnlocksAdapter: DataProvider<TokenUnlockEvent[]> = {
  name: "defillama-unlocks",
  description: "DefiLlama — Token unlock schedules and cliff vesting (free, no key)",
  priority: 1,
  weight: 0.6,
  rateLimit: RATE_LIMIT,
  capabilities: ["token-unlocks"],

  async fetch(params: FetchParams): Promise<TokenUnlockEvent[]> {
    const { source, projects } = await getUnlockFeed();
    if (source !== "defillama") {
      throw new Error("DefiLlama unlock data is unavailable");
    }

    const until = Date.now() + WINDOW_MS;
    const timestamp = new Date().toISOString();

    return projects
      .flatMap((project) =>
        project.events
          .filter((event) => Date.parse(event.date) <= until)
          .map((event): TokenUnlockEvent => ({
            name: project.name,
            symbol: project.symbol,
            unlockDate: event.date,
            unlockValueUsd: event.valueUsd ?? 0,
            unlockTokens: event.amount ?? 0,
            unlockPctCirculating: event.percentOfCirculating ?? 0,
            unlockPctTotal: project.maxSupply
              ? ((event.amount ?? 0) / project.maxSupply) * 100
              : 0,
            price: project.price ?? 0,
            marketCap: project.marketCap ?? 0,
            unlockCategory:
              event.allocations?.map((a) => a.recipient).join(", ") || "unknown",
            coingeckoId: project.geckoId ?? undefined,
            source: "defillama-unlocks",
            timestamp,
          })),
      )
      .sort(
        (a, b) =>
          a.unlockDate.localeCompare(b.unlockDate) || b.unlockValueUsd - a.unlockValueUsd,
      )
      .slice(0, params.limit ?? 50);
  },

  async healthCheck(): Promise<boolean> {
    return (await getUnlockFeed()).source === "defillama";
  },

  validate(data: TokenUnlockEvent[]): boolean {
    return Array.isArray(data) && data.length > 0;
  },
};
