/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from './route';
import { isMagicLinkLimitReached } from '@/lib/auth/tokens';
import { createUser, getUserByEmail } from '@/lib/auth/users';

vi.mock('@/lib/auth/tokens', () => ({
  createMagicLink: vi.fn(async () => 'https://example.com/api/auth/verify?token=t'),
  isMagicLinkLimitReached: vi.fn(async () => false),
}));
vi.mock('@/lib/auth/users', () => ({
  getUserByEmail: vi.fn(async () => null),
  createUser: vi.fn(async () => ({ id: 'user-1' })),
}));

let ipCounter = 0;

function loginRequest(body: unknown): NextRequest {
  ipCounter++;
  return new NextRequest('http://localhost/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.0.0.${ipCounter}` },
    body: JSON.stringify(body),
  });
}

describe('POST /api/auth/login', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('answers 503 instead of 500 when no database is configured', async () => {
    vi.stubEnv('DATABASE_URL', '');
    vi.stubEnv('POSTGRES_URL', '');
    vi.stubEnv('ACCOUNTS_DATABASE_URL', '');
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});

    const response = await POST(loginRequest({ email: 'reader@example.com' }));

    expect(response.status).toBe(503);
    expect(response.headers.get('Retry-After')).toBe('3600');
    const body = await response.json();
    expect(body.error).toMatch(/not available/);
    expect(error).not.toHaveBeenCalled();
  });

  it('answers 503 in production when no email provider is configured', async () => {
    vi.stubEnv('DATABASE_URL', 'postgres://user:pass@localhost/db');
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('RESEND_API_KEY', '');
    vi.stubEnv('JWT_SECRET', 'test-secret');

    const response = await POST(loginRequest({ email: 'reader@example.com' }));

    expect(response.status).toBe(503);
  });

  it('answers 503 in production when sessions cannot be signed', async () => {
    vi.stubEnv('ACCOUNTS_DATABASE_URL', 'postgres://user:pass@localhost/db');
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('RESEND_API_KEY', 'test-key');
    vi.stubEnv('JWT_SECRET', '');

    const response = await POST(loginRequest({ email: 'reader@example.com' }));

    expect(response.status).toBe(503);
  });

  it('sends the link once every setting is present', async () => {
    vi.stubEnv('ACCOUNTS_DATABASE_URL', 'postgres://user:pass@localhost/db');
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('RESEND_API_KEY', 'test-key');
    vi.stubEnv('JWT_SECRET', 'test-secret');
    const send = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ id: 'email-1' })));

    const response = await POST(loginRequest({ email: 'Reader@Example.com' }));

    expect(response.status).toBe(200);
    expect(send).toHaveBeenCalledOnce();
    expect(JSON.parse(String(send.mock.calls[0][1]?.body)).to).toBe('reader@example.com');
  });

  it('stops before creating an account when the IP address is over the limit', async () => {
    vi.stubEnv('ACCOUNTS_DATABASE_URL', 'postgres://user:pass@localhost/db');
    vi.mocked(createUser).mockClear();
    vi.mocked(isMagicLinkLimitReached).mockResolvedValueOnce(true);

    const response = await POST(loginRequest({ email: 'reader@example.com' }));

    expect(response.status).toBe(429);
    expect(createUser).not.toHaveBeenCalled();
  });

  it('answers 429 when the email address is over the limit', async () => {
    vi.stubEnv('ACCOUNTS_DATABASE_URL', 'postgres://user:pass@localhost/db');
    vi.mocked(getUserByEmail).mockResolvedValueOnce({ id: 'user-1' } as never);
    vi.mocked(isMagicLinkLimitReached).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const send = vi.spyOn(globalThis, 'fetch');

    const response = await POST(loginRequest({ email: 'reader@example.com' }));

    expect(response.status).toBe(429);
    expect(send).not.toHaveBeenCalled();
  });

  it('rejects a malformed JSON body with 400', async () => {
    vi.stubEnv('DATABASE_URL', 'postgres://user:pass@localhost/db');
    vi.stubEnv('NODE_ENV', 'test');
    ipCounter++;
    const request = new NextRequest('http://localhost/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.0.0.${ipCounter}` },
      body: '{not json',
    });

    const response = await POST(request);

    expect(response.status).toBe(400);
  });
});
