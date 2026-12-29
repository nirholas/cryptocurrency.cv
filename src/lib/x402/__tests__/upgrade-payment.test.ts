/**
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @copyright 2024-2026 nirholas
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * The two routes that sell key upgrades take payments themselves. A standard
 * x402 client must be able to pay them, and pay for exactly what is granted.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const WALLET = '0x1111111111111111111111111111111111111111';

const mocks = vi.hoisted(() => {
  process.env.X402_PAY_TO = '0x1111111111111111111111111111111111111111';
  // IS_BUILD_TIME treats CI=true as a build.
  delete process.env.CI;
  return { upgradeKeyTier: vi.fn() };
});
// The SDK imports the extensionless `next/server`, which vitest cannot resolve.
vi.mock('@x402/next', () => ({ paymentProxy: vi.fn(), withX402: vi.fn() }));
vi.mock('@vercel/kv', () => ({ kv: {} }));
vi.mock('@/lib/api-keys', () => ({
  validateApiKey: async () => ({ id: 'k1', tier: 'free', keyPrefix: 'cda_free_x' }),
  checkRateLimit: vi.fn(),
  isKvConfigured: () => true,
  extractApiKey: () => 'cda_free_x',
  upgradeKeyTier: mocks.upgradeKeyTier,
  API_KEY_TIERS: { pro: { features: [], requestsPerDay: 1 } },
}));

import { POST as upgrade } from '@/app/api/upgrade/route';
import { POST as keysUpgrade } from '@/app/api/keys/upgrade/route';

const decode = (header: string | null) =>
  JSON.parse(Buffer.from(header ?? '', 'base64').toString('utf8'));

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new NextRequest(`https://cryptocurrency.cv${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });

let settlement: Record<string, unknown>;
const steps: string[] = [];
beforeEach(() => {
  steps.length = 0;
  settlement = { success: true, transaction: '0xtx', payer: '0xpayer' };
  mocks.upgradeKeyTier.mockReset();
  mocks.upgradeKeyTier.mockResolvedValue({ success: true, data: { id: 'k1', tier: 'pro' } });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const step = url.split('/').pop() as string;
      steps.push(step);
      return Response.json(step === 'verify' ? { isValid: true } : settlement);
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe.each([
  ['/api/upgrade', upgrade, { upgradeType: 'pro_monthly' }],
  ['/api/keys/upgrade', keysUpgrade, { targetTier: 'pro', months: 1 }],
])('POST %s', (path, POST, body) => {
  /** Signs whatever the route's own challenge asks for, as a client would. */
  const pay = async () => {
    const challenge = decode((await POST(post(path, body))).headers.get('PAYMENT-REQUIRED'));
    const paid = { x402Version: 2, accepted: challenge.accepts[0], payload: { signature: '0x' } };
    const signature = Buffer.from(JSON.stringify(paid)).toString('base64');
    return POST(post(path, body, { 'PAYMENT-SIGNATURE': signature }));
  };

  it('answers an unpaid request with a standard challenge', async () => {
    const res = await POST(post(path, body));
    expect(res.status).toBe(402);
    expect(decode(res.headers.get('PAYMENT-REQUIRED'))).toMatchObject({
      x402Version: 2,
      accepts: [{ scheme: 'exact', amount: '29000000', payTo: WALLET, extra: { version: '2' } }],
    });
    expect(steps).toEqual([]);
  });

  it('grants the tier for the payment it asked for, with a receipt', async () => {
    const res = await pay();
    expect(res.status).toBe(200);
    expect(decode(res.headers.get('PAYMENT-RESPONSE'))).toMatchObject({
      success: true,
      transaction: '0xtx',
    });
    expect(steps).toEqual(['verify', 'settle']);
    expect(mocks.upgradeKeyTier).toHaveBeenCalledOnce();
  });

  it('still gives the receipt when the upgrade itself fails', async () => {
    mocks.upgradeKeyTier.mockResolvedValue({ success: false, error: 'KV down' });
    const res = await pay();
    expect(res.status).toBe(500);
    expect(decode(res.headers.get('PAYMENT-RESPONSE')).transaction).toBe('0xtx');
  });

  it('grants nothing when the payment does not settle', async () => {
    settlement = { success: false, errorReason: 'nonce_already_used' };
    const res = await pay();
    expect(res.status).toBe(402);
    expect(decode(res.headers.get('PAYMENT-RESPONSE'))).toMatchObject({
      success: false,
      errorReason: 'nonce_already_used',
    });
    expect(mocks.upgradeKeyTier).not.toHaveBeenCalled();
  });
});

it.each([0, -1, 0.5, 13, '1', null])('does not sell %j months', async (months) => {
  const res = await keysUpgrade(post('/api/keys/upgrade', { targetTier: 'pro', months }));
  expect(res.status).toBe(400);
  expect(steps).toEqual([]);
});
