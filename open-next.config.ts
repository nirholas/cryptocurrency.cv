/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * OpenNext configuration for the Cloudflare Workers deployment.
 *
 * Only `bun run cf:build` reads this file; Vercel, Docker, Cloud Run and
 * Railway builds ignore it. Each override is backed by a binding declared in
 * `wrangler.jsonc`.
 *
 * @see https://opennext.js.org/cloudflare/caching
 */

import { defineCloudflareConfig } from '@opennextjs/cloudflare';
import r2IncrementalCache from '@opennextjs/cloudflare/overrides/incremental-cache/r2-incremental-cache';
import { withRegionalCache } from '@opennextjs/cloudflare/overrides/incremental-cache/regional-cache';
import doQueue from '@opennextjs/cloudflare/overrides/queue/do-queue';
import doShardedTagCache from '@opennextjs/cloudflare/overrides/tag-cache/do-sharded-tag-cache';

export default defineCloudflareConfig({
  // ISR and fetch-cache entries live in R2, fronted by the colo's Cache API so
  // hot pages are served without an R2 read.
  incrementalCache: withRegionalCache(r2IncrementalCache, { mode: 'long-lived' }),
  // Stale pages are regenerated once, in a Durable Object, however many
  // requests hit them at the same time.
  queue: doQueue,
  // On-demand revalidation (revalidateTag / revalidatePath).
  tagCache: doShardedTagCache({ baseShardSize: 12, regionalCache: true }),
  // Serve cached ISR/SSG responses before the Next server boots.
  enableCacheInterception: true,
});
