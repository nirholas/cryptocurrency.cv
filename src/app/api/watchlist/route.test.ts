/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ jar: new Map<string, string>(), kv: new Map<string, unknown>() }));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (state.jar.has(name) ? { name, value: state.jar.get(name) } : undefined),
    set: (name: string, value: string) => void state.jar.set(name, value),
  }),
}));
vi.mock('@/lib/database', () => ({
  db: {
    get: async (key: string) => state.kv.get(key) ?? null,
    set: async (key: string, value: unknown) => void state.kv.set(key, value),
  },
}));

import { GET, POST } from './route';

const call = (apiKey?: string, body?: unknown) =>
  new NextRequest('http://localhost/api/watchlist', {
    method: body ? 'POST' : 'GET',
    ...(body !== undefined && { body: JSON.stringify(body) }),
    headers: apiKey ? { 'X-API-Key': apiKey } : {},
  });
const coins = async (apiKey?: string): Promise<string[]> =>
  (await (await GET(call(apiKey))).json()).watchlist.items.map((item: { coinId: string }) => item.coinId);
const solana = { coinId: 'solana', symbol: 'SOL', name: 'Solana' };

describe('/api/watchlist', () => {
  beforeEach(() => {
    state.jar.clear();
    state.kv.clear();
  });

  it('keeps the lists of two similar API keys apart', async () => {
    await POST(call('cda_pro_abcdefgh_ONE', solana));
    expect(await coins('cda_pro_abcdefgh_ONE')).toEqual(['solana']);
    expect(await coins('cda_pro_abcdefgh_TWO')).toEqual([]);
  });

  it('gives every browser its own list', async () => {
    expect(await coins()).toEqual([]);
    expect(state.jar.size).toBe(0); // reading sets no cookie

    await POST(call(undefined, solana));
    expect(await coins()).toEqual(['solana']);

    state.jar.clear(); // another visitor
    expect(await coins()).toEqual([]);
    state.jar.set('watchlist-user-id', 'default-user');
    expect(await coins()).toEqual([]);
  });
});
