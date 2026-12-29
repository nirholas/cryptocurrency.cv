/**
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @copyright 2024-2026 nirholas
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * The gate handles money: no answer may leave without a settlement, and no
 * settlement may happen without an answer worth paying for.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import type { MiddlewareContext } from '@/middleware/types';

const WALLET = '0x1111111111111111111111111111111111111111';

vi.hoisted(() => {
  process.env.X402_PAY_TO = '0x1111111111111111111111111111111111111111';
});
const internalFetch = vi.hoisted(() => vi.fn());
vi.mock('@/lib/internal-fetch', () => ({ internalFetch }));

import { getCharge } from '@/lib/x402/charges';
import { buildPaymentRequirement } from '@/lib/x402/payment-required';
import { x402Gate } from '@/middleware/x402';
import { botDetection } from '@/middleware/bot-detection';
import { rateLimitHandler, record429 } from '@/middleware/rate-limit';
import { apiResponse } from '@/middleware/api-response';

const context = (
  path: string,
  init: { method?: string; headers?: Record<string, string>; body?: string } = {},
  extra: Partial<MiddlewareContext> = {},
) => {
  const request = new NextRequest(`https://cryptocurrency.cv${path}`, init);
  return {
    request,
    requestId: 'r',
    startTime: Date.now(),
    pathname: request.nextUrl.pathname,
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
  } as MiddlewareContext;
};

let nonce = 0;
const payment = (change: Record<string, unknown> = {}, price = '$0.01') =>
  Buffer.from(
    JSON.stringify({
      x402Version: 2,
      accepted: { ...buildPaymentRequirement(price, WALLET), ...change },
      payload: { nonce: nonce++ },
    }),
  ).toString('base64');

const decode = (header: string | null) =>
  JSON.parse(Buffer.from(header ?? '', 'base64').toString('utf8'));

/** A facilitator that records what it is asked, in order with the endpoint. */
const calls: string[] = [];
let verdict: () => Response;
let settlement: () => Response;
beforeEach(() => {
  calls.length = 0;
  verdict = () => Response.json({ isValid: true, payer: '0xpayer' });
  settlement = () => Response.json({ success: true, transaction: '0xtx' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const step = url.split('/').pop() as string;
      calls.push(step);
      return step === 'verify' ? verdict() : settlement();
    }),
  );
  internalFetch.mockReset();
  internalFetch.mockImplementation(async () => {
    calls.push('endpoint');
    return Response.json({ market: 'up' }, { headers: { 'cache-control': 'public, s-maxage=300' } });
  });
});
afterEach(() => vi.unstubAllGlobals());

const PAID = '/api/sentiment?asset=BTC';
const run = async (ctx: MiddlewareContext) => (await x402Gate(ctx)) as NextResponse;

describe('what is charged for', () => {
  it.each([
    '/api/news',
    '/api/breaking',
    '/api/bitcoin',
    '/api/search',
    '/api/prices',
    '/api/market/coins',
    '/api/rss',
    '/api/v1/news',
    '/api/v1/coins',
    '/api/article',
    '/api/mcp',
    '/api/health',
    '/api/archive?q=etf',
    '/api/archive?stats=true',
    '/api/premium',
  ])('%s is free', async (path) => {
    const ctx = context(path);
    expect(await x402Gate(ctx)).toBe(ctx);
    expect(ctx.headers).not.toHaveProperty('X-Accel-Expires');
  });

  it.each([
    [PAID, '10000'],
    ['/api/v1/signals', '10000'],
    ['/api/ai/research?topic=x', '20000'],
    ['/api/export', '50000'],
    ['/api/premium/ai/signals', '50000'],
    ['/api/archive?start_date=2020-01-01', '10000'],
    // Other spellings of a paid path must not read as an unlisted, free one.
    ['/api/%73entiment', '10000'],
    ['/api/sentiment/', '10000'],
    ['/api//sentiment', '10000'],
  ])('%s costs %s', async (path, amount) => {
    const res = await run(context(path));
    expect(res.status).toBe(402);
    expect(decode(res.headers.get('PAYMENT-REQUIRED')).accepts).toEqual([
      expect.objectContaining({ scheme: 'exact', amount, payTo: WALLET }),
    ]);
    expect((await res.json()).accepts[0]).toMatchObject({ amount, payTo: WALLET });
    expect(calls).toEqual([]);
  });

  it('charges for POST where GET only explains the endpoint', () => {
    expect(getCharge('POST', '/api/classify')).toBe('$0.01');
    expect(getCharge('GET', '/api/classify')).toBeNull();
    expect(getCharge('OPTIONS', '/api/sentiment')).toBeNull();
    expect(getCharge('HEAD', '/api/sentiment')).toBe('$0.01');
  });

  it('keeps the last 30 days of the archive free', () => {
    const daysAgo = (days: number) =>
      new URLSearchParams({
        start_date: new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10),
      });
    expect(getCharge('GET', '/api/archive', daysAgo(30))).toBeNull();
    expect(getCharge('GET', '/api/archive', daysAgo(33))).toBe('$0.01');
    expect(getCharge('GET', '/api/archive', new URLSearchParams('end_date=x'))).toBeNull();
  });
});

describe('who pays', () => {
  it.each([
    ['this site in a browser', { isTrustedOrigin: true, trustedBucket: 'first-party:203.0.113.9' }],
    ['this server', { isTrustedOrigin: true, trustedBucket: 'internal' }],
    ['a partner that signs', { isSperaxOS: true }],
    ['an API key holder', { apiKeyTier: 'pro' as const, apiKeyId: 'k1' }],
  ])('not %s', async (_who, extra) => {
    const ctx = context(PAID, {}, extra);
    expect(await x402Gate(ctx)).toBe(ctx);
    expect(ctx.paymentSettled).toBeUndefined();
  });

  it.each([
    ['a free key', { apiKeyTier: 'free' as const, apiKeyId: 'k1' }],
    ['a key that was not looked up', { apiKeyTier: 'pro' as const }],
  ])('the holder of %s', async (_who, extra) => {
    const partner = { isTrustedOrigin: true, trustedBucket: 'partner:chat.sperax.io' };
    expect((await run(context(PAID, {}, { ...partner, ...extra }))).status).toBe(402);
  });

  it('a partner known only by an Origin header, which anyone can send', async () => {
    const extra = { isTrustedOrigin: true, trustedBucket: 'partner:chat.sperax.io' };
    expect((await run(context(PAID, {}, extra))).status).toBe(402);
  });
});

describe('a payment', () => {
  it.each(['PAYMENT-SIGNATURE', 'X-PAYMENT'])(
    'sent as %s is verified, then the endpoint runs, then it is settled',
    async (name) => {
      const res = await run(context(PAID, { headers: { [name]: payment() } }));
      expect(calls).toEqual(['verify', 'endpoint', 'settle']);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ market: 'up' });
      expect(decode(res.headers.get('PAYMENT-RESPONSE'))).toEqual({
        success: true,
        transaction: '0xtx',
        network: 'eip155:84532',
        payer: '0xpayer',
      });
      expect(res.headers.get('Cache-Control')).toBe('private, no-store');
      expect(res.headers.get('X-Accel-Expires')).toBe('0');
    },
  );

  it('runs the endpoint that was asked for, without passing the payment on', async () => {
    const body = JSON.stringify({ question: 'why?' });
    const headers = { 'PAYMENT-SIGNATURE': payment(), 'content-type': 'application/json' };
    await run(context('/api/ask?x=1', { method: 'POST', headers, body }));
    const [path, init] = internalFetch.mock.calls[0];
    expect(path).toBe('/api/ask?x=1');
    expect(init.method).toBe('POST');
    expect(Buffer.from(init.body).toString()).toBe(body);
    expect(Object.fromEntries(init.headers)).toEqual({
      'content-type': 'application/json',
      'x-x402-settled': '1',
    });
  });

  it.each([
    ['fails', () => Response.json({ error: 'x' }, { status: 503 }), 503],
    ['rejects the input', () => Response.json({ error: 'x' }, { status: 400 }), 400],
    ['reports success: false', () => Response.json({ success: false }), 200],
    ['falls back to keywords', () => Response.json({ meta: { method: 'keyword' } }), 200],
    ['is degraded', () => Response.json({ meta: { degraded: true } }), 200],
    ['uses heuristics', () => Response.json({ _fallback: 'heuristic' }), 200],
    ['only quotes articles', () => Response.json({ mode: 'extractive_fallback' }), 200],
    ['returns broken JSON', () => new Response('{', { headers: { 'content-type': 'application/json' } }), 200],
  ])('is not taken when the endpoint %s', async (_what, reply, status) => {
    internalFetch.mockImplementation(async () => reply());
    const res = await run(context(PAID, { headers: { 'PAYMENT-SIGNATURE': payment() } }));
    expect(res.status).toBe(status);
    expect(res.headers.get('X-Payment-Charged')).toBe('false');
    expect(res.headers.has('PAYMENT-RESPONSE')).toBe(false);
    expect(calls).toEqual(['verify']);
  });

  it('buys a stream too', async () => {
    internalFetch.mockImplementation(
      async () => new Response('data: 1\n\n', { headers: { 'content-type': 'text/event-stream' } }),
    );
    const res = await run(
      context('/api/rag/stream', { method: 'POST', headers: { 'PAYMENT-SIGNATURE': payment() } }),
    );
    expect(res.headers.get('content-type')).toBe('text/event-stream');
    expect(await res.text()).toBe('data: 1\n\n');
    expect(calls).toEqual(['verify', 'settle']);
  });

  it.each([
    ['is not a payment', 'x'],
    ['is too small', payment({ amount: '1' })],
    ['goes to somebody else', payment({ payTo: '0x2222222222222222222222222222222222222222' })],
    ['is for a cheaper endpoint', payment({ amount: '9999' })],
  ])('buys nothing when it %s', async (_what, header) => {
    const res = await run(context(PAID, { headers: { 'PAYMENT-SIGNATURE': header } }));
    expect(res.status).toBe(402);
    expect(calls).toEqual([]);
  });

  it('buys nothing when the facilitator rejects it', async () => {
    verdict = () => Response.json({ isValid: false, invalidReason: 'insufficient_funds' }, { status: 400 });
    const res = await run(context(PAID, { headers: { 'PAYMENT-SIGNATURE': payment() } }));
    expect(res.status).toBe(402);
    expect((await res.json()).message).toBe('insufficient_funds');
    expect(calls).toEqual(['verify']);
  });

  it.each([
    ['a spent nonce', 200, { success: false, errorReason: 'nonce_already_used' }, 402],
    ['a used-up quota', 403, { errorReason: 'free_tier_exhausted' }, 503],
  ])('withholds the answer after %s', async (_what, status, body, expected) => {
    settlement = () => Response.json(body, { status });
    const res = await run(context(PAID, { headers: { 'PAYMENT-SIGNATURE': payment() } }));
    expect(res.status).toBe(expected);
    expect(await res.text()).not.toContain('"up"');
  });

  it('returns the failed settlement with a new challenge', async () => {
    settlement = () =>
      Response.json({ success: false, errorReason: 'insufficient_funds', payer: '0xpayer' });
    const res = await run(context(PAID, { headers: { 'PAYMENT-SIGNATURE': payment() } }));
    expect(res.status).toBe(402);
    expect(res.headers.has('PAYMENT-REQUIRED')).toBe(true);
    expect(decode(res.headers.get('PAYMENT-RESPONSE'))).toEqual({
      success: false,
      errorReason: 'insufficient_funds',
      transaction: '',
      network: 'eip155:84532',
      payer: '0xpayer',
    });
    expect(res.headers.get('Access-Control-Expose-Headers')).toContain('PAYMENT-RESPONSE');
  });

  it('never asks for a second payment while the first may still go through', async () => {
    settlement = () =>
      Response.json({ success: false, errorReason: 'settlement_pending', transaction: '0xsent' });
    const res = await run(context(PAID, { headers: { 'PAYMENT-SIGNATURE': payment() } }));
    expect(calls).toEqual(['verify', 'endpoint', 'settle', 'settle']);
    expect(res.status).toBe(402);
    expect(res.headers.has('PAYMENT-REQUIRED')).toBe(false);
    expect(decode(res.headers.get('PAYMENT-RESPONSE')).transaction).toBe('0xsent');
    const body = await res.json();
    expect(body).not.toHaveProperty('accepts');
    expect(body.code).toBe('SETTLEMENT_PENDING');
  });

  it('answers 503, uncharged, when the endpoint cannot be reached', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    internalFetch.mockRejectedValue(new Error('ECONNREFUSED'));
    const res = await run(context(PAID, { headers: { 'PAYMENT-SIGNATURE': payment() } }));
    expect(res.status).toBe(503);
    expect(calls).toEqual(['verify']);
  });

  it('starts one answer at a time, and can be retried', async () => {
    const headers = { 'PAYMENT-SIGNATURE': payment() };
    const both = await Promise.all([run(context(PAID, { headers })), run(context(PAID, { headers }))]);
    expect(both.map((res) => res.status).sort()).toEqual([200, 409]);
    expect(internalFetch).toHaveBeenCalledOnce();
    expect((await run(context(PAID, { headers }))).status).toBe(200);
  });
});

describe('the paid mark', () => {
  const settled = { headers: { 'x-x402-settled': '1' } };
  const forwarded = async (ctx: MiddlewareContext, name: string) =>
    ((await apiResponse(ctx)) as NextResponse).headers.get(`x-middleware-request-${name}`);

  it('counts on a signed internal request, and is never rate limited', async () => {
    const internal = { isTrustedOrigin: true, trustedBucket: 'internal' };
    const ctx = context(PAID, settled, internal);
    expect(await x402Gate(ctx)).toBe(ctx);
    expect(ctx.paymentSettled).toBe(true);
    expect(await forwarded(ctx, 'x-x402-settled')).toBe('1');
    for (let i = 0; i < 40; i++) {
      const paid = context(PAID, {}, { paymentSettled: true });
      expect(await rateLimitHandler(paid)).toBe(paid);
    }
  });

  it('is worth nothing from a client', async () => {
    expect((await run(context(PAID, settled))).status).toBe(402);
    expect(await forwarded(context('/api/news', settled), 'x-x402-settled')).toBeNull();
    const spoofed = context('/api/news', { headers: { 'x-speraxos': '1' } });
    expect(await forwarded(spoofed, 'x-speraxos')).toBeNull();
  });
});

describe('an address blocked for ignoring rate limits', () => {
  const clientIp = '203.0.113.77';
  const run = async (path: string) => {
    const ctx = context(path, {}, { clientIp });
    const checked = await botDetection(ctx);
    return checked instanceof NextResponse ? checked : x402Gate(ctx);
  };

  it('is still quoted a price on paid endpoints, and refused on free ones', async () => {
    let blocked = false;
    for (let i = 0; i < 1000 && !blocked; i++) blocked = record429(clientIp);
    expect(blocked).toBe(true);

    expect(((await run('/api/v1/sentiment')) as NextResponse).status).toBe(402);
    expect(((await run('/api/gas')) as NextResponse).status).toBe(403);
  });
});
