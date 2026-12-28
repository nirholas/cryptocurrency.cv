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
 * Package manifests, charts and SDK READMEs must point at this repository. Several used
 * to name npm scopes, GitHub accounts and a Go module path that belong to other people,
 * so `npm install`, `go get` and the "source" links sent users to the wrong place.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();
const REPOSITORY = 'https://github.com/nirholas/cryptocurrency.cv';

function read(path: string): string {
  return readFileSync(join(ROOT, path), 'utf8');
}

function readJson<T>(path: string): T {
  return JSON.parse(read(path)) as T;
}

const FOREIGN_OWNERS = /nicholasrq|nicholasgriffintn|AItoolsbyai|WilliamAGH|AustinKelsay/;

describe('package ownership metadata', () => {
  it.each([
    'cli/README.md',
    'cli/package.json',
    'telegram/package.json',
    'telegram/bun.lock',
    'infra/k8s/Chart.yaml',
    'infra/k8s/values.yaml',
    'mobile/README.md',
    'sdk/go/README.md',
    'sdk/react/package.json',
    'sdk/ruby/fcn-sdk.gemspec',
    'sdk/rust/Cargo.toml',
  ])('%s names no other account or npm scope', (path) => {
    expect(read(path)).not.toMatch(FOREIGN_OWNERS);
  });

  it('publishes the CLI and the Telegram bot under the @nirholas scope', () => {
    expect(readJson<{ name: string }>('cli/package.json').name).toBe('@nirholas/fcn-cli');
    expect(readJson<{ name: string }>('telegram/package.json').name).toBe(
      '@nirholas/fcn-telegram-bot',
    );
    // The CLI is not on npm yet, so the README installs from a clone. Any npm install it
    // does name has to be ours.
    expect(read('cli/README.md')).not.toMatch(/npm (?:install|i) -g (?!@nirholas\/fcn-cli\b)/);
  });

  it('documents the Go module path that sdk/go/go.mod declares', () => {
    const modulePath = /^module\s+(\S+)/m.exec(read('sdk/go/go.mod'))?.[1];
    expect(modulePath).toBe('github.com/nirholas/cryptocurrency.cv/sdk/go');

    const readme = read('sdk/go/README.md');
    expect(readme).toContain(`go get ${modulePath}`);
    expect(readme).toContain(`cryptonews "${modulePath}"`);
    expect(readme).not.toContain('github.com/nirholas/free-crypto-news/sdk/go');
  });

  it('points the Rust crate, the Ruby gem and the Helm chart at this repository', () => {
    expect(read('sdk/rust/Cargo.toml')).toContain(`repository = "${REPOSITORY}"`);
    expect(read('sdk/ruby/fcn-sdk.gemspec')).toContain(`spec.homepage      = '${REPOSITORY}'`);
    expect(read('infra/k8s/Chart.yaml')).toContain(`  - ${REPOSITORY}`);
    // No public image is published, so the chart must not name one that cannot be pulled.
    expect(read('infra/k8s/values.yaml')).toContain('repository: registry.example.com/crypto-news');
  });
});
