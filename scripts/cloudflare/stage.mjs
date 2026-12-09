/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * Source transforms the Cloudflare build applies to its staging copy.
 *
 * The repository stays the single source for every platform. Vercel keeps its
 * edge routes and Node hosts keep their Node-only modules; only the gitignored
 * staging copy that `scripts/cloudflare/build.mjs` builds is rewritten:
 *
 * 1. `export const runtime = 'edge'` becomes `'nodejs'`. OpenNext runs every
 *    route inside workerd with `nodejs_compat` and rejects edge-runtime routes.
 * 2. A module with a `.workers` sibling (`foo.workers.ts` beside `foo.ts`) is
 *    replaced by that sibling, so code that needs a different implementation on
 *    Workers (no undici dispatcher, no jsdom, no long-lived socket) swaps in at
 *    build time without a runtime branch in the shared module.
 *
 * @module scripts/cloudflare/stage
 */

/** Matches a route segment's edge runtime export, in either quote style. */
const EDGE_RUNTIME = /^(\s*export\s+const\s+runtime\s*=\s*)(['"])edge\2/gm;

/** Source extensions the transforms read. */
export const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'];

/** Rewrite an edge-runtime route segment to the Node.js runtime; other source is returned as is. */
export function toNodeRuntime(source) {
  return source.replace(EDGE_RUNTIME, (_match, head, quote) => `${head}${quote}nodejs${quote}`);
}

/** True when `source` still declares the edge runtime. */
export function declaresEdgeRuntime(source) {
  EDGE_RUNTIME.lastIndex = 0;
  const found = EDGE_RUNTIME.test(source);
  EDGE_RUNTIME.lastIndex = 0;
  return found;
}

/**
 * For `src/lib/foo.workers.ts` return `src/lib/foo.ts`, the module it replaces
 * in the Cloudflare build; null for any other path.
 */
export function workersOverrideTarget(file) {
  const match = /^(.*)\.workers(\.[cm]?[jt]sx?)$/.exec(file);
  return match ? `${match[1]}${match[2]}` : null;
}
