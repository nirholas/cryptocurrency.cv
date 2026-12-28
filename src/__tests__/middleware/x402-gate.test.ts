/**
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @copyright 2024-2026 nirholas
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * The gate settles payments, so every path after a settlement must serve the
 * request, and no path may serve one without a settlement.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import type { MiddlewareContext } from '@/middleware/types';

const WALLET = '0x1111111111111111111111111111111111111111';

const mocks = vi.hoisted(() => {
  process.env.X402_PAY_TO = '0x1111111111111111111111111111111111111111';
  return { sdk: vi.fn() };
});
// The SDK imports the extensionless `next/server`, which vitest cannot resolve.
vi.mock('@x402/next', () => ({ paymentProxyFromConfig: () => mocks.sdk }));

import { x402Gate } from '@/middleware/x402';
import { rateLimitHandler } from '@/middleware/rate-limit';
import { apiResponse } from '@/middleware/api-response';

const context = (headers: Record<string, string> = {}, extra: Partial<MiddlewareContext> = {}) =>
  ({
    request: new NextRequest('https://cryptocurrency.cv/api/v1/news', { headers }),
    requestId: 'r',
    startTime: Date.now(),
    pathname: '/api/v1/news',
    isApiRoute: true,
    isEmbedRoute: false,
    isSperaxOS: false,
    speraxosKeyId: null,
    isTrustedOrigin: false,
    isApiClient: true,
    clientIp: '203.0.113.9',
    apiKeyTier: null,
    apiKeyId: null,
    headers: {},
    ...extra,
  }) as MiddlewareContext;

const accepts = [
  { scheme: 'exact', network: 'eip155:42161', amount: '1000', asset: '0xa', payTo: WALLET },
];
const challenge = Buffer.from(JSON.stringify({ x402Version: 2, accepts })).toString('base64');

/** What the SDK does: settle PAYMENT-SIGNATURE and nothing else, otherwise challenge. */
function sdkSettles() {
  mocks.sdk.mockImplementation(async (req: NextRequest) =>
    req.headers.has('payment-signature')
      ? NextResponse.next({ headers: { 'PAYMENT-RESPONSE': 'receipt' } })
      : NextResponse.json({}, { status: 402, headers: { 'PAYMENT-REQUIRED': challenge } }),
  );
}

beforeEach(() => {
  mocks.sdk.mockReset();
  sdkSettles();
});

describe('a settled payment', () => {
  it.each(['PAYMENT-SIGNATURE', 'X-PAYMENT'])('sent as %s reaches the route', async (name) => {
    const ctx = context({ [name]: 'signed' });
    expect(await x402Gate(ctx)).toBe(ctx);
    expect(ctx.paymentSettled).toBe(true);
    expect(ctx.headers['PAYMENT-RESPONSE']).toBe('receipt');
  });

  it('is never refused by the anonymous rate limit', async () => {
    const outcomes = [];
    for (let i = 0; i < 40; i++) {
      const ctx = context({}, { paymentSettled: true });
      outcomes.push((await rateLimitHandler(ctx)) === ctx);
    }
    expect(outcomes).not.toContain(false);
  });

  it('is announced to the route, and only by the proxy', async () => {
    const forwarded = async (ctx: MiddlewareContext) =>
      ((await apiResponse(ctx)) as NextResponse).headers.get(
        'x-middleware-request-x-x402-settled',
      );
    expect(await forwarded(context({}, { paymentSettled: true }))).toBe('1');
    expect(await forwarded(context({ 'x-x402-settled': '1' }))).toBeNull();
  });
});

describe('without a settlement', () => {
  it('tells the caller in JSON what to pay and whom', async () => {
    const res = (await x402Gate(context())) as NextResponse;
    expect(res.status).toBe(402);
    expect(res.headers.get('X-Payment-Required')).toBe('true');
    // The header is what v2 clients echo back, so it must stay as the SDK wrote it.
    expect(res.headers.get('PAYMENT-REQUIRED')).toBe(challenge);
    expect(await res.json()).toMatchObject({
      x402Version: 2,
      accepts: [{ ...accepts[0], maxAmountRequired: '1000', outputSchema: expect.any(Object) }],
      resource: { url: 'https://cryptocurrency.cv/api/v1/news' },
    });
  });

  it.each([{}, { 'X-PAYMENT': 'signed' }])(
    'does not take a bare "next" from the SDK for a payment (%o)',
    async (headers) => {
      mocks.sdk.mockImplementation(async () => NextResponse.next());
      const ctx = context(headers as Record<string, string>);
      expect(((await x402Gate(ctx)) as NextResponse).status).toBe(402);
      expect(ctx.paymentSettled).toBeUndefined();
    },
  );

  it('still quotes a price when the facilitator is down', async () => {
    mocks.sdk.mockImplementation(async () => NextResponse.json({}, { status: 500 }));
    const res = (await x402Gate(context())) as NextResponse;
    expect(res.status).toBe(402);
    expect((await res.json()).accepts[0].payTo).toBe(WALLET);
  });

  it('reports a facilitator failure to a caller who sent a payment', async () => {
    mocks.sdk.mockImplementation(async () => NextResponse.json({}, { status: 502 }));
    const ctx = context({ 'PAYMENT-SIGNATURE': 'signed' });
    expect(((await x402Gate(ctx)) as NextResponse).status).toBe(502);
    expect(ctx.paymentSettled).toBeUndefined();
  });
});
