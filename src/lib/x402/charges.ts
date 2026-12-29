/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * Decides whether a request costs money, and how much.
 *
 * The payment gate, the OpenAPI document, /.well-known/x402 and the MCP tool
 * list all ask here, so what they advertise is what is charged.
 *
 * @module lib/x402/charges
 */

import {
  API_PRICING,
  ARCHIVE_FREE_DAYS,
  DEEP_ARCHIVE_PRICE,
  PREMIUM_PRICING,
  SITE_PRICING,
  toX402Price,
} from './pricing';

const DAY_MS = 86_400_000;

const V1 = API_PRICING as Record<string, string>;

/**
 * The path as the router will read it. An endpoint missing from the price
 * lists is free, so "/api/%61sk" and "/api/ask/" must not look unlisted.
 */
function normalizePath(pathname: string): string {
  let path = pathname;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    // Malformed escapes match no route.
  }
  return path.replace(/\/{2,}/g, '/').replace(/(.)\/+$/, '$1');
}

/** The entry for `path` or for the closest listed parent, e.g. /api/premium/x/y under /api/premium/x. */
function findEntry<T>(table: Record<string, T>, path: string): T | undefined {
  for (let key = path; key.length > '/api'.length; key = key.slice(0, key.lastIndexOf('/'))) {
    if (Object.hasOwn(table, key)) return table[key];
  }
  return undefined;
}

/** True when an archive query names a date older than the free window. */
function isDeepArchiveSearch(params: URLSearchParams): boolean {
  const oldestFree = Date.now() - (ARCHIVE_FREE_DAYS + 1) * DAY_MS;
  return ['start_date', 'end_date'].some((name) => {
    const value = params.get(name) ?? '';
    return /^\d{4}-\d{2}-\d{2}$/.test(value) && Date.parse(value) < oldestFree;
  });
}

/**
 * Price of one request as "$X.XX", or null when it is free.
 *
 * @param params the query, needed only for the archive, whose price depends on
 * the dates asked for. Without it the archive reads as free.
 */
export function getCharge(
  method: string,
  pathname: string,
  params?: URLSearchParams,
): string | null {
  const verb = method.toUpperCase() === 'HEAD' ? 'GET' : method.toUpperCase();
  if (verb === 'OPTIONS') return null;
  const path = normalizePath(pathname);

  const v1 = findEntry(V1, path);
  if (v1) return v1;
  const premium = findEntry(PREMIUM_PRICING, path);
  if (premium) return toX402Price(premium.price);

  const site = Object.hasOwn(SITE_PRICING, path) ? SITE_PRICING[path] : undefined;
  if (site?.methods.includes(verb)) return site.price;

  if (path === '/api/archive' && params && isDeepArchiveSearch(params)) return DEEP_ARCHIVE_PRICE;
  return null;
}
