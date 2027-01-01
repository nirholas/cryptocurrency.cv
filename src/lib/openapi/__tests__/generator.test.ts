/**
 * OpenAPI generator tests.
 *
 * The manifest generator used to drop every route with a `[param]` segment,
 * so /api/coin/{id}, /api/alerts/{id} and 37 other endpoints were missing from
 * /api/openapi.json, docs/API.md and llms-full.txt even though they shipped.
 * These tests lock the dynamic-route behaviour in place.
 */

import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { generateOpenAPISpec, INTERNAL_METHODS, INTERNAL_ROUTES } from '../generator';
import { ROUTE_MANIFEST } from '../routes.generated';
import { getCharge } from '@/lib/x402/charges';

const spec = generateOpenAPISpec() as {
  paths: Record<string, Record<string, { parameters?: { name: string; in: string; required?: boolean }[] }>>;
};

describe('route manifest', () => {
  it('expresses dynamic segments in OpenAPI form, never Next.js form', () => {
    const nextStyle = ROUTE_MANIFEST.filter((r) => r.path.includes('['));
    expect(nextStyle).toEqual([]);
  });

  it('includes dynamic routes', () => {
    const dynamic = ROUTE_MANIFEST.filter((r) => r.path.includes('{'));
    expect(dynamic.length).toBeGreaterThan(20);
  });

  it('gives every route a category', () => {
    expect(ROUTE_MANIFEST.filter((r) => !r.category)).toEqual([]);
  });
});

describe('generateOpenAPISpec', () => {
  it('emits a path item for every manifest route that is not discovery-excluded', () => {
    const emitted = Object.keys(spec.paths);
    expect(emitted.length).toBeGreaterThan(300);
    expect(emitted.some((p) => p.includes('{'))).toBe(true);
  });

  it('declares a required path parameter for each {segment}', () => {
    for (const [path, item] of Object.entries(spec.paths)) {
      const expected = [...path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]);
      if (expected.length === 0) continue;
      for (const operation of Object.values(item)) {
        if (typeof operation !== 'object' || operation === null) continue;
        const declared = (operation.parameters ?? [])
          .filter((p) => p.in === 'path')
          .map((p) => p.name);
        expect(declared, `${path} path parameters`).toEqual(expected);
        for (const p of operation.parameters ?? []) {
          if (p.in === 'path') expect(p.required).toBe(true);
        }
      }
    }
  });

  it('keeps query parameters alongside path parameters on GET', () => {
    const dynamicGet = Object.entries(spec.paths).find(
      ([path, item]) => path.includes('{') && item.get,
    );
    expect(dynamicGet).toBeDefined();
    const params = dynamicGet![1].get!.parameters ?? [];
    expect(params.some((p) => p.in === 'path')).toBe(true);
    expect(params.some((p) => p.in === 'query')).toBe(true);
  });
});

describe('coverage of src/app/api', () => {
  /** Every route.ts on disk, in OpenAPI form: [id] and [...id] become {id}. */
  const onDisk = readdirSync(join(process.cwd(), 'src/app/api'), {
    recursive: true,
    encoding: 'utf-8',
  })
    .filter((file) => /(?:^|\/)route\.ts$/.test(file))
    .map((file) => `/api/${dirname(file)}`.replace(/\[(?:\.\.\.)?([^\]]+)\]/g, '{$1}'));

  // If this fails after `bun run docs:generate`, scripts/route-exclusions.js
  // hides a public route. If it fails for a new route, run that command, or
  // list the route in INTERNAL_ROUTES.
  it('publishes every route that is not listed as internal', () => {
    expect(onDisk.length).toBeGreaterThan(400);
    const missing = onDisk.filter((path) => !INTERNAL_ROUTES.has(path) && !spec.paths[path]);
    expect(missing).toEqual([]);
  });

  it('lists as internal only routes that exist, and publishes none of them', () => {
    const internal = [...INTERNAL_ROUTES];
    expect(internal.filter((path) => !onDisk.includes(path))).toEqual([]);
    expect(internal.filter((path) => spec.paths[path])).toEqual([]);
  });

  it('publishes the public methods of a route without its operator methods', () => {
    for (const [path, methods] of Object.entries(INTERNAL_METHODS)) {
      const published = Object.keys(spec.paths[path]);
      expect(published, path).toContain('get');
      for (const method of methods) expect(published, path).not.toContain(method.toLowerCase());
    }
    const pipelines = spec.paths['/api/pipelines'].get.parameters ?? [];
    expect(pipelines.map((p) => p.name)).not.toContain('pipelineId');
  });

  it.each([
    ['/api/bitcoin/network-stats', 'get'],
    ['/api/bitcoin/stats', 'get'],
    ['/api/data-sources/defi/dashboard', 'get'],
    ['/api/defi/protocol-health', 'get'],
    ['/api/defi/yields/stats', 'get'],
    ['/api/frames', 'get post'],
    ['/api/funding/dashboard', 'get'],
    ['/api/gateway', 'post'],
    ['/api/i18n/translate', 'get post'],
    ['/api/nft/collections/{slug}/activity', 'get'],
    ['/api/nft/collections/{slug}/stats', 'get'],
    ['/api/onchain/funding-metrics', 'get'],
    ['/api/onchain/gmx/stats', 'get'],
    ['/api/onchain/lido/stats', 'get'],
    ['/api/onchain/lth-metrics', 'get'],
    ['/api/onchain/maker/stats', 'get'],
    ['/api/onchain/metrics', 'get'],
    ['/api/onchain/miner-metrics', 'get'],
    ['/api/onchain/whale-metrics', 'get'],
    ['/api/origins', 'get post'],
    ['/api/pipelines', 'get'],
    ['/api/premium/streams/prices', 'get'],
    ['/api/rag/metrics', 'get'],
    ['/api/rag/stats', 'get'],
    ['/api/sample', 'get'],
    ['/api/social/monitor', 'get'],
    ['/api/stats', 'get'],
  ])('publishes %s (%s) at the price it charges', (path, methods) => {
    expect(Object.keys(spec.paths[path]).sort().join(' ')).toBe(methods);
    for (const [method, operation] of Object.entries(spec.paths[path])) {
      const info = (operation as { 'x-payment-info'?: { price: { amount: string } } })['x-payment-info'];
      expect(info ? `$${Number(info.price.amount)}` : null).toBe(getCharge(method, path));
    }
  });
});

describe('/api/predictions timeframe', () => {
  type Parameter = { name: string; description: string; schema: { enum?: string[] } };
  const { get, post } = spec.paths['/api/predictions'];

  it('is documented on GET as an upper bound', () => {
    const timeframe = (get.parameters as unknown as Parameter[]).find((p) => p.name === 'timeframe');
    expect(timeframe?.description).toMatch(/maximum resolution window/i);
    expect(timeframe?.description).toContain('upper bound');
    expect(timeframe?.description).toContain('withinDays');
    expect(timeframe?.description).toContain('7d returns everything that resolves within 7 days');
    expect(timeframe?.schema.enum).toEqual(['24h', '7d', '30d', '90d']);
  });

  it('keeps its other meaning on POST', () => {
    expect(JSON.stringify(post)).not.toContain('withinDays');
    expect(JSON.stringify(post)).toContain('Horizon of the new prediction');
  });
});
