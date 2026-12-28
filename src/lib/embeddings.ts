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
 * Embeddings — vector generation and cosine similarity utilities
 *
 * generateEmbedding: calls OpenAI text-embedding-3-small via fetch.
 * cosineSimilarity: dot-product / (|a| * |b|) for two vectors.
 * Embeddings are cached in @vercel/kv under key "emb:{sha256(text)}"
 * to avoid redundant API calls and reduce cost.
 *
 * rankBySemanticRelevance: ranks articles against a query with TF-IDF vectors
 * extended by crypto concepts ("staking" also finds "validator" and "Lido").
 * It runs locally, needs no key, and gives the same order every time.
 * rankByKeywordOverlap: looser keyword matching for multi-word queries.
 *
 * Environment variables, needed only for generateEmbedding:
 *   OPENAI_API_KEY — OpenAI secret key
 *   KV_REST_API_URL / KV_REST_API_TOKEN — Vercel KV credentials
 */

const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const EMBEDDING_MODEL = 'text-embedding-3-small';

/** Whether {@link generateEmbedding} can embed new text. */
export function isNeuralEmbeddingConfigured(): boolean {
  return Boolean(OPENAI_API_KEY);
}

// ---------------------------------------------------------------------------
// SHA-256 helper (Web Crypto API — works in Node.js 18+ and Edge Runtime)
// ---------------------------------------------------------------------------

async function sha256Hex(text: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(text);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------------------------------------------------------------------------
// Core: cosine similarity between two equal-length vectors
// ---------------------------------------------------------------------------

/**
 * Compute cosine similarity between two vectors.
 * Returns a value in [-1, 1]; higher means more similar.
 */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

// ---------------------------------------------------------------------------
// KV lazy-loader (avoids import errors when KV env vars are absent)
// ---------------------------------------------------------------------------

type KVClient = {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown, opts?: { ex?: number }): Promise<unknown>;
};

let _kv: KVClient | null = null;

async function getKV(): Promise<KVClient | null> {
  if (_kv) return _kv;
  try {
    const mod = await import('@vercel/kv');
    _kv = mod.kv as unknown as KVClient;
    return _kv;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Core: generate a single embedding vector with KV caching
// ---------------------------------------------------------------------------

/**
 * Generate an embedding vector for the given text using
 * OpenAI text-embedding-3-small (1536 dimensions).
 *
 * Results are cached in Vercel KV under "emb:{sha256(text)}" for 30 days.
 * If KV is unavailable, caching is silently skipped.
 */
export async function generateEmbedding(text: string): Promise<number[]> {
  const normalizedText = text.trim().slice(0, 8000);

  // --- Cache read ---
  let cacheKey: string | null = null;
  try {
    const kv = await getKV();
    if (kv) {
      const hash = await sha256Hex(normalizedText);
      cacheKey = `emb:${hash}`;
      const cached = await kv.get<number[]>(cacheKey);
      if (cached && Array.isArray(cached)) return cached;
    }
  } catch {
    // KV unavailable or error — continue without cache
  }

  // --- OpenAI API call ---
  if (!OPENAI_API_KEY) {
    throw new Error(
      'OPENAI_API_KEY is not configured. Set it to use semantic search.'
    );
  }

  const response = await fetch('https://api.openai.com/v1/embeddings', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${OPENAI_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: EMBEDDING_MODEL,
      input: normalizedText,
    }),
  });

  if (!response.ok) {
    const err = await response.text();
    throw new Error(`OpenAI embeddings error ${response.status}: ${err}`);
  }

  const data = (await response.json()) as { data: { embedding: number[] }[] };
  const embedding = data.data[0].embedding;

  // --- Cache write ---
  if (cacheKey) {
    try {
      const kv = await getKV();
      if (kv) {
        // Cache for 30 days (in seconds)
        await kv.set(cacheKey, embedding, { ex: 60 * 60 * 24 * 30 });
      }
    } catch {
      // KV write failed — non-fatal
    }
  }

  return embedding;
}

// ---------------------------------------------------------------------------
// Local text analysis: tokens and stems
// ---------------------------------------------------------------------------

const STOPWORDS = new Set(
  (
    'a about after all also an and any are as at be been before but by can could did do does for from get had has have ' +
    'how i if in into is it its just may me more most my new news no not now of on or our out over says should so some ' +
    'than that the their them then there these they this to up us was we were what when where which who why will with ' +
    'would you your'
  ).split(' '),
);

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

/** Reduce an English word to a stem, so "stakes", "staked" and "staking" match. */
function stem(word: string): string {
  if (word.length < 4 || !/^[a-z]+$/.test(word)) return word;
  let w = word;
  if (w.endsWith('ies') && w.length > 4) w = `${w.slice(0, -3)}y`;
  else if (w.endsWith('s') && !/(?:ss|us|is)$/.test(w)) w = w.slice(0, -1);
  const suffix = w.endsWith('ing') ? 3 : w.endsWith('ed') ? 2 : 0;
  const base = suffix ? w.slice(0, -suffix) : '';
  if (base.length >= 3 && /[aeiouy]/.test(base)) {
    // "swapping" -> "swap", but "selling" keeps the double l of "sell"
    w = /([^aeiouylsz])\1$/.test(base) ? base.slice(0, -1) : base;
  }
  return w.length > 3 && w.endsWith('e') ? w.slice(0, -1) : w;
}

/** Lowercase stems of the meaningful words in `text`, in order. */
export function tokenize(text: string): string[] {
  const plain = text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/<[^<>]*>/g, ' ')
    .replace(/&#?\w{1,8};/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/['’]s\b/g, '');
  return (plain.match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).flatMap((word) => {
    if (STOPWORDS.has(word)) return [];
    // Chinese and Japanese have no spaces: overlapping pairs stand in for words.
    if (CJK.test(word) && word.length > 2) {
      const characters = [...word];
      return characters.slice(1).map((character, i) => characters[i] + character);
    }
    return [stem(word)];
  });
}

// ---------------------------------------------------------------------------
// Crypto concepts
// ---------------------------------------------------------------------------

/**
 * Words that point at the same subject. `core` terms are near synonyms; `related`
 * terms suggest the subject but can also mean something else, so they count half.
 * Terms may be phrases.
 */
const CONCEPTS: ReadonlyArray<{ core: string[]; related: string[] }> = [
  {
    core: ['staking', 'stake', 'staker', 'validator', 'liquid staking', 'restaking', 'eth2', 'lido', 'steth', 'proof of stake'],
    related: ['eigenlayer', 'rocket pool', 'beacon chain', 'slashing', 'delegator', 'apy', 'yield'],
  },
  {
    core: ['yield', 'apy', 'apr', 'annual percentage', 'interest rate'],
    related: ['reward', 'return', 'yield farming', 'lending rate', 'payout'],
  },
  { core: ['ethereum', 'eth', 'ether'], related: ['vitalik', 'buterin', 'erc20', 'eip', 'evm', 'eth2'] },
  { core: ['bitcoin', 'btc'], related: ['satoshi', 'halving', 'sats', 'lightning network', 'etf'] },
  { core: ['solana', 'sol'], related: ['firedancer', 'jito', 'raydium'] },
  { core: ['ripple', 'xrp'], related: ['xrpl', 'garlinghouse', 'rlusd'] },
  {
    core: ['regulation', 'regulator', 'regulatory', 'sec', 'cftc', 'mica', 'lawsuit', 'compliance', 'legislation'],
    related: ['court', 'congress', 'senate', 'bill', 'law', 'enforcement', 'esma', 'fca', 'license', 'ban'],
  },
  { core: ['etf', 'etp', 'exchange traded fund'], related: ['blackrock', 'ibit', 'grayscale', 'fidelity', 'inflow', 'outflow'] },
  { core: ['stablecoin', 'usdt', 'usdc', 'tether'], related: ['circle', 'peg', 'depeg', 'dai', 'pyusd', 'genius act'] },
  { core: ['defi', 'decentralized finance'], related: ['dex', 'amm', 'tvl', 'liquidity pool', 'uniswap', 'aave', 'lending protocol'] },
  { core: ['hack', 'hacker', 'exploit', 'exploiter', 'breach'], related: ['stolen', 'drain', 'theft', 'vulnerability', 'attacker', 'phishing', 'rug pull'] },
  { core: ['mining', 'miner', 'hashrate', 'hash rate'], related: ['asic', 'hashprice', 'proof of work', 'difficulty'] },
  { core: ['layer 2', 'l2', 'rollup'], related: ['arbitrum', 'optimism', 'base network', 'zksync', 'starknet', 'scaling'] },
  { core: ['nft', 'non fungible token'], related: ['opensea', 'digital collectible', 'cryptopunk'] },
  { core: ['crash', 'plunge', 'selloff', 'sell off', 'slump', 'tumble'], related: ['drop', 'fall', 'decline', 'slip', 'slide', 'sink', 'dip', 'liquidation', 'bearish', 'bear market'] },
  { core: ['rally', 'surge', 'soar', 'jump'], related: ['gain', 'rise', 'climb', 'bullish', 'bull market', 'all time high'] },
  { core: ['tokenization', 'tokenized', 'rwa', 'real world asset'], related: ['tokenized treasury', 'ondo', 'securitize'] },
  { core: ['cbdc', 'central bank digital currency'], related: ['digital euro', 'digital yuan', 'digital dollar'] },
  { core: ['airdrop'], related: ['token claim', 'snapshot', 'token distribution'] },
];

const RELATED_WEIGHT = 0.5;
/** A concept named by another word, set against 1 for the query's own word. */
const CONCEPT_WEIGHT = 0.6;

/** Stemmed phrase -> weight per concept index. */
const CONCEPT_TERMS: ReadonlyMap<string, ReadonlyMap<number, number>> = (() => {
  const terms = new Map<string, Map<number, number>>();
  CONCEPTS.forEach(({ core, related }, concept) => {
    for (const [list, weight] of [[core, 1], [related, RELATED_WEIGHT]] as const) {
      for (const term of list) {
        const key = tokenize(term).join(' ');
        const concepts = terms.get(key) ?? new Map<number, number>();
        concepts.set(concept, Math.max(weight, concepts.get(concept) ?? 0));
        terms.set(key, concepts);
      }
    }
  });
  return terms;
})();
const LONGEST_CONCEPT_PHRASE = Math.max(...[...CONCEPT_TERMS.keys()].map((key) => key.split(' ').length));

/** Dimension of the vector space for a concept; the space keeps it apart from stems. */
const conceptKey = (concept: number) => `concept ${concept}`;

function* conceptsIn(tokens: string[]): Generator<{ concept: number; weight: number }> {
  for (let start = 0; start < tokens.length; start++) {
    let phrase = '';
    for (let end = start; end < Math.min(tokens.length, start + LONGEST_CONCEPT_PHRASE); end++) {
      phrase = phrase ? `${phrase} ${tokens[end]}` : tokens[end];
      for (const [concept, weight] of CONCEPT_TERMS.get(phrase) ?? []) yield { concept, weight };
    }
  }
}

// ---------------------------------------------------------------------------
// Ranking
// ---------------------------------------------------------------------------

export interface RankableText {
  title: string;
  description?: string;
}

export interface Ranked<T> {
  item: T;
  /** 0 to 1; higher is more relevant. */
  score: number;
}

const TITLE_WEIGHT = 3;
const DESCRIPTION_WEIGHT = 1.5;
/** Matches scoring under this share of the best one are noise beside it. */
const RELATIVE_CUTOFF = 0.5;

interface AnalyzedText {
  title: Set<string>;
  /** Weighted term and concept frequencies. */
  terms: Map<string, number>;
}

// Feed articles are the same objects from one search to the next while the feed
// cache lives, so each is analyzed once.
const analyzed = new WeakMap<object, AnalyzedText>();

function analyze(item: RankableText): AnalyzedText {
  const known = analyzed.get(item);
  if (known) return known;
  const title = tokenize(item.title);
  const terms = new Map<string, number>();
  const add = (key: string, amount: number) => terms.set(key, (terms.get(key) ?? 0) + amount);
  for (const [tokens, weight] of [
    [title, TITLE_WEIGHT],
    [tokenize(item.description ?? ''), DESCRIPTION_WEIGHT],
  ] as const) {
    for (const token of tokens) add(token, weight);
    for (const found of conceptsIn(tokens)) add(conceptKey(found.concept), weight * found.weight);
  }
  const result = { title: new Set(title), terms };
  analyzed.set(item, result);
  return result;
}

/** BM25's damping: a word used ten times is not ten times as relevant. */
const saturate = (frequency: number) => frequency / (frequency + TITLE_WEIGHT);

const roundScore = (score: number) => Math.round(score * 10_000) / 10_000;

/**
 * Rank `items` by meaning. Query and articles become TF-IDF vectors over word
 * stems plus one dimension per concept, compared by cosine similarity. The
 * share of query words an article covers leads the score, and the similarity
 * places it among articles covering as much: cosine alone lets one rare word
 * ("yields") outrank an article about the rest of the query. Articles that
 * share nothing with the query are left out.
 */
export function rankBySemanticRelevance<T extends RankableText>(query: string, items: readonly T[]): Array<Ranked<T>> {
  const queryTokens = [...new Set(tokenize(query))];
  if (queryTokens.length === 0 || items.length === 0) return [];

  const documents = items.map((item) => ({ item, terms: analyze(item).terms }));
  const frequency = new Map<string, number>();
  for (const { terms } of documents) {
    for (const key of terms.keys()) frequency.set(key, (frequency.get(key) ?? 0) + 1);
  }
  const idf = (key: string) => Math.log(1 + documents.length / ((frequency.get(key) ?? 0) + 0.5));

  const queryVector = new Map<string, number>();
  for (const token of queryTokens) queryVector.set(token, idf(token));
  for (const { concept, weight } of conceptsIn(tokenize(query))) {
    const key = conceptKey(concept);
    queryVector.set(key, Math.max(queryVector.get(key) ?? 0, CONCEPT_WEIGHT * weight * idf(key)));
  }
  const queryNorm = Math.hypot(...queryVector.values());

  // Which concepts can stand in for each query word when the word is missing.
  const facets = queryTokens.map((token) => ({
    token,
    concepts: [...(CONCEPT_TERMS.get(token) ?? [])].filter(([, weight]) => weight === 1).map(([concept]) => conceptKey(concept)),
  }));

  const ranked: Array<Ranked<T>> = [];
  for (const { item, terms } of documents) {
    let dot = 0;
    for (const [key, weight] of queryVector) {
      const tf = terms.get(key);
      if (tf) dot += weight * saturate(tf) * idf(key);
    }
    if (dot === 0) continue;
    let squared = 0;
    for (const [key, tf] of terms) squared += (saturate(tf) * idf(key)) ** 2;
    let covered = 0;
    for (const { token, concepts } of facets) {
      if (terms.has(token)) covered += 1;
      else if (concepts.some((key) => terms.has(key))) covered += CONCEPT_WEIGHT;
    }
    const cosine = dot / (queryNorm * Math.sqrt(squared));
    ranked.push({ item, score: roundScore((covered / facets.length) * (0.5 + 0.5 * cosine)) });
  }
  // The sort is stable: equally relevant articles keep the caller's order (newest first).
  ranked.sort((a, b) => b.score - a.score);
  const cutoff = (ranked[0]?.score ?? 0) * RELATIVE_CUTOFF;
  return ranked.filter(({ score }) => score > 0 && score >= cutoff);
}

/**
 * Keyword matching for queries whose exact words never appear together: keeps
 * articles with at least half of the query's words, or any of them in the title,
 * best match first.
 */
export function rankByKeywordOverlap<T extends RankableText>(query: string, items: readonly T[]): Array<Ranked<T>> {
  const queryTokens = [...new Set(tokenize(query))];
  if (queryTokens.length === 0) return [];
  const ranked: Array<Ranked<T>> = [];
  for (const item of items) {
    const { title, terms } = analyze(item);
    const matched = queryTokens.filter((token) => terms.has(token)).length;
    const inTitle = queryTokens.filter((token) => title.has(token)).length;
    if (inTitle === 0 && matched / queryTokens.length < 0.5) continue;
    if (matched === 0) continue;
    ranked.push({ item, score: roundScore((0.7 * matched + 0.3 * inTitle) / queryTokens.length) });
  }
  return ranked.sort((a, b) => b.score - a.score);
}
