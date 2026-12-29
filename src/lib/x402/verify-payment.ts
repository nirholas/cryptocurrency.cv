/**
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @copyright 2024-2026 nirholas
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * Server-side verification of an x402 payment payload.
 *
 * Routes that are exempt from the global x402 gate but still sell something
 * (the API key upgrade route is the only one today) must verify the payment
 * themselves. Treating the presence of a header as proof of payment is not
 * verification: a caller can send `x-402-payment: anything` and get the goods.
 *
 * This asks the configured facilitator to verify the signed payload against the
 * exact requirements the route demands, so an unsigned, underpaid or
 * wrong-recipient payment is rejected before anything is granted.
 *
 * Verification alone moves no money: `/verify` only checks that the signed
 * transfer authorization WOULD succeed. Routes that grant something must call
 * `collectPayment`, which also settles the authorization on-chain and only
 * reports success once the facilitator returns a transaction. Settling also
 * consumes the authorization's nonce, so the same payload cannot buy twice.
 *
 * @module lib/x402/verify-payment
 */

import { facilitatorAuthHeaders } from './cdp-auth';
import { FACILITATOR_URL, RECEIVE_ADDRESS } from './config';
import { buildPaymentRequirement, type PaymentRequirement } from './payment-required';
import { createLogger } from '@/lib/logger';

const logger = createLogger('x402:verify');

/** How long to wait on the facilitator before giving up. */
const VERIFY_TIMEOUT_MS = 8000;
/** Settlement submits a transaction and waits for it, so it gets longer. */
const SETTLE_TIMEOUT_MS = 30_000;

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';

export interface PaymentRequirements {
  /** Price in whole USD, e.g. 29 for $29. */
  priceUsd: number;
  /** What the payment buys, for the logs. */
  description: string;
  /** Recipient address the payment must have been made to. */
  payTo?: string;
}

/** The x402 SettlementResponse of a settlement that failed or is not confirmed yet. */
export interface FailedSettlement {
  success: false;
  errorReason: string;
  /** Empty when nothing was broadcast. */
  transaction: string;
  network: string;
  payer?: string;
}

export type PaymentVerification =
  | { valid: true; payer?: string; transaction?: string }
  | {
      valid: false;
      reason: string;
      /**
       * PENDING: the transfer was broadcast and may still confirm. The buyer
       * must not be asked for another payment.
       */
      code: 'MALFORMED' | 'UNVERIFIED' | 'UNAVAILABLE' | 'NOT_CONFIGURED' | 'PENDING';
      settlement?: FailedSettlement;
    };

/**
 * Decodes the `X-PAYMENT` header, which x402 transports as base64-encoded JSON.
 * Returns null when the header is absent or not a payment payload at all, which
 * is the case an attacker sending a placeholder string lands in.
 */
export function decodePaymentHeader(raw: string | null): Record<string, unknown> | null {
  if (!raw || raw.trim() === '') return null;
  const value = raw.trim();

  // Some clients send the JSON directly rather than base64.
  const candidates: string[] = [];
  if (value.startsWith('{')) {
    candidates.push(value);
  } else {
    try {
      candidates.push(Buffer.from(value, 'base64').toString('utf8'));
    } catch {
      return null;
    }
  }

  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Not JSON: fall through and report malformed.
    }
  }
  return null;
}

/** The fields of a requirement the payer signed or chose, in the order they are checked. */
const SIGNED_FIELDS = ['scheme', 'network', 'asset', 'amount', 'payTo'] as const;

/** Why the payload cannot pay for this requirement, or null when it might. */
function mismatch(payload: Record<string, unknown>, requirement: PaymentRequirement): string | null {
  if (payload.x402Version !== 2) return 'Only x402 version 2 payments are accepted';
  const accepted = payload.accepted as Partial<PaymentRequirement> | undefined;
  for (const field of SIGNED_FIELDS) {
    if (String(accepted?.[field]).toLowerCase() !== requirement[field].toLowerCase()) {
      return `The payment is for a different ${field} than this endpoint asks for`;
    }
  }
  return null;
}

/** One call to the facilitator. Its error statuses carry a reason worth passing on. */
async function callFacilitator(
  step: 'verify' | 'settle',
  payload: Record<string, unknown>,
  requirement: PaymentRequirement,
  timeoutMs: number,
): Promise<{ status: number; ok: boolean; result: Record<string, unknown> }> {
  const url = `${FACILITATOR_URL.replace(/\/$/, '')}/${step}`;
  const response = await fetch(url, {
    method: 'POST',
    cache: 'no-store',
    signal: AbortSignal.timeout(timeoutMs),
    // Signed anew for every call: a Coinbase token is good for one path, for two minutes.
    headers: {
      'Content-Type': 'application/json',
      ...(await facilitatorAuthHeaders('POST', url)),
    },
    body: JSON.stringify({
      x402Version: 2,
      paymentPayload: payload,
      paymentRequirements: requirement,
    }),
  });
  const result = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  return { status: response.status, ok: response.ok, result: result ?? {} };
}

/**
 * A refusal that is about this server's standing with the facilitator (quota
 * used up, blocked, rate limited) or the facilitator failing, not the payment.
 */
const isFacilitatorTrouble = (status: number): boolean =>
  status >= 500 || status === 401 || status === 403 || status === 429;

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value ? value : undefined;

/** The one settlement failure that is not final (x402 v2 spec, section 9). */
const isPending = (result: Record<string, unknown>): boolean =>
  result.success !== true &&
  result.errorReason === 'settlement_pending' &&
  text(result.transaction) !== undefined;

/**
 * Verifies a payment payload with the facilitator.
 *
 * Fails closed. If the facilitator cannot be reached the payment is NOT
 * accepted: an unreachable verifier is not evidence that money moved, and this
 * path grants a paid tier. The caller should surface a 402 or 503 and let the
 * buyer retry.
 */
export async function verifyPayment(
  paymentHeader: string | null,
  requirements: PaymentRequirements,
): Promise<PaymentVerification> {
  const payload = decodePaymentHeader(paymentHeader);
  if (!payload) {
    return {
      valid: false,
      code: 'MALFORMED',
      reason: 'X-PAYMENT header is missing or is not a base64-encoded x402 payload',
    };
  }

  const requirement = toRequirement(requirements);
  const wrong = mismatch(payload, requirement);
  if (wrong) return { valid: false, code: 'UNVERIFIED', reason: wrong };

  try {
    const { status, ok, result } = await callFacilitator(
      'verify',
      payload,
      requirement,
      VERIFY_TIMEOUT_MS,
    );
    if (ok && result.isValid === true) {
      return { valid: true, payer: text(result.payer), transaction: text(result.transaction) };
    }

    const reason = text(result.invalidReason) ?? text(result.error);
    if (isFacilitatorTrouble(status)) {
      logger.error('The facilitator would not verify a payment', { status, reason });
      return {
        valid: false,
        code: 'UNAVAILABLE',
        reason: 'Payment could not be verified right now. No charge was made; please retry.',
      };
    }
    return {
      valid: false,
      code: 'UNVERIFIED',
      reason: reason ?? 'Facilitator reported the payment as invalid',
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error('Could not reach the facilitator to verify a payment', { error: message });
    return {
      valid: false,
      code: 'UNAVAILABLE',
      reason: 'Payment could not be verified right now. No charge was made; please retry.',
    };
  }
}

const toRequirement = ({ priceUsd, payTo }: PaymentRequirements): PaymentRequirement =>
  buildPaymentRequirement(priceUsd, payTo ?? RECEIVE_ADDRESS);

/**
 * Moves the money for a payment `verifyPayment` has accepted. Settling spends
 * the authorization's nonce, so of two requests carrying the same payment only
 * one can settle.
 */
export async function settlePayment(
  paymentHeader: string | null,
  requirements: PaymentRequirements,
): Promise<PaymentVerification> {
  const payload = decodePaymentHeader(paymentHeader);
  if (!payload) return { valid: false, code: 'MALFORMED', reason: 'No x402 payload to settle' };

  const requirement = toRequirement(requirements);
  const settle = () => callFacilitator('settle', payload, requirement, SETTLE_TIMEOUT_MS);
  try {
    let attempt = await settle();
    // Asked again with the same payment, a facilitator looks up the transaction
    // it already sent instead of sending another. Once, as the x402 SDKs do.
    if (isPending(attempt.result)) {
      const again = await settle().catch(() => null);
      if (again && !isFacilitatorTrouble(again.status)) attempt = again;
    }
    const { status, ok, result } = attempt;
    const transaction = text(result.transaction) ?? text(result.txHash);
    if (ok && result.success === true && transaction) {
      return { valid: true, payer: text(result.payer), transaction };
    }

    const reason =
      text(result.errorReason) ?? text(result.error) ?? `Facilitator returned ${status}`;
    const settlement: FailedSettlement = {
      success: false,
      errorReason: reason,
      transaction: transaction ?? '',
      network: requirement.network,
      ...(text(result.payer) && { payer: text(result.payer) }),
    };
    if (isPending(result)) {
      logger.error('A payment was broadcast but is not confirmed', {
        transaction,
        sale: requirements.description,
      });
      return {
        valid: false,
        code: 'PENDING',
        reason: `The payment was sent as ${transaction} but is not confirmed yet. Do not sign another one. Check that transaction first; if it went through, contact support with its hash.`,
        settlement,
      };
    }
    // Not the buyer's fault, so 503 (try later) rather than 402 (pay again). It is
    // an error for the operator: until it clears, nothing can be sold.
    if (isFacilitatorTrouble(status)) {
      logger.error('The facilitator could not settle a verified payment', {
        status,
        reason,
        sale: requirements.description,
      });
      return {
        valid: false,
        code: 'UNAVAILABLE',
        reason: `Payment settlement did not complete (${reason}). Nothing was granted. Send the same payment again instead of signing a new one. If your wallet shows the transfer, contact support with its transaction hash.`,
        settlement,
      };
    }
    logger.warn('Facilitator did not settle a verified payment', { status, reason });
    return { valid: false, code: 'UNVERIFIED', reason, settlement };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error('Could not reach the facilitator to settle a payment', { error: message });
    return {
      valid: false,
      code: 'UNAVAILABLE',
      reason:
        'Payment settlement could not be confirmed. Nothing was granted. Send the same payment again instead of signing a new one. If your wallet shows the transfer, contact support with its transaction hash.',
    };
  }
}

/**
 * Verifies a payment and then settles it, so money has actually moved before
 * the caller grants anything. This is the function a route that SELLS
 * something must use; `verifyPayment` alone never charges the buyer.
 *
 * Fails closed at every step: no payee configured, an invalid payload, a
 * rejected settlement, or an unreachable facilitator all return `valid: false`
 * and nothing is charged or granted.
 */
export async function collectPayment(
  paymentHeader: string | null,
  requirements: PaymentRequirements,
): Promise<PaymentVerification> {
  const payTo = requirements.payTo ?? RECEIVE_ADDRESS;
  if (!payTo || payTo.toLowerCase() === ZERO_ADDRESS) {
    return {
      valid: false,
      code: 'NOT_CONFIGURED',
      reason: 'Payments are not enabled on this deployment (no receiving wallet is configured).',
    };
  }

  const verification = await verifyPayment(paymentHeader, { ...requirements, payTo });
  if (!verification.valid) return verification;

  const settlement = await settlePayment(paymentHeader, { ...requirements, payTo });
  return settlement.valid
    ? { ...settlement, payer: settlement.payer ?? verification.payer }
    : settlement;
}
