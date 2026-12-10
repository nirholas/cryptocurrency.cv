import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(__dirname, '../..');
const read = (file: string) => JSON.parse(readFileSync(resolve(root, file), 'utf8'));

const server = read('server.json');
const mcpPackage = read('mcp/package.json');

describe('MCP Registry manifest (server.json)', () => {
  it('uses the version of the published stdio package', () => {
    expect(server.version).toBe(mcpPackage.version);
  });

  it('lists the stdio package with the same name and version as mcp/package.json', () => {
    const npm = server.packages.find((p: { registryType: string }) => p.registryType === 'npm');
    expect(npm).toBeDefined();
    expect(npm.identifier).toBe(mcpPackage.name);
    expect(npm.version).toBe(mcpPackage.version);
    expect(npm.transport.type).toBe('stdio');
  });

  it('lets the registry verify ownership through mcpName in the npm package', () => {
    expect(mcpPackage.mcpName).toBe(server.name);
  });

  it('keeps the description inside the registry limit of 100 characters', () => {
    expect(server.description.length).toBeGreaterThan(0);
    expect(server.description.length).toBeLessThanOrEqual(100);
  });

  it('points the hosted remote at the Streamable HTTP endpoint', () => {
    expect(server.remotes).toContainEqual({
      type: 'streamable-http',
      url: 'https://cryptocurrency.cv/api/mcp',
    });
  });
});
