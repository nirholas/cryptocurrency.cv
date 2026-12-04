/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

/**
 * The install steps in the README only work when each package's manifest names files its
 * build really writes. `@nirholas/crypto-news@1.0.1` went to npm with `exports.import`
 * set to `dist/index.mjs`, a file tsup never emits for a `"type": "module"` package, so
 * the README's `import { CryptoNews } from '@nirholas/crypto-news'` died with
 * ERR_MODULE_NOT_FOUND. These tests hold every tsup-built package to tsup's naming rules.
 */

import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();

interface Manifest {
  name: string;
  version: string;
  type?: string;
  main?: string;
  module?: string;
  types?: string;
  bin?: Record<string, string>;
  exports?: Record<string, string | Record<string, string>>;
  scripts?: Record<string, string>;
}

function read(path: string): string {
  return readFileSync(join(ROOT, path), 'utf8');
}

function readManifest(dir: string): Manifest {
  return JSON.parse(read(`${dir}/package.json`)) as Manifest;
}

function normalize(target: string): string {
  return target.replace(/^\.\//, '');
}

/**
 * File names `tsup <entries> --format cjs,esm --dts` writes. With `"type": "module"` the
 * ES build is `.js` and the CommonJS build `.cjs`; without it they are `.mjs` and `.js`.
 */
function tsupOutputs(manifest: Manifest) {
  const build = manifest.scripts?.build ?? '';
  const entries = build.split(/\s+/).filter((word) => /^src\/.+\.tsx?$/.test(word));
  const isModule = manifest.type === 'module';
  const esm = isModule ? 'js' : 'mjs';
  const cjs = isModule ? 'cjs' : 'js';
  const files = new Set<string>();
  for (const entry of entries) {
    const name = basename(entry).replace(/\.tsx?$/, '');
    files.add(`dist/${name}.${esm}`);
    files.add(`dist/${name}.${cjs}`);
    files.add(`dist/${name}.d.ts`);
    files.add(`dist/${name}.d.${isModule ? 'cts' : 'mts'}`);
  }
  return { files, esm, cjs };
}

function declaredTargets(manifest: Manifest): string[] {
  const targets = [manifest.main, manifest.module, manifest.types, ...Object.values(manifest.bin ?? {})];
  for (const entry of Object.values(manifest.exports ?? {})) {
    targets.push(...(typeof entry === 'string' ? [entry] : Object.values(entry)));
  }
  return targets.filter((target): target is string => Boolean(target)).map(normalize);
}

function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let index = 0; index < 3; index++) {
    if (left[index] !== right[index]) return left[index] - right[index];
  }
  return 0;
}

describe.each(['sdk/typescript', 'sdk/x402-conformance', 'sdk/react'])(
  '%s package entry points',
  (dir) => {
    const manifest = readManifest(dir);
    const { files, esm, cjs } = tsupOutputs(manifest);

    it('builds both module formats with tsup', () => {
      expect(manifest.scripts?.build).toMatch(/^tsup .*--format cjs,esm .*--dts/);
      expect(files.size).toBeGreaterThan(0);
    });

    it('names only files the build writes', () => {
      expect(declaredTargets(manifest).filter((target) => !files.has(target))).toEqual([]);
    });

    it('serves the ES build to import and the CommonJS build to require', () => {
      const root = manifest.exports?.['.'] as Record<string, string>;
      expect(normalize(root.import)).toBe(`dist/index.${esm}`);
      expect(normalize(root.require)).toBe(`dist/index.${cjs}`);
      expect(normalize(manifest.main ?? '')).toBe(`dist/index.${cjs}`);
      expect(normalize(manifest.module ?? '')).toBe(`dist/index.${esm}`);
    });
  },
);

describe('@nirholas/crypto-news release version', () => {
  it('is newer than 1.0.1, the npm release whose import entry does not exist', () => {
    // npm refuses to republish a version, so the corrected entry points can only reach
    // `npm install @nirholas/crypto-news` users under a higher number.
    const manifest = readManifest('sdk/typescript');
    expect(compareVersions(manifest.version, '1.0.1')).toBeGreaterThan(0);

    const lock = JSON.parse(read('sdk/typescript/package-lock.json')) as {
      version: string;
      packages: Record<string, { version: string }>;
    };
    expect(lock.version).toBe(manifest.version);
    expect(lock.packages[''].version).toBe(manifest.version);
  });
});

describe('x402-conformance command line', () => {
  it('runs the ES build of the CLI under both command names', () => {
    const manifest = readManifest('sdk/x402-conformance');
    expect(manifest.bin).toEqual({ 'x402-conformance': 'dist/cli.js', '402c': 'dist/cli.js' });
    expect(read('sdk/x402-conformance/src/cli.ts').startsWith('#!/usr/bin/env node')).toBe(true);
  });
});
