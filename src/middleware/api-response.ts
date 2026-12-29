/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 */

/**
 * API Response Handler
 *
 * Assembles the final API response with forwarded metadata headers and
 * response timing. Cache-Control is left to each route: Next.js joins a
 * middleware value with the route's own instead of replacing it.
 *
 * @module middleware/api-response
 */

import { NextResponse } from 'next/server';
import type { MiddlewareHandler } from './types';
import { RELAYED_IP_HEADER } from './first-party';
import { X402_SETTLED_HEADER } from '@/lib/x402/config';
import { FREE_TIER_PATTERNS, FREE_TIER_MAX_RESULTS, matchesPattern } from './config';

export const apiResponse: MiddlewareHandler = (ctx) => {
  if (!ctx.isApiRoute) return ctx;

  const { pathname } = ctx;

  // Determine if this is an anonymous free-tier request
  const isFreeTierRequest =
    !ctx.isSperaxOS &&
    !ctx.isTrustedOrigin &&
    matchesPattern(pathname, FREE_TIER_PATTERNS) &&
    !ctx.apiKeyId;

  // Forward tier metadata to route handlers via request headers
  const requestHeaders = new Headers(ctx.request.headers);
  // Only this proxy may say a payment was taken, so a client's copy never survives.
  requestHeaders.delete(X402_SETTLED_HEADER);
  if (ctx.paymentSettled) requestHeaders.set(X402_SETTLED_HEADER, '1');
  // Routes with their own per-address limit must see the relayed caller too.
  if (requestHeaders.has(RELAYED_IP_HEADER)) {
    requestHeaders.delete(RELAYED_IP_HEADER);
    requestHeaders.set('x-forwarded-for', ctx.clientIp);
  }
  if (isFreeTierRequest) requestHeaders.set('x-free-tier', '1');
  if (ctx.isApiClient) requestHeaders.set('x-api-client', '1');
  // Trust is this proxy's to give: a client's own copy of these never survives.
  requestHeaders.delete('x-speraxos');
  requestHeaders.delete('x-speraxos-authenticated-key');
  requestHeaders.delete('x-key-tier');
  requestHeaders.delete('x-key-id');
  // Signed requests only. An allow-listed Origin is a claim, not proof.
  if (ctx.isSperaxOS) {
    requestHeaders.set('x-speraxos', '1');
    if (ctx.speraxosKeyId) requestHeaders.set('x-speraxos-authenticated-key', ctx.speraxosKeyId);
  }

  if (ctx.apiKeyTier) {
    requestHeaders.set('x-key-tier', ctx.apiKeyTier);
    requestHeaders.set('x-key-id', ctx.apiKeyId || '');
    if (ctx.apiKeyTier === 'free') {
      requestHeaders.set('x-free-tier', '1');
      requestHeaders.set('x-tier-max-results', FREE_TIER_MAX_RESULTS.toString());
    }
    if (ctx.apiKeyTier === 'enterprise') {
      requestHeaders.set('x-priority', 'enterprise');
      ctx.headers['X-Priority'] = 'enterprise';
    }
  }

  const res = NextResponse.next({ request: { headers: requestHeaders } });
  Object.entries(ctx.headers).forEach(([k, v]) => res.headers.set(k, v));
  res.headers.set('X-Response-Time', `${Date.now() - ctx.startTime}ms`);

  res.headers.append('Vary', 'Accept');
  return res;
};
