/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * Connect-time address pinning for {@link safeFetch} on Cloudflare Workers.
 *
 * Replaces `safe-fetch-dispatcher.ts` in the Workers build. Workers' `fetch`
 * takes no dispatcher and opens its own sockets, so pinning is the runtime's
 * job: `wrangler.jsonc` sets the `global_fetch_strictly_public` compatibility
 * flag, which makes every outbound `fetch` refuse private and reserved
 * addresses at connect time, including a name that rebinds after the check in
 * `assertPublicUrl`. The per-hop `assertPublicUrl` checks in `safeFetch` run
 * unchanged on both platforms.
 *
 * @module lib/safe-fetch-dispatcher.workers
 */

import type { LookupFunction } from 'node:net';

/** Where connect-time pinning comes from on this platform. */
export const CONNECT_GUARD = 'global_fetch_strictly_public' as const;

/** No dispatcher: the runtime enforces public-only connections for every `fetch`. */
export function createPinnedDispatcher(_lookup: LookupFunction): undefined {
  return undefined;
}

/** The runtime's own `fetch`, looked up per call. */
export const pinnedFetch: typeof fetch = (input, init) => globalThis.fetch(input, init);
