/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * Connect-time address pinning for {@link safeFetch} on Node.js hosts.
 *
 * Returns an undici dispatcher whose `lookup` refuses private answers, so the
 * address that was checked is the address that is dialled (DNS rebinding is
 * refused before any byte is sent). The Cloudflare Workers build replaces this
 * module with `safe-fetch-dispatcher.workers.ts`.
 *
 * The dispatcher must be driven by the `fetch` of the same undici package. Node's
 * global `fetch` is its own bundled undici (7.x on Node 24), and a dispatcher from
 * a different major rejects its requests ("invalid onRequestStart method"), which
 * made every safeFetch call fail once the dependency moved to undici 8.
 *
 * @module lib/safe-fetch-dispatcher
 */

import type { LookupFunction } from 'node:net';
import { Agent, fetch as undiciFetch } from 'undici';

/** Where connect-time pinning comes from on this platform. */
export const CONNECT_GUARD = 'undici-lookup' as const;

/** An undici dispatcher that resolves every connection through `lookup`. */
export function createPinnedDispatcher(lookup: LookupFunction): Agent {
  return new Agent({ connect: { lookup } });
}

/** The `fetch` that understands {@link createPinnedDispatcher}'s dispatcher. */
export const pinnedFetch = undiciFetch as unknown as typeof fetch;
