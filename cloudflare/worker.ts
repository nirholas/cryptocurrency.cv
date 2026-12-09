/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * Cloudflare Workers entry point (`main` in `wrangler.jsonc`).
 *
 * Wraps the OpenNext worker that `bun run cf:build` writes to `.open-next/`:
 * requests go straight to it, Cron Triggers run the `vercel.json` cron routes
 * through it (see `./cron`), and the Durable Object classes the bindings in
 * `wrangler.jsonc` name are exported from here: OpenNext's cache objects and the
 * liquidation stream collector (`./liquidation-stream`).
 *
 * @module cloudflare/worker
 */

// @ts-ignore: exists only after `bun run cf:build` (wrangler bundles it), so it may or may not resolve here
import openNextWorker from '../.open-next/worker.js';
import vercelConfig from '../vercel.json';

import { runCron, type CronEnv, type CronJob } from './cron';

export { LiquidationStreamCollector } from './liquidation-stream';

// @ts-ignore: exists only after `bun run cf:build` (wrangler bundles it), so it may or may not resolve here
export { BucketCachePurge, DOQueueHandler, DOShardedTagCache } from '../.open-next/worker.js';

interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

interface ScheduledControllerLike {
  cron: string;
  scheduledTime: number;
}

interface OpenNextWorker {
  fetch(request: Request, env: unknown, ctx: ExecutionContextLike): Promise<Response>;
}

const app = openNextWorker as OpenNextWorker;
const cronJobs = (vercelConfig as { crons?: CronJob[] }).crons ?? [];

export default {
  fetch(request: Request, env: CronEnv, ctx: ExecutionContextLike): Promise<Response> {
    return app.fetch(request, env, ctx);
  },

  async scheduled(controller: ScheduledControllerLike, env: CronEnv, ctx: ExecutionContextLike): Promise<void> {
    await runCron(controller.cron, cronJobs, env, (request) => app.fetch(request, env, ctx));
  },
};
