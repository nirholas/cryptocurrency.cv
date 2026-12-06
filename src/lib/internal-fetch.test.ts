import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/middleware/first-party', () => ({
  INTERNAL_HEADER: 'x-internal-request',
  internalRequestToken: vi.fn(async () => 'signed-internal-token'),
}));

import { internalFetch, InternalFetchUnavailableError } from './internal-fetch';

describe('internalFetch', () => {
  beforeEach(() => {
    vi.mocked(globalThis.fetch).mockReset();
    vi.mocked(globalThis.fetch).mockResolvedValue(new Response('{}', { status: 200 }));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('signs the request and sends it over loopback at runtime', async () => {
    vi.stubEnv('PORT', '4123');

    await internalFetch('/api/ethereum');

    const [url, init] = vi.mocked(globalThis.fetch).mock.calls[0];
    expect(url).toBe('http://127.0.0.1:4123/api/ethereum');
    expect(new Headers(init?.headers).get('x-internal-request')).toBe('signed-internal-token');
  });

  it('never sends the signed token anywhere during the production build', async () => {
    // `next build` has no server of its own. Whatever is listening on the
    // port belongs to someone else, and would receive the first-party token.
    vi.stubEnv('NEXT_PHASE', 'phase-production-build');

    await expect(internalFetch('/api/ethereum')).rejects.toBeInstanceOf(
      InternalFetchUnavailableError,
    );
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('rejects anything that is not a path', async () => {
    await expect(internalFetch('https://example.com/api')).rejects.toThrow(/expects a path/);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});
