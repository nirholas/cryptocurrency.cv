/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

/**
 * Pay for a request with x402: USDC on Arbitrum One (eip155:42161).
 *
 * Payments are currently switched off on cryptocurrency.cv. /api/v1/* answers without
 * payment and /api/premium/* answers 503 PAYMENTS_NOT_CONFIGURED without an API key, so
 * today this script pays nothing. When the API asks for payment (HTTP 402), the wrapped
 * fetch signs a USDC authorization and sends the request again. The wallet needs USDC but
 * no ETH: the facilitator pays the gas.
 *
 * Install: npm install @x402/fetch @x402/evm viem
 * Run:     WALLET_PRIVATE_KEY=0x... npx tsx x402-client.ts
 *
 * Use a wallet that holds only what you are ready to spend.
 */

import { wrapFetchWithPaymentFromConfig } from '@x402/fetch';
import { ExactEvmScheme } from '@x402/evm/exact/client';
import { privateKeyToAccount } from 'viem/accounts';

const API_BASE = process.env.CRYPTO_NEWS_URL ?? 'https://cryptocurrency.cv';

const key = process.env.WALLET_PRIVATE_KEY;
if (!key) throw new Error('Set WALLET_PRIVATE_KEY');

const fetchWithPayment = wrapFetchWithPaymentFromConfig(fetch, {
  schemes: [
    { network: 'eip155:42161', client: new ExactEvmScheme(privateKeyToAccount(key as `0x${string}`)) },
  ],
  // Refuse to sign for more than 10 cents per request.
  spendControls: { maxAmountPerPayment: '$0.10' },
});

async function main(): Promise<void> {
  const response = await fetchWithPayment(`${API_BASE}/api/v1/news?limit=5`);
  if (!response.ok) throw new Error(`${response.status}: ${await response.text()}`);

  const receipt = response.headers.get('PAYMENT-RESPONSE');
  console.log(receipt ? 'Paid' : 'No payment was needed');
  console.log(await response.json());
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
