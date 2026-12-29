import { generateKeyPairSync } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { decodeJwt } from 'jose';

const PAYEE = '0x1111111111111111111111111111111111111111';
const { d, x } = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' });
const LIVE = { NODE_ENV: 'production', X402_PAY_TO: PAYEE };
const KEY = {
  CDP_API_KEY_ID: 'example',
  CDP_API_KEY_SECRET: Buffer.concat([
    Buffer.from(d!, 'base64url'),
    Buffer.from(x!, 'base64url'),
  ]).toString('base64'),
};

/** Starts over with these settings, as a new process would. */
function start(env: Record<string, string>) {
  vi.resetModules();
  const unset = { X402_FACILITATOR_URL: '', X402_TESTNET: '', X402_NETWORK: '' };
  const noKey = { CDP_API_KEY_ID: '', CDP_API_KEY_SECRET: '' };
  for (const [name, value] of Object.entries({ ...unset, ...noKey, ...env })) {
    vi.stubEnv(name, value);
  }
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('FACILITATOR_URL', () => {
  const chosen = async (env: Record<string, string>) => {
    start(env);
    return (await import('../config')).FACILITATOR_URL;
  };

  it('is Coinbase in production once its whole key is set, and PayAI until then', async () => {
    expect(await chosen({ ...LIVE, ...KEY })).toContain('api.cdp.coinbase.com');
    expect(await chosen({ ...LIVE, CDP_API_KEY_ID: 'example' })).toContain('payai.network');
    expect(await chosen(LIVE)).toContain('payai.network');
  });

  it('is the address the operator names, whatever else is set', async () => {
    const X402_FACILITATOR_URL = 'https://facilitator.example.test';
    expect(await chosen({ ...LIVE, ...KEY, X402_FACILITATOR_URL })).toBe(X402_FACILITATOR_URL);
  });
});

describe('collectPayment', () => {
  /** Pays $0.01, with a first settlement that is still pending. */
  async function collect(env: Record<string, string>) {
    start(env);
    const calls: { url: string; auth: string | null; body: string }[] = [];
    const answers = [
      { isValid: true, payer: '0xpayer' },
      { success: false, errorReason: 'settlement_pending', transaction: '0xsent' },
      { success: true, transaction: '0xsent', payer: '0xpayer' },
    ];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const auth = new Headers(init.headers).get('authorization');
      calls.push({ url: String(url), auth, body: String(init.body) });
      return Response.json(answers[calls.length - 1]);
    });
    const { buildPaymentRequirement } = await import('../payment-required');
    const { collectPayment } = await import('../verify-payment');
    const payment = {
      x402Version: 2,
      accepted: buildPaymentRequirement(0.01, PAYEE),
      payload: { signature: '0xabc' },
    };
    const header = Buffer.from(JSON.stringify(payment)).toString('base64');
    const sale = { priceUsd: 0.01, description: 'test', payTo: PAYEE };
    return { calls, result: await collectPayment(header, sale) };
  }

  it('signs every call to Coinbase on its own, the second settlement included', async () => {
    const { calls, result } = await collect({ ...LIVE, ...KEY });
    expect(result).toMatchObject({ valid: true, transaction: '0xsent' });
    const base = 'api.cdp.coinbase.com/platform/v2/x402';
    expect(calls.map(({ url }) => url)).toEqual(
      ['verify', 'settle', 'settle'].map((step) => `https://${base}/${step}`),
    );
    const tokens = calls.map(({ auth }) => auth!.replace('Bearer ', ''));
    expect(new Set(tokens).size).toBe(3);
    expect(tokens.map((token) => decodeJwt(token).uris)).toEqual(
      ['verify', 'settle', 'settle'].map((step) => [`POST ${base}/${step}`]),
    );
    expect(calls[2].body).toBe(calls[1].body);
  });

  it('sends other facilitators no token, even with a key set', async () => {
    const X402_FACILITATOR_URL = 'https://facilitator.example.test';
    const { calls, result } = await collect({ ...LIVE, ...KEY, X402_FACILITATOR_URL });
    expect(result.valid).toBe(true);
    expect(calls.map(({ auth }) => auth)).toEqual([null, null, null]);
  });

  it('charges nothing and answers "unavailable" when the key is unusable', async () => {
    const { calls, result } = await collect({ ...LIVE, ...KEY, CDP_API_KEY_SECRET: 'broken' });
    expect(result).toMatchObject({ valid: false, code: 'UNAVAILABLE' });
    expect(calls).toEqual([]);
  });
});
