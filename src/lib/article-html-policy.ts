/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * What survives sanitizing a fetched article's HTML: basic formatting and links,
 * nothing that runs or styles. Shared by both sanitizer implementations
 * (`./article-html` on Node.js, `./article-html.workers` on Cloudflare Workers)
 * so the two can never disagree about the policy.
 *
 * @module lib/article-html-policy
 */

export const ARTICLE_ALLOWED_TAGS = [
  'p',
  'br',
  'b',
  'i',
  'em',
  'strong',
  'a',
  'ul',
  'ol',
  'li',
  'h1',
  'h2',
  'h3',
] as const;

/** Attributes kept, per tag. Only links keep one. */
export const ARTICLE_ALLOWED_ATTRIBUTES: Readonly<Record<string, readonly string[]>> = { a: ['href'] };
