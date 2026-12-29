/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getSession } from './session';
import { createAccessToken, createRefreshToken } from './jwt';
import { getUserById } from './users';

const jar = new Map<string, string>();
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
  }),
}));
vi.mock('./users', () => ({ getUserById: vi.fn(async () => null) }));

const user = { id: 'user-1', email: 'reader@example.com', name: null, role: 'developer' };

describe('getSession', () => {
  beforeEach(() => {
    jar.clear();
    vi.mocked(getUserById).mockReset();
  });

  it('reads the access cookie without a database query', async () => {
    jar.set('fcn_access', await createAccessToken(user));
    expect((await getSession())?.userId).toBe('user-1');
    expect(getUserById).not.toHaveBeenCalled();
  });

  it('stays signed in on the refresh cookie once the access cookie is gone', async () => {
    jar.set('fcn_refresh', await createRefreshToken(user));
    vi.mocked(getUserById).mockResolvedValue({ ...user, role: 'admin' } as never);
    expect(await getSession()).toMatchObject({ userId: 'user-1', role: 'admin' });
  });

  it('signs out when the account no longer exists', async () => {
    jar.set('fcn_refresh', await createRefreshToken(user));
    vi.mocked(getUserById).mockResolvedValue(null);
    expect(await getSession()).toBeNull();
  });

  it('does not accept one kind of token in place of the other', async () => {
    jar.set('fcn_access', await createRefreshToken(user));
    jar.set('fcn_refresh', await createAccessToken(user));
    expect(await getSession()).toBeNull();
  });
});
