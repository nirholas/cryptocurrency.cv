/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 */

/**
 * JWT Utilities — Edge-compatible using `jose`
 *
 * Access tokens: 15 minutes
 * Refresh tokens: 7 days
 */

import { SignJWT, jwtVerify, type JWTPayload } from 'jose';

function getJwtSecret(): Uint8Array {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('JWT_SECRET environment variable is required in production');
    }
    // Only allow fallback in local development with a clear warning
    console.warn(
      '[JWT] WARNING: JWT_SECRET not set — using insecure dev-only fallback. DO NOT use in production.',
    );
    return new TextEncoder().encode('fcn-dev-secret-change-in-production-32chars!');
  }
  return new TextEncoder().encode(secret);
}

/** Whether sessions can be signed. Development falls back to a built-in secret. */
export function isJwtConfigured(): boolean {
  return !!process.env.JWT_SECRET || process.env.NODE_ENV !== 'production';
}

let _jwtSecret: Uint8Array | undefined;
function getSecret(): Uint8Array {
  if (!_jwtSecret) _jwtSecret = getJwtSecret();
  return _jwtSecret;
}

const ISSUER = 'cryptocurrency.cv';
const AUDIENCE = 'cryptocurrency.cv';

export interface JwtPayload extends JWTPayload {
  sub: string; // user ID
  email: string;
  name?: string;
  role: string;
  type: 'access' | 'refresh';
}

/**
 * Sign a JWT token.
 */
export async function signJwt(
  payload: Omit<JwtPayload, 'iss' | 'aud' | 'iat' | 'exp'>,
  expiresIn: string = '15m',
): Promise<string> {
  return new SignJWT(payload as unknown as Record<string, unknown>)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setExpirationTime(expiresIn)
    .sign(getSecret());
}

/**
 * Verify and decode a JWT token.
 */
export async function verifyJwt(token: string): Promise<JwtPayload | null> {
  try {
    const { payload } = await jwtVerify(token, getSecret(), {
      issuer: ISSUER,
      audience: AUDIENCE,
    });
    return payload as unknown as JwtPayload;
  } catch {
    return null;
  }
}

/**
 * Create an access token (15 min).
 */
export function createAccessToken(user: {
  id: string;
  email: string;
  name?: string | null;
  role: string;
}): Promise<string> {
  return signJwt(
    {
      sub: user.id,
      email: user.email,
      name: user.name || undefined,
      role: user.role,
      type: 'access',
    },
    '15m',
  );
}

/**
 * Create a refresh token (7 days).
 */
export function createRefreshToken(user: {
  id: string;
  email: string;
  name?: string | null;
  role: string;
}): Promise<string> {
  return signJwt(
    {
      sub: user.id,
      email: user.email,
      name: user.name || undefined,
      role: user.role,
      type: 'refresh',
    },
    '7d',
  );
}
