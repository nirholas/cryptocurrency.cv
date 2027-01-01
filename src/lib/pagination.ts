/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * Pagination for list endpoints, so that no response carries a whole upstream
 * array unless the caller walks through it page by page.
 *
 * @module lib/pagination
 */

import { optionalIntParam } from '@/lib/query-params';

export const DEFAULT_PAGE_LIMIT = 50;
export const MAX_PAGE_LIMIT = 250;

/** Far past any list served here; keeps offsets safe integers. */
const MAX_OFFSET = 10_000_000;

export interface PaginationOptions {
  /** Page size when the caller gives none, or one that is not a number. */
  defaultLimit?: number;
  /** Largest page size a caller can ask for. */
  maxLimit?: number;
}

export interface PaginationParams {
  limit: number;
  offset: number;
  /** 1-indexed page that `offset` falls on. */
  page: number;
}

export interface PaginationMeta {
  /** Items available across all pages. */
  total: number;
  limit: number;
  offset: number;
  /** Items in this page. */
  count: number;
  hasMore: boolean;
  /** `offset` of the next page, or null on the last one. */
  nextOffset: number | null;
}

/**
 * Read `limit` (or `per_page`) and `offset` (or a 1-indexed `page`). The first
 * name of each pair wins when both are given. Values out of range are clamped,
 * and anything that is not a number counts as absent.
 */
export function parsePagination(
  searchParams: URLSearchParams,
  { defaultLimit = DEFAULT_PAGE_LIMIT, maxLimit = MAX_PAGE_LIMIT }: PaginationOptions = {},
): PaginationParams {
  const limitRange = { min: 1, max: maxLimit };
  const limit =
    optionalIntParam(searchParams, 'limit', limitRange) ??
    optionalIntParam(searchParams, 'per_page', limitRange) ??
    Math.min(defaultLimit, maxLimit);

  const page = optionalIntParam(searchParams, 'page', { min: 1, max: MAX_OFFSET }) ?? 1;
  const offset =
    optionalIntParam(searchParams, 'offset', { min: 0, max: MAX_OFFSET }) ??
    Math.min((page - 1) * limit, MAX_OFFSET);

  return { limit, offset, page: Math.floor(offset / limit) + 1 };
}

/** Cut one page out of `items` and describe where it sits in the whole. */
export function paginateArray<T>(
  items: readonly T[],
  { limit, offset }: Pick<PaginationParams, 'limit' | 'offset'>,
): { items: T[]; pagination: PaginationMeta } {
  const total = items.length;
  const pageItems = items.slice(offset, offset + limit);
  const end = offset + pageItems.length;
  const hasMore = end < total;

  return {
    items: pageItems,
    pagination: {
      total,
      limit,
      offset,
      count: pageItems.length,
      hasMore,
      nextOffset: hasMore ? end : null,
    },
  };
}

/**
 * Pagination as response headers, for endpoints whose body is a bare JSON
 * array and so has no room for a `pagination` key.
 */
export function paginationHeaders(pagination: PaginationMeta): Record<string, string> {
  return {
    'X-Total-Count': String(pagination.total),
    'X-Pagination': JSON.stringify(pagination),
    'Access-Control-Expose-Headers': 'X-Total-Count, X-Pagination',
  };
}
