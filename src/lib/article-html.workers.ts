/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * Sanitize HTML fetched from a third-party article page (Cloudflare Workers).
 *
 * Replaces `article-html.ts` in the Workers build. sanitize-html parses with
 * htmlparser2, which needs no DOM, and applies the same policy as the DOMPurify
 * version: allowed tags keep their text, `<script>`, `<style>` and similar
 * lose theirs, and `href` keeps only http, https, mailto and tel targets.
 *
 * @module lib/article-html.workers
 */

import sanitizeHtml from 'sanitize-html';

import { ARTICLE_ALLOWED_ATTRIBUTES, ARTICLE_ALLOWED_TAGS } from './article-html-policy';

const allowedAttributes = Object.fromEntries(
  Object.entries(ARTICLE_ALLOWED_ATTRIBUTES).map(([tag, attributes]) => [tag, [...attributes]]),
);

/** Keep only the formatting tags and link targets in {@link ARTICLE_ALLOWED_TAGS}. */
export function sanitizeArticleHtml(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: [...ARTICLE_ALLOWED_TAGS],
    allowedAttributes,
    allowedSchemes: ['http', 'https', 'mailto', 'tel'],
    allowProtocolRelative: false,
  });
}
