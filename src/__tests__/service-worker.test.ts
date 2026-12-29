/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const source = readFileSync('public/sw.js', 'utf8');
const literal = /const PRIVATE_PATHS =\s*\/(.+)\/;/.exec(source)?.[1] ?? '';
const privatePaths = new RegExp(literal);

describe('service worker', () => {
  it.each(['/dashboard', '/dashboard/keys', '/en/dashboard', '/zh-CN/login', '/api/auth/me', '/api/dashboard/keys'])(
    'never caches %s',
    (path) => expect(privatePaths.test(path)).toBe(true),
  );

  it.each(['/', '/en', '/alerts', '/dashboards', '/api/news', '/api/authors'])(
    'still caches %s',
    (path) => expect(privatePaths.test(path)).toBe(false),
  );
});
