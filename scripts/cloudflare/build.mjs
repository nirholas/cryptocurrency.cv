#!/usr/bin/env node
/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * Build the site for Cloudflare Workers with OpenNext.
 *
 *   node scripts/cloudflare/build.mjs        (bun run cf:build)
 *
 * Steps:
 *   1. Mirror the repository into `.cf-build/` (gitignored) and apply the
 *      Workers transforms from `./stage.mjs` there, never in the working tree.
 *   2. `next build` in the staging copy with standalone output, with the
 *      `vars` from `wrangler.jsonc` as environment defaults so the values Next
 *      inlines at build time match what the Worker runs with.
 *   3. Copy the instrumentation chunks Next 16 leaves out of standalone output
 *      (OpenNext copies instrumentation only from there, so without this every
 *      request fails with a ChunkLoadError from the instrumentation hook).
 *   4. `opennextjs-cloudflare build --skipNextBuild`.
 *   5. Collect the files route handlers read with `node:fs` at runtime
 *      (docs, blog content, llms.txt, package.json) into `.open-next/fs`,
 *      which wrangler attaches as modules so they appear under `/bundle`.
 *   6. Link `.open-next` at the repository root to the staging copy's output,
 *      where `wrangler.jsonc` and `opennextjs-cloudflare preview|deploy` expect
 *      it. A link rather than a move: the bundle `require()`s its chunks and
 *      wasm by absolute path inside `.cf-build/.open-next`, so that is where the
 *      files have to stay.
 *
 * @module scripts/cloudflare/build
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { SOURCE_EXTENSIONS, declaresEdgeRuntime, toNodeRuntime, workersOverrideTarget } from './stage.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const STAGE = path.join(ROOT, '.cf-build');
const STAGE_REL = path.relative(ROOT, STAGE);
const require = createRequire(path.join(ROOT, 'package.json'));

/**
 * Top-level entries never mirrored. The lockfile stays out on purpose: with no
 * lockfile in the staging copy, Next and OpenNext both resolve the repository
 * root as the workspace root, so `node_modules` there is inside the build root.
 */
const SKIP_TOP_LEVEL = new Set([
  '.git',
  '.next',
  '.open-next',
  '.wrangler',
  '.cf-build',
  'node_modules',
  'pnpm-lock.yaml',
  'coverage',
  'playwright-report',
  'test-results',
]);

/** Files read at runtime through `node:fs`, relative to the project root. */
const RUNTIME_FILES = [
  { dir: 'docs', match: /\.md$/ },
  { dir: 'content', match: /\.(md|mdx|json|ya?ml)$/ },
  { file: 'mkdocs.yml' },
  { file: 'package.json' },
  { file: 'public/llms.txt' },
  { file: 'public/llms-full.txt' },
];

function log(message) {
  console.log(`[cf:build] ${message}`);
}

function run(command, args, options) {
  log(`${path.basename(command)} ${args.join(' ')}`);
  const result = spawnSync(command, args, { stdio: 'inherit', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${path.basename(command)} ${args[0]} exited with status ${result.status}`);
  }
}

/** The `vars` block of `wrangler.jsonc` (JSON with comments), parsed with TypeScript's JSONC reader. */
function wranglerVars() {
  const ts = require('typescript');
  const file = path.join(ROOT, 'wrangler.jsonc');
  const { config, error } = ts.parseConfigFileTextToJson(file, fs.readFileSync(file, 'utf8'));
  if (error) throw new Error(`wrangler.jsonc: ${ts.flattenDiagnosticMessageText(error.messageText, '\n')}`);
  return Object.fromEntries(Object.entries(config.vars ?? {}).map(([key, value]) => [key, String(value)]));
}

function walk(dir, visit) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules') walk(full, visit);
    } else if (entry.isFile()) {
      visit(full);
    }
  }
}

/** Mirror the repository into the staging directory, keeping its `.next/cache` between builds. */
function mirrorRepository() {
  fs.mkdirSync(STAGE, { recursive: true });
  for (const entry of fs.readdirSync(STAGE)) {
    if (entry !== '.next') fs.rmSync(path.join(STAGE, entry), { recursive: true, force: true });
  }
  for (const entry of fs.readdirSync(ROOT)) {
    if (SKIP_TOP_LEVEL.has(entry)) continue;
    fs.cpSync(path.join(ROOT, entry), path.join(STAGE, entry), {
      recursive: true,
      verbatimSymlinks: true,
      filter: (source) => path.basename(source) !== 'node_modules',
    });
  }
}

/** Apply the edge-runtime rewrite and the `.workers` module overrides to the staging copy. */
function transformStage() {
  let rewritten = 0;
  const overrides = [];
  const remaining = [];

  walk(path.join(STAGE, 'src'), (file) => {
    if (!SOURCE_EXTENSIONS.includes(path.extname(file))) return;
    const target = workersOverrideTarget(file);
    if (target) {
      overrides.push([file, target]);
      return;
    }
    const source = fs.readFileSync(file, 'utf8');
    const next = toNodeRuntime(source);
    if (next !== source) {
      fs.writeFileSync(file, next);
      rewritten++;
    }
  });

  for (const [override, target] of overrides) {
    if (!fs.existsSync(target)) {
      throw new Error(`${path.relative(STAGE, override)} overrides ${path.relative(STAGE, target)}, which does not exist`);
    }
    fs.renameSync(override, target);
  }

  walk(path.join(STAGE, 'src'), (file) => {
    if (SOURCE_EXTENSIONS.includes(path.extname(file)) && declaresEdgeRuntime(fs.readFileSync(file, 'utf8'))) {
      remaining.push(path.relative(STAGE, file));
    }
  });
  if (remaining.length > 0) throw new Error(`Edge runtime still declared in: ${remaining.join(', ')}`);

  log(`moved ${rewritten} edge route segments to the Node.js runtime`);
  log(`applied ${overrides.length} Workers module overrides: ${overrides.map(([, t]) => path.relative(STAGE, t)).join(', ')}`);
}

/**
 * Next 16 writes the instrumentation hook's chunks to `.next/server/chunks` but
 * leaves them out of `.next/standalone`; copy every file its trace lists that
 * standalone output is missing.
 */
function completeStandaloneInstrumentation() {
  const serverDir = path.join(STAGE, '.next', 'server');
  const traceFile = path.join(serverDir, 'instrumentation.js.nft.json');
  if (!fs.existsSync(traceFile)) return;

  const standaloneServer = path.join(STAGE, '.next', 'standalone', STAGE_REL, '.next', 'server');
  if (!fs.existsSync(standaloneServer)) {
    throw new Error(`Standalone output not found at ${path.relative(ROOT, standaloneServer)}`);
  }

  const { files } = JSON.parse(fs.readFileSync(traceFile, 'utf8'));
  let copied = 0;
  for (const file of ['instrumentation.js', ...files]) {
    const source = path.resolve(serverDir, file);
    const relative = path.relative(serverDir, source);
    // Only the build's own output: traced node_modules are OpenNext's to bundle.
    if (relative.startsWith('..') || !fs.existsSync(source)) continue;
    const destination = path.join(standaloneServer, relative);
    if (fs.existsSync(destination)) continue;
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(source, destination);
    copied++;
  }
  log(`copied ${copied} instrumentation files into standalone output`);
}

/** Collect the runtime-read files into `.open-next/fs`, the directory wrangler attaches as modules. */
function collectRuntimeFiles() {
  const fsDir = path.join(STAGE, '.open-next', 'fs');
  fs.rmSync(fsDir, { recursive: true, force: true });
  let count = 0;
  const copy = (relative) => {
    const destination = path.join(fsDir, relative);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(path.join(STAGE, relative), destination);
    count++;
  };
  for (const entry of RUNTIME_FILES) {
    if (entry.file) {
      if (fs.existsSync(path.join(STAGE, entry.file))) copy(entry.file);
      continue;
    }
    const dir = path.join(STAGE, entry.dir);
    if (!fs.existsSync(dir)) continue;
    walk(dir, (file) => {
      if (entry.match.test(file)) copy(path.relative(STAGE, file));
    });
  }
  log(`collected ${count} runtime files into .open-next/fs`);
}

/** Point `ROOT/.open-next` at `STAGE/.open-next` (a junction on Windows, which needs no elevation). */
function linkOutput() {
  const output = path.join(ROOT, '.open-next');
  fs.rmSync(output, { recursive: true, force: true });
  fs.symlinkSync(path.join(STAGE, '.open-next'), output, process.platform === 'win32' ? 'junction' : 'dir');
}

function main() {
  const started = Date.now();
  mirrorRepository();
  transformStage();

  const env = {
    ...wranglerVars(),
    ...process.env,
    CI: 'true',
    NODE_OPTIONS: [process.env.NODE_OPTIONS, '--max-old-space-size=8192'].filter(Boolean).join(' '),
    NEXT_PRIVATE_STANDALONE: 'true',
    NEXT_TELEMETRY_DISABLED: '1',
  };

  run(process.execPath, [require.resolve('next/dist/bin/next'), 'build'], { cwd: STAGE, env });
  completeStandaloneInstrumentation();

  const openNextCli = path.join(path.dirname(require.resolve('@opennextjs/cloudflare/package.json')), 'dist', 'cli', 'index.js');
  run(process.execPath, [openNextCli, 'build', '--skipNextBuild'], { cwd: STAGE, env });
  collectRuntimeFiles();

  linkOutput();

  log(`done in ${Math.round((Date.now() - started) / 1000)}s: .open-next is ready for wrangler`);
}

try {
  main();
} catch (error) {
  console.error(`[cf:build] ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}
