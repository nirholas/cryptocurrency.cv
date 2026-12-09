/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * Cron Triggers for the Cloudflare Workers deployment.
 *
 * The schedule lives in one place, the `crons` array of `vercel.json`, which
 * Vercel reads directly. `wrangler.jsonc` lists the same expressions under
 * `triggers.crons` (a test keeps the two equal), and the Worker's `scheduled`
 * handler maps the firing expression back to its route and calls the Next
 * handler in-process with `Authorization: Bearer $CRON_SECRET`, the same
 * credential the cron routes already accept from Vercel and Cloud Scheduler.
 *
 * @module cloudflare/cron
 */

export interface CronJob {
  path: string;
  schedule: string;
}

export interface CronEnv {
  CRON_SECRET?: string;
  /** Public origin of the deployment, e.g. `https://cryptocurrency.cv` (a bare host is accepted too). */
  NEXT_PUBLIC_APP_URL?: string;
}

/** Route paths due when the trigger with expression `schedule` fires. */
export function cronPathsFor(schedule: string, jobs: readonly CronJob[]): string[] {
  return jobs.filter((job) => job.schedule === schedule).map((job) => job.path);
}

/** Absolute URL a cron request is addressed to; the host is the deployment's own. */
export function cronRequestUrl(path: string, env: CronEnv): string {
  const host = (env.NEXT_PUBLIC_APP_URL || 'cryptocurrency.cv').replace(/^https?:\/\//, '').replace(/\/+$/, '');
  return new URL(path, `https://${host}`).toString();
}

/** Build the authenticated request a cron trigger sends to its route. */
export function buildCronRequest(path: string, env: CronEnv): Request {
  if (!env.CRON_SECRET) {
    throw new Error(`CRON_SECRET is not set, so ${path} would refuse the call: run \`wrangler secret put CRON_SECRET\``);
  }
  return new Request(cronRequestUrl(path, env), {
    method: 'GET',
    headers: {
      authorization: `Bearer ${env.CRON_SECRET}`,
      'user-agent': 'cloudflare-cron',
    },
  });
}

/**
 * Run every route due for `schedule` through `fetchHandler` (the Next app) and
 * throw if any of them failed, so the trigger is reported as failed in the
 * Cloudflare dashboard instead of passing silently.
 */
export async function runCron(
  schedule: string,
  jobs: readonly CronJob[],
  env: CronEnv,
  fetchHandler: (request: Request) => Promise<Response>,
): Promise<Array<{ path: string; status: number; ms: number }>> {
  const paths = cronPathsFor(schedule, jobs);
  if (paths.length === 0) {
    throw new Error(`No cron route is scheduled for "${schedule}": keep wrangler.jsonc triggers in step with vercel.json`);
  }

  const results = await Promise.allSettled(
    paths.map(async (path) => {
      const started = Date.now();
      const response = await fetchHandler(buildCronRequest(path, env));
      // Read to the end: OpenNext is still writing when the status arrives, and
      // cancelling the stream under it makes its final write throw.
      await response.arrayBuffer();
      return { path, status: response.status, ms: Date.now() - started };
    }),
  );

  const outcomes: Array<{ path: string; status: number; ms: number }> = [];
  const failures: string[] = [];
  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      failures.push(`${paths[index]}: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`);
    } else {
      outcomes.push(result.value);
      if (result.value.status >= 400) failures.push(`${result.value.path} answered ${result.value.status}`);
    }
  });
  for (const outcome of outcomes) {
    console.log(`[cron] ${schedule} ${outcome.path} -> ${outcome.status} in ${outcome.ms}ms`);
  }
  if (failures.length > 0) throw new Error(`[cron] ${schedule} failed: ${failures.join('; ')}`);
  return outcomes;
}
