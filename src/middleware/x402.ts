/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

/**
 * x402 Payment Gate
 *
 * Asks for a USDC payment on the endpoints that have a price
 * (lib/x402/charges) and leaves every other request alone.
 *
 * A payment is verified, then the endpoint runs, and only a real answer is
 * charged for: an error, or an answer the endpoint itself marks as a fallback
 * because the AI was unavailable, costs nothing. The answer is withheld until
 * the money has moved. A proxy cannot act after the route it lets through, so
 * a paid request is run here, as a signed call to this same server.
 *
 * @module middleware/x402
 */

import { type NextRequest, NextResponse } from 'next/server';
import type { MiddlewareContext, MiddlewareHandler } from './types';
import { internalFetch } from '@/lib/internal-fetch';
import { getCharge } from '@/lib/x402/charges';
import {
  CURRENT_NETWORK,
  getReceiveAddress,
  isX402Configured,
  X402_SETTLED_HEADER,
} from '@/lib/x402/config';
import { paymentRequiredResponse } from '@/lib/x402/payment-required';
import {
  settlePayment,
  verifyPayment,
  type PaymentVerification,
} from '@/lib/x402/verify-payment';

/** Request headers the endpoint gets to see. Credentials and payments stay here. */
const FORWARDED_REQUEST_HEADERS = ['accept', 'accept-language', 'content-type'];
/** Response headers that describe the answer itself. */
const FORWARDED_RESPONSE_HEADERS = ['content-type', 'content-disposition', 'content-language'];

/** Payments being processed by this instance, so one cannot start many answers at once. */
const inFlight = new Set<string>();

let warnedNoReceiveAddress = false;

/**
 * Re-exported for callers of the middleware module; the predicate lives with
 * the address it checks so route handlers apply the same rule.
 */
export { isX402Configured };

/** The payment, under its v2 name or the older one our docs and v1 clients use. */
function paymentHeader(request: NextRequest): string | null {
  return request.headers.get('payment-signature') ?? request.headers.get('x-payment');
}

/**
 * This site's own pages and server, and partners who sign their requests, do
 * not pay. A partner known only by its Origin does: any client can send one.
 */
function isExempt(ctx: MiddlewareContext): boolean {
  return (
    ctx.isSperaxOS ||
    ctx.trustedBucket === 'internal' ||
    Boolean(ctx.trustedBucket?.startsWith('first-party:'))
  );
}

/** True when the endpoint says it could not do the work that was paid for. */
function isFallbackAnswer(body: unknown): boolean {
  if (!body || typeof body !== 'object') return false;
  const { meta, ...root } = body as Record<string, unknown>;
  if (root.success === false || root.unavailable === true) return true;
  return [root, (meta ?? {}) as Record<string, unknown>].some(
    (part) =>
      part.degraded === true ||
      part._fallback !== undefined ||
      part.mode === 'extractive_fallback' ||
      part.method === 'keyword',
  );
}

/** Runs the endpoint behind the gate, as this server, already marked as paid. */
async function runEndpoint(request: NextRequest): Promise<Response> {
  const headers = new Headers({ [X402_SETTLED_HEADER]: '1' });
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
  return internalFetch(`${request.nextUrl.pathname}${request.nextUrl.search}`, {
    method: request.method,
    headers,
    body: hasBody ? await request.arrayBuffer() : undefined,
    redirect: 'manual',
    cache: 'no-store',
  });
}

/** The SettlementResponse receipt, encoded for the PAYMENT-RESPONSE header. */
function encodeReceipt({ transaction = '', payer }: { transaction?: string; payer?: string }) {
  const receipt = { success: true, transaction, network: CURRENT_NETWORK, ...(payer && { payer }) };
  return Buffer.from(JSON.stringify(receipt)).toString('base64');
}

function answer(upstream: Response, body: BodyInit | null, extra: Record<string, string>) {
  const headers = new Headers({
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Expose-Headers': 'PAYMENT-RESPONSE, X-Payment-Charged',
    'Cache-Control': 'private, no-store',
    ...extra,
  });
  for (const name of FORWARDED_RESPONSE_HEADERS) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new NextResponse(body, { status: upstream.status, headers });
}

function refuse(
  request: NextRequest,
  price: string,
  failure: Extract<PaymentVerification, { valid: false }>,
): NextResponse {
  if (failure.code === 'UNAVAILABLE' || failure.code === 'NOT_CONFIGURED') {
    return NextResponse.json(
      { error: 'Payment unavailable', code: 'PAYMENT_UNAVAILABLE', message: failure.reason },
      {
        status: 503,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-store',
          'Retry-After': '30',
        },
      },
    );
  }
  return paymentRequiredResponse(request, request.nextUrl.pathname, price, failure.reason);
}

/** Verify, run, then charge. */
async function servePaid(
  request: NextRequest,
  payment: string,
  price: string,
): Promise<NextResponse> {
  const sale = {
    priceUsd: Number(price.replace('$', '')),
    description: `${request.method} ${request.nextUrl.pathname}`,
    payTo: getReceiveAddress() ?? undefined,
  };
  const verification = await verifyPayment(payment, sale);
  if (!verification.valid) return refuse(request, price, verification);

  const upstream = await runEndpoint(request);
  const isJson = upstream.headers.get('content-type')?.includes('json') ?? false;
  const free = { 'X-Payment-Charged': 'false' };

  // Anything but success is passed on as it is, and costs nothing.
  if (upstream.status !== 200) return answer(upstream, upstream.body, free);
  // JSON is read first, to see whether it is worth charging for. Exports and
  // streams are handed over as they arrive.
  const body = isJson ? await upstream.text() : upstream.body;
  if (typeof body === 'string') {
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      parsed = { success: false };
    }
    if (isFallbackAnswer(parsed)) return answer(upstream, body, free);
  }

  const settlement = await settlePayment(payment, sale);
  if (!settlement.valid) {
    if (typeof body !== 'string') void body?.cancel().catch(() => undefined);
    return refuse(request, price, settlement);
  }
  const receipt = encodeReceipt({
    transaction: settlement.transaction,
    payer: settlement.payer ?? verification.payer,
  });
  return answer(upstream, body, {
    'PAYMENT-RESPONSE': receipt,
    'X-PAYMENT-RESPONSE': receipt,
    'X-Payment-Charged': 'true',
  });
}

/**
 * Middleware handler: applies the payment gate to API requests that have a
 * price. Runs BEFORE rate limiting so that a caller without credentials gets
 * the price, not a 429.
 */
export const x402Gate: MiddlewareHandler = async (ctx) => {
  if (!ctx.isApiRoute) return ctx;
  const { request, pathname } = ctx;

  // The gate's own call to the endpoint. The mark counts only with the signed
  // internal header, and api-response drops any copy a client sends.
  if (ctx.trustedBucket === 'internal' && request.headers.has(X402_SETTLED_HEADER)) {
    ctx.paymentSettled = true;
    return ctx;
  }

  if (!isX402Configured()) {
    if (!warnedNoReceiveAddress) {
      warnedNoReceiveAddress = true;
      console.warn(
        '[x402] No receiving wallet is set: /api/premium answers 503 without an API key, and every other paid endpoint is served free under the anonymous rate limits. Set X402_PAY_TO to start charging.',
      );
    }
    return ctx;
  }

  const price = getCharge(request.method, pathname, request.nextUrl.searchParams);
  if (!price) return ctx;

  // nginx keeps nothing that has a price: its copies are told apart by headers
  // any client can send. The app has its own cache behind this gate.
  ctx.headers['X-Accel-Expires'] = '0';

  // API key holders pay by subscription.
  if (ctx.apiKeyTier) return ctx;

  const payment = paymentHeader(request);
  if (!payment && isExempt(ctx)) return ctx;

  let response: NextResponse;
  if (!payment) {
    response = paymentRequiredResponse(request, pathname, price);
  } else if (inFlight.has(payment)) {
    response = NextResponse.json(
      {
        error: 'Payment already in use',
        code: 'PAYMENT_IN_USE',
        message: 'Another request with this payment is still running. Sign a new one per request.',
      },
      { status: 409, headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' } },
    );
  } else {
    inFlight.add(payment);
    try {
      response = await servePaid(request, payment, price);
    } catch (error) {
      console.error('[x402] A paid request failed before it was charged:', error);
      response = refuse(request, price, {
        valid: false,
        code: 'UNAVAILABLE',
        reason: 'The endpoint could not be reached. No charge was made; please retry.',
      });
    } finally {
      inFlight.delete(payment);
    }
  }

  for (const [name, value] of Object.entries(ctx.headers)) response.headers.set(name, value);
  response.headers.set('X-Response-Time', `${Date.now() - ctx.startTime}ms`);
  return response;
};
