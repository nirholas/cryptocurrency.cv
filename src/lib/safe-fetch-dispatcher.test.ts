/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fetch as undiciFetch } from 'undici';
import { describe, expect, it } from 'vitest';

import { createPinnedDispatcher, pinnedFetch } from './safe-fetch-dispatcher';

describe('safe-fetch-dispatcher (Node)', () => {
  it('pairs the pinned dispatcher with the fetch of the same undici package', () => {
    expect(pinnedFetch).toBe(undiciFetch);
  });

  it('completes a real request through the pinned dispatcher', async () => {
    const server = createServer((_req, res) => res.end('ok'));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const dispatcher = createPinnedDispatcher(((host, options, callback) => {
      const cb = (typeof options === 'function' ? options : callback) as (...args: unknown[]) => void;
      const all = typeof options === 'object' && options !== null && (options as { all?: boolean }).all;
      if (all) cb(null, [{ address: '127.0.0.1', family: 4 }]);
      else cb(null, '127.0.0.1', 4);
    }) as Parameters<typeof createPinnedDispatcher>[0]);
    try {
      const res = await pinnedFetch(`http://pinned.test:${port}/`, { dispatcher } as RequestInit);
      expect(await res.text()).toBe('ok');
    } finally {
      await dispatcher.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
