/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

/**
 * Sui Blockchain API
 *
 * Sui Move-based L1 blockchain data via Sui GraphQL.
 * Object queries, transaction blocks, move call results, and coin balances.
 * Public fullnodes no longer answer JSON-RPC; results keep its field names.
 *
 * No API key required. Set SUI_GRAPHQL_URL to use another GraphQL provider.
 *
 * @see https://docs.sui.io/references/sui-graphql
 * @module lib/apis/sui
 */

import { resilientFetchResponse } from '@/lib/resilient-fetch';

const DEFAULT_GRAPHQL_URL = 'https://graphql.mainnet.sui.io/graphql';

// =============================================================================
// Types
// =============================================================================

export interface SuiObjectData {
  objectId: string;
  version: string;
  digest: string;
  type: string;
  owner: {
    AddressOwner?: string;
    ObjectOwner?: string;
    Shared?: { initial_shared_version: number };
    Immutable?: boolean;
    ConsensusAddressOwner?: { owner: string; start_version: number };
  };
  content?: {
    dataType: string;
    type: string;
    fields: Record<string, unknown>;
    hasPublicTransfer: boolean;
  };
  display?: Record<string, string>;
  storageRebate?: string;
}

export interface SuiCoinBalance {
  coinType: string;
  /** Not reported by Sui GraphQL, so currently never set. */
  coinObjectCount?: number;
  totalBalance: string;
  lockedBalance?: Record<string, string>;
}

export interface SuiCoinMetadata {
  id: string;
  decimals: number;
  name: string;
  symbol: string;
  description: string;
  iconUrl?: string;
}

export interface SuiTransactionBlock {
  digest: string;
  timestampMs: string;
  checkpoint?: string;
  transaction: {
    data: {
      sender: string;
      messageVersion: string;
      transaction: {
        kind: string;
        inputs?: unknown[];
        transactions?: unknown[];
      };
      gasData: {
        budget: string;
        price: string;
        owner: string;
        payment: Array<{ objectId: string; version: number; digest: string }>;
      };
    };
    txSignatures: string[];
  };
  effects: {
    status: { status: 'success' | 'failure'; error?: string };
    gasUsed: {
      computationCost: string;
      storageCost: string;
      storageRebate: string;
      nonRefundableStorageFee: string;
    };
    created?: Array<{ owner: Record<string, unknown>; reference: { objectId: string } }>;
    mutated?: Array<{ owner: Record<string, unknown>; reference: { objectId: string } }>;
    deleted?: Array<{ objectId: string }>;
  };
  events?: SuiEvent[];
}

export interface SuiEvent {
  id: { txDigest: string; eventSeq: string };
  packageId: string;
  transactionModule: string;
  sender: string;
  type: string;
  parsedJson?: Record<string, unknown>;
  timestampMs?: string;
}

export interface SuiMoveCallResult {
  results: unknown[];
  effects: {
    status: { status: string };
    gasUsed: Record<string, string>;
  };
}

export interface SuiNetworkSummary {
  latestCheckpoint: string;
  totalTransactions: string;
  referenceGasPrice: string;
  protocolVersion: string;
  epochNumber: string;
  timestamp: string;
}

// =============================================================================
// Failures
// =============================================================================

/**
 * A failed Sui query. `status` is what a route should answer with: 400 when
 * Sui rejected a caller-supplied value, 502 when it answered with something
 * unusable, 503 when it could not be reached or is throttling.
 */
export class SuiApiError extends Error {
  readonly status: 400 | 502 | 503;
  constructor(message: string, status: 400 | 502 | 503, options?: ErrorOptions) {
    super(message, options);
    this.name = 'SuiApiError';
    this.status = status;
  }
}

const RETRY_AFTER_SECONDS = 30;

/**
 * Describe a failure as an HTTP response for the `/api/sui` routes. Anything
 * that is not a `SuiApiError` (e.g. a response shape we could not map) counts
 * as a bad upstream answer, never as a 500.
 */
export function describeSuiFailure(
  err: unknown,
  error: string,
): { status: number; body: Record<string, unknown>; headers: Record<string, string> } {
  if (err instanceof SuiApiError && err.status === 400) {
    return {
      status: 400,
      body: { error: err.message, code: 'INVALID_PARAMETER' },
      headers: { 'Cache-Control': 'no-store' },
    };
  }
  console.warn(`[sui] ${error}:`, err);
  return {
    status: err instanceof SuiApiError ? err.status : 502,
    body: { error, code: 'UPSTREAM_UNAVAILABLE', unavailable: true },
    headers: { 'Cache-Control': 'no-store', 'Retry-After': String(RETRY_AFTER_SECONDS) },
  };
}

// =============================================================================
// GraphQL transport
// =============================================================================

interface GraphQLError {
  message: string;
  extensions?: { code?: string };
}

/** Sui reports an unparseable argument with this message and no error code. */
function isInvalidArgument(error: GraphQLError): boolean {
  return !error.extensions?.code && error.message.startsWith('Failed to parse');
}

async function suiQuery<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
  let res: Response;
  try {
    res = await resilientFetchResponse(process.env.SUI_GRAPHQL_URL || DEFAULT_GRAPHQL_URL, {
      service: 'sui-graphql', timeoutMs: 8000, retries: 1,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables }),
      next: { revalidate: 15 }, // Sui has fast block times
    });
  } catch (cause) {
    throw new SuiApiError('Sui GraphQL is unreachable', 503, { cause });
  }

  if (!res.ok) {
    throw new SuiApiError(
      `Sui GraphQL answered HTTP ${res.status}`,
      res.status === 429 || res.status === 503 ? 503 : 502,
    );
  }

  let json: { data?: T | null; errors?: GraphQLError[] };
  try {
    json = await res.json();
  } catch (cause) {
    throw new SuiApiError('Sui GraphQL answered with invalid JSON', 502, { cause });
  }

  if (json.errors?.length) {
    const invalid = json.errors.find(isInvalidArgument);
    if (invalid) throw new SuiApiError(invalid.message, 400);
    throw new SuiApiError(`Sui GraphQL error: ${json.errors[0].message}`, 502);
  }
  if (!json.data) {
    throw new SuiApiError('Sui GraphQL answered without data', 502);
  }
  return json.data;
}

// ---------------------------------------------------------------------------
// Pagination
// ---------------------------------------------------------------------------

/** Largest page the service allows on every connection used here. */
const MAX_PAGE_SIZE = 50;

interface Connection<T> {
  pageInfo: {
    hasNextPage?: boolean;
    hasPreviousPage?: boolean;
    startCursor?: string | null;
    endCursor?: string | null;
  };
  nodes: T[];
}

interface Page<T> {
  data: T[];
  nextCursor?: string;
  hasNextPage: boolean;
}

interface PageOptions {
  cursor?: string;
  limit?: number;
  descendingOrder?: boolean;
}

/** Connections run oldest first, so newest first means reading from the end. */
function pageVariables({ cursor, limit = 20, descendingOrder = true }: PageOptions) {
  const size = Math.min(limit, MAX_PAGE_SIZE);
  return descendingOrder ? { last: size, before: cursor } : { first: size, after: cursor };
}

function toPage<N, T>(
  connection: Connection<N> | null | undefined,
  map: (node: N) => T,
  descendingOrder = false,
): Page<T> {
  if (!connection) return { data: [], hasNextPage: false };
  const { nodes, pageInfo } = connection;
  const data = nodes.map(map);
  const hasNextPage = Boolean(descendingOrder ? pageInfo.hasPreviousPage : pageInfo.hasNextPage);
  const cursor = descendingOrder ? pageInfo.startCursor : pageInfo.endCursor;
  return {
    data: descendingOrder ? data.reverse() : data,
    nextCursor: hasNextPage ? (cursor ?? undefined) : undefined,
    hasNextPage,
  };
}

// ---------------------------------------------------------------------------
// Value mapping
// ---------------------------------------------------------------------------

/**
 * GraphQL pads every address in a type to 64 digits. Shorten the reserved ones
 * (`0x2::sui::SUI`) as JSON-RPC did, and leave package addresses in full.
 */
function shortType(type: string): string {
  return type.replace(/0x0{59,}([0-9a-f]{1,5})(?=::)/g, (_, digits: string) =>
    `0x${digits.replace(/^0+(?=.)/, '')}`,
  );
}

function toTimestampMs(iso: string | null | undefined): string | undefined {
  return iso ? String(Date.parse(iso)) : undefined;
}

// ---------------------------------------------------------------------------
// Object Queries
// ---------------------------------------------------------------------------

interface GqlOwner {
  __typename: string;
  address?: { address: string } | null;
  initialSharedVersion?: number;
  startVersion?: number;
}

interface GqlMoveContent {
  hasPublicTransfer: boolean | null;
  contents: {
    type: { repr: string };
    json?: Record<string, unknown> | null;
    display?: { output: Record<string, string> | null } | null;
  } | null;
}

interface GqlObject {
  address: string;
  version: number | null;
  digest: string | null;
  storageRebate: string | null;
  owner: GqlOwner | null;
  asMoveObject?: GqlMoveContent | null;
}

const OBJECT_FIELDS = `
  address version digest storageRebate
  owner {
    __typename
    ... on AddressOwner { address { address } }
    ... on ObjectOwner { address { address } }
    ... on Shared { initialSharedVersion }
    ... on ConsensusAddressOwner { startVersion address { address } }
  }`;

const MOVE_FIELDS = `
  hasPublicTransfer
  contents {
    type { repr }
    json @include(if: $content)
    display @include(if: $display) { output }
  }`;

function toOwner(owner: GqlOwner | null): SuiObjectData['owner'] {
  const address = owner?.address?.address;
  switch (owner?.__typename) {
    case 'AddressOwner':
      return { AddressOwner: address };
    case 'ObjectOwner':
      return { ObjectOwner: address };
    case 'Shared':
      return { Shared: { initial_shared_version: owner.initialSharedVersion ?? 0 } };
    case 'ConsensusAddressOwner':
      return {
        ConsensusAddressOwner: { owner: address ?? '', start_version: owner.startVersion ?? 0 },
      };
    case 'Immutable':
      return { Immutable: true };
    default:
      return {};
  }
}

function toObjectData(object: GqlObject, move = object.asMoveObject): SuiObjectData {
  const contents = move?.contents;
  // Only packages have no Move contents.
  const type = contents ? shortType(contents.type.repr) : 'package';
  return {
    objectId: object.address,
    version: String(object.version ?? ''),
    digest: object.digest ?? '',
    type,
    owner: toOwner(object.owner),
    ...(contents?.json && {
      content: {
        dataType: 'moveObject',
        type,
        fields: contents.json,
        hasPublicTransfer: move?.hasPublicTransfer ?? false,
      },
    }),
    ...(contents?.display?.output && { display: contents.display.output }),
    ...(object.storageRebate != null && { storageRebate: object.storageRebate }),
  };
}

/**
 * Get a Sui object by its ID.
 */
export async function getObject(
  objectId: string,
  opts?: { showContent?: boolean; showDisplay?: boolean },
): Promise<SuiObjectData | null> {
  const { object } = await suiQuery<{ object: GqlObject | null }>(
    `query ($id: SuiAddress!, $content: Boolean!, $display: Boolean!) {
      object(address: $id) { ${OBJECT_FIELDS} asMoveObject { ${MOVE_FIELDS} } }
    }`,
    { id: objectId, content: opts?.showContent ?? true, display: opts?.showDisplay ?? true },
  );
  return object && toObjectData(object);
}

/**
 * Get multiple objects in a single request. Unknown IDs are left out.
 */
export async function getMultiObjects(
  objectIds: string[],
  opts?: { showContent?: boolean; showDisplay?: boolean },
): Promise<SuiObjectData[]> {
  const { multiGetObjects } = await suiQuery<{ multiGetObjects: Array<GqlObject | null> }>(
    `query ($keys: [ObjectKey!]!, $content: Boolean!, $display: Boolean!) {
      multiGetObjects(keys: $keys) { ${OBJECT_FIELDS} asMoveObject { ${MOVE_FIELDS} } }
    }`,
    {
      keys: objectIds.slice(0, 50).map((address) => ({ address })), // Limit batch size
      content: opts?.showContent ?? true,
      display: opts?.showDisplay ?? false,
    },
  );
  return multiGetObjects.filter((o): o is GqlObject => o !== null).map((o) => toObjectData(o));
}

/**
 * Get objects owned by an address. `filter.type` takes a package, module or
 * full type, e.g. `0x2::coin::Coin`.
 */
export async function getOwnedObjects(
  address: string,
  opts?: { cursor?: string; limit?: number; filter?: { type?: string } },
): Promise<Page<SuiObjectData>> {
  const data = await suiQuery<{
    address: { objects: Connection<GqlObject & GqlMoveContent> | null } | null;
  }>(
    `query ($address: SuiAddress!, $first: Int, $after: String, $filter: ObjectFilter,
            $content: Boolean!, $display: Boolean!) {
      address(address: $address) {
        objects(first: $first, after: $after, filter: $filter) {
          pageInfo { hasNextPage endCursor }
          nodes { ${OBJECT_FIELDS} ${MOVE_FIELDS} }
        }
      }
    }`,
    {
      address,
      ...pageVariables({ cursor: opts?.cursor, limit: opts?.limit ?? 50, descendingOrder: false }),
      filter: opts?.filter,
      content: true,
      display: false,
    },
  );
  return toPage(data.address?.objects, (node) => toObjectData(node, node));
}

// ---------------------------------------------------------------------------
// Coin Balances
// ---------------------------------------------------------------------------

interface GqlBalance {
  coinType: { repr: string } | null;
  totalBalance: string | null;
}

/** Bounds `getAllBalances` for addresses sprayed with spam coins. */
const MAX_BALANCE_PAGES = 20;

function toBalance(balance: GqlBalance): SuiCoinBalance {
  return {
    coinType: shortType(balance.coinType?.repr ?? ''),
    totalBalance: balance.totalBalance ?? '0',
  };
}

/**
 * Get all coin balances for an address, up to 1,000 coin types.
 */
export async function getAllBalances(address: string): Promise<SuiCoinBalance[]> {
  const balances: SuiCoinBalance[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < MAX_BALANCE_PAGES; i++) {
    const data = await suiQuery<{ address: { balances: Connection<GqlBalance> | null } | null }>(
      `query ($address: SuiAddress!, $first: Int, $after: String) {
        address(address: $address) {
          balances(first: $first, after: $after) {
            pageInfo { hasNextPage endCursor }
            nodes { coinType { repr } totalBalance }
          }
        }
      }`,
      { address, first: MAX_PAGE_SIZE, after: cursor },
    );
    const page = toPage(data.address?.balances, toBalance);
    balances.push(...page.data);
    cursor = page.nextCursor;
    if (!cursor) break;
  }
  return balances;
}

/**
 * Get balance for a specific coin type.
 */
export async function getBalance(
  address: string,
  coinType: string = '0x2::sui::SUI',
): Promise<SuiCoinBalance | null> {
  const data = await suiQuery<{ address: { balance: GqlBalance | null } | null }>(
    `query ($address: SuiAddress!, $coinType: String!) {
      address(address: $address) {
        balance(coinType: $coinType) { coinType { repr } totalBalance }
      }
    }`,
    { address, coinType },
  );
  const balance = data.address?.balance;
  return balance ? toBalance(balance) : null;
}

/**
 * Get metadata for a coin type.
 */
export async function getCoinMetadata(
  coinType: string = '0x2::sui::SUI',
): Promise<SuiCoinMetadata | null> {
  const { coinMetadata: coin } = await suiQuery<{
    coinMetadata: {
      address: string;
      decimals: number | null;
      name: string | null;
      symbol: string | null;
      description: string | null;
      iconUrl: string | null;
    } | null;
  }>(
    `query ($coinType: String!) {
      coinMetadata(coinType: $coinType) { address decimals name symbol description iconUrl }
    }`,
    { coinType },
  );
  if (!coin) return null;
  return {
    id: coin.address,
    decimals: coin.decimals ?? 0,
    name: coin.name ?? '',
    symbol: coin.symbol ?? '',
    description: coin.description ?? '',
    ...(coin.iconUrl && { iconUrl: coin.iconUrl }),
  };
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

interface GqlEvent {
  sequenceNumber: number;
  timestamp: string | null;
  sender: { address: string } | null;
  transaction?: { digest: string } | null;
  transactionModule: { name: string; package: { address: string } | null } | null;
  contents: { type: { repr: string } | null; json: Record<string, unknown> | null } | null;
}

const EVENT_FIELDS = `
  sequenceNumber timestamp
  sender { address }
  transactionModule { name package { address } }
  contents { type { repr } json }`;

function toEvent(event: GqlEvent, txDigest = event.transaction?.digest ?? ''): SuiEvent {
  return {
    id: { txDigest, eventSeq: String(event.sequenceNumber) },
    packageId: event.transactionModule?.package?.address ?? '',
    transactionModule: event.transactionModule?.name ?? '',
    sender: event.sender?.address ?? '',
    type: shortType(event.contents?.type?.repr ?? ''),
    parsedJson: event.contents?.json ?? undefined,
    timestampMs: toTimestampMs(event.timestamp),
  };
}

/**
 * Query events by type.
 */
export async function queryEvents(
  eventType: string,
  opts?: PageOptions,
): Promise<Page<SuiEvent>> {
  const { events } = await suiQuery<{ events: Connection<GqlEvent> | null }>(
    `query ($type: String!, $first: Int, $after: String, $last: Int, $before: String) {
      events(first: $first, after: $after, last: $last, before: $before, filter: { type: $type }) {
        pageInfo { hasNextPage endCursor hasPreviousPage startCursor }
        nodes { ${EVENT_FIELDS} transaction { digest } }
      }
    }`,
    { type: eventType, ...pageVariables(opts ?? {}) },
  );
  return toPage(events, (event) => toEvent(event), opts?.descendingOrder ?? true);
}

// ---------------------------------------------------------------------------
// Transaction Blocks
// ---------------------------------------------------------------------------

interface JsonOwner {
  kind: string;
  address?: string;
  version?: string;
}

interface JsonChangedObject {
  objectId: string;
  inputState: string;
  outputState: string;
  outputOwner?: JsonOwner;
  idOperation: string;
}

interface GqlTransaction {
  digest: string;
  transactionJson: {
    version?: number;
    kind?: {
      kind?: string;
      programmableTransaction?: { inputs?: unknown[]; commands?: unknown[] };
    };
    sender?: string;
    gasPayment?: {
      objects?: Array<{ objectId: string; version: string; digest: string }>;
      owner?: string;
      price?: string;
      budget?: string;
    };
  } | null;
  signatures: Array<{ signatureBytes: string | null }>;
  effects: {
    status: 'SUCCESS' | 'FAILURE' | null;
    timestamp: string | null;
    executionError: { message: string } | null;
    checkpoint: { sequenceNumber: number } | null;
    effectsJson: {
      gasUsed?: Partial<SuiTransactionBlock['effects']['gasUsed']>;
      changedObjects?: JsonChangedObject[];
    } | null;
    events: { nodes: GqlEvent[] } | null;
  } | null;
}

// The JSON fields carry the whole transaction and its effects in one value,
// which keeps a page of 50 transactions inside the service's query limits.
const TRANSACTION_FIELDS = `
  digest transactionJson
  signatures { signatureBytes }
  effects {
    status timestamp effectsJson
    executionError { message }
    checkpoint { sequenceNumber }
    events(first: ${MAX_PAGE_SIZE}) { nodes { ${EVENT_FIELDS} } }
  }`;

/** `PROGRAMMABLE_TRANSACTION` → `ProgrammableTransaction`, as JSON-RPC named it. */
function toPascalCase(name: string): string {
  return name.toLowerCase().replace(/(?:^|_)([a-z0-9])/g, (_, c: string) => c.toUpperCase());
}

function toChangeOwner(owner: JsonOwner | undefined): Record<string, unknown> {
  switch (owner?.kind) {
    case 'ADDRESS':
      return { AddressOwner: owner.address };
    case 'OBJECT':
      return { ObjectOwner: owner.address };
    case 'SHARED':
      return { Shared: { initial_shared_version: Number(owner.version) } };
    case 'CONSENSUS_ADDRESS':
      return {
        ConsensusAddressOwner: { owner: owner.address, start_version: Number(owner.version) },
      };
    case 'IMMUTABLE':
      return { Immutable: true };
    default:
      return {};
  }
}

function toChange(change: JsonChangedObject) {
  return {
    owner: toChangeOwner(change.outputOwner),
    reference: { objectId: change.objectId },
  };
}

function toTransactionBlock(tx: GqlTransaction): SuiTransactionBlock {
  const { transactionJson: json, effects } = tx;
  const gas = json?.gasPayment;
  const gasUsed = effects?.effectsJson?.gasUsed;
  const programmable = json?.kind?.programmableTransaction;
  const existing = (effects?.effectsJson?.changedObjects ?? []).filter(
    (c) => c.inputState === 'INPUT_OBJECT_STATE_EXISTS',
  );
  const created = (effects?.effectsJson?.changedObjects ?? []).filter(
    // An object created and wrapped in the same transaction has no output.
    (c) => c.idOperation === 'CREATED' && c.outputState !== 'OUTPUT_OBJECT_STATE_DOES_NOT_EXIST',
  );

  return {
    digest: tx.digest,
    timestampMs: toTimestampMs(effects?.timestamp) ?? '',
    checkpoint: effects?.checkpoint ? String(effects.checkpoint.sequenceNumber) : undefined,
    transaction: {
      data: {
        sender: json?.sender ?? '',
        messageVersion: `v${json?.version ?? 1}`,
        transaction: {
          kind: toPascalCase(json?.kind?.kind ?? ''),
          ...(programmable && {
            inputs: programmable.inputs ?? [],
            transactions: programmable.commands ?? [],
          }),
        },
        gasData: {
          budget: gas?.budget ?? '0',
          price: gas?.price ?? '0',
          owner: gas?.owner ?? '',
          payment: (gas?.objects ?? []).map((o) => ({ ...o, version: Number(o.version) })),
        },
      },
      txSignatures: tx.signatures.flatMap((s) => s.signatureBytes ?? []),
    },
    effects: {
      status: {
        status: effects?.status === 'SUCCESS' ? 'success' : 'failure',
        ...(effects?.executionError && { error: effects.executionError.message }),
      },
      gasUsed: {
        computationCost: gasUsed?.computationCost ?? '0',
        storageCost: gasUsed?.storageCost ?? '0',
        storageRebate: gasUsed?.storageRebate ?? '0',
        nonRefundableStorageFee: gasUsed?.nonRefundableStorageFee ?? '0',
      },
      created: created.map(toChange),
      mutated: existing
        .filter((c) => c.outputState === 'OUTPUT_OBJECT_STATE_OBJECT_WRITE')
        .map(toChange),
      deleted: existing
        .filter((c) => c.idOperation === 'DELETED')
        .map((c) => ({ objectId: c.objectId })),
    },
    events: (effects?.events?.nodes ?? []).map((event) => toEvent(event, tx.digest)),
  };
}

/**
 * Get a transaction block by digest, with its first 50 events.
 */
export async function getTransactionBlock(digest: string): Promise<SuiTransactionBlock | null> {
  const { transaction } = await suiQuery<{ transaction: GqlTransaction | null }>(
    `query ($digest: String!) { transaction(digest: $digest) { ${TRANSACTION_FIELDS} } }`,
    { digest },
  );
  return transaction && toTransactionBlock(transaction);
}

/** The service's `TransactionFilter` input. */
export interface SuiTransactionFilter {
  sentAddress?: string;
  affectedAddress?: string;
  affectedObject?: string;
  /** Package, module or function, e.g. `0x3::sui_system::request_add_stake` */
  function?: string;
  kind?: 'PROGRAMMABLE_TX' | 'SYSTEM_TX';
  afterCheckpoint?: number;
  atCheckpoint?: number;
  beforeCheckpoint?: number;
}

/**
 * Query recent transaction blocks with optional filters.
 */
export async function queryTransactionBlocks(
  opts?: PageOptions & { filter?: SuiTransactionFilter },
): Promise<Page<SuiTransactionBlock>> {
  const { transactions } = await suiQuery<{ transactions: Connection<GqlTransaction> | null }>(
    `query ($filter: TransactionFilter, $first: Int, $after: String, $last: Int, $before: String) {
      transactions(first: $first, after: $after, last: $last, before: $before, filter: $filter) {
        pageInfo { hasNextPage endCursor hasPreviousPage startCursor }
        nodes { ${TRANSACTION_FIELDS} }
      }
    }`,
    { filter: opts?.filter, ...pageVariables(opts ?? {}) },
  );
  return toPage(transactions, toTransactionBlock, opts?.descendingOrder ?? true);
}

/**
 * Get transactions for an address (sent from), newest first.
 */
export async function getTransactionsByAddress(
  address: string,
  opts?: { limit?: number; cursor?: string },
): Promise<Page<SuiTransactionBlock>> {
  return queryTransactionBlocks({
    filter: { sentAddress: address },
    limit: opts?.limit,
    cursor: opts?.cursor,
  });
}

// ---------------------------------------------------------------------------
// Move Call Results (read-only)
// ---------------------------------------------------------------------------

/**
 * Simulate a Move call without submitting it. `args` are plain values: numbers,
 * strings, booleans, or object IDs.
 */
export async function inspectMoveCall(
  sender: string,
  packageId: string,
  module: string,
  functionName: string,
  typeArguments: string[] = [],
  args: unknown[] = [],
): Promise<SuiMoveCallResult | null> {
  const { simulateTransaction: result } = await suiQuery<{
    simulateTransaction: {
      effects: {
        status: string | null;
        effectsJson: { gasUsed?: Record<string, string> } | null;
      } | null;
      outputs: Array<{
        returnValues: Array<{ value: { type: { repr: string }; json: unknown } | null }> | null;
      }> | null;
    };
  }>(
    `query ($transaction: JSON!) {
      simulateTransaction(transaction: $transaction, checksEnabled: false, doGasSelection: false) {
        effects { status effectsJson }
        outputs { returnValues { value { type { repr } json } } }
      }
    }`,
    {
      transaction: {
        sender,
        kind: {
          programmableTransaction: {
            inputs: args.map((literal) => ({ literal })),
            commands: [
              {
                moveCall: {
                  package: packageId,
                  module,
                  function: functionName,
                  typeArguments,
                  arguments: args.map((_, input) => ({ kind: 'INPUT', input })),
                },
              },
            ],
          },
        },
      },
    },
  );
  return {
    results: (result.outputs ?? []).map((output) => ({
      returnValues: (output.returnValues ?? []).map(({ value }) =>
        value ? { type: shortType(value.type.repr), value: value.json } : null,
      ),
    })),
    effects: {
      status: { status: result.effects?.status === 'SUCCESS' ? 'success' : 'failure' },
      gasUsed: result.effects?.effectsJson?.gasUsed ?? {},
    },
  };
}

// ---------------------------------------------------------------------------
// Network Info
// ---------------------------------------------------------------------------

/**
 * Get current Sui network state.
 */
export async function getLatestCheckpoint(): Promise<string | null> {
  return (await getNetworkSummary()).latestCheckpoint;
}

/**
 * Get total transaction count on the network.
 */
export async function getTotalTransactions(): Promise<string | null> {
  return (await getNetworkSummary()).totalTransactions;
}

/**
 * Get the current reference gas price.
 */
export async function getReferenceGasPrice(): Promise<string | null> {
  return (await getNetworkSummary()).referenceGasPrice;
}

/**
 * Get current protocol config info.
 */
export async function getProtocolConfig(): Promise<Record<string, unknown> | null> {
  const { protocolConfigs } = await suiQuery<{
    protocolConfigs: {
      protocolVersion: number;
      configs: Array<{ key: string; value: string | null }>;
      featureFlags: Array<{ key: string; value: boolean }>;
    } | null;
  }>('{ protocolConfigs { protocolVersion configs { key value } featureFlags { key value } } }');
  return (
    protocolConfigs && {
      protocolVersion: String(protocolConfigs.protocolVersion),
      attributes: Object.fromEntries(protocolConfigs.configs.map((c) => [c.key, c.value])),
      featureFlags: Object.fromEntries(protocolConfigs.featureFlags.map((f) => [f.key, f.value])),
    }
  );
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

/**
 * Get a comprehensive Sui network summary. Throws when the service is down
 * rather than reporting zeros.
 */
export async function getNetworkSummary(): Promise<SuiNetworkSummary> {
  const { checkpoint, epoch } = await suiQuery<{
    checkpoint: { sequenceNumber: number; networkTotalTransactions: number | null } | null;
    epoch: {
      epochId: number;
      referenceGasPrice: string | null;
      protocolConfigs: { protocolVersion: number } | null;
    } | null;
  }>(
    `{
      checkpoint { sequenceNumber networkTotalTransactions }
      epoch { epochId referenceGasPrice protocolConfigs { protocolVersion } }
    }`,
  );
  if (!checkpoint || !epoch) {
    throw new SuiApiError('Sui GraphQL has no current checkpoint', 502);
  }
  return {
    latestCheckpoint: String(checkpoint.sequenceNumber),
    totalTransactions: String(checkpoint.networkTotalTransactions ?? '0'),
    referenceGasPrice: epoch.referenceGasPrice ?? '0',
    protocolVersion: String(epoch.protocolConfigs?.protocolVersion ?? 'unknown'),
    epochNumber: String(epoch.epochId),
    timestamp: new Date().toISOString(),
  };
}
