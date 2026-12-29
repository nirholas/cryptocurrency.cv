/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { apiKey } from '@/middleware/api-key';
import type { MiddlewareContext } from '@/middleware/types';

const lookup = vi.hoisted(() => vi.fn());
vi.mock('@upstash/redis', () => ({
  Redis: class {
    get = lookup;
  },
}));

function context(key: string): MiddlewareContext {
  return {
    request: new NextRequest('http://localhost/api/news', { headers: { 'x-api-key': key } }),
    isApiRoute: true,
    apiKeyTier: null,
    apiKeyId: null,
    headers: {},
  } as unknown as MiddlewareContext;
}

function storage(url: string) {
  for (const name of ['KV_REST_API_URL', 'KV_REST_API_TOKEN']) vi.stubEnv(name, url);
}

describe('apiKey middleware', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each(['cda_ent_madeup', 'cda_pro_madeup', 'cda_madeup'])('%s is anonymous without key storage', async (key) => {
    storage('');
    vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
    expect(await apiKey(context(key))).toMatchObject({ apiKeyTier: null, apiKeyId: null });
  });

  it.each(['cda_ent_madeup', 'cda_madeup'])('%s is anonymous when the lookup fails', async (key) => {
    storage('https://kv.example.com');
    lookup.mockRejectedValueOnce(new Error('down'));
    expect(await apiKey(context(key))).toMatchObject({ apiKeyTier: null });
  });

  it('takes the tier from storage, not from the prefix', async () => {
    storage('https://kv.example.com');
    lookup.mockResolvedValueOnce({ id: 'key-1', tier: 'pro', active: true });
    expect(await apiKey(context('cda_ent_real'))).toMatchObject({ apiKeyTier: 'pro', apiKeyId: 'key-1' });
  });
});
