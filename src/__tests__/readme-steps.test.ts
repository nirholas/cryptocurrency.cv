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
 * Commands in the README have to match the files they act on. Two did not: the Docker
 * quick start sent readers to a port Compose never publishes, and "run the MCP server
 * from a checkout" started a file that does not exist.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();

function read(path: string): string {
  return readFileSync(join(ROOT, path), 'utf8');
}

describe('README: Docker quick start', () => {
  it('gives the URL on the host port docker-compose.yml publishes', () => {
    // Only NGINX maps a port to the host; the app's 3000 is reachable inside the network.
    const compose = read('docker-compose.yml');
    const published = [...compose.matchAll(/^ +ports:\n((?: +- .*\n)+)/gm)].flatMap((block) =>
      [...block[1].matchAll(/"?(\d+):\d+"?/g)].map((mapping) => mapping[1]),
    );
    expect(published).toEqual(['80']);

    const url = /docker compose up -d\n# API on (\S+)/.exec(read('README.md'))?.[1];
    expect(url).toBe('http://localhost/api/news');
  });

  it('does not describe the Compose stack as serving on port 3000', () => {
    const guide = read('docs/DEPLOYMENT.md');
    expect(guide).not.toContain('starts the Next.js app on port `3000`');
    expect(guide).toContain('curl http://localhost/api/health');
  });
});

describe('README: run the MCP server from a checkout', () => {
  const command = /cd cryptocurrency\.cv\/mcp && ([^`]+)`/.exec(read('README.md'))?.[1] ?? '';
  const manifest = JSON.parse(read('mcp/package.json')) as {
    main: string;
    bin: Record<string, string>;
    scripts: Record<string, string>;
  };

  it('starts the entry point mcp/package.json declares', () => {
    const started = /node (\S+)$/.exec(command)?.[1];
    expect(started).toBe(manifest.main);
    expect(Object.values(manifest.bin)).toEqual([manifest.main]);
  });

  it('builds first, because the entry point is compiled output that is not checked in', () => {
    expect(manifest.main).toMatch(/^dist\//);
    expect(read('mcp/.gitignore').split('\n')).toContain('dist/');
    expect(existsSync(join(ROOT, 'mcp/src/index.ts'))).toBe(true);
    expect(manifest.scripts.build).toBeTruthy();
    expect(command).toBe(`npm install && npm run build && node ${manifest.main}`);
  });
});
