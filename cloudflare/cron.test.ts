/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * Cron Triggers on Cloudflare Workers: the schedule in wrangler.jsonc must match
 * vercel.json, and each trigger must reach its route with the cron secret.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildCronRequest, cronPathsFor, cronRequestUrl, runCron, type CronJob } from './cron';

const ROOT = path.resolve(__dirname, '..');
const vercelCrons = JSON.parse(readFileSync(path.join(ROOT, 'vercel.json'), 'utf8')).crons as CronJob[];
const wranglerText = readFileSync(path.join(ROOT, 'wrangler.jsonc'), 'utf8');
const { config: wrangler, error } = ts.parseConfigFileTextToJson('wrangler.jsonc', wranglerText);

describe('wrangler.jsonc cron triggers', () => {
  it('parses', () => {
    expect(error).toBeUndefined();
  });

  it('fire exactly the schedules vercel.json declares', () => {
    const declared = [...new Set(vercelCrons.map((job) => job.schedule))].sort();
    expect([...wrangler.triggers.crons].sort()).toEqual(declared);
  });

  it('name the public origin of the app, which the warm cron fetches its routes from', () => {
    // There is no localhost inside a Worker, so the warm cron needs a real host;
    // the app reads NEXT_PUBLIC_APP_URL as a full URL (`new URL(...)`).
    expect(wrangler.vars?.NEXT_PUBLIC_APP_URL).toMatch(/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}$/);
  });

  it('map every schedule to at least one route', () => {
    for (const schedule of wrangler.triggers.crons as string[]) {
      expect(cronPathsFor(schedule, vercelCrons).length, schedule).toBeGreaterThan(0);
    }
  });
});

describe('cron requests', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('address the deployment host, with or without a scheme in the env value', () => {
    expect(cronRequestUrl('/api/cron/warm', { NEXT_PUBLIC_APP_URL: 'example.org' })).toBe(
      'https://example.org/api/cron/warm',
    );
    expect(cronRequestUrl('/api/cron/warm', { NEXT_PUBLIC_APP_URL: 'https://example.org/' })).toBe(
      'https://example.org/api/cron/warm',
    );
  });

  it('carry the cron secret as a bearer token', () => {
    const request = buildCronRequest('/api/cron/archive', { CRON_SECRET: 's3cret', NEXT_PUBLIC_APP_URL: 'example.org' });
    expect(request.headers.get('authorization')).toBe('Bearer s3cret');
    expect(request.method).toBe('GET');
  });

  it('refuse to run without a cron secret, naming the fix', () => {
    expect(() => buildCronRequest('/api/cron/archive', {})).toThrow(/wrangler secret put CRON_SECRET/);
  });

  it('run every route due for the schedule and report their statuses', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const jobs = [
      { path: '/a', schedule: '0 * * * *' },
      { path: '/b', schedule: '0 * * * *' },
      { path: '/c', schedule: '* * * * *' },
    ];
    const seen: string[] = [];
    const outcomes = await runCron('0 * * * *', jobs, { CRON_SECRET: 'x' }, async (request) => {
      seen.push(new URL(request.url).pathname);
      return new Response('ok');
    });
    expect(seen.sort()).toEqual(['/a', '/b']);
    expect(outcomes.map((outcome) => outcome.status)).toEqual([200, 200]);
  });

  it('read each response to the end instead of cancelling a body the app is still writing', async () => {
    // OpenNext keeps writing to the response stream after the status arrives;
    // a cancelled stream makes its final write throw "This ReadableStream is closed".
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    let lateWriteError: unknown = null;
    await runCron('0 * * * *', [{ path: '/a', schedule: '0 * * * *' }], { CRON_SECRET: 'x' }, async () => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"ok":'));
          setTimeout(() => {
            try {
              controller.enqueue(new TextEncoder().encode('true}'));
              controller.close();
            } catch (err) {
              lateWriteError = err;
            }
          }, 5);
        },
      });
      return new Response(body, { status: 200 });
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(lateWriteError).toBeNull();
  });

  it('fail the trigger when a route answers with an error', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const jobs = [{ path: '/a', schedule: '0 * * * *' }];
    await expect(
      runCron('0 * * * *', jobs, { CRON_SECRET: 'x' }, async () => new Response('no', { status: 401 })),
    ).rejects.toThrow('/a answered 401');
  });

  it('fail the trigger for a schedule no route is attached to', async () => {
    await expect(runCron('5 5 5 5 5', vercelCrons, { CRON_SECRET: 'x' }, async () => new Response())).rejects.toThrow(
      /No cron route/,
    );
  });
});
