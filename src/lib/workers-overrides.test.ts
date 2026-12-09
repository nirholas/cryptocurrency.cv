/**
 * Every `*.workers.ts` module replaces its sibling in the Cloudflare Workers
 * build (scripts/cloudflare/build.mjs). A replacement that drops or renames an
 * export would only fail inside the Workers bundle, so check the export names
 * of each pair here.
 */
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = path.resolve(__dirname, '..');

function findOverrides(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : findOverrides(full);
    return /\.workers\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

const overrides = findOverrides(SRC);

describe('Workers module overrides', () => {
  it('exist for the modules that cannot run in workerd', () => {
    const relative = overrides.map((file) => path.relative(SRC, file)).sort();
    expect(relative).toEqual(
      expect.arrayContaining([
        'lib/article-html.workers.ts',
        'lib/liquidations/binance-feed.workers.ts',
        'lib/safe-fetch-dispatcher.workers.ts',
        'lib/telemetry-sdk.workers.ts',
      ]),
    );
  });

  it.each(overrides.map((file) => [path.relative(SRC, file), file]))(
    '%s exports exactly what the module it replaces exports',
    async (_name, file) => {
      const sibling = file.replace(/\.workers(\.tsx?)$/, '$1');
      const [replacement, original] = await Promise.all([import(file), import(sibling)]);
      expect(Object.keys(replacement).sort()).toEqual(Object.keys(original).sort());
      for (const key of Object.keys(original)) {
        expect(typeof replacement[key], key).toBe(typeof original[key]);
      }
    },
  );
});
