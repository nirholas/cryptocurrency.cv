/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/** @vitest-environment node */

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { V } from '../../scripts/brand-paths.mjs';

const read = (path: string) => readFileSync(path, 'utf8');
const V_ICONS = [
  'public/favicon.svg',
  'public/apple-touch-icon.svg',
  'public/icons/icon.svg',
  'public/icons/maskable-icon.svg',
  'docs/assets/logo.svg',
  'docs/assets/favicon.svg',
  'plugins/free-crypto-news/assets/logo.svg',
  'src/components/Logo.tsx',
];
const WORDMARKS = ['logo.svg', 'public/logo.svg', 'public/logo-dark.svg'];

describe('logos and icons', () => {
  it.each(V_ICONS)('%s draws the V from scripts/brand-paths.mjs', (path) => {
    expect(read(path)).toContain(V);
  });

  it('are outlines, so a missing font cannot replace a symbol with a box', () => {
    const icons = readdirSync('public/icons').filter((name) => name.endsWith('.svg'));
    const drawings = [...icons.map((name) => `public/icons/${name}`), ...V_ICONS.slice(0, -1), ...WORDMARKS];
    expect(drawings.filter((path) => read(path).includes('<text'))).toEqual([]);
  });

  it('exist wherever the site and the apps point to them', () => {
    const sources = [
      'public/manifest.json',
      'public/browserconfig.xml',
      'src/app/[locale]/layout.tsx',
      'src/app/[locale]/team/page.tsx',
      'src/components/Footer.tsx',
      'src/lib/push-notifications.ts',
      'src/lib/seo.ts',
    ];
    const paths = sources.flatMap((source) =>
      [...read(source).matchAll(/(?<![\w-])\/((?:icons\/|splash\/)?(?:[\w-]+\.svg|(?:icon|maskable|ms-icon|badge|shortcut|favicon|apple|logo|og-image)[\w-]*\.png))/g)].map(
        (match) => `public/${match[1]}`,
      ),
    );
    const mobile = [...read('mobile/app.json').matchAll(/"\.\/(assets\/[^"]+)"/g)].map((match) => `mobile/${match[1]}`);
    expect(paths.length).toBeGreaterThan(20);
    expect(mobile).toHaveLength(4);
    expect([...new Set([...paths, ...mobile])].filter((path) => !existsSync(path))).toEqual([]);
  });
});
