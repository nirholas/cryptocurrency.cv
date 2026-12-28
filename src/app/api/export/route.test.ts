import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getLatestNews: vi.fn(), getTopCoins: vi.fn() }));
vi.mock('@/lib/crypto-news', async (original) => ({
  ...(await original<object>()),
  getLatestNews: mocks.getLatestNews,
}));
vi.mock('@/lib/market-data', async (original) => ({
  ...(await original<object>()),
  getTopCoins: mocks.getTopCoins,
}));

import { GET, POST } from './route';
import { GET as listJobs } from './jobs/route';
import { DELETE as deleteJob, GET as getJob } from './jobs/[jobId]/route';
import { GET as download } from './jobs/[jobId]/download/route';
import { GET as listExports, POST as createExport } from '../exports/route';
import { GET as getExport } from '../exports/[id]/route';

const get = (path: string) => new NextRequest(`http://localhost${path}`);
const post = (path: string, body: unknown) =>
  new NextRequest(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
const params = (jobId: string) => ({ params: Promise.resolve({ jobId }) });

const article = {
  title: 'Bitcoin rises',
  link: 'https://example.com/btc',
  description: 'It rose',
  pubDate: '2026-12-01T00:00:00.000Z',
  source: 'Example',
  sourceKey: 'example',
  category: 'bitcoin',
  timeAgo: '1h',
};

beforeEach(() => {
  mocks.getLatestNews.mockResolvedValue({ articles: [article] });
  mocks.getTopCoins.mockResolvedValue([
    { id: 'bitcoin', symbol: 'btc', name: 'Bitcoin', current_price: 90, high_24h: 95, low_24h: 85, ath: 126 },
  ]);
});

async function finished(jobId: string) {
  return vi.waitFor(async () => {
    const body = await (await getJob(get('/'), params(jobId))).json();
    expect(body.job.status).toBe('completed');
    return body;
  });
}

describe('GET /api/export', () => {
  it('reports the 24-hour high, not the all-time high', async () => {
    const res = await GET(get('/api/export?type=market'));
    const [row] = JSON.parse((await res.json()).data).data;
    expect(row).toMatchObject({ high24h: 95, low24h: 85, ath: 126 });
  });

  it('downloads parquet as a parquet file', async () => {
    const res = await GET(get('/api/export?format=parquet&download=true'));
    const bytes = Buffer.from(await res.arrayBuffer());
    expect(bytes.subarray(0, 4).toString()).toBe('PAR1');
    expect(bytes.subarray(-4).toString()).toBe('PAR1');
  });
});

describe('background exports', () => {
  it('run, and link to a file that exists', async () => {
    const created = await POST(post('/api/export', { type: 'news', format: 'csv', limit: 5 }));
    expect(created.status).toBe(202);
    const { job, _links } = await created.json();
    const { result, _links: links } = await finished(job.id);

    expect(result.rowCount).toBe(1);
    expect(links.download).toBe(_links.download);
    const file = await download(get(links.download), params(job.id));
    expect(file.headers.get('content-type')).toBe('text/csv');
    expect(await file.text()).toContain('Bitcoin rises');
  });

  it('can be deleted by whoever has the id', async () => {
    const { job } = await (await POST(post('/api/export', {}))).json();
    await finished(job.id);
    expect((await deleteJob(get('/'), params(job.id))).status).toBe(200);
    expect((await getJob(get('/'), params(job.id))).status).toBe(404);
    expect((await download(get('/'), params(job.id))).status).toBe(404);
  });

  it('are not listed, because the id is the only key to them', async () => {
    const { job } = await (await POST(post('/api/export', {}))).json();
    expect((await listJobs()).status).toBe(410);
    expect(await (await listExports(get('/api/exports'))).text()).not.toContain(job.id);
  });

  it.each([{ format: 'exe' }, { type: 'constructor' }])('refuse %o', async (body) => {
    expect((await POST(post('/api/export', body))).status).toBe(400);
  });
});

describe('/api/exports', () => {
  it('exports news and serves the file at the address it gave', async () => {
    const res = await createExport(post('/api/exports', { dataType: 'news', format: 'json' }));
    const { job, downloadUrl } = await res.json();
    const id = { params: Promise.resolve({ id: job.id }) };
    const file = await vi.waitFor(async () => {
      const answer = await getExport(get(downloadUrl), id);
      expect(answer.status).toBe(200);
      return answer;
    });
    expect((await file.json())[0]).toMatchObject({ title: 'Bitcoin rises', url: article.link });
  });
});
