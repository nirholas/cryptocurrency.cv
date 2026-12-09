/**
 * The source transforms scripts/cloudflare/build.mjs applies to its staging copy.
 */
import { describe, expect, it } from 'vitest';

import { declaresEdgeRuntime, toNodeRuntime, workersOverrideTarget } from './stage.mjs';

describe('toNodeRuntime', () => {
  it('rewrites a single-quoted edge runtime export', () => {
    expect(toNodeRuntime("import x from 'y';\nexport const runtime = 'edge';\nexport const revalidate = 60;\n")).toBe(
      "import x from 'y';\nexport const runtime = 'nodejs';\nexport const revalidate = 60;\n",
    );
  });

  it('rewrites a double-quoted edge runtime export', () => {
    expect(toNodeRuntime('export const runtime = "edge";')).toBe('export const runtime = "nodejs";');
  });

  it('tolerates spacing variations', () => {
    expect(toNodeRuntime("export  const runtime='edge'")).toBe("export  const runtime='nodejs'");
  });

  it('leaves other code alone', () => {
    const source = [
      "export const runtime = 'nodejs';",
      "const label = 'edge';",
      "// export const runtime = 'edge' was removed",
      "if (runtime === 'edge') {}",
    ].join('\n');
    expect(toNodeRuntime(source)).toBe(source);
  });

  it('does not touch mismatched quotes', () => {
    expect(toNodeRuntime(`export const runtime = 'edge";`)).toBe(`export const runtime = 'edge";`);
  });
});

describe('declaresEdgeRuntime', () => {
  it('detects the export and agrees with toNodeRuntime', () => {
    const source = "export const runtime = 'edge';";
    expect(declaresEdgeRuntime(source)).toBe(true);
    expect(declaresEdgeRuntime(source)).toBe(true);
    expect(declaresEdgeRuntime(toNodeRuntime(source))).toBe(false);
  });
});

describe('workersOverrideTarget', () => {
  it.each([
    ['src/lib/foo.workers.ts', 'src/lib/foo.ts'],
    ['src/lib/foo.workers.tsx', 'src/lib/foo.tsx'],
    ['src/lib/a.b.workers.mjs', 'src/lib/a.b.mjs'],
  ])('maps %s to %s', (file, target) => {
    expect(workersOverrideTarget(file)).toBe(target);
  });

  it.each(['src/lib/foo.ts', 'src/lib/workers.ts', 'src/lib/foo.workers.test.ts', 'src/lib/foo.workers.json'])(
    'ignores %s',
    (file) => {
      expect(workersOverrideTarget(file)).toBeNull();
    },
  );
});
