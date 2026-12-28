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
 * Wraps the @x402/next SDK for USDC micropayments on Arbitrum.
 * Lazy-initialised to avoid build-time errors.
 *
 * Uses a CAIP-2 bridging facilitator wrapper because Sperax returns
 * x402Version:1 with named networks ("arbitrum") while the SDK expects
 * x402Version:2 with CAIP-2 format ("eip155:42161"). The wrapper
 * translates the format gap so the SDK can build valid payment requirements.
 *
 * @module middleware/x402
 */

import { NextRequest, NextResponse } from 'next/server';
import type { MiddlewareHandler } from './types';
import { EXEMPT_PATTERNS, FREE_TIER_PATTERNS, matchesPattern } from './config';
import { paymentProxyFromConfig } from '@x402/next';
import type { RouteConfig } from '@x402/next';
import { HTTPFacilitatorClient } from '@x402/core/server';
import { convertToTokenAmount, numberToDecimalString } from '@x402/core/utils';
import { ExactEvmScheme } from '@x402/evm/exact/server';
import {
  API_PRICING,
  PREMIUM_PRICING,
  toX402Price,
  usdToUsdc,
} from '@/lib/x402/pricing';
import {
  FACILITATOR_URL,
  RECEIVE_ADDRESS,
  CURRENT_NETWORK,
  isX402Configured,
} from '@/lib/x402/config';
import {
  ARBITRUM_USDC,
  resolveOrigin,
  buildBazaarExtensions,
  buildInputSchemaForAccepts,
  buildMppChallenge,
  getEndpointMeta,
  getRoutePrice,
  GENERIC_OUTPUT_SCHEMA,
  paymentRequiredResponse,
} from '@/lib/x402/payment-required';

const NETWORK = CURRENT_NETWORK as never;

// ---------------------------------------------------------------------------
// Named → CAIP-2 network bridging
// ---------------------------------------------------------------------------

/** Map named networks (from Sperax facilitator) to CAIP-2 identifiers (SDK format) */
const NAMED_TO_CAIP2: Record<string, string> = {
  base: 'eip155:8453',
  'base-sepolia': 'eip155:84532',
  arbitrum: 'eip155:42161',
  ethereum: 'eip155:1',
};

/**
 * Wraps a real facilitator client and normalises its `getSupported()` response
 * from v1/named-network format to v2/CAIP-2 format that the SDK expects.
 */
class Caip2FacilitatorBridge {
  private inner: HTTPFacilitatorClient;
  constructor(inner: HTTPFacilitatorClient) {
    this.inner = inner;
  }

  async getSupported() {
    const supported = await this.inner.getSupported();
    return {
      ...supported,
      kinds: supported.kinds.map((kind: Record<string, unknown>) => ({
        ...kind,
        x402Version: 2,
        network: NAMED_TO_CAIP2[kind.network as string] ?? kind.network,
      })),
    };
  }
  async verify(...args: Parameters<HTTPFacilitatorClient['verify']>) {
    return this.inner.verify(...args);
  }
  async settle(...args: Parameters<HTTPFacilitatorClient['settle']>) {
    return this.inner.settle(...args);
  }
  async createAuthHeaders(path: string) {
    return this.inner.createAuthHeaders(path);
  }
}

// ---------------------------------------------------------------------------
// ExactEvmScheme with Arbitrum USDC support
// ---------------------------------------------------------------------------

/**
 * Create an ExactEvmScheme with a custom money parser for Arbitrum USDC.
 *
 * The SDK hands parsers the price as a plain decimal string ("0.001"); older
 * releases passed a number. Both are converted with the SDK's own exact
 * decimal-to-atomic helper rather than float multiplication.
 */
function createArbitrumScheme(): ExactEvmScheme {
  const scheme = new ExactEvmScheme();
  scheme.registerMoneyParser(async (amount: string | number, network: string) => {
    if (network === 'eip155:42161') {
      const decimal = typeof amount === 'number' ? numberToDecimalString(amount) : amount;
      const tokenAmount = convertToTokenAmount(decimal, ARBITRUM_USDC.decimals);
      return {
        amount: tokenAmount,
        asset: ARBITRUM_USDC.address,
        extra: { name: ARBITRUM_USDC.name, version: ARBITRUM_USDC.version },
      };
    }
    return null; // fallback to default for other networks
  });
  return scheme;
}

// ---------------------------------------------------------------------------
// Route config builder
// ---------------------------------------------------------------------------

/** Build per-route pricing config from API_PRICING + PREMIUM_PRICING */
function buildApiRoutes(): Record<string, RouteConfig> {
  const routes: Record<string, RouteConfig> = {};

  // Add explicit routes with correct per-endpoint pricing
  for (const [path, price] of Object.entries(API_PRICING)) {
    routes[path] = {
      accepts: [{ scheme: 'exact', payTo: RECEIVE_ADDRESS, price, network: NETWORK }],
    };
  }
  for (const [path, config] of Object.entries(PREMIUM_PRICING)) {
    routes[path] = {
      accepts: [
        {
          scheme: 'exact',
          payTo: RECEIVE_ADDRESS,
          price: toX402Price(config.price),
          network: NETWORK,
        },
      ],
    };
  }

  // Catch-all fallback for routes not in explicit pricing
  routes['/api/:path*'] = {
    accepts: [{ scheme: 'exact', payTo: RECEIVE_ADDRESS, price: '$0.001', network: NETWORK }],
    description: 'Crypto Vision API — pay per request in USDC on Arbitrum',
  };

  return routes;
}

// ---------------------------------------------------------------------------
// Proxy initialisation
// ---------------------------------------------------------------------------

let _x402: ReturnType<typeof paymentProxyFromConfig> | null = null;

/**
 * Returns the x402 payment proxy middleware function.
 * Lazy-initialised so the "exact" EVM scheme only needs to be available at request time.
 */
export function getX402Proxy(): (req: NextRequest) => any {
  if (!_x402) {
    try {
      const realFacilitator = new HTTPFacilitatorClient({ url: FACILITATOR_URL });
      const bridgedFacilitator = new Caip2FacilitatorBridge(realFacilitator);
      const arbitrumScheme = createArbitrumScheme();

      _x402 = paymentProxyFromConfig(
        buildApiRoutes(),
        bridgedFacilitator as unknown as HTTPFacilitatorClient,
        [{ network: 'eip155:*' as never, server: arbitrumScheme }],
      );
    } catch (err) {
      console.warn(
        '[x402] Proxy init deferred — scheme not yet available:',
        (err as Error).message,
      );
      // Return a proper 402 handler that builds payment requirements from local pricing.
      // This ensures x402scan (and clients) always see valid 402 responses with accepts,
      // even when the facilitator or EVM scheme is temporarily unavailable.
      return (req: NextRequest) => buildFallback402(req);
    }
  }
  return _x402;
}


// ---------------------------------------------------------------------------
// 402 bodies
// ---------------------------------------------------------------------------

/** 402 built from local pricing, for when the SDK cannot answer. */
function buildFallback402(req: NextRequest): NextResponse {
  return paymentRequiredResponse(req, req.nextUrl.pathname);
}

/** The challenge the SDK put in its PAYMENT-REQUIRED header, or {} without one. */
function readChallengeHeader(res: NextResponse): Record<string, unknown> {
  const header = res.headers.get('PAYMENT-REQUIRED');
  if (!header) return {};
  try {
    return JSON.parse(Buffer.from(header, 'base64').toString('utf8'));
  } catch {
    return {};
  }
}

/**
 * Complete a 402 from the SDK proxy.
 *
 * The v2 SDK puts the payment requirements only in the PAYMENT-REQUIRED header
 * and leaves the body empty, so a caller reading JSON is never told what to pay
 * or whom. Copy them into the body, with the MPP challenge header and the
 * extensions.bazaar schema that x402scan requires. The header itself stays
 * untouched: a v2 client must echo those requirements back exactly.
 */
async function augment402Response(res: NextResponse, req: NextRequest): Promise<NextResponse> {
  const pathname = req.nextUrl.pathname;
  const amountAtomic = usdToUsdc(getRoutePrice(pathname));
  const origin = resolveOrigin(req);
  const meta = getEndpointMeta(pathname, req.method);

  let body: Record<string, unknown>;
  try {
    body = { ...readChallengeHeader(res), ...(await res.json()) };
  } catch {
    // Can't parse body — return the fallback instead
    return buildFallback402(req);
  }

  body.error ??= 'Payment Required';
  body.extensions ??= buildBazaarExtensions(pathname, req.method);
  // Never the SDK's own value: it repeats the request's Host header unchecked.
  body.resource = {
    url: `${origin}${pathname}`,
    description: meta.description,
    mimeType: 'application/json',
  };
  if (Array.isArray(body.accepts)) {
    body.accepts = (body.accepts as Array<Record<string, unknown>>).map((accept) => ({
      maxAmountRequired: accept.amount,
      outputSchema: {
        input: buildInputSchemaForAccepts(pathname, req.method, origin),
        output: meta.outputSchema ?? GENERIC_OUTPUT_SCHEMA,
      },
      ...accept,
    }));
  }

  const headers = new Headers(res.headers);
  headers.delete('content-length');
  headers.set('X-Payment-Required', 'true');
  headers.set('WWW-Authenticate', buildMppChallenge(pathname, amountAtomic, origin));
  return NextResponse.json(body, { status: 402, headers });
}

/**
 * The request as the SDK should see it. The SDK reads only PAYMENT-SIGNATURE,
 * while our docs and older clients use X-PAYMENT for the same payload.
 */
function withPaymentSignature(req: NextRequest): NextRequest {
  const payment = req.headers.get('x-payment');
  if (!payment || req.headers.has('payment-signature')) return req;
  const headers = new Headers(req.headers);
  headers.set('payment-signature', payment);
  return new NextRequest(req.url, { method: req.method, headers });
}

// =============================================================================
// COMPOSABLE HANDLER
// =============================================================================

let warnedNoReceiveAddress = false;

/**
 * Re-exported for callers of the middleware module; the predicate lives with
 * the address it checks so route handlers apply the same rule.
 */
export { isX402Configured };

/**
 * Middleware handler: applies x402 USDC micropayment gate to non-exempt,
 * non-free-tier API routes without a paid key or API key.
 *
 * Runs BEFORE rate limiting so that unauthenticated clients always receive
 * a 402 payment challenge instead of being rate-limited first.
 *
 * Ensures all 402 responses include a proper WWW-Authenticate header with
 * a Payment challenge for x402scan compatibility.
 */
export const x402Gate: MiddlewareHandler = async (ctx) => {
  if (!ctx.isApiRoute) return ctx;

  if (!isX402Configured()) {
    if (!warnedNoReceiveAddress) {
      warnedNoReceiveAddress = true;
      console.warn(
        '[x402] No receiving wallet is set: /api/v1 and /api/premium answer 503 without an API key, and other paid endpoints are served under the anonymous rate limits. Set X402_PAY_TO to enable micropayments.',
      );
    }
    return ctx;
  }

  // Skip x402 for authenticated API key users — they pay via subscription
  if (ctx.apiKeyTier) return ctx;

  const { pathname } = ctx;

  if (
    !ctx.isSperaxOS &&
    !ctx.isTrustedOrigin &&
    !matchesPattern(pathname, EXEMPT_PATTERNS) &&
    !matchesPattern(pathname, FREE_TIER_PATTERNS)
  ) {
    const request = withPaymentSignature(ctx.request);
    const hasPayment = request.headers.has('payment-signature');

    let paymentResponse: NextResponse;
    try {
      paymentResponse = await getX402Proxy()(request);
    } catch (err) {
      // Proxy threw at request time (facilitator unreachable, SDK error, etc.)
      // Fall back to locally-built 402 so the client always sees payment requirements.
      console.warn('[x402] Proxy error, using fallback 402:', (err as Error).message);
      paymentResponse = buildFallback402(request);
    }

    // The SDK settles before it says "next", and proves it with a receipt.
    // Going by the receipt rather than by which header the client used is what
    // keeps a settled payment from being answered with another 402, and a
    // "next" for a route the SDK does not know from being taken for a payment.
    const receipt = paymentResponse.headers.get('PAYMENT-RESPONSE');
    if (paymentResponse.headers.get('x-middleware-next') === '1' && receipt) {
      ctx.paymentSettled = true;
      ctx.headers['PAYMENT-RESPONSE'] = receipt;
      return ctx;
    }

    if (paymentResponse.status === 402) {
      paymentResponse = await augment402Response(paymentResponse, request);
    } else if (!hasPayment || paymentResponse.status < 400) {
      // Nobody has paid. An SDK that cannot reach the facilitator answers 5xx,
      // but what to pay is known locally.
      paymentResponse = buildFallback402(request);
    }

    Object.entries(ctx.headers).forEach(([k, v]) => paymentResponse.headers.set(k, v));
    paymentResponse.headers.set('X-Response-Time', `${Date.now() - ctx.startTime}ms`);
    return paymentResponse;
  }

  return ctx;
};
