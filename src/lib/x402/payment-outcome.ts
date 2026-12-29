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
 * What a buyer is told once they have sent a payment: the receipt when it was
 * taken, and what to do next when it was not. Shared by the payment gate and
 * by the routes that sell key upgrades themselves.
 *
 * @module lib/x402/payment-outcome
 */

import { type NextRequest, NextResponse } from 'next/server';
import { CURRENT_NETWORK } from './config';
import { paymentRequiredResponse } from './payment-required';
import type { FailedSettlement, PaymentVerification } from './verify-payment';

type PaymentFailure = Extract<PaymentVerification, { valid: false }>;

const RECEIPT_NAMES = 'PAYMENT-RESPONSE, X-PAYMENT-RESPONSE';

/** The x402 SettlementResponse, under its v2 header name and the v1 one. */
function receiptHeaders(receipt: object): Record<string, string> {
  const encoded = Buffer.from(JSON.stringify(receipt)).toString('base64');
  return { 'PAYMENT-RESPONSE': encoded, 'X-PAYMENT-RESPONSE': encoded };
}

/** Headers for an answer that has been paid for. */
export function paidHeaders(payment: {
  transaction?: string;
  payer?: string;
}): Record<string, string> {
  const { transaction = '', payer } = payment;
  return {
    ...receiptHeaders({
      success: true,
      transaction,
      network: CURRENT_NETWORK,
      ...(payer && { payer }),
    }),
    'X-Payment-Charged': 'true',
    'Access-Control-Expose-Headers': `${RECEIPT_NAMES}, X-Payment-Charged`,
  };
}

/** A refusal that must not make a client sign another payment. */
function withoutChallenge(
  status: 402 | 503,
  body: { error: string; code: string; message: string },
  settlement: FailedSettlement | undefined,
): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store',
      ...(status === 503 && { 'Retry-After': '30' }),
      ...(settlement && {
        ...receiptHeaders(settlement),
        'Access-Control-Expose-Headers': RECEIPT_NAMES,
      }),
    },
  });
}

/**
 * The answer to a payment that was not accepted. Only a payment that is
 * certain not to go through is met with a new challenge: x402 clients may sign
 * whatever a challenge asks for, and would pay twice.
 */
export function paymentRefusedResponse(
  request: NextRequest,
  price: string,
  { code, reason, settlement }: PaymentFailure,
): NextResponse {
  if (code === 'UNAVAILABLE' || code === 'NOT_CONFIGURED') {
    return withoutChallenge(
      503,
      { error: 'Payment unavailable', code: 'PAYMENT_UNAVAILABLE', message: reason },
      settlement,
    );
  }
  if (code === 'PENDING') {
    return withoutChallenge(
      402,
      { error: 'Payment not confirmed', code: 'SETTLEMENT_PENDING', message: reason },
      settlement,
    );
  }
  const response = paymentRequiredResponse(request, request.nextUrl.pathname, price, reason);
  if (settlement) {
    for (const [name, value] of Object.entries(receiptHeaders(settlement))) {
      response.headers.set(name, value);
    }
    response.headers.set('Access-Control-Expose-Headers', `PAYMENT-REQUIRED, ${RECEIPT_NAMES}`);
  }
  return response;
}
