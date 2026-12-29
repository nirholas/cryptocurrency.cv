/**
 * x402scan discovery contract.
 *
 * x402scan reads two sources and treats runtime behaviour as authoritative:
 * the OpenAPI document at /openapi.json, then the live 402 challenge. Both
 * used to drift from what its parser reads, and the failures were invisible
 * from the outside: every operation carried a price and an input schema, but
 * in shapes the parser resolved to nothing, so endpoints listed without
 * schemas and registration probes reported them as missing.
 *
 * These tests pin the exact shapes the parser looks up.
 *
 * @see https://x402scan.com/discovery/spec
 */

import { existsSync, readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { generateOpenAPISpec } from '../generator';
import {
  BASE_URL,
  buildBazaarExtensions,
  buildPaymentRequiredBody,
  paymentRequiredResponse,
  resolveOrigin,
} from '@/lib/x402/payment-required';
import { getCharge } from '@/lib/x402/charges';

type Operation = {
  summary?: string;
  security?: Record<string, unknown[]>[];
  parameters?: { name: string; in: string }[];
  requestBody?: { content: Record<string, { schema: unknown }> };
  responses: Record<string, { content?: Record<string, { schema: unknown }> }>;
  'x-payment-info'?: {
    price?: { mode?: string; currency?: string; amount?: string };
    protocols?: Record<string, unknown>[];
  };
};

const spec = generateOpenAPISpec() as unknown as {
  openapi: string;
  info: { title: string; version: string; contact?: { email?: string }; 'x-guidance': string };
  paths: Record<string, Record<string, Operation>>;
};

const operations = Object.entries(spec.paths).flatMap(([path, item]) =>
  Object.entries(item).map(([method, operation]) => ({ path, method, operation })),
);

/** Charged for at runtime, per the rule the payment gate applies. */
const isPaid = (path: string, method = 'GET') => getCharge(method, path) !== null;

const paidOperations = operations.filter(({ path, method }) => isPaid(path, method));
const freeOperations = operations.filter(({ path, method }) => !isPaid(path, method));

describe('OpenAPI discovery document', () => {
  it('declares every top-level field the parser requires', () => {
    expect(spec.openapi).toMatch(/^3\./);
    expect(spec.info.title).toBeTruthy();
    expect(spec.info.version).toBeTruthy();
    expect(spec.info['x-guidance']).toBeTruthy();
    expect(Object.keys(spec.paths).length).toBeGreaterThan(300);
  });

  it('publishes a reachable contact so origin ownership can be verified', () => {
    expect(spec.info.contact?.email).toMatch(/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i);
  });

  it('has both paid and free operations to check', () => {
    expect(paidOperations.length).toBeGreaterThan(70);
    expect(freeOperations.length).toBeGreaterThan(300);
  });

  it('prices every paid operation in the structured x-payment-info format', () => {
    for (const { path, method, operation } of paidOperations) {
      const info = operation['x-payment-info'];
      expect(info, `${method} ${path} x-payment-info`).toBeDefined();
      // A flat `{ price: "0.001", pricingMode: "fixed" }` still parses, but
      // only through the legacy fallback the audit flags.
      expect(info!.price, `${method} ${path} price`).toBeTypeOf('object');
      expect(info!.price!.mode).toBe('fixed');
      expect(info!.price!.currency).toBe('USD');
      expect(`$${Number(info!.price!.amount)}`, `${method} ${path}`).toBe(getCharge(method, path));
    }
  });

  it('declares protocols as objects, not bare names', () => {
    for (const { path, method, operation } of paidOperations) {
      const protocols = operation['x-payment-info']!.protocols;
      expect(Array.isArray(protocols), `${method} ${path} protocols`).toBe(true);
      // `{ x402: {} }` is canonical; `"x402"` or `{ x402: true }` is malformed.
      for (const entry of protocols!) {
        expect(entry.x402).toBeTypeOf('object');
        expect(Array.isArray(entry.x402)).toBe(false);
      }
    }
  });

  it('gives every operation both an input and an output schema', () => {
    for (const { path, method, operation } of operations) {
      const hasParameters = (operation.parameters ?? []).length > 0;
      const hasBody = Boolean(operation.requestBody?.content?.['application/json']?.schema);
      expect(hasParameters || hasBody, `${method} ${path} input schema`).toBe(true);

      const ok = operation.responses['200'];
      expect(ok?.content, `${method} ${path} output schema`).toBeDefined();
      const [mediaType] = Object.values(ok!.content!);
      expect(mediaType.schema).toBeTypeOf('object');
    }
  });

  it('advertises a 402 on every paid operation', () => {
    for (const { path, method, operation } of paidOperations) {
      expect(operation.responses['402'], `${method} ${path} 402`).toBeDefined();
    }
  });

  it('never advertises payment on a route the gate lets through free', () => {
    // The runtime 402 overrules the spec, so a free route that claims a price
    // fails its registration probe with "expected 402, got 200".
    for (const { path, method, operation } of freeOperations) {
      expect(operation['x-payment-info'], `${method} ${path} x-payment-info`).toBeUndefined();
      expect(operation.responses['402'], `${method} ${path} 402`).toBeUndefined();
      // An empty security array is the explicit "public" declaration.
      expect(operation.security, `${method} ${path} security`).toEqual([]);
    }
  });
});

describe('while payments are switched off', () => {
  const off = generateOpenAPISpec(undefined, false) as unknown as typeof spec;
  const offOperations = Object.entries(off.paths).flatMap(([path, item]) =>
    Object.entries(item).map(([method, operation]) => ({ path, method, operation })),
  );

  it('lists the same operations, none of them with a price', () => {
    expect(offOperations.length).toBe(operations.length);
    for (const { path, method, operation } of offOperations) {
      expect(operation['x-payment-info'], `${method} ${path} x-payment-info`).toBeUndefined();
      expect(operation.responses['402'], `${method} ${path} 402`).toBeUndefined();
    }
    expect(off.info['x-guidance']).toContain('Payments are switched off');
    expect(spec.info['x-guidance']).not.toContain('Payments are switched off');
  });

  it('marks everything public except the premium routes, which need a key', () => {
    for (const { path, method, operation } of offOperations) {
      const closed =
        isPaid(path, method) &&
        path.startsWith('/api/premium/') &&
        path !== '/api/premium/streams/prices';
      expect(operation.security, `${method} ${path} security`).toEqual(
        closed ? [{ ApiKeyAuth: [] }] : [],
      );
    }
  });
});

describe('origin resolution', () => {
  // NEXT_PUBLIC_APP_URL is inlined at build time, so an image built once and
  // deployed to a second hostname would name the first one in every challenge
  // it issues. Reading the host off the request fixes that, and the allowlist
  // is what keeps a spoofed Host header out of a payment document.
  const request = (headers: Record<string, string>) => ({
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
  });

  it('falls back to the configured origin when there is no request', () => {
    expect(resolveOrigin()).toBe(BASE_URL);
  });

  it('honours a forwarded host the deployment answers for', () => {
    const host = new URL(BASE_URL).host;
    expect(resolveOrigin(request({ 'x-forwarded-host': host, 'x-forwarded-proto': 'https' }))).toBe(
      `https://${host}`,
    );
  });

  it('refuses a host this deployment does not answer for', () => {
    // A reflected Host must never reach the field a client reads to decide
    // what it is paying for.
    expect(resolveOrigin(request({ host: 'attacker.example' }))).toBe(BASE_URL);
    expect(resolveOrigin(request({ 'x-forwarded-host': 'attacker.example' }))).toBe(BASE_URL);
  });

  it('names the resource it was actually called on', () => {
    const host = new URL(BASE_URL).host;
    const body = buildPaymentRequiredBody('/api/v1/news', 'GET', '$0.01', `https://${host}`) as {
      resource: { url: string };
    };
    expect(body.resource.url).toBe(`https://${host}/api/v1/news`);
  });
});

describe('info.x-guidance', () => {
  // The guidance is injected into agent context verbatim. A path that 404s or
  // a price on a route that is actually free costs an agent a wasted call, and
  // nothing else in the build checks it.
  const cited = [...spec.info['x-guidance'].matchAll(/(?:GET|POST|PUT|DELETE) (\/api\/\S*)/g)]
    .map((m) => m[1].replace(/[?,.]$/, ''))
    .filter((path, index, all) => all.indexOf(path) === index);

  // `/api/solana/*` is a family, not a route: assert the family is non-empty.
  const families = cited.filter((path) => path.endsWith('*'));
  const referenced = cited.filter((path) => !path.endsWith('*') && !path.includes('?'));

  it('names endpoints that exist', () => {
    expect(referenced.length).toBeGreaterThan(20);
    for (const path of referenced) {
      expect(spec.paths[path], `x-guidance references ${path}`).toBeDefined();
    }
  });

  it('names route families that have members', () => {
    expect(families.length).toBeGreaterThan(0);
    for (const family of families) {
      const prefix = family.slice(0, -1);
      const members = Object.keys(spec.paths).filter((path) => path.startsWith(prefix));
      expect(members.length, `x-guidance references ${family}`).toBeGreaterThan(0);
    }
  });

  it('never quotes a price for a route the gate serves free', () => {
    const guidance = spec.info['x-guidance'];
    for (const path of referenced.filter((p) => !isPaid(p) && !isPaid(p, 'POST'))) {
      const line = guidance.split('\n').find((l) => l.includes(`${path} `)) ?? '';
      expect(line, `${path} is free but quoted a price`).not.toMatch(/\(\$[\d.]+\)/);
    }
  });
});

describe('runtime 402 challenge', () => {
  const body = buildPaymentRequiredBody('/api/v1/sentiment', 'GET', '$0.01') as {
    x402Version: number;
    accepts: { amount: string; network: string; asset: string; outputSchema: unknown }[];
    extensions: {
      bazaar: {
        schema: {
          properties: {
            input: { properties: Record<string, unknown> };
            output: { properties: { example?: unknown } };
          };
        };
      };
    };
  };

  it('speaks x402 v2', () => {
    expect(body.x402Version).toBe(2);
    expect(body.accepts.length).toBeGreaterThan(0);
  });

  it('quotes the amount in token atomic units, not decimal dollars', () => {
    // $0.01 of 6-decimal USDC is 10000 atomic units. "0.01" here is the
    // malformed-runtime-amount failure.
    expect(body.accepts[0].amount).toBe('10000');
    expect(body.accepts[0].amount).toMatch(/^\d+$/);
  });

  it('exposes the input schema where a v2 validator looks it up', () => {
    const input = body.extensions.bazaar.schema.properties.input.properties;
    // Resolution order is body, then queryParams. A GET has the latter.
    const resolved = input.body ?? input.queryParams;
    expect(resolved, 'schema.properties.input.properties.{body,queryParams}').toBeTypeOf('object');
  });

  it('exposes the output schema where a v2 validator looks it up', () => {
    const example = body.extensions.bazaar.schema.properties.output.properties.example;
    expect(example, 'schema.properties.output.properties.example').toBeTypeOf('object');
  });

  it('carries the legacy accepts[].outputSchema pair for v1 readers', () => {
    expect(body.accepts[0].outputSchema).toMatchObject({
      input: expect.any(Object),
      output: expect.any(Object),
    });
  });
});

const PRICED = paidOperations.map(({ path, method }) => ({ path, method: method.toUpperCase() }));

describe('PAYMENT-REQUIRED header', () => {
  beforeEach(() => {
    vi.stubEnv('X402_PAY_TO', '0x1111111111111111111111111111111111111111');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const challenge = ({ path, method }: { path: string; method: string }) => {
    const request = new NextRequest(`https://cryptocurrency.cv${path}`, { method });
    return paymentRequiredResponse(request, path, '$0.01').headers;
  };

  it('carries both schemas for every priced operation, and stays small', () => {
    expect(PRICED.length).toBeGreaterThan(50);
    for (const operation of PRICED) {
      const label = `${operation.method} ${operation.path}`;
      const header = challenge(operation).get('PAYMENT-REQUIRED') ?? '';
      expect(header.length, label).toBeLessThan(7000);
      const { bazaar } = JSON.parse(Buffer.from(header, 'base64').toString()).extensions;
      const { input, output } = bazaar.schema.properties;
      expect(input.properties.body ?? input.properties.queryParams, label).toBeTypeOf('object');
      expect(output.properties.example, label).toBeTypeOf('object');
    }
  });

  it('gives an example call that its own schema accepts', () => {
    for (const operation of PRICED) {
      const { info, schema } = buildBazaarExtensions(operation.path, operation.method).bazaar;
      const example: Record<string, unknown> =
        'body' in info.input ? info.input.body : info.input.queryParams;
      const input = schema.properties.input.properties;
      const accepted = 'body' in input ? input.body : input.queryParams;
      const label = `${operation.method} ${operation.path}`;
      expect(input.method.enum, label).toContain(info.input.method);
      for (const name of accepted.required ?? []) expect(example, label).toHaveProperty(name);
      for (const [name, value] of Object.entries(example)) {
        expect(typeof value, `${label} ${name}`).toBe(accepted.properties[name].type);
      }
    }
  });

  it('says why a payment was refused, and puts a plain prompt there otherwise', () => {
    const errorOf = (refusal?: string) => {
      const request = new NextRequest('https://cryptocurrency.cv/api/v1/sentiment');
      const { headers } = paymentRequiredResponse(request, '/api/v1/sentiment', '$0.01', refusal);
      return JSON.parse(Buffer.from(headers.get('PAYMENT-REQUIRED') ?? '', 'base64').toString())
        .error;
    };
    expect(errorOf()).toBe('Payment Required');
    expect(errorOf('insufficient_funds')).toBe('insufficient_funds');
  });

  it('offers no payment scheme the gate cannot verify', () => {
    expect(challenge({ path: '/api/v1/sentiment', method: 'GET' }).get('WWW-Authenticate')).toBeNull();
  });
});

describe('x-guidance size', () => {
  it('fits what x402scan passes to an agent', () => {
    expect(spec.info['x-guidance'].length).toBeLessThanOrEqual(4000);
  });
});

describe('advertised methods', () => {
  it('are the ones each route exports', () => {
    const wrong = Object.entries(generateOpenAPISpec().paths).flatMap(([path, item]) => {
      const route = `src/app${path.replace(/\{(\w+)\}/g, '[$1]')}/route.ts`;
      if (!existsSync(route)) return [];
      const source = readFileSync(route, 'utf8');
      return Object.keys(item)
        .map((method) => method.toUpperCase())
        .filter((method) => /^(GET|POST|PUT|PATCH|DELETE)$/.test(method))
        .filter((method) => !new RegExp(`export [^;(=]*\\b${method}\\b`).test(source))
        .map((method) => `${method} ${path}`);
    });
    expect(wrong).toEqual([]);
  });
});
