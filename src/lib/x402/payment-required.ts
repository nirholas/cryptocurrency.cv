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
 * x402 "Payment Required" body builder.
 *
 * Produces the 402 challenge that x402scan probes and that every x402 client
 * reads to construct a payment. Runtime 402 behaviour is authoritative over
 * the static OpenAPI document, so this is the file that decides whether an
 * endpoint is actually invocable by a paying agent.
 *
 * It lives outside `middleware/` and imports no request-plumbing so the shape
 * can be asserted directly in tests.
 *
 * @see https://x402scan.com/discovery/spec
 * @module lib/x402/payment-required
 */

import { NextResponse } from 'next/server';
import { ENDPOINT_METADATA, usdToUsdc } from '@/lib/x402/pricing';
import { getReceiveAddress, CURRENT_NETWORK, USDC_ADDRESS, USDC_DOMAIN } from '@/lib/x402/config';
import { ENDPOINT_METADATA_FULL } from '@/lib/openapi/endpoint-metadata.generated';

const USDC_ASSET = USDC_ADDRESS;

/** Seconds a signed payment stays valid. Covers the slowest answer plus settlement. */
export const PAYMENT_TIMEOUT_SECONDS = 300;

/** What a payer signs, and what the facilitator checks the signature against. */
export interface PaymentRequirement {
  scheme: 'exact';
  network: string;
  /** Atomic token units (6 decimals), never decimal dollars. */
  amount: string;
  asset: string;
  payTo: string;
  maxTimeoutSeconds: number;
  extra: { name: string; version: string };
}

/**
 * The x402 v2 payment requirement for a price. The challenge quotes it, the
 * facilitator verifies and settles against it, and both must be identical.
 */
export function buildPaymentRequirement(price: string | number, payTo: string): PaymentRequirement {
  return {
    scheme: 'exact',
    network: CURRENT_NETWORK,
    amount: usdToUsdc(price),
    asset: USDC_ASSET,
    payTo,
    maxTimeoutSeconds: PAYMENT_TIMEOUT_SECONDS,
    extra: { ...USDC_DOMAIN },
  };
}

export const BASE_URL = process.env.NEXT_PUBLIC_APP_URL || 'https://cryptocurrency.cv';

/**
 * Hostnames this deployment will name in a payment document.
 *
 * A reflected `Host` header must never reach a challenge body: it is the field
 * a client reads to decide what it is paying for. Only hosts the operator has
 * vouched for are honoured, everything else falls back to the configured
 * origin.
 */
const ALLOWED_HOSTS: ReadonlySet<string> = new Set(
  [
    safeHost(BASE_URL),
    ...(process.env.X402_ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((entry) => safeHost(entry.trim()))
      .filter(Boolean),
    // A dev server is never the origin an attacker is trying to substitute.
    ...(process.env.NODE_ENV === 'production' ? [] : ['localhost', '127.0.0.1', '[::1]']),
  ].filter((host): host is string => Boolean(host)),
);

function safeHost(value: string): string | undefined {
  if (!value) return undefined;
  try {
    return new URL(value.includes('://') ? value : `https://${value}`).hostname;
  } catch {
    return undefined;
  }
}

/**
 * The public origin to name in a challenge for this request.
 *
 * `NEXT_PUBLIC_APP_URL` is inlined at build time, so an image built once and
 * deployed to a second hostname keeps naming the first one in every challenge
 * it issues. Self-hosters hit that immediately, and the symptom is a client
 * paying for a resource URL that is not the one it called. Read the host off
 * the request instead, and only trust it when the operator has allowed it.
 */
export function resolveOrigin(request?: {
  headers: { get(name: string): string | null };
  nextUrl?: { origin: string; protocol?: string };
}): string {
  if (!request) return BASE_URL;

  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const host = forwardedHost || request.headers.get('host')?.trim();
  if (!host) return BASE_URL;

  const hostname = safeHost(host);
  if (!hostname || !ALLOWED_HOSTS.has(hostname)) return BASE_URL;

  const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
  const protocol = forwardedProto || request.nextUrl?.protocol?.replace(':', '') || 'https';
  return `${protocol}://${host}`;
}

/** Build input schema for the accepts[].outputSchema.input field (x402scan format) */
export function buildInputSchemaForAccepts(
  path: string,
  method: string,
  origin: string = BASE_URL,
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
    url: `${origin}${path}`,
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
 * Response schema for a route whose success body is not statically derivable
 * (it proxies an upstream payload, or assembles the body at runtime). Naming
 * properties it might not return would be worse than admitting it is an
 * open JSON object.
 */
export const GENERIC_OUTPUT_SCHEMA = {
  type: 'object',
  description: 'JSON response payload',
  additionalProperties: true,
};

/** Get endpoint metadata (parameters, description) for Bazaar schema */
export function getEndpointMeta(
  path: string,
  method?: string,
): {
  description: string;
  methods: string[];
  parameters?: Record<
    string,
    { type: string; description: string; required?: boolean; default?: string }
  >;
  outputSchema?: object;
} {
  const full = (
    ENDPOINT_METADATA_FULL as Record<
      string,
      {
        description?: string;
        methods?: string[];
        parameters?: Record<
          string,
          { type: string; description: string; required?: boolean; default?: string }
        >;
        outputSchema?: object;
        outputSchemas?: Record<string, object>;
      }
    >
  )[path];
  const legacy = (
    ENDPOINT_METADATA as Record<
      string,
      {
        description?: string;
        parameters?: Record<
          string,
          { type: string; description: string; required?: boolean; default?: string }
        >;
        outputSchema?: object;
      }
    >
  )[path];
  const derived = method ? full?.outputSchemas?.[method.toUpperCase()] : undefined;
  return {
    description: full?.description ?? legacy?.description ?? `API endpoint: ${path}`,
    methods: full?.methods ?? ['GET'],
    parameters: full?.parameters ?? legacy?.parameters,
    outputSchema: derived ?? legacy?.outputSchema ?? full?.outputSchema,
  };
}

/**
 * Largest bazaar block, in bytes of JSON, sent in the PAYMENT-REQUIRED header.
 * Clients copy it into PAYMENT-SIGNATURE, and Node refuses a request whose
 * headers pass 16 KB in all.
 */
const MAX_HEADER_BAZAAR_BYTES = 4096;

/** A value the parameter's own schema accepts: its default, or its name as a placeholder. */
function exampleValue(name: string, p: { type: string; default?: string }): string | number {
  if (p.type !== 'number') return p.default ?? `<${name}>`;
  const parsed = Number(p.default);
  return p.default !== undefined && Number.isFinite(parsed) ? parsed : 1;
}

/**
 * Build the extensions.bazaar block for a 402 response.
 *
 * `info` is an example call and `schema` is the JSON Schema it must satisfy;
 * facilitators check one against the other before they list a resource. The
 * places a validator looks are exact: the input schema at
 * `schema.properties.input.properties.body` (falling back to `.queryParams`)
 * and the output schema at `schema.properties.output.properties.example`.
 *
 * @see https://x402scan.com/discovery/spec
 * @see https://docs.x402.org/extensions/bazaar
 */
export function buildBazaarExtensions(path: string, method: string) {
  const meta = getEndpointMeta(path, method);
  const carriesBody = method === 'POST' || method === 'PUT' || method === 'PATCH';

  const properties: Record<string, { type: string; description: string }> = {};
  const example: Record<string, string | number> = {};
  const required: string[] = [];
  for (const [name, p] of Object.entries(meta.parameters ?? {})) {
    properties[name] = {
      type: p.type === 'number' ? 'number' : 'string',
      description: p.description,
    };
    if (p.required) required.push(name);
    if (p.required || p.default !== undefined) example[name] = exampleValue(name, p);
  }
  const inputSchema = {
    type: 'object',
    properties,
    ...(required.length > 0 ? { required } : {}),
  };

  return {
    bazaar: {
      info: {
        input: {
          type: 'http',
          method,
          ...(carriesBody ? { bodyType: 'json', body: example } : { queryParams: example }),
        },
        output: { type: 'json' },
      },
      schema: {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: {
          input: {
            type: 'object',
            properties: {
              type: { type: 'string', const: 'http' },
              method: { type: 'string', enum: [method] },
              ...(carriesBody
                ? { bodyType: { type: 'string', enum: ['json'] }, body: inputSchema }
                : { queryParams: inputSchema }),
            },
            required: carriesBody ? ['type', 'method', 'bodyType', 'body'] : ['type', 'method'],
            additionalProperties: false,
          },
          output: {
            type: 'object',
            properties: {
              type: { type: 'string' },
              example: meta.outputSchema ?? GENERIC_OUTPUT_SCHEMA,
            },
            required: ['type'],
          },
        },
        required: ['input'],
      },
    },
  };
}

/** The bazaar block for the header: the full one, or a generic output schema when that is too big. */
function headerExtensions(path: string, method: string) {
  const extensions = buildBazaarExtensions(path, method);
  if (Buffer.byteLength(JSON.stringify(extensions)) > MAX_HEADER_BAZAAR_BYTES) {
    extensions.bazaar.schema.properties.output.properties.example = GENERIC_OUTPUT_SCHEMA;
  }
  return extensions;
}

/**
 * Build a standards-compliant x402 v2 402 response with accepts array and
 * extensions.bazaar schema.
 *
 * Used as fallback when the SDK proxy cannot initialise, and as the
 * safety net when the proxy throws at request time.
 *
 * With no receiving wallet configured the `payTo` field is left out, so the
 * document cannot be paid. It never names the zero address.
 *
 * @see https://x402scan.com/discovery/spec
 */
export function buildPaymentRequiredBody(
  pathname: string,
  method: string,
  price: string,
  origin: string = BASE_URL,
): Record<string, unknown> {
  const payTo = getReceiveAddress();
  const { payTo: _payTo, ...requirement } = buildPaymentRequirement(price, payTo ?? '');
  const meta = getEndpointMeta(pathname, method);
  const inputSchema = buildInputSchemaForAccepts(pathname, method, origin);
  const outputSchema = meta.outputSchema ?? GENERIC_OUTPUT_SCHEMA;

  return {
    x402Version: 2,
    error: 'Payment Required',
    accepts: [
      {
        ...requirement,
        ...(payTo && { payTo }),
        // The x402 v1 name for the same figure, still read by v1 clients.
        maxAmountRequired: requirement.amount,
        outputSchema: {
          input: inputSchema,
          output: outputSchema,
        },
      },
    ],
    resource: {
      url: `${origin}${pathname}`,
      description: meta.description,
      mimeType: 'application/json',
    },
    extensions: buildBazaarExtensions(pathname, method),
  };
}

/** The parts of a request a gate response reads. */
interface GatedRequest {
  method: string;
  headers: { get(name: string): string | null };
  nextUrl: { origin: string; pathname: string; protocol?: string };
}

/** A gate answer depends on the caller's credentials, so no cache may reuse it. */
const GATE_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Cache-Control': 'no-store',
};

/**
 * 503 for a paid endpoint on a deployment with no receiving wallet.
 */
export function paymentsNotConfiguredResponse(endpoint: string): NextResponse {
  return NextResponse.json(
    {
      error: 'Paid endpoint unavailable',
      code: 'PAYMENTS_NOT_CONFIGURED',
      message: `${endpoint} is a paid endpoint and payments are not enabled on this deployment. No payment was requested or taken.`,
    },
    { status: 503, headers: { ...GATE_HEADERS, 'Retry-After': '3600' } },
  );
}

/**
 * The PAYMENT-REQUIRED header, where x402 v2 clients look for the challenge.
 * They read nothing else, so it carries the input and output schemas too.
 */
function paymentRequiredHeader(
  body: Record<string, unknown>,
  extensions: Record<string, unknown>,
  price: string,
  payTo: string,
): string {
  const { x402Version, error, resource } = body;
  const accepts = [buildPaymentRequirement(price, payTo)];
  return Buffer.from(JSON.stringify({ x402Version, error, resource, accepts, extensions })).toString(
    'base64',
  );
}

/**
 * 402 challenge for a request that carries no usable credentials, built from
 * local pricing alone so it never waits on the facilitator.
 *
 * Answers 503 when there is no wallet to name, so no caller of this function
 * can issue a challenge that burns the payment.
 */
export function paymentRequiredResponse(
  request: GatedRequest,
  endpoint: string,
  price: string,
  /** Why a payment that was sent is refused. SDK clients read it from `error` in the header. */
  refusal?: string,
): NextResponse {
  const payTo = getReceiveAddress();
  if (!payTo) return paymentsNotConfiguredResponse(endpoint);

  const origin = resolveOrigin(request);
  const { pathname } = request.nextUrl;
  const body = {
    ...buildPaymentRequiredBody(pathname, request.method, price, origin),
    ...(refusal && { error: refusal }),
  };
  return NextResponse.json(
    {
      ...body,
      code: 'PAYMENT_REQUIRED',
      message:
        refusal ?? `This endpoint requires a payment of ${price} USD, or a valid API key.`,
      price,
      getKey: '/api-keys',
    },
    {
      status: 402,
      headers: {
        ...GATE_HEADERS,
        'PAYMENT-REQUIRED': paymentRequiredHeader(
          body,
          headerExtensions(pathname, request.method),
          price,
          payTo,
        ),
        'Access-Control-Expose-Headers': 'PAYMENT-REQUIRED',
        'X-Payment-Required': 'true',
        'X-Price-USD': price,
        'X-Network': CURRENT_NETWORK,
      },
    },
  );
}
