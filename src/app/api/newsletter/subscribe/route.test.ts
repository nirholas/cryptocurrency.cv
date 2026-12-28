import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { logger } from '@/lib/logger';
import { getSubscriberStats } from '@/lib/newsletter';

import { POST } from './route';

function post(body: string, ip: string) {
  return new NextRequest('http://localhost/api/newsletter/subscribe', {
    method: 'POST',
    body,
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
  });
}

describe('POST /api/newsletter/subscribe', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns 400 for a malformed JSON body', async () => {
    const res = await POST(post('{"email":', '203.0.113.10'));

    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'Invalid JSON' });
  });

  it('stores the subscriber, and keeps the address out of the log', async () => {
    const log = vi.spyOn(logger, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const email = 'reader@example.com';
    const before = (await getSubscriberStats()).total;

    const first = await POST(post(JSON.stringify({ email }), '203.0.113.12'));
    expect(first.status).toBe(200);
    // No e-mail provider here, so it must not claim that one was sent
    expect((await first.json()).message).toContain('could not be sent');
    await POST(post(JSON.stringify({ email }), '203.0.113.12'));

    expect((await getSubscriberStats()).total).toBe(before + 1);
    expect(JSON.stringify([log.mock.calls, vi.mocked(console.warn).mock.calls])).not.toContain(email);
  });

  it('returns 400, not 500, for a null body', async () => {
    const res = await POST(post('null', '203.0.113.11'));

    expect(res.status).toBe(400);
  });
});
