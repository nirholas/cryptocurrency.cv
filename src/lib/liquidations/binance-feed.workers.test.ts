/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

const context = vi.hoisted(() => ({ env: {} as Record<string, unknown> }));
vi.mock('@opennextjs/cloudflare', () => ({ getCloudflareContext: () => context }));

import { readBinanceLiquidations, waitForBinanceConnection } from './binance-feed.workers';

/** A namespace that records how the feed addresses the collector object. */
function namespace(stub: { read?: () => Promise<unknown>; waitForConnection?: (ms: number) => Promise<boolean> }) {
  const calls: string[] = [];
  const ns = {
    jurisdiction(name: string) {
      calls.push(`jurisdiction:${name}`);
      return ns;
    },
    idFromName(name: string) {
      calls.push(`idFromName:${name}`);
      return `id:${name}`;
    },
    get(id: string) {
      calls.push(`get:${id}`);
      return stub;
    },
  };
  return { ns, calls };
}

describe('binance-feed on Workers', () => {
  afterEach(() => {
    context.env = {};
  });

  it('reads the single collector object in the EU jurisdiction', async () => {
    const feed = { events: [], status: { connected: true, connectedAt: 1, lastEventAt: null, buffered: 0 } };
    const { ns, calls } = namespace({ read: async () => feed });
    context.env = { LIQUIDATION_STREAM: ns };

    await expect(readBinanceLiquidations()).resolves.toBe(feed);
    expect(calls).toEqual(['jurisdiction:eu', 'idFromName:binance-force-orders', 'get:id:binance-force-orders']);
  });

  it('uses the global namespace where the runtime has no jurisdictions (local workerd)', async () => {
    const feed = { events: [], status: { connected: false, connectedAt: null, lastEventAt: null, buffered: 0 } };
    const { ns, calls } = namespace({ read: async () => feed });
    ns.jurisdiction = () => {
      throw new Error('Jurisdiction restrictions are not implemented in workerd.');
    };
    context.env = { LIQUIDATION_STREAM: ns };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(readBinanceLiquidations()).resolves.toBe(feed);
    await expect(readBinanceLiquidations()).resolves.toBe(feed);
    expect(calls).toEqual([
      'idFromName:binance-force-orders',
      'get:id:binance-force-orders',
      'idFromName:binance-force-orders',
      'get:id:binance-force-orders',
    ]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0])).toContain('not implemented in workerd');
    warn.mockRestore();
  });

  it('forwards the connection wait to the collector', async () => {
    const waitForConnection = vi.fn(async () => true);
    context.env = { LIQUIDATION_STREAM: namespace({ waitForConnection }).ns };

    await expect(waitForBinanceConnection(5000)).resolves.toBe(true);
    expect(waitForConnection).toHaveBeenCalledWith(5000);
  });

  it('names the missing binding instead of failing on undefined', async () => {
    await expect(readBinanceLiquidations()).rejects.toThrow('LIQUIDATION_STREAM Durable Object binding is missing');
  });
});
