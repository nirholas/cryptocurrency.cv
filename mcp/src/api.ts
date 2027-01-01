/**
 * HTTP client for the cryptocurrency.cv REST API.
 *
 * One place owns the base URL, the optional API key, the timeout (10 s unless
 * a tool declares its own), the single retry on a quick 502 / 503 / 504 /
 * network failure, the size cap on results, and the translation of every failure into
 * a short human-readable sentence. Tool handlers never see a stack trace and
 * never leak one to the model.
 */

import { createRequire } from 'node:module';

export const DEFAULT_API_BASE = 'https://cryptocurrency.cv';
export const DEFAULT_TIMEOUT_MS = 10_000;
/** For tools whose route waits on a language model. */
export const AI_TIMEOUT_MS = 25_000;
export const SERVER_NAME = 'free-crypto-news';
/** Read from package.json so serverInfo and the User-Agent always match the installed release. */
export const SERVER_VERSION: string = (createRequire(import.meta.url)('../package.json') as { version: string }).version;
export const USER_AGENT = `free-crypto-news-mcp/${SERVER_VERSION} (+https://cryptocurrency.cv)`;

/** Tool output is capped so a single call cannot flood the model's context. */
export const MAX_RESULT_CHARS = 60_000;

export interface ApiConfig {
  baseUrl: string;
  apiKey?: string;
  timeoutMs: number;
  /** True when the operator set CRYPTO_NEWS_TIMEOUT_MS; it then beats per-tool timeouts. */
  timeoutIsExplicit?: boolean;
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const rawBase = env.CRYPTO_NEWS_API_BASE?.trim() || DEFAULT_API_BASE;
  const baseUrl = rawBase.replace(/\/+$/, '');
  const apiKey = env.CRYPTO_NEWS_API_KEY?.trim() || undefined;
  const timeoutRaw = Number.parseInt(env.CRYPTO_NEWS_TIMEOUT_MS ?? '', 10);
  const timeoutIsExplicit = Number.isFinite(timeoutRaw) && timeoutRaw > 0;
  return { baseUrl, apiKey, timeoutMs: timeoutIsExplicit ? timeoutRaw : DEFAULT_TIMEOUT_MS, timeoutIsExplicit };
}

export type QueryValue = string | number | boolean | undefined | null;

export interface ApiRequest {
  path: string;
  method?: 'GET' | 'POST';
  query?: Record<string, QueryValue>;
  body?: unknown;
  /** Accept header; defaults to JSON. RSS tools ask for XML. */
  accept?: string;
}

export interface ApiResponse {
  status: number;
  url: string;
  contentType: string;
  /** Retry-After header: seconds, or an HTTP date. */
  retryAfter?: string;
  text: string;
  /** Parsed body when the response was JSON. */
  json?: unknown;
}

/** A failed API call, already reduced to a sentence safe to show a model. */
export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number | undefined,
    public readonly url: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function buildUrl(config: ApiConfig, path: string, query?: Record<string, QueryValue>): string {
  const url = new URL(path.startsWith('/') ? path : `/${path}`, `${config.baseUrl}/`);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue;
    url.searchParams.set(key, String(value));
  }
  return url.toString();
}

function headersFor(config: ApiConfig, request: ApiRequest): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': USER_AGENT,
    Accept: request.accept ?? 'application/json',
  };
  if (request.body !== undefined) headers['Content-Type'] = 'application/json';
  if (config.apiKey) {
    headers['X-API-Key'] = config.apiKey;
    headers.Authorization = `Bearer ${config.apiKey}`;
  }
  return headers;
}

function describeBody(parsed: unknown, text: string, status: number): string | undefined {
  if (parsed && typeof parsed === 'object') {
    const record = parsed as Record<string, unknown>;
    const parts: string[] = [];
    for (const key of ['error', 'message', 'detail']) {
      const value = record[key];
      if (typeof value === 'string' && value && !parts.includes(value)) parts.push(value);
    }
    if (typeof record.code === 'string') parts.push(`code ${record.code}`);
    // For a 429, rateLimitHint gives the wait.
    if (status !== 429 && typeof record.retryAfter === 'number') parts.push(`retry after ${record.retryAfter}s`);
    if (parts.length > 0) return parts.join('; ');
  }
  const trimmed = text.replace(/\s+/g, ' ').trim();
  if (!trimmed || trimmed.startsWith('<')) return undefined;
  return trimmed.slice(0, 200);
}

function describePayment(parsed: unknown, url: string): string {
  const record = (parsed && typeof parsed === 'object' ? parsed : {}) as {
    accepts?: Array<{ amount?: string; network?: string; extra?: { name?: string } }>;
    resource?: { description?: string };
  };
  const offer = record.accepts?.[0];
  let price: string | undefined;
  if (offer?.amount && /^\d+$/.test(offer.amount)) {
    const dollars = Number(offer.amount) / 1_000_000;
    price = `$${dollars.toFixed(dollars < 0.01 ? 3 : 2)} ${offer.extra?.name ?? 'USDC'}${offer.network ? ` on ${offer.network}` : ''}`;
  }
  const what = record.resource?.description ? ` (${record.resource.description})` : '';
  return (
    `Payment required for ${url}${what}: this endpoint is paid via x402` +
    (price ? ` at ${price} per request` : '') +
    '. Set CRYPTO_NEWS_API_KEY to a key from https://cryptocurrency.cv/keys or call it with an x402-capable client.'
  );
}

/** What to do about a 429: how long to wait, and how to get a higher limit. */
function rateLimitHint(response: ApiResponse): string {
  const body = (response.json && typeof response.json === 'object' ? response.json : {}) as { retryAfter?: unknown };
  const wait = response.retryAfter ?? (typeof body.retryAfter === 'number' ? String(body.retryAfter) : undefined);
  const when = wait
    ? `Retry-After: ${/^\d+$/.test(wait) ? `${wait} seconds` : wait}. Wait that long before the next call`
    : 'The API sent no Retry-After, so wait a few minutes before the next call';
  return ` The API rate limit for this client was reached. ${when}, or set CRYPTO_NEWS_API_KEY to a key from https://cryptocurrency.cv/keys for a higher limit.`;
}

function failureMessage(request: ApiRequest, response: ApiResponse): string {
  const label = `${request.method ?? 'GET'} ${request.path}`;
  if (response.status === 402) return describePayment(response.json, response.url);
  const detail = describeBody(response.json, response.text, response.status);
  const hint =
    response.status === 429
      ? rateLimitHint(response)
      : response.status === 401 || response.status === 403
        ? ' Check CRYPTO_NEWS_API_KEY if the endpoint needs a key.'
        : response.status === 404
          ? ' The resource was not found; check the id, slug or coin id.'
          : '';
  return `${label} returned HTTP ${response.status}${detail ? `: ${detail}` : ''}.${hint}`;
}

/** Only gateway-style failures are worth a second try; 4xx and 500 would just repeat. */
function isTransientStatus(status: number): boolean {
  return status === 502 || status === 503 || status === 504;
}

function isTimeout(error: unknown): boolean {
  return error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
}

async function attempt(config: ApiConfig, request: ApiRequest): Promise<ApiResponse> {
  const url = buildUrl(config, request.path, request.query);
  const response = await fetch(url, {
    method: request.method ?? 'GET',
    headers: headersFor(config, request),
    body: request.body === undefined ? undefined : JSON.stringify(request.body),
    signal: AbortSignal.timeout(config.timeoutMs),
    redirect: 'follow',
  });
  const text = await response.text();
  const contentType = response.headers.get('content-type') ?? '';
  let json: unknown;
  if (text && (contentType.includes('json') || /^[\s]*[[{]/.test(text))) {
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
  }
  const retryAfter = response.headers.get('retry-after')?.trim() || undefined;
  return { status: response.status, url, contentType, retryAfter, text, json };
}

function networkMessage(config: ApiConfig, request: ApiRequest, error: unknown, url: string): string {
  const label = `${request.method ?? 'GET'} ${request.path}`;
  if (isTimeout(error)) {
    return `${label} timed out after ${config.timeoutMs / 1000}s (${url}). The API may be slow; retry with a smaller limit.`;
  }
  const cause = error instanceof Error ? error.message : String(error);
  return `${label} could not reach ${url}: ${cause.replace(/\s+/g, ' ').slice(0, 160)}. Check CRYPTO_NEWS_API_BASE and your network.`;
}

const RETRY_DELAY_MS = 500;
/** Only failures that came back this quickly are retried. */
const RETRY_WINDOW_MS = 3_000;

/**
 * Performs one API call with a single retry on 502, 503, 504 or a network
 * failure. A timeout or a slow failure is never retried: the caller has already
 * waited, and the second attempt would wait as long again. Resolves with the response for 2xx; rejects with ApiError otherwise.
 */
export async function apiRequest(config: ApiConfig, request: ApiRequest): Promise<ApiResponse> {
  const url = buildUrl(config, request.path, request.query);
  let lastError: unknown;
  let lastResponse: ApiResponse | undefined;
  const startedAt = Date.now();
  for (let attemptNo = 0; attemptNo < 2; attemptNo += 1) {
    if (attemptNo > 0) {
      if (Date.now() - startedAt > RETRY_WINDOW_MS) break;
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    }
    try {
      const response = await attempt(config, request);
      if (response.status >= 200 && response.status < 300) return response;
      lastResponse = response;
      if (!isTransientStatus(response.status)) break;
    } catch (error) {
      lastError = error;
      if (isTimeout(error)) break;
    }
  }
  if (lastResponse) throw new ApiError(failureMessage(request, lastResponse), lastResponse.status, url);
  throw new ApiError(networkMessage(config, request, lastError, url), undefined, url);
}

/** Convenience: JSON-decode a successful response or explain why it was not JSON. */
export async function apiJson(config: ApiConfig, request: ApiRequest): Promise<unknown> {
  const response = await apiRequest(config, request);
  if (response.json !== undefined) return response.json;
  throw new ApiError(
    `${request.method ?? 'GET'} ${request.path} returned a non-JSON body (${response.contentType || 'unknown content type'}).`,
    response.status,
    response.url,
  );
}

/** Cuts a string without leaving half of a surrogate pair at the end. */
function sliceText(text: string, length: number): string {
  const end = length > 0 && /[\uD800-\uDBFF]/.test(text.charAt(length - 1)) ? length - 1 : length;
  return text.slice(0, end);
}

/** Caps plain text (RSS, Markdown, error messages). JSON goes through truncateJsonSafely. */
export function clipText(text: string, maxChars: number = MAX_RESULT_CHARS): string {
  if (text.length <= maxChars) return text;
  const note = '\n\n[truncated; narrow the request with a smaller limit or more filters]';
  return `${sliceText(text, Math.max(0, maxChars - note.length))}${note}`.slice(0, maxChars);
}

const TRUNCATION_HINT = 'Pass limit/page/category filters to narrow results.';
/** Room kept free for the metadata fields added to a truncated result. */
const METADATA_RESERVE = 512;
/** Strings shorter than this are never cut on their own. */
const LONG_STRING = 1_000;

type JsonObject = Record<string, unknown>;

/** One way to shrink a document: cut these same-length sibling arrays, or this one string. */
interface Cut {
  path: string;
  /** Serialized size of everything this cut can remove. */
  size: number;
  /** Original item count (arrays) or character count (strings). */
  length: number;
  unit: 'Items' | 'Chars';
  /** Serialized size when only the first n items or characters are kept. */
  sizeAt(n: number): number;
  apply(n: number): void;
}

/**
 * Walks parsed JSON, returning its compact serialized size and collecting every
 * possible cut. Arrays of equal length in one object (prices/volumes, or
 * expiries/ivMatrix) are cut together so their indexes still line up.
 */
function collectCuts(value: unknown, path: string, cuts: Cut[]): number {
  if (value === null || typeof value !== 'object') return JSON.stringify(value).length;
  const isArray = Array.isArray(value);
  const node = value as JsonObject;
  const keys = Object.keys(node);
  const arrays = new Map<number, Array<{ key: string; prefix: number[] }>>();
  let size = 2 + Math.max(0, keys.length - 1);

  for (const key of keys) {
    const child = node[key];
    const childPath = isArray ? `${path}[${key}]` : path ? `${path}.${key}` : key;
    let childSize: number;
    if (Array.isArray(child)) {
      // prefix[n] is the serialized size of the first n items, brackets and commas included.
      const prefix = [2];
      child.forEach((item, i) => {
        prefix.push(prefix[i]! + collectCuts(item, `${childPath}[${i}]`, cuts) + (i > 0 ? 1 : 0));
      });
      childSize = prefix[child.length]!;
      if (child.length > 1) {
        const group = isArray ? undefined : arrays.get(child.length);
        if (group) group.push({ key, prefix });
        else if (!isArray) arrays.set(child.length, [{ key, prefix }]);
      }
    } else {
      childSize = collectCuts(child, childPath, cuts);
      if (typeof child === 'string' && child.length > LONG_STRING) {
        cuts.push({
          path: childPath,
          size: childSize,
          length: child.length,
          unit: 'Chars',
          sizeAt: (n) => JSON.stringify(sliceText(child, n)).length,
          apply: (n) => {
            node[key] = sliceText(child, n);
          },
        });
      }
    }
    size += childSize + (isArray ? 0 : JSON.stringify(key).length + 1);
  }

  for (const [length, group] of arrays) {
    const sizeAt = (n: number) => group.reduce((sum, { prefix }) => sum + prefix[n]!, 0);
    cuts.push({
      path: group.map(({ key }) => (path ? `${path}.${key}` : key)).join(', '),
      size: sizeAt(length),
      length,
      unit: 'Items',
      sizeAt,
      apply: (n) => {
        for (const { key } of group) node[key] = (node[key] as unknown[]).slice(0, n);
      },
    });
  }
  return size;
}

/** Largest n in 0..cut.length whose serialized size is within the allowance, or -1. */
function largestFit(cut: Cut, allowance: number): number {
  let low = -1;
  let high = cut.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (cut.sizeAt(middle) <= allowance) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** Last resort: keep at most `cap` entries of every array and object, and shorten strings to match. */
function capEverything(value: unknown, cap: number): unknown {
  if (typeof value === 'string') return sliceText(value, cap * 40);
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.slice(0, cap).map((item) => capEverything(item, cap));
  return Object.fromEntries(
    Object.entries(value)
      .slice(0, cap)
      .map(([key, item]) => [key, capEverything(item, cap)]),
  );
}

function withMetadata(root: JsonObject, details: JsonObject): string {
  const metadata = { _truncated: true, ...details, _hint: TRUNCATION_HINT };
  // Listed twice: first so a reader meets it first, last so a payload key cannot override it.
  return JSON.stringify({ ...metadata, ...root, ...metadata });
}

/**
 * Serializes a value as JSON of at most `maxChars` characters that always
 * parses. Indented when that fits, compact when only that fits, otherwise
 * shortened by the single cut that keeps the most data and labelled with
 * `_truncated`, `_originalItems` and `_returnedItems` (`_originalChars` and
 * `_returnedChars` when the bulk was one long string).
 */
export function truncateJsonSafely(value: unknown, maxChars: number = MAX_RESULT_CHARS): string {
  const compact = JSON.stringify(value) ?? 'null';
  if (compact.length <= maxChars) {
    const pretty = JSON.stringify(value, null, 2) ?? 'null';
    return pretty.length <= maxChars ? pretty : compact;
  }

  // Re-parsing gives a private copy, so cutting never touches the caller's value.
  const parsed: unknown = JSON.parse(compact);
  const root: JsonObject =
    parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as JsonObject)
      : { [Array.isArray(parsed) ? 'items' : 'text']: parsed };
  const budget = maxChars - METADATA_RESERVE;
  const cuts: Cut[] = [];
  const total = collectCuts(root, '', cuts);

  let best: { cut: Cut; keep: number; size: number } | undefined;
  for (const cut of cuts) {
    const rest = total - cut.size;
    if (rest >= budget) continue;
    const keep = largestFit(cut, budget - rest);
    if (keep < 1) continue;
    const size = rest + cut.sizeAt(keep);
    if (!best || size > best.size) best = { cut, keep, size };
  }

  const largest = cuts.reduce<Cut | undefined>(
    (top, cut) => (cut.unit === 'Items' && (!top || cut.size > top.size) ? cut : top),
    undefined,
  );
  const originalItems = largest?.length ?? Object.keys(root).length;

  if (best) {
    const { cut, keep } = best;
    cut.apply(keep);
    const result = withMetadata(root, {
      [`_original${cut.unit}`]: cut.length,
      [`_returned${cut.unit}`]: keep,
      _truncatedPath: sliceText(cut.path, 120),
    });
    if (isValidWithin(result, maxChars)) return result;
  }

  // No single cut was enough: several large branches. Halve every level until it fits.
  for (let cap = 4_096; cap >= 1; cap = Math.floor(cap / 2)) {
    const result = withMetadata(capEverything(root, cap) as JsonObject, {
      _originalItems: originalItems,
      _returnedItems: Math.min(originalItems, cap),
    });
    if (isValidWithin(result, maxChars)) return result;
  }
  const empty = withMetadata({}, { _originalItems: originalItems, _returnedItems: 0 });
  return empty.length <= maxChars ? empty : '{}';
}

function isValidWithin(text: string, maxChars: number): boolean {
  if (text.length > maxChars) return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Turns any tool or resource result into text within MAX_RESULT_CHARS. JSON,
 * including JSON that arrives already serialized, stays parseable; only other
 * text (XML, RSS, Markdown) is cut as plain text.
 */
export function toResultText(value: unknown): string {
  if (typeof value !== 'string') return truncateJsonSafely(value);
  if (value.length <= MAX_RESULT_CHARS) return value;
  if (/^\s*[[{]/.test(value)) {
    try {
      return truncateJsonSafely(JSON.parse(value));
    } catch {
      // Not JSON after all.
    }
  }
  return clipText(value);
}
