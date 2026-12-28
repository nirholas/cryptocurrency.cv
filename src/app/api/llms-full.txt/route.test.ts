import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GET as aiPlugin } from '@/app/api/well-known/ai-plugin/route';
import { GET as llmsFull } from './route';

const file = (path: string) => readFileSync(path, 'utf8');

describe('served discovery documents', () => {
  it('serves the checked llms-full.txt', async () => {
    expect(await (await llmsFull()).text()).toBe(file('public/llms-full.txt'));
  });

  it('serves the checked plugin manifest', async () => {
    expect(await aiPlugin().json()).toEqual(JSON.parse(file('public/.well-known/ai-plugin.json')));
  });

  it('does not hide the files in public/.well-known behind a rewrite', () => {
    expect(file('next.config.js')).not.toMatch(/source: '\/\.well-known\/(?:agent|ai-plugin)\.json'/);
  });
});
