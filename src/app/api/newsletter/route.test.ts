import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => new Map<string, unknown>());

vi.mock('@/lib/database', () => ({
  db: {
    listDocuments: vi.fn(async () => [...store.values()].map((data) => ({ data }))),
    saveDocument: vi.fn(async (_collection: string, id: string, data: unknown) => {
      store.set(id, structuredClone(data));
    }),
    deleteDocument: vi.fn(async (_collection: string, id: string) => store.delete(id)),
  },
}));

import { GET, POST, PUT } from './route';
import { generateDigestHtml, type Subscriber } from '@/lib/newsletter';

function request(method: string, query = '', body?: unknown, headers: Record<string, string> = {}) {
  return new NextRequest(`http://localhost/api/newsletter${query}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function stored(): Subscriber {
  return [...store.values()][0] as Subscriber;
}

describe('/api/newsletter', () => {
  beforeEach(() => {
    store.clear();
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(globalThis.fetch).mockResolvedValue(new Response('{}', { status: 200 }));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('never returns the verification or unsubscribe token to the subscribing caller', async () => {
    const res = await POST(request('POST', '', { email: 'victim@example.com' }));
    const text = await res.text();

    expect(res.status).toBe(201);
    expect(text).not.toContain(stored().verificationToken!);
    expect(text).not.toContain(stored().unsubscribeToken);
  });

  it('does not let the unsubscribe token confirm the address', async () => {
    await POST(request('POST', '', { email: 'victim@example.com' }));

    const res = await GET(request('GET', `?action=verify&token=${stored().unsubscribeToken}`));

    expect(res.status).toBe(400);
    expect(stored().verified).toBe(false);
  });

  it('confirms the address with the verification token, once', async () => {
    await POST(request('POST', '', { email: 'reader@example.com' }));
    const token = stored().verificationToken!;

    expect((await GET(request('GET', `?action=verify&token=${token}`))).status).toBe(200);
    expect(stored().verified).toBe(true);
    expect((await GET(request('GET', `?action=verify&token=${token}`))).status).toBe(400);
  });

  it('does not let the verification token unsubscribe someone', async () => {
    await POST(request('POST', '', { email: 'reader@example.com' }));

    const res = await GET(request('GET', `?action=unsubscribe&token=${stored().verificationToken}`));

    expect(res.status).toBe(400);
    expect(store.size).toBe(1);
  });

  it('rejects a frequency outside the allowed set instead of mailing it', async () => {
    const res = await POST(
      request('POST', '', { email: 'victim@example.com', frequency: '<a href="https://evil.example">claim</a>' }),
    );

    expect(res.status).toBe(400);
    expect(store.size).toBe(0);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('rejects malformed preference updates', async () => {
    await POST(request('POST', '', { email: 'reader@example.com' }));
    const token = stored().unsubscribeToken;

    const res = await PUT(request('PUT', '', { token, frequency: 'hourly', categories: 'not-an-array' }));

    expect(res.status).toBe(400);
    expect(stored().frequency).toBe('daily');
  });

  it('keeps subscriber stats behind admin auth', async () => {
    vi.stubEnv('ADMIN_API_KEY', 'a'.repeat(40));

    expect((await GET(request('GET', '?action=stats'))).status).toBe(401);

    const res = await GET(request('GET', '?action=stats', undefined, { authorization: `Bearer ${'a'.repeat(40)}` }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ total: 0 });
  });
});

describe('generateDigestHtml', () => {
  it('escapes feed content and drops non-http links', () => {
    const html = generateDigestHtml(
      [
        {
          title: '<img src=x onerror=alert(1)>',
          link: 'javascript:alert(1)',
          source: 'Feed & Co',
          description: '"quoted" <b>bold</b>',
          timeAgo: '1h',
        },
      ],
      {
        id: 'sub_1',
        email: 'reader@example.com',
        frequency: 'daily',
        categories: [],
        sources: [],
        verified: true,
        createdAt: new Date(0).toISOString(),
        unsubscribeToken: 'f'.repeat(40),
      },
    );

    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('Feed &amp; Co');
  });
});
