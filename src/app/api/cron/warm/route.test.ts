/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

/** Load the route with `NEXT_PUBLIC_APP_URL` set, call it as the scheduler would, and return the URLs it warmed. */
async function warmedUrls(appUrl: string | undefined): Promise<string[]> {
  vi.resetModules();
  vi.stubEnv('CRON_SECRET', 'warm-secret');
  vi.stubEnv('NEXT_PUBLIC_APP_URL', appUrl);
  vi.stubEnv('VERCEL_URL', undefined);
  const fetchMock = vi.fn(async (_url: string | URL | Request) => new Response('ok'));
  vi.stubGlobal('fetch', fetchMock);

  const { GET } = await import('./route');
  const response = await GET(
    new NextRequest('https://example.org/api/cron/warm', { headers: { authorization: 'Bearer warm-secret' } }),
  );
  expect(response.status).toBe(200);
  return fetchMock.mock.calls.map(([url]) => String(url));
}

describe('GET /api/cron/warm', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('warms the app at NEXT_PUBLIC_APP_URL when it is a full URL, as the rest of the app sets it', async () => {
    const urls = await warmedUrls('https://example.org');
    expect(urls).toContain('https://example.org/api/news?limit=10');
    expect(urls.every((url) => url.startsWith('https://example.org/api/'))).toBe(true);
  });

  it('still accepts a bare host and a trailing slash', async () => {
    expect(await warmedUrls('example.org')).toContain('https://example.org/api/news?limit=10');
    expect(await warmedUrls('https://example.org/')).toContain('https://example.org/api/news?limit=10');
  });

  it('warms its own instance, signed as the site, with WARM_LOOPBACK=1', async () => {
    vi.stubEnv('WARM_LOOPBACK', '1');
    vi.stubEnv('PORT', '3000');
    expect(await warmedUrls('https://example.org')).toContain('http://127.0.0.1:3000/api/news?limit=10');
  });

  it('falls back to its own container port with no app URL', async () => {
    expect(await warmedUrls(undefined)).toContain('http://localhost:3000/api/news?limit=10');
  });
});
