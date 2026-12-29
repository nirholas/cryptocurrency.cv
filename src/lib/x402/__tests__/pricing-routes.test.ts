import { globSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { API_PRICING, ENDPOINT_METADATA, PREMIUM_PRICING, SITE_PRICING } from '@/lib/x402/pricing';

const routes = globSync('src/app/api/**/route.ts').map((file) =>
  file.replace(/^src\/app/, '').replace(/\/route\.ts$/, ''),
);

/** A price covers its own route, or the routes below it (/api/v1/coin/[coinId]). */
const isServed = (path: string) =>
  routes.some((route) => route === path || route.startsWith(`${path}/`));

describe('priced endpoints', () => {
  it.each([
    ['API_PRICING', API_PRICING],
    ['PREMIUM_PRICING', PREMIUM_PRICING],
    ['SITE_PRICING', SITE_PRICING],
    ['ENDPOINT_METADATA', ENDPOINT_METADATA],
  ])('%s offers nothing that no route serves', (_name, table) => {
    expect(Object.keys(table).filter((path) => !isServed(path))).toEqual([]);
  });
});
