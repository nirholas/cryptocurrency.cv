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
 * x402 Discovery Document Builder
 *
 * Builds the structured discovery document for /.well-known/x402.
 * Each resource includes an `accepts` array with payment requirements,
 * input/output schemas, and metadata — matching the x402 v2 format
 * expected by x402scan and other automated discovery tools.
 *
 * @module lib/x402/discovery
 * @see https://github.com/Merit-Systems/x402scan
 */

import { ROUTE_MANIFEST } from '@/lib/openapi/routes.generated';
import { ENDPOINT_METADATA_FULL } from '@/lib/openapi/endpoint-metadata.generated';
import {
  getOwnershipProofs,
  getReceiveAddress,
  isValidPayToAddress,
} from '@/lib/x402/config';
import { getCharge } from '@/lib/x402/charges';
import { PREMIUM_PRICING, ENDPOINT_METADATA } from '@/lib/x402/pricing';
import {
  BASE_URL,
  buildPaymentRequirement,
  GENERIC_OUTPUT_SCHEMA,
} from '@/lib/x402/payment-required';

/** Get description for a route */
function getRouteDescription(path: string): string {
  const fullMeta = (ENDPOINT_METADATA_FULL as Record<string, { description?: string }>)[path];
  if (fullMeta?.description) return fullMeta.description;

  const legacyMeta = (ENDPOINT_METADATA as Record<string, { description?: string }>)[path];
  if (legacyMeta?.description) return legacyMeta.description;

  const premiumMeta = (PREMIUM_PRICING as Record<string, { description?: string }>)[path];
  if (premiumMeta?.description) return premiumMeta.description;

  return `API endpoint: ${path}`;
}

/** Build input schema from parameters */
function buildInputSchema(
  path: string,
  method: string,
): { method: string; type: string; url: string; parameters?: Record<string, unknown> } {
  const fullMeta = (
    ENDPOINT_METADATA_FULL as Record<
      string,
      {
        parameters?: Record<
          string,
          { type: string; description: string; required?: boolean; default?: string }
        >;
      }
    >
  )[path];
  const legacyMeta = (
    ENDPOINT_METADATA as Record<
      string,
      {
        parameters?: Record<
          string,
          { type: string; description: string; required?: boolean; default?: string }
        >;
      }
    >
  )[path];

  const params = fullMeta?.parameters ?? legacyMeta?.parameters;
  const schema: {
    method: string;
    type: string;
    url: string;
    parameters?: Record<string, unknown>;
  } = {
    method,
    type: 'http',
    url: `${BASE_URL}${path}`,
  };

  if (params) {
    schema.parameters = Object.fromEntries(
      Object.entries(params).map(([name, p]) => [
        name,
        {
          type: p.type,
          description: p.description,
          ...(p.required ? { required: true } : {}),
          ...(p.default != null ? { default: p.default } : {}),
        },
      ]),
    );
  }

  return schema;
}

/**
 * Build the response schema for a route's method.
 *
 * Prefers the schema derived from the handler's own success bodies, then any
 * hand-written one, and finally the honest open-object shape. Returning null
 * (which this used to do for every route without a curated schema) reads to a
 * consumer as "this endpoint has no documented response".
 */
function buildOutputSchema(path: string, method: string): object {
  const fullMeta = (
    ENDPOINT_METADATA_FULL as Record<
      string,
      { outputSchema?: object; outputSchemas?: Record<string, object> }
    >
  )[path];
  const derived = fullMeta?.outputSchemas?.[method.toUpperCase()];
  if (derived) return derived;

  const legacyMeta = (ENDPOINT_METADATA as Record<string, { outputSchema?: object }>)[path];
  if (legacyMeta?.outputSchema) return legacyMeta.outputSchema;

  if (fullMeta?.outputSchema) return fullMeta.outputSchema;

  return GENERIC_OUTPUT_SCHEMA;
}

export interface X402Resource {
  resource: string;
  type: string;
  x402Version: number;
  accepts: X402Accept[];
  lastUpdated: string;
  metadata: Record<string, unknown>;
}

export interface X402Accept {
  scheme: string;
  network: string;
  amount: string;
  /** The x402 v1 name for `amount`. */
  maxAmountRequired: string;
  asset: string;
  payTo: string;
  resource: string;
  description: string;
  mimeType: string;
  maxTimeoutSeconds: number;
  extra: { name: string; version: string };
  outputSchema: {
    input: { method: string; type: string; url: string; parameters?: Record<string, unknown> };
    output: object;
  };
}

export interface X402Discovery {
  x402Version: number;
  resources: X402Resource[];
  ownershipProofs?: string[];
  /** Set, with an empty `resources`, when there is no wallet to pay. */
  error?: 'PAYMENTS_NOT_CONFIGURED';
  message?: string;
}

/**
 * Build the complete x402 discovery document (v2).
 * Returns structured resources with accepts arrays, schemas, and payment details.
 *
 * With no receiving wallet it advertises nothing: an agent that pays what this
 * document lists would otherwise send its USDC to the zero address.
 */
export function buildX402Discovery(): X402Discovery {
  const payTo = getReceiveAddress();
  if (!payTo) {
    return {
      x402Version: 1,
      error: 'PAYMENTS_NOT_CONFIGURED',
      message:
        'x402 payments are disabled until X402_PAY_TO is set to a valid non-zero EVM address',
      resources: [],
    };
  }

  const now = new Date().toISOString();
  const resources: X402Resource[] = [];

  for (const { path } of ROUTE_MANIFEST) {
    const meta = (ENDPOINT_METADATA_FULL as Record<string, { methods?: string[] }>)[path];
    const methods = meta?.methods ?? ['GET'];
    const description = getRouteDescription(path);

    for (const method of methods) {
      const price = getCharge(method, path);
      if (!price) continue;
      const requirement = buildPaymentRequirement(price, payTo);
      const fullUrl = `${BASE_URL}${path}`;
      const inputSchema = buildInputSchema(path, method);
      const outputSchema = buildOutputSchema(path, method);

      resources.push({
        resource: fullUrl,
        type: 'http',
        x402Version: 2,
        accepts: [
          {
            ...requirement,
            maxAmountRequired: requirement.amount,
            resource: fullUrl,
            description,
            mimeType: 'application/json',
            outputSchema: {
              input: inputSchema,
              output: outputSchema,
            },
          },
        ],
        lastUpdated: now,
        metadata: {
          price,
          path,
          method,
        },
      });
    }
  }

  // Last check before publishing: a burned payment cannot be undone.
  if (!resources.every((r) => r.accepts.every((accept) => isValidPayToAddress(accept.payTo)))) {
    throw new Error('[x402] Refusing to publish a discovery document with an invalid payTo');
  }

  const ownershipProofs = getOwnershipProofs();

  return {
    x402Version: 2,
    resources,
    ...(ownershipProofs && { ownershipProofs }),
  };
}
