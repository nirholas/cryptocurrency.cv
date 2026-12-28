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
 * x402 Payment Protocol Integration
 *
 * SINGLE SOURCE OF TRUTH for all x402 functionality.
 * Import everything x402-related from '@/lib/x402'.
 *
 * The gate itself (`hybridAuthMiddleware`, `withX402`) is defined at the bottom
 * of this file, in front of the API key and SDK code in ./auth. Import it from
 * here: ./auth alone lets a request through when no wallet is configured.
 *
 * @module lib/x402
 * @see https://docs.x402.org
 * @see https://github.com/coinbase/x402
 *
 * @example
 * ```typescript
 * // API route with hybrid auth (API key + x402)
 * import { hybridAuthMiddleware } from '@/lib/x402';
 *
 * export async function GET(request: NextRequest) {
 *   const authResult = await hybridAuthMiddleware(request, '/api/v1/coins');
 *   if (authResult) return authResult;
 *   // ... handle request
 * }
 * ```
 *
 * @example
 * ```typescript
 * // Premium endpoint with x402 only
 * import { withX402, getRouteConfig } from '@/lib/x402';
 *
 * export const GET = withX402('/api/premium/ai/analyze', async (request) => {
 *   // ... handle request
 * });
 * ```
 */

import type { NextRequest, NextResponse } from 'next/server';
import {
  hybridAuthMiddleware as checkCredentials,
  withX402 as withSdkPayment,
} from './auth';
import {
  getReceiveAddress,
  IS_BUILD_TIME,
  isFreeDevMode,
  isFreeUntilCharging,
  isPaymentsConfigured,
  X402_SETTLED_HEADER,
} from './config';
import { paymentRequiredResponse, paymentsNotConfiguredResponse } from './payment-required';
import { PREMIUM_PRICING, type PremiumEndpoint } from './pricing';
import { getRoutePrice as getGatePrice } from './routes';
import { collectPayment, decodePaymentHeader } from './verify-payment';

// =============================================================================
// CONFIGURATION (from ./config.ts)
// =============================================================================
export {
  // Environment
  IS_PRODUCTION,
  IS_TESTNET,
  IS_DEVELOPMENT,
  IS_BUILD_TIME,
  
  // Networks
  NETWORKS,
  CURRENT_NETWORK,
  SUPPORTED_NETWORKS,
  
  // Facilitators
  FACILITATORS,
  FACILITATOR_URL,
  
  // Payment addresses
  PAYMENT_ADDRESS,
  SOLANA_PAYMENT_ADDRESS,
  ZERO_ADDRESS,
  isValidPayToAddress,
  getReceiveAddress,
  isPaymentsConfigured,
  isFreeDevMode,
  isFreeUntilCharging,
  pricedCacheControl,
  
  // Token addresses
  USDC_ADDRESS,
  USDC_ADDRESSES,
  SOLANA_USDC_ADDRESSES,
  ACCEPTED_ASSETS,
  
  // Helper functions
  isX402Enabled,
  isEvmNetwork,
  isSolanaNetwork,
  getNetworkDisplayName,
  getAcceptedAssets,
  getPaymentAddress,
  getConfigSummary,
  
  // Types
  type NetworkId,
  type EvmNetworkId,
  type SolanaNetworkId,
  type FacilitatorId,
  type PaymentAsset,
} from './config';

// =============================================================================
// SERVER (from ./server.ts)
// =============================================================================
export {
  facilitatorClient,
  x402Server,
  getX402Server,
  validateConfig,
  getServerStatus,
  resetServer,
} from './server';

// =============================================================================
// PRICING (from ./pricing.ts)
// =============================================================================
export {
  // Pricing maps
  API_PRICING,
  API_TIERS,
  PREMIUM_PRICING,
  PREMIUM_CATEGORIES,
  ENDPOINT_METADATA,

  // Price format utilities
  usdToUsdc,
  usdToUsdcBigInt,
  usdStringToUsdc,
  formatPrice,
  toX402Price,

  // Price helpers
  getEndpointPrice,
  getEndpointMetadata,
  getPremiumEndpointConfig,
  getEndpointsByCategory,
  getPricingSummary,
  isPremiumEndpoint,
  isV1PricedEndpoint,
  getPremiumPricingInfo,

  // Types
  type ApiTier,
  type PricedEndpoint,
  type PremiumEndpoint,
  type EndpointMeta,
  type PremiumEndpointConfig,
  type TierConfig,
} from './pricing';

// =============================================================================
// ROUTES (from ./routes.ts)
// =============================================================================
export {
  // Route generation
  createRoutes,
  createV1Routes,
  createPremiumRoutes,
  createPrivateRoutes,
  createRoutesConfig,

  // Route utilities
  getRouteConfig,
  isPricedRoute,
  getRoutePrice,
  getProtectedRoutesForMatcher,
  isProtectedPath,
  getPriceForPath,

  // Pre-built routes
  PREMIUM_ROUTES,
  V1_ROUTES,

  // Types
  type RouteConfig,
  type Routes,
} from './routes';

// =============================================================================
// MIDDLEWARE (from ./auth.ts)
// =============================================================================
export {
  // Core hybrid auth handler for onProtectedRequest hook
  handleProtectedRequest,
  
  // Middleware utilities
  getPaymentMiddleware,
  
  // Response generators
  create402Response,
  createPaymentRequiredResponse,
  
  // Helpers
  getApiKeyRateLimitHeaders,
  getRouteConfigForEndpoint,
  
  // Constants
  PROTECTED_ROUTES,
  middlewareConfig,
  
  // Types
  type ProtectedRequestResult,
  type HybridAuthContext,
  type HybridAuthResult,
} from './auth';

// =============================================================================
// RATE LIMITING (from ./rate-limit.ts)
// =============================================================================
export {
  checkRateLimit,
  checkTierRateLimit,
  getRateLimitHeaders,
  // Note: getTierFromApiKey removed - use validateApiKey from @/lib/api-keys instead
} from './rate-limit';

// =============================================================================
// HOOKS (from ./hooks.ts)
// =============================================================================
export {
  paymentHooks,
  setupVercelAnalytics,
  setupPostHogTracking,
  setupDiscordNotifications,
  type PaymentEvent,
  type VerifyEvent,
  type SettleEvent,
} from './hooks';

// =============================================================================
// FEATURES (from ./features.ts)
// =============================================================================
export {
  FREE_ENDPOINTS,
  PREMIUM_ENDPOINTS,
  FEATURE_COMPARISON,
  SUBSCRIPTION_TIERS,
  PAY_PER_REQUEST,
  ENDPOINT_CATEGORIES,
  getFreeEndpointCount,
  getPremiumEndpointCount,
  getPremiumEndpointsByCategory,
  getCheapestPrice,
  getMostExpensivePrice,
  type EndpointInfo,
  type PremiumEndpointInfo,
  type FeatureComparison,
  type TierInfo,
  type PayPerRequestInfo,
} from './features';

// =============================================================================
// HTTP SERVER HELPERS
// =============================================================================
export {
  httpServer,
  validateApiKeyForRequest,
  extractApiKeyFromRequest,
  validateHttpServerConfig,
} from './http-server';

// =============================================================================
// GATE
// =============================================================================

/** Marks a paid response that was served free by X402_ALLOW_FREE_DEV. */
export function x402ModeHeaders(): Record<string, string> {
  return isFreeDevMode() ? { 'X-X402-Mode': 'dev-free' } : {};
}

/** Same places, in the same order, as the API key check in ./auth. */
function presentsApiKey(request: NextRequest): boolean {
  return Boolean(
    request.headers.get('X-API-Key') ||
      request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '') ||
      request.nextUrl.searchParams.get('api_key'),
  );
}

function getPaymentHeader(request: NextRequest): string | null {
  return (
    request.headers.get('PAYMENT-SIGNATURE') ||
    request.headers.get('X-PAYMENT') ||
    request.headers.get('Payment')
  );
}

/**
 * Check a payment header. Returns null when it is good.
 *
 * The edge gate (middleware/x402) normally settles the payment before a route
 * runs, and says so in a header clients cannot set. Settling it again would
 * reject a caller who has already paid. The gate skips callers it trusts by
 * Origin, though, so without its word the payment is collected here: a header
 * that merely exists is not a payment.
 */
async function checkPayment(
  request: NextRequest,
  endpoint: string,
  price: string,
  header: string,
): Promise<NextResponse | null> {
  if (request.headers.has(X402_SETTLED_HEADER)) return null;
  if (!decodePaymentHeader(header)) {
    return paymentRequiredResponse(
      request,
      endpoint,
      price,
      'The payment header is not a base64-encoded x402 payload.',
    );
  }
  const payment = await collectPayment(header, {
    priceUsd: Number(price.replace('$', '')),
    description: `API access: ${endpoint}`,
    payTo: getReceiveAddress() ?? undefined,
    resource: request.nextUrl.pathname,
  });
  return payment.valid ? null : paymentRequiredResponse(request, endpoint, price, payment.reason);
}

/**
 * Auth gate for /api/v1 routes. Call it before doing any other work: a caller
 * with no credentials is answered from local pricing, without touching the
 * database, a feed, an AI provider or the payment facilitator.
 *
 * @returns null when the request may proceed, otherwise the response to send:
 * 402 (payment required), 503 (no usable wallet, and not free until charging
 * starts), 401 or 429 (API key).
 */
export async function hybridAuthMiddleware(
  request: NextRequest,
  endpoint: string,
): Promise<NextResponse | null> {
  if (presentsApiKey(request)) return checkCredentials(request, endpoint);

  const price = getGatePrice('GET', endpoint);
  if (!price) return null;

  if (!isPaymentsConfigured()) {
    return isFreeDevMode() || isFreeUntilCharging(endpoint)
      ? null
      : paymentsNotConfiguredResponse(endpoint);
  }

  const header = getPaymentHeader(request);
  return header
    ? checkPayment(request, endpoint, price, header)
    : paymentRequiredResponse(request, endpoint, price);
}

/** `hybridAuthMiddleware` for premium endpoints; anything unpriced passes. */
export async function x402PremiumMiddleware(
  request: NextRequest,
  endpoint: PremiumEndpoint,
): Promise<NextResponse | null> {
  return PREMIUM_PRICING[endpoint] ? hybridAuthMiddleware(request, endpoint) : null;
}

/**
 * Wrap a premium route handler so it only runs for a valid API key or a
 * verified payment. The SDK is reached only for a payment the edge gate has not
 * settled; a caller with neither is answered from local pricing.
 *
 * @example
 * ```typescript
 * export const GET = withX402('/api/premium/ai/analyze', async (request) => {
 *   return NextResponse.json({ result: '...' });
 * });
 * ```
 */
export function withX402<
  T extends (request: NextRequest, ...args: unknown[]) => Promise<NextResponse>,
>(endpoint: PremiumEndpoint, handler: T): T {
  if (!PREMIUM_PRICING[endpoint]) return handler;

  // Built on first use, so it always sees the wallet that is configured.
  let paid: T | null = null;

  return (async (request: NextRequest, ...args: unknown[]) => {
    const unsettledPayment =
      !presentsApiKey(request) &&
      !request.headers.has(X402_SETTLED_HEADER) &&
      decodePaymentHeader(getPaymentHeader(request)) !== null;

    if (unsettledPayment && isPaymentsConfigured()) {
      // With build-time flags set (CI=true counts) ./auth returns the bare
      // handler, which would accept any payment header unchecked.
      if (IS_BUILD_TIME) return paymentRequiredResponse(request, endpoint);
      paid ??= withSdkPayment(endpoint, handler);
      return paid(request, ...args);
    }

    const denied = await hybridAuthMiddleware(request, endpoint);
    if (denied) return denied;

    const response = await handler(request, ...args);
    for (const [name, value] of Object.entries(x402ModeHeaders())) {
      response.headers.set(name, value);
    }
    return response;
  }) as unknown as T;
}
