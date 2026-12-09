/**
 * safeFetch as the Cloudflare Workers build assembles it: the dispatcher module
 * is replaced by `safe-fetch-dispatcher.workers.ts`, so no undici dispatcher is
 * passed and the per-hop address checks must still refuse private targets.
 */
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

const lookup = vi.hoisted(() => vi.fn());
vi.mock('node:dns/promises', () => ({ default: { lookup }, lookup }));
vi.mock('./safe-fetch-dispatcher', () => import('./safe-fetch-dispatcher.workers'));

import { CONNECT_GUARD } from './safe-fetch-dispatcher';
import { safeFetch, UnsafeUrlError } from './safe-fetch';

function resolvesTo(...addresses: string[]) {
  lookup.mockResolvedValue(addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })));
}

describe('safeFetch on Cloudflare Workers', () => {
  let fetchSpy: MockInstance<typeof fetch>;

  beforeEach(() => {
    vi.clearAllMocks();
    resolvesTo('93.184.216.34');
    fetchSpy = vi.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('relies on the runtime flag for connect-time pinning', () => {
    expect(CONNECT_GUARD).toBe('global_fetch_strictly_public');
  });

  it('fetches a public URL without passing a dispatcher', async () => {
    fetchSpy.mockResolvedValueOnce(new Response('ok'));

    const res = await safeFetch('https://example.com/');

    expect(await res.text()).toBe('ok');
    const init = fetchSpy.mock.calls[0][1] as RequestInit & { dispatcher?: unknown };
    expect(init.dispatcher).toBeUndefined();
    expect(init.redirect).toBe('manual');
  });

  it('never fetches a name that resolves to a private address', async () => {
    resolvesTo('10.0.0.5');

    await expect(safeFetch('https://internal.example.com/')).rejects.toBeInstanceOf(UnsafeUrlError);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('refuses a redirect to the metadata address', async () => {
    fetchSpy.mockResolvedValueOnce(
      new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data/' } }),
    );

    await expect(safeFetch('https://example.com/')).rejects.toBeInstanceOf(UnsafeUrlError);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
