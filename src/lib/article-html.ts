/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * Sanitize HTML fetched from a third-party article page (Node.js hosts).
 *
 * DOMPurify over jsdom. The Cloudflare Workers build replaces this module with
 * `article-html.workers.ts`, which applies the same policy with sanitize-html
 * (jsdom is several megabytes and leans on Node internals workerd lacks).
 *
 * @module lib/article-html
 */

import DOMPurify from 'isomorphic-dompurify';

import { ARTICLE_ALLOWED_ATTRIBUTES, ARTICLE_ALLOWED_TAGS } from './article-html-policy';

const ALLOWED_ATTR = [...new Set(Object.values(ARTICLE_ALLOWED_ATTRIBUTES).flat())];

/** Keep only the formatting tags and link targets in {@link ARTICLE_ALLOWED_TAGS}. */
export function sanitizeArticleHtml(html: string): string {
  return DOMPurify.sanitize(html, { ALLOWED_TAGS: [...ARTICLE_ALLOWED_TAGS], ALLOWED_ATTR });
}
