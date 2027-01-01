/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

// @vitest-environment node

import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as ask } from '@/app/api/rag/ask/route';
import { POST as search } from '@/app/api/rag/search/route';
import { GET as solanaAssets } from '@/app/api/solana/assets/route';
import { GET as solanaPriorityFees } from '@/app/api/solana/priority-fees/route';
import { GET as solanaSearch } from '@/app/api/solana/search/route';
import { GET as suiRoot } from '@/app/api/sui/route';
import { GET as suiBalances } from '@/app/api/sui/balances/route';
import { GET as suiObjects } from '@/app/api/sui/objects/route';
import { GET as suiTransactions } from '@/app/api/sui/transactions/route';
import { getBalance } from '@/lib/apis/sui';
import { CircuitBreaker } from '@/lib/circuit-breaker';

const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  askUltimate: vi.fn(),
  searchNews: vi.fn(),
  hydrate: vi.fn(),
  isEmpty: vi.fn(),
}));
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  after: mocks.after,
}));
vi.mock('@/lib/rag', () => ({
  vectorStore: { isEmpty: mocks.isEmpty },
  hydrateVectorStoreIfEmpty: mocks.hydrate,
  searchNews: mocks.searchNews,
}));
vi.mock('@/lib/rag/ultimate-rag-service', () => ({ askUltimate: mocks.askUltimate }));

const ADDRESS = '0x34729f8dd6d4e9bf5243b327c6462552a2d092808c537b9bbae7ee1a0e080a39';
const OBJECT = '0xc87866f9263d07b135d35dc87b238aac3ab226f2d7827a5fe3d527633669ef44';
const SUI = `0x${'0'.repeat(63)}2::sui::SUI`;
const NPCS = '0x0e584833a0713669e519bad3a3c107eeacb1c5541143873b118241e0efa50ea6::npcs::NPCS';

const fetchMock = vi.fn<typeof fetch>();

interface Sent {
  url: string;
  query: string;
  variables: Record<string, unknown>;
}
function sent(call = 0): Sent {
  const [url, init] = fetchMock.mock.calls[call];
  return { url: String(url), ...JSON.parse(String(init?.body)) };
}
const answer = (data: unknown) => fetchMock.mockResolvedValueOnce(Response.json({ data }));
const get = (path: string) => new NextRequest(`https://example.test${path}`);

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('SUI_GRAPHQL_URL', '');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  CircuitBreaker.resetAll();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  fetchMock.mockReset();
  Object.values(mocks).forEach((mock) => mock.mockReset());
});

describe('Sui over GraphQL', () => {
  it('reads every page of balances from the GraphQL endpoint', async () => {
    const page = (repr: string, totalBalance: string, endCursor: string | null) => ({
      address: {
        balances: {
          pageInfo: { hasNextPage: endCursor !== null, endCursor },
          nodes: [{ coinType: { repr }, totalBalance }],
        },
      },
    });
    answer(page(SUI, '4195984479270', 'page-2'));
    answer(page(NPCS, '5222000000000', null));

    const res = await suiBalances(get(`/api/sui/balances?address=${ADDRESS}`));

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      count: 2,
      data: [
        { coinType: '0x2::sui::SUI', totalBalance: '4195984479270' },
        { coinType: NPCS, totalBalance: '5222000000000' },
      ],
    });
    expect(sent().url).toBe('https://graphql.mainnet.sui.io/graphql');
    expect(sent().variables).toMatchObject({ address: ADDRESS });
    expect(sent(1).variables).toMatchObject({ after: 'page-2' });
  });

  it('honours SUI_GRAPHQL_URL', async () => {
    vi.stubEnv('SUI_GRAPHQL_URL', 'https://sui.example/graphql');
    answer({ address: { balance: { coinType: { repr: SUI }, totalBalance: '7' } } });

    expect(await getBalance(ADDRESS)).toEqual({ coinType: '0x2::sui::SUI', totalBalance: '7' });
    expect(sent().url).toBe('https://sui.example/graphql');
  });

  it('maps owned objects', async () => {
    answer({
      address: {
        objects: {
          pageInfo: { hasNextPage: true, endCursor: 'next' },
          nodes: [
            {
              address: OBJECT,
              version: 1105167881,
              digest: '5okQXB5bCCBjXkTjPJuJQZx722yit8vEXfspxUGk499M',
              storageRebate: '1322400',
              hasPublicTransfer: true,
              owner: { __typename: 'AddressOwner', address: { address: ADDRESS } },
              contents: {
                type: { repr: `0x${'0'.repeat(63)}2::coin::Coin<${NPCS}>` },
                json: { id: OBJECT, balance: '5222000000000' },
              },
            },
          ],
        },
      },
    });

    const res = await suiObjects(get(`/api/sui/objects?address=${ADDRESS}&limit=5`));

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      hasNextPage: true,
      nextCursor: 'next',
      data: [
        {
          objectId: OBJECT,
          version: '1105167881',
          digest: '5okQXB5bCCBjXkTjPJuJQZx722yit8vEXfspxUGk499M',
          type: `0x2::coin::Coin<${NPCS}>`,
          owner: { AddressOwner: ADDRESS },
          storageRebate: '1322400',
          content: {
            dataType: 'moveObject',
            fields: { id: OBJECT, balance: '5222000000000' },
            hasPublicTransfer: true,
          },
        },
      ],
    });
    expect(sent().variables).toMatchObject({ address: ADDRESS, first: 5 });
  });

  it('maps an address\'s transactions, newest first', async () => {
    const transaction = (digest: string, status: 'SUCCESS' | 'FAILURE') => ({
      digest,
      transactionJson: {
        version: 1,
        kind: {
          kind: 'PROGRAMMABLE_TRANSACTION',
          programmableTransaction: { inputs: [{ kind: 'PURE' }], commands: [{ moveCall: {} }] },
        },
        sender: ADDRESS,
        gasPayment: {
          objects: [{ objectId: OBJECT, version: '12', digest: 'gas' }],
          owner: ADDRESS,
          price: '100',
          budget: '1000000000',
        },
      },
      signatures: [{ signatureBytes: 'c2ln' }],
      effects: {
        status,
        timestamp: '2027-01-01T03:57:28.937Z',
        executionError: status === 'FAILURE' ? { message: 'aborted' } : null,
        checkpoint: { sequenceNumber: 362163240 },
        effectsJson: {
          gasUsed: {
            computationCost: '100000',
            storageCost: '2318000',
            storageRebate: '2317768',
            nonRefundableStorageFee: '232',
          },
          changedObjects: [
            {
              objectId: '0xa',
              inputState: 'INPUT_OBJECT_STATE_DOES_NOT_EXIST',
              outputState: 'OUTPUT_OBJECT_STATE_OBJECT_WRITE',
              outputOwner: { kind: 'ADDRESS', address: ADDRESS },
              idOperation: 'CREATED',
            },
            {
              objectId: '0xb',
              inputState: 'INPUT_OBJECT_STATE_EXISTS',
              outputState: 'OUTPUT_OBJECT_STATE_OBJECT_WRITE',
              outputOwner: { kind: 'SHARED', version: '2' },
              idOperation: 'NONE',
            },
            {
              objectId: '0xc',
              inputState: 'INPUT_OBJECT_STATE_EXISTS',
              outputState: 'OUTPUT_OBJECT_STATE_DOES_NOT_EXIST',
              idOperation: 'DELETED',
            },
          ],
        },
        events: {
          nodes: [
            {
              sequenceNumber: 0,
              timestamp: '2027-01-01T03:57:28.937Z',
              sender: { address: ADDRESS },
              transactionModule: { name: 'pyth_feed', package: { address: '0x94e6' } },
              contents: { type: { repr: NPCS }, json: { price: '1' } },
            },
          ],
        },
      },
    });
    answer({
      transactions: {
        pageInfo: { hasPreviousPage: true, startCursor: 'older' },
        nodes: [transaction('old', 'FAILURE'), transaction('new', 'SUCCESS')],
      },
    });

    const res = await suiTransactions(get(`/api/sui/transactions?address=${ADDRESS}&limit=2&cursor=here`));

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(sent().variables).toEqual({
      filter: { sentAddress: ADDRESS },
      last: 2,
      before: 'here',
    });
    expect(body).toMatchObject({ hasNextPage: true, nextCursor: 'older' });
    expect(body.data[1]).toMatchObject({
      digest: 'old',
      effects: { status: { status: 'failure', error: 'aborted' } },
    });
    expect(body.data[0]).toMatchObject({
      digest: 'new',
      timestampMs: String(Date.parse('2027-01-01T03:57:28.937Z')),
      checkpoint: '362163240',
      transaction: {
        data: {
          sender: ADDRESS,
          transaction: { kind: 'ProgrammableTransaction', inputs: [{ kind: 'PURE' }] },
          gasData: {
            budget: '1000000000',
            price: '100',
            payment: [{ objectId: OBJECT, version: 12, digest: 'gas' }],
          },
        },
        txSignatures: ['c2ln'],
      },
      effects: {
        status: { status: 'success' },
        gasUsed: { computationCost: '100000', nonRefundableStorageFee: '232' },
        created: [{ owner: { AddressOwner: ADDRESS }, reference: { objectId: '0xa' } }],
        mutated: [
          { owner: { Shared: { initial_shared_version: 2 } }, reference: { objectId: '0xb' } },
        ],
        deleted: [{ objectId: '0xc' }],
      },
      events: [{ id: { txDigest: 'new', eventSeq: '0' }, transactionModule: 'pyth_feed' }],
    });
  });

  const routes = [
    ['/api/sui', suiRoot],
    [`/api/sui?address=${ADDRESS}`, suiRoot],
    [`/api/sui/balances?address=${ADDRESS}`, suiBalances],
    [`/api/sui/objects?address=${ADDRESS}`, suiObjects],
    [`/api/sui/transactions?address=${ADDRESS}`, suiTransactions],
  ] as const;
  const failures: Array<[string, number, () => Promise<Response>]> = [
    ['an unreachable service', 503, () => Promise.reject(new Error('connection refused'))],
    ['an HTTP 500', 502, async () => new Response('boom', { status: 500 })],
    ['an HTTP 429', 503, async () => new Response('slow down', { status: 429 })],
    ['an HTML page', 502, async () => new Response('<html>')],
    ['a query error', 502, async () =>
      Response.json({
        data: null,
        errors: [{ message: 'x', extensions: { code: 'GRAPHQL_VALIDATION_FAILED' } }],
      })],
    ['a changed schema', 502, async () =>
      Response.json({
        data: { address: { balances: {}, objects: {} }, transactions: {}, checkpoint: null },
      })],
  ];

  for (const [path, GET] of routes) {
    it.each(failures)(`${path} reports %s as %i`, async (_, status, respond) => {
      fetchMock.mockImplementation(respond);

      const res = await GET(get(path));

      expect(res.status).toBe(status);
      expect(Number(res.headers.get('Retry-After'))).toBeGreaterThan(0);
      expect(await res.json()).toMatchObject({
        error: expect.any(String),
        code: 'UPSTREAM_UNAVAILABLE',
        unavailable: true,
      });
    });
  }

  it('answers 400, not "unavailable", when Sui rejects the caller\'s address', async () => {
    const message = 'Failed to parse "SuiAddress": Missing \'0x\' prefix';
    fetchMock.mockResolvedValueOnce(Response.json({ data: null, errors: [{ message }] }));

    const res = await suiBalances(get('/api/sui/balances?address=nothex'));

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: message, code: 'INVALID_PARAMETER' });
  });
});

describe('Helius-backed Solana routes', () => {
  it.each([
    ['assets', `address=${ADDRESS}`, solanaAssets],
    ['priority-fees', `accounts=${ADDRESS}`, solanaPriorityFees],
    ['search', `owner=${ADDRESS}`, solanaSearch],
  ])('%s answers 503 without HELIUS_API_KEY', async (name, params, GET) => {
    vi.stubEnv('HELIUS_API_KEY', '');

    const res = await GET(get(`/api/solana/${name}?${params}`));

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      error: 'Helius API key not configured',
      code: 'SERVICE_NOT_CONFIGURED',
      configured: false,
      unavailable: true,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('RAG with an empty store', () => {
  const post = (path: string) =>
    new NextRequest(`https://example.test${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'What happened to Bitcoin?' }),
    });

  it.each([
    ['/api/rag/ask', ask],
    ['/api/rag/search', search],
  ])('%s fails fast and seeds after responding', async (path, POST) => {
    mocks.isEmpty.mockResolvedValue(true);
    mocks.hydrate.mockRejectedValue(new Error('news feed down'));

    const start = performance.now();
    const res = await POST(post(path));

    expect(performance.now() - start).toBeLessThan(200);
    expect(res.status).toBe(503);
    expect(res.headers.get('Retry-After')).toBe('30');
    expect(await res.json()).toEqual({
      error: 'RAG vector store is empty',
      code: 'RAG_STORE_EMPTY',
      documentsSearched: 0,
      unavailable: true,
    });
    expect(mocks.askUltimate).not.toHaveBeenCalled();
    expect(mocks.searchNews).not.toHaveBeenCalled();
    expect(mocks.hydrate).not.toHaveBeenCalled();

    // A failed seed must not surface as an unhandled rejection.
    await expect(mocks.after.mock.calls[0][0]()).resolves.toBeUndefined();
    expect(mocks.hydrate).toHaveBeenCalledOnce();
  });

  it('/api/rag/ask still runs the pipeline when there are documents', async () => {
    mocks.isEmpty.mockResolvedValue(false);
    mocks.askUltimate.mockResolvedValue({ answer: 'It rose.', sources: [] });

    const res = await ask(post('/api/rag/ask'));

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ answer: 'It rose.' });
    expect(mocks.after).not.toHaveBeenCalled();
  });
});
