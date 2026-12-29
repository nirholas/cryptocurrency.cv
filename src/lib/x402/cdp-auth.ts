/**
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @copyright 2024-2026 nirholas
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * Sign-in for Coinbase's x402 facilitator (CDP).
 *
 * It is the only facilitator whose settlements list a route on agentic.market,
 * and it wants a short-lived token, signed with a CDP API key, on every call.
 * Other facilitators get nothing: the token never leaves for another host.
 *
 * @see https://docs.cdp.coinbase.com/api-reference/v2/authentication
 * @module lib/x402/cdp-auth
 */

import { importJWK, importPKCS8, SignJWT, type CryptoKey, type JWK } from 'jose';

const CDP_HOST = 'api.cdp.coinbase.com';
const TOKEN_SECONDS = 120;

/** The API key, or null when it is not set. An env file may hold a PEM's line breaks as `\n`. */
function credentials(): { id: string; secret: string } | null {
  const id = process.env.CDP_API_KEY_ID?.trim();
  const secret = process.env.CDP_API_KEY_SECRET?.trim().replace(/\\n/g, '\n');
  return id && secret ? { id, secret } : null;
}

/** True when this deployment can use Coinbase's facilitator. */
export const hasCdpCredentials = (): boolean => credentials() !== null;

/** CDP issues Ed25519 keys (64 bytes, base64) and, for older projects, EC keys (PEM). */
async function signingKey(secret: string): Promise<{ alg: string; key: CryptoKey | Uint8Array }> {
  if (secret.startsWith('-----BEGIN')) {
    return { alg: 'ES256', key: await importPKCS8(secret, 'ES256') };
  }
  const bytes = Buffer.from(secret, 'base64');
  if (bytes.length !== 64) {
    throw new Error('CDP_API_KEY_SECRET is neither a base64 Ed25519 key nor a PKCS#8 PEM key');
  }
  const jwk: JWK = {
    kty: 'OKP',
    crv: 'Ed25519',
    d: bytes.subarray(0, 32).toString('base64url'),
    x: bytes.subarray(32).toString('base64url'),
  };
  return { alg: 'EdDSA', key: await importJWK(jwk, 'EdDSA') };
}

/** The Authorization header for one facilitator call; empty for any host but Coinbase's. */
export async function facilitatorAuthHeaders(
  method: string,
  url: string,
): Promise<Record<string, string>> {
  const { protocol, host, pathname } = new URL(url);
  if (protocol !== 'https:' || host !== CDP_HOST) return {};

  const key = credentials();
  if (!key) throw new Error('The Coinbase facilitator needs CDP_API_KEY_ID and CDP_API_KEY_SECRET');

  const { alg, key: privateKey } = await signingKey(key.secret);
  const now = Math.floor(Date.now() / 1000);
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('hex');
  // The token is good for this one method and path.
  const token = await new SignJWT({ uris: [`${method} ${host}${pathname}`] })
    .setProtectedHeader({ alg, kid: key.id, typ: 'JWT', nonce })
    .setSubject(key.id)
    .setIssuer('cdp')
    .setIssuedAt(now)
    .setNotBefore(now)
    .setExpirationTime(now + TOKEN_SECONDS)
    .sign(privateKey);
  return { Authorization: `Bearer ${token}` };
}
