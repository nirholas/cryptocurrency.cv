import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/x402', () => ({ hybridAuthMiddleware: vi.fn(async () => null) }));
vi.mock('@/lib/fear-greed', () => ({
  getFearGreed: vi.fn(async () => ({ current: { value: 50 }, historical: [], trend: {}, source: 'alternative.me' })),
}));

import { getFearGreed } from '@/lib/fear-greed';
import { GET } from './route';

function request(query: string) {
  return new NextRequest(`http://localhost/api/v1/fear-greed?${query}`);
}

describe('GET /api/v1/fear-greed days', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    ['days=abc', 30],
    ['days=-3', 1],
    ['days=0', 1],
    ['days=5000', 365],
    ['', 30],
    ['days=7', 7],
  ])('%s asks for %i days', async (query, expected) => {
    await GET(request(query));

    expect(getFearGreed).toHaveBeenCalledWith(expected);
  });
});
