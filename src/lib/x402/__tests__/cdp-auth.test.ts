import { generateKeyPairSync } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { decodeJwt, jwtVerify } from 'jose';
import { facilitatorAuthHeaders, hasCdpCredentials } from '../cdp-auth';

const VERIFY = 'https://api.cdp.coinbase.com/platform/v2/x402/verify';
const ID = 'organizations/example/apiKeys/example';

/** A key in the form CDP hands out: seed and public key, base64. */
function ed25519() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const { d, x } = privateKey.export({ format: 'jwk' });
  const secret = Buffer.concat([Buffer.from(d!, 'base64url'), Buffer.from(x!, 'base64url')]);
  return { secret: secret.toString('base64'), publicKey };
}

function ec() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return { secret: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(), publicKey };
}

const use = (secret: string) => {
  vi.stubEnv('CDP_API_KEY_ID', ID);
  vi.stubEnv('CDP_API_KEY_SECRET', secret);
};
const tokenOf = (headers: Record<string, string>) => headers.Authorization.replace('Bearer ', '');

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('facilitatorAuthHeaders', () => {
  it.each([
    ['Ed25519', 'EdDSA', ed25519],
    ['EC', 'ES256', ec],
  ])('signs a token for one call with an %s key', async (_name, alg, make) => {
    const { secret, publicKey } = make();
    use(secret);
    const token = tokenOf(await facilitatorAuthHeaders('POST', VERIFY));
    const { payload, protectedHeader } = await jwtVerify(token, publicKey, { issuer: 'cdp' });
    expect(protectedHeader).toMatchObject({ alg, kid: ID, typ: 'JWT' });
    expect(protectedHeader.nonce).toMatch(/^[0-9a-f]{32}$/);
    expect(payload.sub).toBe(ID);
    expect(payload.uris).toEqual(['POST api.cdp.coinbase.com/platform/v2/x402/verify']);
    expect(payload.exp! - payload.iat!).toBe(120);
  });

  it('reads a PEM key whose line breaks were written as \\n in an env file', async () => {
    const { secret, publicKey } = ec();
    use(secret.replace(/\n/g, '\\n'));
    const token = tokenOf(await facilitatorAuthHeaders('POST', VERIFY));
    await expect(jwtVerify(token, publicKey)).resolves.toBeDefined();
  });

  it('uses a new nonce each time', async () => {
    use(ed25519().secret);
    const [a, b] = await Promise.all([1, 2].map(() => facilitatorAuthHeaders('POST', VERIFY)));
    expect(tokenOf(a)).not.toBe(tokenOf(b));
    expect(decodeJwt(tokenOf(a)).sub).toBe(ID);
  });

  it.each([
    'https://facilitator.payai.network/verify',
    'http://api.cdp.coinbase.com/platform/v2/x402/verify',
    'https://api.cdp.coinbase.com.example.test/verify',
    'https://api.cdp.coinbase.com:8443/verify',
  ])('sends no token to %s', async (url) => {
    use(ed25519().secret);
    expect(await facilitatorAuthHeaders('POST', url)).toEqual({});
  });

  it('fails instead of calling Coinbase unsigned, and never repeats the secret', async () => {
    vi.stubEnv('CDP_API_KEY_ID', '');
    vi.stubEnv('CDP_API_KEY_SECRET', '');
    expect(hasCdpCredentials()).toBe(false);
    await expect(facilitatorAuthHeaders('POST', VERIFY)).rejects.toThrow('CDP_API_KEY_ID');
    use('not-a-real-secret');
    expect(hasCdpCredentials()).toBe(true);
    await expect(facilitatorAuthHeaders('POST', VERIFY)).rejects.toThrow(
      /^(?!.*not-a-real-secret).*CDP_API_KEY_SECRET is neither/,
    );
  });
});
