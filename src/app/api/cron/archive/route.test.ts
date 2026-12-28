// @vitest-environment node
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { getArticlesToArchive } = vi.hoisted(() => ({ getArticlesToArchive: vi.fn() }));
vi.mock('@/lib/crypto-news', () => ({ getArticlesToArchive, getHomepageNews: vi.fn() }));

import { GET } from '@/app/api/cron/archive/route';
import { clearArticleStoreCache, readStoredMonth } from '@/lib/article-store';

let dir: string;
const call = (secret = 's3cret') =>
  GET(
    new NextRequest('http://localhost/api/cron/archive', {
      headers: { Authorization: `Bearer ${secret}` },
    }),
  );

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'archive-cron-'));
  clearArticleStoreCache();
  vi.stubEnv('CRON_SECRET', 's3cret');
  vi.stubEnv('KV_REST_API_URL', '');
  vi.stubEnv('KV_REST_API_TOKEN', '');
  vi.stubEnv('ARTICLE_STORE_DIR', dir);
  getArticlesToArchive.mockResolvedValue(
    [1, 2].map((n) => ({
      title: `Ethereum headline number ${n} for today`,
      link: `https://example.com/${n}`,
      pubDate: '2026-12-28T05:00:00.000Z',
      source: 'Example',
      sourceKey: 'example',
      category: 'ethereum',
      timeAgo: '1h ago',
    })),
  );
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(dir, { recursive: true, force: true });
});

describe('GET /api/cron/archive', () => {
  it('saves new articles to disk and counts only those', async () => {
    const first = await (await call()).json();
    const second = await (await call()).json();

    expect(first).toMatchObject({ success: true, storage: 'disk', stats: { archived: 2 } });
    expect(second.stats).toEqual({ fetched: 2, archived: 0, updated: 0 });
    expect(await readStoredMonth('2026-12')).toHaveLength(2);
  });

  it('fails instead of reporting success when nothing can be saved', async () => {
    vi.stubEnv('ARTICLE_STORE_DIR', '');
    const response = await call();

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ success: false, storage: 'none' });
  });

  it('fails when the directory cannot be written', async () => {
    await fs.writeFile(path.join(dir, 'file'), '');
    vi.stubEnv('ARTICLE_STORE_DIR', path.join(dir, 'file'));

    expect((await call()).status).toBe(500);
  });

  it('rejects a wrong secret', async () => {
    expect((await call('nope')).status).toBe(401);
  });
});
