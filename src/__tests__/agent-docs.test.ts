/**
 * The files that teach AI agents this API may only name endpoints that exist
 * and query parameters those endpoints read. A wrong parameter is worse than a
 * missing route: the API ignores it and the agent gets an answer to another
 * question.
 *
 * `npm run agents:sync` rewrites the generated parts and copies checked here.
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ZodObject } from 'zod';
import { MCP_TOOLS, buildToolRequest } from '@/lib/mcp/tools';
import * as schemas from '@/lib/schemas';

const API_DIR = 'src/app/api';
const markdownIn = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.md'))
    .map((file) => join(dir, file));

/** Playbooks for building the site name routes that are still to be written. */
const USER_SKILLS = ['coin-research', 'crypto-news-briefing', 'historical-trend-analysis', 'market-sentiment', 'rug-pull-news-check'];

const DOCUMENTS = [
  ...USER_SKILLS.map((name) => `skills/${name}/SKILL.md`),
  ...markdownIn('plugins'),
  ...markdownIn('examples/ai-platforms'),
  ...markdownIn('docs/integrations'),
  'SKILLS.md',
  'AGENTS.md',
  'docs/AGENTS.md',
  'README.md',
  'mcp/README.md',
  'public/llms.txt',
  'public/llms-full.txt',
  'public/.well-known/agent.json',
  'src/app/api/well-known/agents/route.ts',
];

const ROUTES = readdirSync(API_DIR, { recursive: true, encoding: 'utf8' })
  .filter((file) => /(?:^|\/)route\.tsx?$/.test(file))
  .map((file) => ({ path: `/api/${dirname(file)}`, file: join(API_DIR, file) }))
  // Exact paths before patterns.
  .sort((a, b) => a.path.split('[').length - b.path.split('[').length);

const ALIASES: Record<string, string> = { '/api/ethereum': '/api/news' };

function findRoute(path: string) {
  const wanted = (ALIASES[path] ?? path).split('/');
  return ROUTES.find(({ path: candidate }) => {
    const parts = candidate.split('/');
    if (parts.at(-1)?.startsWith('[...')) return parts.slice(0, -1).every((part, i) => part === wanted[i]);
    return parts.length === wanted.length && parts.every((part, i) => part === wanted[i] || part.startsWith('['));
  });
}

/** Query parameters a route reads: direct reads, its zod schemas, and routes or helpers it hands the request to. */
function parametersOf(file: string, seen = new Set<string>()): Set<string> {
  if (seen.has(file)) return new Set();
  seen.add(file);
  const source = readFileSync(file, 'utf8');
  const names = new Set<string>();
  for (const [, name] of source.matchAll(/(?:\b(?:get|getAll|has)\(|[pP]arams,\s*|\btext\()\s*['"]([\w-]+)['"]/g)) names.add(name);
  for (const [name] of source.matchAll(/\b\w+Schema2?\b/g)) {
    const schema = (schemas as Record<string, unknown>)[name] as ZodObject | undefined;
    for (const key of Object.keys(schema?.shape ?? {})) names.add(key);
  }
  for (const [, specifier] of source.matchAll(/from ['"]((?:@\/app\/api|\.{1,2})\/[^'"]*)['"]/g)) {
    const base = specifier.startsWith('@/') ? specifier.replace('@/', 'src/') : join(dirname(file), specifier);
    const target = [`${base}.ts`, `${base}/index.ts`].find((candidate) => existsSync(candidate));
    if (target) for (const name of parametersOf(target, seen)) names.add(name);
  }
  return names;
}

const exportsMethod = (file: string, method: string): boolean =>
  new RegExp(`export (?:async )?(?:function|const) ${method}\\b|export (?:const )?\\{[^}]*\\b${method}\\b[^}]*\\}`).test(readFileSync(file, 'utf8'));

/** Problems with one documented request, as readable strings. */
function problems(path: string, keys: string[], method?: string): string[] {
  const route = findRoute(path);
  if (!route) return [`${path} does not exist`];
  if (method && !exportsMethod(route.file, method)) return [`${path} does not answer ${method}`];
  const known = parametersOf(route.file);
  return keys.filter((key) => !known.has(key)).map((key) => `${path} does not read "${key}"`);
}

function documentedRequests(text: string): Array<{ path: string; keys: string[]; method?: string }> {
  const requests = text.matchAll(
    /(?:\b(GET|POST|PUT|PATCH|DELETE) )?(?<![\w./-])(?:https?:\/\/(?:www\.)?cryptocurrency\.cv)?(\/api\/(?:[\w\-./]|\[[^\]\s]*\]|\$?\{[^}\s]*\}|<[^>\s]*>|:\w+)*)(?:\?([^\s`"'|)\\]*))?(\*)?/g,
  );
  return [...requests]
    .filter(([, , path, , wildcard]) => !wildcard && !path.endsWith('/') && !path.includes('...'))
    .map(([, method, path, query = '']) => ({
      method,
      path: path.replace(/[.\-]+$/, '').replace(/\/(?:\$?\{[^}]*\}|<[^>]*>|:\w+|\[[^\]]*\])/g, '/x'),
      keys: [...query.matchAll(/(?:^|[&|])([A-Za-z_]\w*)=/g)].map(([, key]) => key),
    }));
}

describe('documents for AI agents', () => {
  it.each(DOCUMENTS)('%s names only real endpoints and parameters', (file) => {
    const requests = documentedRequests(readFileSync(file, 'utf8'));
    expect([...new Set(requests.flatMap(({ path, keys, method }) => problems(path, keys, method)))]).toEqual([]);
  });
});

/** Compares a generated file with what it should be, or writes it when asked to. */
function expectFile(file: string, wanted: string): void {
  if (process.env.UPDATE_AGENT_DOCS) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, wanted);
  }
  expect(existsSync(file) && readFileSync(file, 'utf8') === wanted, `${file} is stale: run npm run agents:sync`).toBe(true);
}

describe('generated files', () => {
  it('public/llms-full.txt lists every hosted MCP tool with its arguments', () => {
    const file = 'public/llms-full.txt';
    const text = readFileSync(file, 'utf8');
    const start = text.indexOf('## MCP Tool Signatures');
    const end = text.indexOf('\n---\n', start);
    const tools = MCP_TOOLS.map(({ name, description, params }) => {
      const args = Object.entries(params).map(([key, param]) => {
        const values = param.enum && param.enum.length <= 12 ? ` (${param.enum.join('|')})` : '';
        const fallback = param.default === undefined ? '' : `, default ${param.default}`;
        return `- \`${key}\` ${param.type}${values}${fallback}: ${param.description}`;
      });
      return `### ${name}\n${description}\n${args.join('\n') || 'No arguments.'}`;
    });
    const intro = `## MCP Tool Signatures\n\nThe ${MCP_TOOLS.length} tools of the hosted endpoint, https://cryptocurrency.cv/api/mcp.`;
    expectFile(file, `${text.slice(0, start)}${intro}\n\n${tools.join('\n\n')}\n${text.slice(end)}`);
  });

  it.each(['llms.txt', 'llms-full.txt', '.well-known/agent.json', '.well-known/ai-plugin.json'])('%s is the served copy', (file) => {
    expectFile(file, readFileSync(join('public', file), 'utf8'));
  });

  it.each(USER_SKILLS)('the Claude Code plugin ships skills/%s', (name) => {
    expectFile(`plugins/free-crypto-news/skills/${name}/SKILL.md`, readFileSync(`skills/${name}/SKILL.md`, 'utf8'));
  });
});

describe('plugin manifests', () => {
  const PLUGIN = 'plugins/free-crypto-news';
  const json = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
  const CLIENTS = ['claude', 'grok', 'cursor'];

  it.each(CLIENTS)('the %s plugin has the released version and is in its marketplace', (client) => {
    const manifest = json(`${PLUGIN}/.${client}-plugin/plugin.json`);
    const marketplace = json(`.${client}-plugin/marketplace.json`);
    expect(manifest.version).toBe(json('mcp/package.json').version);
    expect(marketplace.plugins.map((plugin: { name: string }) => plugin.name)).toEqual([manifest.name]);
    expect(join(marketplace.plugins[0].source)).toBe(PLUGIN);
    expect(marketplace.plugins[0].description).toBe(manifest.description);
  });

  it.each(['grok', 'cursor'])('the %s plugin uses the hosted server and counts its tools', (client) => {
    const manifest = json(`${PLUGIN}/.${client}-plugin/plugin.json`);
    expect(json(join(PLUGIN, manifest.mcpServers)).mcpServers['free-crypto-news'].url).toBe('https://cryptocurrency.cv/api/mcp');
    expect(manifest.description).toContain(`${MCP_TOOLS.length} read-only tools`);
    if (manifest.logo) expect(existsSync(join(PLUGIN, manifest.logo))).toBe(true);
  });

  it('plugins, skills and pages do not claim an open-source license', () => {
    const files = [
      ...markdownIn('plugins'),
      ...markdownIn('skills'),
      ...CLIENTS.map((client) => `${PLUGIN}/.${client}-plugin/plugin.json`),
      ...['about', 'contact', 'pricing', 'terms'].map((page) => `src/app/[locale]/${page}/page.tsx`),
      'messages/en.json',
    ];
    expect(files.filter((file) => /\bMIT\b|(?<!not )open[- ]source (?:and|crypto|under|project)|open-source,/i.test(readFileSync(file, 'utf8')))).toEqual([]);
    // The repository's license, plus permission to install the plugin.
    const [intro, terms] = readFileSync('LICENSE', 'utf8').split('All rights reserved.');
    const plugin = readFileSync(`${PLUGIN}/LICENSE`, 'utf8');
    expect(plugin.startsWith(intro)).toBe(true);
    expect(plugin.endsWith(terms)).toBe(true);
    expect(plugin).toMatch(/you may install and use this\s+plugin/);
  });

  it('the API skill pairs real hosted tool names with real local ones', () => {
    const skill = readFileSync(`${PLUGIN}/skills/crypto-news-api/SKILL.md`, 'utf8');
    const local = readFileSync('mcp/src/tools.ts', 'utf8');
    const pairs = [...skill.matchAll(/^\| `(\w+)`[^|]*\| `(\w+)`/gm)];
    expect(pairs.length).toBeGreaterThan(0);
    for (const [, hosted, stdio] of pairs) {
      expect(MCP_TOOLS.map(({ name }) => name)).toContain(hosted);
      expect(local).toMatch(new RegExp(`['"]${stdio}['"]`));
    }
  });
});

describe('hosted MCP tools', () => {
  it.each(MCP_TOOLS.map((tool) => [tool.name, tool] as const))('%s sends only parameters its endpoint reads', (_name, tool) => {
    const args = Object.fromEntries(
      Object.entries(tool.params).map(([key, param]) => [
        key,
        param.enum?.[0] ?? (param.type === 'number' ? 1 : param.type === 'boolean' ? true : 'x'),
      ]),
    );
    let request;
    try {
      request = buildToolRequest(tool, args, 'https://cryptocurrency.cv');
    } catch {
      // Tools that refuse some combinations are covered by the parity test.
      return;
    }
    const url = new URL(request.url);
    expect(problems(url.pathname, [...url.searchParams.keys()], request.method)).toEqual([]);
  });
});
