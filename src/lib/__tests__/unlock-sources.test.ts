/**
 * @vitest-environment node
 *
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { getUnlockFeed } = vi.hoisted(() => ({ getUnlockFeed: vi.fn() }));

vi.mock('@/lib/apis/tokenunlocks', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getUnlockFeed,
}));

import { GET as getUnlocks } from '@/app/api/unlocks/route';
import { defillamaUnlocksAdapter } from '@/lib/providers/adapters/token-unlocks/defillama-unlocks.adapter';

const unlock = (date: string, valueUsd: number) => ({
  date: `${date}T00:00:00.000Z`,
  amount: valueUsd * 10,
  valueUsd,
  percentOfCirculating: 1.5,
  allocations: [{ recipient: 'Team', amount: valueUsd * 10 }],
});
const project = (id: string, events: unknown[]) => ({
  id, name: id, symbol: id.toUpperCase(), geckoId: id, price: 0.1, marketCap: 1, totalLocked: 1, maxSupply: 1e9, events,
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-28T05:30:00Z') });
  getUnlockFeed.mockReset().mockResolvedValue({
    source: 'defillama',
    projects: [
      project('dust', [unlock('2026-12-28', 500), unlock('2027-01-20', 3_000_000)]),
      project('arb', [unlock('2027-01-14', 9_000_000), unlock('2027-02-14', 9_000_000)]),
    ],
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('unlock consumers', () => {
  it('/api/unlocks?minValueUsd= skips to the first unlock that is large enough', async () => {
    const body = await (await getUnlocks(new NextRequest('http://localhost/api/unlocks?minValueUsd=1000000'))).json();
    expect(body.unlocks.map((u: { id: string; nextUnlock: { date: string } }) => [u.id, u.nextUnlock.date.slice(0, 10)])).toEqual([
      ['arb', '2027-01-14'],
      ['dust', '2027-01-20'],
    ]);
  });

  it('the provider adapter reads the same feed and rejects the fallback schedule', async () => {
    const events = await defillamaUnlocksAdapter.fetch({});
    expect(events.map((e) => e.unlockDate.slice(0, 10))).toEqual(['2026-12-28', '2027-01-14', '2027-01-20']);
    getUnlockFeed.mockResolvedValue({ source: 'schedule_fallback', projects: [] });
    await expect(defillamaUnlocksAdapter.fetch({})).rejects.toThrow('unavailable');
  });
});
