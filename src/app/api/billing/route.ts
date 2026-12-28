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
 * GET /api/billing
 *
 * Returns x402 payment configuration for this API.
 * No Stripe. No subscriptions. Pay per request in USDC.
 */
import { NextResponse } from 'next/server';

import { CURRENT_NETWORK, getReceiveAddress } from '@/lib/x402/config';
import { paymentsNotConfiguredResponse } from '@/lib/x402/payment-required';
import { PREMIUM_PRICING, toX402Price } from '@/lib/x402/pricing';

// The wallet is a runtime setting, so this cannot be prerendered.
export const dynamic = 'force-dynamic';

export async function GET() {
  const payTo = getReceiveAddress();
  if (!payTo) return paymentsNotConfiguredResponse('/api/billing');

  return NextResponse.json({
    scheme: 'x402',
    version: 1,
    network: CURRENT_NETWORK,
    asset: 'USDC',
    payTo,
    endpoints: Object.fromEntries(
      Object.entries(PREMIUM_PRICING).map(([path, { price, description }]) => [
        path,
        { price: toX402Price(price), description },
      ]),
    ),
    docs: 'https://x402.org',
    note: 'No subscription required. Pay per request on-chain.',
  });
}
