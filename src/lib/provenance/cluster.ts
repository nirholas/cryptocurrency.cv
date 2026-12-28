/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

/**
 * Grouping articles into stories, and deciding who published first.
 *
 * The grouping is the easy half. The hard half is the claim: saying "this
 * outlet broke it and these forty followed" is an accusation of derivativeness,
 * and RSS timestamps are not good enough to make that claim casually.
 *
 * What feeds actually do:
 *  - omit a date entirely, so the aggregator infers one from fetch time
 *  - publish a future date, sometimes days ahead
 *  - backdate on edit, so a story updated at noon claims it was published at 6am
 *  - use the channel's build date for every item
 *
 * Any of those, taken at face value, hands the "first" crown to whoever lies
 * best. So this module refuses to credit an originator whose timestamp it does
 * not trust, and every story carries a confidence level and the sentence
 * explaining it. An honest "we cannot attribute this one" is the correct output
 * far more often than the interesting one.
 *
 * @module lib/provenance/cluster
 */

import { tokenise } from './text';
import { candidatePairs, signature } from './minhash';
import { buildIdf, idfNorm, informativeFloor, overlap } from './similarity';
import type {
  ProvenanceConfidence,
  ProvenanceInput,
  ProvenanceReport,
  Story,
  StoryAppearance,
} from './types';

/**
 * Default similarity for "same story".
 *
 * Calibrated, not guessed. `__tests__/fixtures.ts` holds a labelled corpus of
 * real-shaped articles and `__tests__/calibration.test.ts` sweeps the threshold
 * across it. The measured curve:
 *
 *   t=0.15  P=0.844  R=1.000     too loose: 5 false pairs
 *   t=0.25  P=1.000  R=1.000     plateau begins
 *   t=0.30  P=1.000  R=1.000     shipped
 *   t=0.35  P=1.000  R=1.000     plateau ends
 *   t=0.40  P=1.000  R=0.852     too tight: real clusters start splitting
 *
 * 0.3 is the middle of the perfect plateau rather than its edge, so a change in
 * tokenisation that shifts scores slightly in either direction degrades nothing.
 * Move this number and the calibration test tells you exactly what it costs.
 */
export const DEFAULT_THRESHOLD = 0.3;

/**
 * How far apart two articles can publish and still be one story. Rewrites and
 * follow-ups land within a day; beyond that, matching text is usually a
 * recurring format ("Bitcoin price analysis") rather than one event.
 */
export const DEFAULT_WINDOW_MS = 36 * 60 * 60 * 1000;

/**
 * A timestamp this far ahead of the corpus's own clock is a feed error, not a
 * scoop. Small positive skew is tolerated because publishers and our clock
 * disagree by seconds routinely.
 */
const FUTURE_TOLERANCE_MS = 10 * 60 * 1000;

/**
 * A lead this short is inside the noise floor of RSS polling and clock skew, so
 * it is not evidence that anyone broke anything.
 */
const MEANINGFUL_LEAD_MS = 60 * 1000;

/** A lead this long, from a credible timestamp, is a real scoop. */
const STRONG_LEAD_MS = 15 * 60 * 1000;

/**
 * Similarity the LSH filter is tuned for. Lower than the decision threshold on
 * purpose: this stage only has to avoid missing a real pair, and anything it
 * lets through is scored exactly afterwards.
 */
const CANDIDATE_THRESHOLD = 0.12;

/**
 * Similarity required when two articles also name the same parties doing the
 * same kind of thing (see {@link sameEventSignal}).
 *
 * Headlines on one event often share little beyond the names and the amount:
 * "Paribu Reopens Withdrawals After $13.6 Million Hack" and "Turkey's Paribu Is
 * Back to Full Service, Will Absorb $13.6 Million Hot Wallet Loss" score 0.27.
 * On 600 live articles (2026-12-28) the pairs between this value and
 * {@link DEFAULT_THRESHOLD} were a mix of real matches and coincidences, and
 * the names plus the action are what told them apart.
 */
const CORROBORATED_THRESHOLD = 0.18;

/** Two reports of one event that rely on the relaxed threshold land within a day. */
const CORROBORATED_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * A term in at most this many articles is distinctive enough to propose a pair.
 * MinHash misses some strong pairs whose shared words are few but rare.
 */
const DISTINCTIVE_DOCUMENTS = 12;

/** Assets named in most headlines. They count as parties, never as the only one. */
const MAJOR_ASSETS = new Set(['bitcoin', 'btc', 'ethereum', 'ether', 'eth']);

/**
 * Names that identify who a story is about, in the form `tokenise` emits (it
 * drops a trailing "s", so Paxos is `paxo`). Names that are also everyday words,
 * such as Near, Sky, Base or Strategy, are left out.
 */
const ENTITIES = new Set(
  [
    'bitcoin btc ethereum ether eth solana sol xrp ripple cardano ada dogecoin doge litecoin ltc',
    'tron trx avalanche avax polkadot chainlink polygon arbitrum sui apto zcash',
    'monero hyperliquid zksync zklink starknet celestia cosmo ondo wlfi rlusd',
    'tether usdt usdc usde pyusd jpysc circle ethena paxo makerdao aave uniswap curve lido',
    'pendle morpho eigenlayer jupiter raydium pancakeswap synthetix gmx dydx wormhole',
    'binance coinbase kraken okx bybit bitget kucoin gemini bitfinex bitstamp upbit bithumb htx',
    'mexc robinhood deribit cryptocom ftx paribu polymarket kalshi blackrock fidelity grayscale',
    'vaneck bitwise 21share proshare franklin invesco wisdomtree galaxy bitgo anchorage',
    'fireblock ledger trezor metamask phantom microstrategy bitmine marathon mara riot',
    'cleanspark metaplanet paradigm a16z andreessen pantera multicoin jpmorgan goldman citi',
    'citigroup barclay hsbc bny visa mastercard paypal stripe nasdaq nyse cme',
    'cboe sbi mizuho sberbank sec cftc occ fdic doj fbi fincen ofac irs treasury finra esma ecb',
    'mica geniu fed fatf bi imf saylor buterin vitalik zhao cz armstrong garlinghouse',
    'novogratz trump musk powell atkin schwartz hoskinson lee mcglone chainalysis elliptic',
    'glassnode messari cryptoquant nansen arkham certik peckshield blockaid zachxbt anthropic',
    'openai nvidia lazaru megaspeed',
  ]
    .join(' ')
    .split(' '),
);

/** Words that say what happened, grouped so that synonyms count as agreement. */
const ACTIONS: Record<string, string> = {
  security:
    'hack hacked hacker exploit exploited breach breached breache theft stolen steal attack attacker drain drained compromised',
  legal:
    'sue sued suing lawsuit complaint charge charged settle settled settlement indicted convicted sentenced fine fined penalty probe judge court',
  approval: 'approve approved approval reject rejected deny denied license licensed charter',
  rulemaking: 'rule regulation law bill sign signed finalize finalized proposal weigh weighs',
  launch: 'launch launched launche unveil unveiled debut introduce introduced rollout release',
  deal: 'acquire acquired acquisition buyout merge merger takeover commit committed invest invested',
  funding: 'raise raised funding round',
  partnership: 'partner partnered partnership join joined alliance explore',
  listing: 'list listed listing delist delisted delisting',
  supply: 'mint minted burn burned issue issued issuance',
  flows: 'inflow outflow',
  shutdown: 'shut shutdown shutter close closing halt halted pause paused suspend suspended',
  restart: 'restart restarted relaunch reopen reopened resume resumed',
  exit: 'exit exited withdraw withdrawal divest divested',
  upgrade: 'upgrade fork hardfork activation testnet mainnet',
  filing: 'file filed filing',
  pay: 'pay package paycheck compensation',
};

const ACTION_OF = new Map(
  Object.entries(ACTIONS).flatMap(([kind, words]) =>
    words.split(' ').map((word): [string, string] => [word, kind]),
  ),
);

interface Prepared {
  article: ProvenanceInput;
  /** Distinct content terms; the unit similarity is measured over. */
  terms: Set<string>;
  /** L2 norm of this document's IDF vector, precomputed for pair scoring. */
  norm: number;
  publishedMs: number;
  /** Named parties and large amounts found in `terms`. */
  parties: Set<string>;
  /** Kinds of action found in `terms`. */
  actions: Set<string>;
  /** False when the feed's date was inferred, future-dated, or unparseable. */
  timingCredible: boolean;
}

function formatDuration(ms: number): string {
  // Floor, not round: 30 seconds is under a minute, and rounding it up to "1m"
  // overstates a lag that is already inside the polling noise floor.
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return 'under a minute';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const rem = minutes % 60;
  if (hours < 24) return rem ? `${hours}h ${rem}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  const remH = hours % 24;
  return remH ? `${days}d ${remH}h` : `${days}d`;
}

/** Render a lag the way a person would say it. */
export function formatLag(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return 'first';
  return `${formatDuration(ms)} after`;
}

/** A 12-character id, the same for the same seed on every run and server. */
export function storyId(seed: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < seed.length; i++) {
    const c = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x85ebca6b) >>> 0;
  }
  return (h1.toString(36) + h2.toString(36)).slice(0, 12);
}

/**
 * The id of the story an article leads, from its normalised headline.
 *
 * Headlines rather than links, because feeds append tracking parameters that
 * differ between fetches. Letters of every script are kept: reducing a Chinese
 * headline to its Latin tokens would give unrelated stories one id.
 *
 * A story takes the id of its earliest article. When an earlier article turns
 * up, the story's id changes, so lookups accept the id of any member
 * (see `getStory`).
 */
export function articleStoryId(article: Pick<ProvenanceInput, 'title' | 'link'>): string {
  const headline = (article.title ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  return storyId(headline || article.link);
}

/** Headlines generated from a number or a chart rather than written about news. */
const SYNTHETIC_TITLES = [
  // "⛽ ETH Gas: 🐢 0.06 | 🚶 0.06 | 🚀 0.07 Gwei"
  /\bETH Gas\s*:/,
  // "😟 Crypto Fear & Greed Index: 27 (Fear)", but not a report about the index.
  /\bfear\s*(?:&|&amp;|and)\s*greed(?:\s+index)?\s*(?::\s*\d|$)/i,
  // TradingView's notation for perpetual contracts: "BTCUSDT.P".
  /\b[A-Z0-9]{2,15}\.P\b/,
  // "BTCUSDT | 4H Technical Outlook"
  /^[^\p{L}\p{N}]*[A-Z0-9]{2,10}USDT\b/u,
  // "… — TradingView" as branding, not a headline about the company.
  /[|\-–—:]\s*TradingView(?:\s+(?:Crypto\s+)?Ideas)?\s*$/i,
];

const SYNTHETIC_LINKS =
  /^https?:\/\/(?:(?:[\w-]+\.)?tradingview\.com\/(?:chart|ideas|symbols|x)\/|(?:www\.)?etherscan\.io\/gastracker|(?:www\.)?alternative\.me\/crypto\/fear-and-greed)/i;

/**
 * True for live tickers and chart posts. They carry a fresh timestamp on every
 * poll, so left in they outrank the news and are never a story.
 */
export function isSyntheticPost(article: Pick<ProvenanceInput, 'title' | 'link'>): boolean {
  return (
    SYNTHETIC_LINKS.test(article.link ?? '') ||
    SYNTHETIC_TITLES.some((pattern) => pattern.test(article.title ?? ''))
  );
}

/** Amounts of a million dollars or more identify an event; price levels do not. */
function isParty(term: string): boolean {
  return ENTITIES.has(term) || /^usd\d{7,}$/.test(term);
}

/**
 * Whether two articles name the same parties doing the same kind of thing: at
 * least two shared parties, one of them more specific than Bitcoin or Ether,
 * and a shared action, published within a day of each other.
 */
function sameEventSignal(a: Prepared, b: Prepared): boolean {
  if (Math.abs(a.publishedMs - b.publishedMs) > CORROBORATED_WINDOW_MS) return false;
  let shared = 0;
  let specific = false;
  for (const party of a.parties) {
    if (!b.parties.has(party)) continue;
    shared++;
    if (!MAJOR_ASSETS.has(party)) specific = true;
  }
  if (shared < 2 || !specific) return false;
  for (const action of a.actions) if (b.actions.has(action)) return true;
  return false;
}

/** Pairs, as `i < j`, that share at least two distinctive terms. */
function distinctivePairs(prepared: readonly Prepared[]): Array<[number, number]> {
  const postings = new Map<string, number[]>();
  prepared.forEach((p, i) => {
    for (const term of p.terms) {
      const list = postings.get(term);
      if (list) list.push(i);
      else postings.set(term, [i]);
    }
  });
  const counts = new Map<number, number>();
  for (const list of postings.values()) {
    if (list.length < 2 || list.length > DISTINCTIVE_DOCUMENTS) continue;
    for (let x = 0; x < list.length; x++) {
      for (let y = x + 1; y < list.length; y++) {
        const key = list[x] * prepared.length + list[y];
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
  }
  const pairs: Array<[number, number]> = [];
  for (const [key, count] of counts) {
    if (count >= 2) pairs.push([Math.floor(key / prepared.length), key % prepared.length]);
  }
  return pairs;
}

/** Earliest first. The link breaks ties, so input order never picks the winner. */
function byPublication(a: Prepared, b: Prepared): number {
  return a.publishedMs - b.publishedMs || (a.article.link < b.article.link ? -1 : 1);
}

function prepare(
  articles: readonly ProvenanceInput[],
  nowMs: number,
): { prepared: Prepared[]; idf: Map<string, number>; floor: number } {
  const staged = articles.map((article) => {
    const terms = new Set(tokenise(article.title, article.description));
    const parsed = Date.parse(article.pubDate);
    const valid = Number.isFinite(parsed);
    const future = valid && parsed > nowMs + FUTURE_TOLERANCE_MS;
    return {
      article,
      terms,
      parties: new Set([...terms].filter(isParty)),
      actions: new Set([...terms].flatMap((t) => ACTION_OF.get(t) ?? [])),
      // A future or unparseable date still needs a position in time for
      // ordering; clamping to now keeps it last rather than first, which is the
      // safe direction for a claim about who was earliest.
      publishedMs: valid && !future ? parsed : nowMs,
      timingCredible: valid && !future && !article.dateEstimated,
    };
  });

  // Term weights come from this corpus, so "unusual" means unusual in the news
  // being clustered rather than in some frozen background model.
  const idf = buildIdf(staged.map((p) => p.terms));
  const floor = informativeFloor(staged.length);
  const prepared: Prepared[] = staged.map((p) => ({ ...p, norm: idfNorm(p.terms, idf) }));
  return { prepared, idf, floor };
}

/**
 * Union-find over candidate pairs. Transitive by design: if A matches B and B
 * matches C, all three are one story even when A and C never scored above the
 * threshold directly, which is how a story that drifts as it is rewritten stays
 * in one cluster.
 */
function union(size: number, pairs: Array<[number, number]>): number[] {
  const parent = Array.from({ length: size }, (_, i) => i);
  const find = (x: number): number => {
    let root = x;
    while (parent[root] !== root) root = parent[root];
    while (parent[x] !== root) {
      const next = parent[x];
      parent[x] = root;
      x = next;
    }
    return root;
  };
  for (const [i, j] of pairs) {
    const ri = find(i);
    const rj = find(j);
    if (ri !== rj) parent[ri] = rj;
  }
  return parent.map((_, i) => find(i));
}

/**
 * Decide who, if anyone, gets credit for a story, and how sure we are.
 *
 * The rules, in order:
 *  - Nobody whose timestamp we do not trust can be the originator, ever.
 *  - A single outlet is not a provenance claim, it is one article.
 *  - A lead inside the polling noise floor is not a scoop.
 *  - Everything else is graded by how big the lead is and how much of the
 *    cluster has credible timing to compare against.
 */
function judge(members: Prepared[]): {
  origin: Prepared | null;
  confidence: ProvenanceConfidence;
  reason: string;
} {
  const credible = members.filter((m) => m.timingCredible).sort(byPublication);
  const outlets = new Set(members.map((m) => m.article.sourceKey));

  if (outlets.size < 2) {
    return {
      origin: null,
      confidence: 'unattributed',
      reason: 'Only one outlet covered this, so there is nothing to compare it against.',
    };
  }
  if (credible.length === 0) {
    return {
      origin: null,
      confidence: 'unattributed',
      reason:
        'No outlet in this story published a usable timestamp, so first publication cannot be established.',
    };
  }
  if (credible.length === 1) {
    return {
      origin: credible[0],
      confidence: 'low',
      reason: `Only ${credible[0].article.source} published a usable timestamp, so its lead is unverified against the others.`,
    };
  }

  const first = credible[0];
  const second = credible[1];
  const lead = second.publishedMs - first.publishedMs;

  if (lead < MEANINGFUL_LEAD_MS) {
    return {
      origin: first,
      confidence: 'low',
      reason: `${first.article.source} and ${second.article.source} published within a minute of each other, which is inside feed-polling noise.`,
    };
  }

  const credibleShare = credible.length / members.length;
  if (lead >= STRONG_LEAD_MS && credibleShare >= 0.5) {
    return {
      origin: first,
      confidence: 'high',
      reason: `${first.article.source} published ${formatDuration(lead)} before the next outlet, with usable timestamps on ${credible.length} of ${members.length} articles.`,
    };
  }

  return {
    origin: first,
    confidence: 'medium',
    reason: `${first.article.source} led by ${formatDuration(lead)}, with usable timestamps on ${credible.length} of ${members.length} articles.`,
  };
}

function toAppearance(
  member: Prepared,
  origin: Prepared | null,
  anchor: Prepared,
  idf: Map<string, number>,
  floor: number,
): StoryAppearance {
  const lagMs = origin ? Math.max(0, member.publishedMs - origin.publishedMs) : 0;
  return {
    source: member.article.source,
    sourceKey: member.article.sourceKey,
    title: member.article.title,
    link: member.article.link,
    publishedAt: new Date(member.publishedMs).toISOString(),
    lagMs,
    lag: origin && member !== origin ? formatLag(lagMs) : 'first',
    dateEstimated: !member.timingCredible,
    similarity:
      member === anchor
        ? 1
        : overlap(anchor.terms, member.terms, idf, anchor.norm, member.norm, floor).score,
  };
}

/**
 * Cluster a corpus into stories with provenance.
 *
 * Pure: the same articles and the same `now` always produce the same report, so
 * this is testable against fixtures and two servers agree.
 *
 * Tickers and chart posts are dropped first and are not counted as analysed.
 *
 * @param articles the corpus, typically one time window of the aggregate feed
 * @param opts.threshold  similarity required to call two articles one story
 * @param opts.windowMs   how far apart two articles may publish and still group
 * @param opts.now        the clock, injected so tests are not time-dependent
 * @param opts.minOutlets stories with fewer distinct outlets are dropped from
 *                        `stories` and counted in `unclustered`; 1 keeps singles
 */
export function clusterStories(
  articles: readonly ProvenanceInput[],
  opts: { threshold?: number; windowMs?: number; now?: Date; minOutlets?: number } = {},
): ProvenanceReport {
  const threshold = opts.threshold ?? DEFAULT_THRESHOLD;
  const windowMs = opts.windowMs ?? DEFAULT_WINDOW_MS;
  const now = opts.now ?? new Date();
  const nowMs = now.getTime();
  const minOutlets = opts.minOutlets ?? 2;

  const news = articles.filter((a) => !isSyntheticPost(a));
  const { prepared: all, idf, floor } = prepare(news, nowMs);
  const prepared = all.filter((p) => p.terms.size > 0);
  const generatedAt = now.toISOString();

  if (prepared.length === 0) {
    return {
      stories: [],
      unclustered: news.length,
      analysed: news.length,
      threshold,
      generatedAt,
    };
  }

  // MinHash over the term sets proposes candidates cheaply. Its band
  // configuration is chosen for a lower similarity than the decision threshold
  // because it estimates unweighted Jaccard while the decision uses IDF-weighted
  // cosine: two write-ups of one event share few words overall but the words
  // they do share carry most of the weight, so the estimate reads lower than the
  // score. Recall at this stage matters more than precision, since every
  // candidate is scored exactly below.
  const signatures = prepared.map((p) => signature([...p.terms]));
  const candidates = [
    ...candidatePairs(signatures, CANDIDATE_THRESHOLD),
    ...distinctivePairs(prepared),
  ];
  // A caller who asks for a stricter threshold than the default gets exactly it.
  const corroborated =
    threshold <= DEFAULT_THRESHOLD ? Math.min(threshold, CORROBORATED_THRESHOLD) : threshold;
  const confirmed: Array<[number, number]> = [];
  const scored = new Set<number>();
  for (const [i, j] of candidates) {
    const pair = i * prepared.length + j;
    if (scored.has(pair)) continue;
    scored.add(pair);
    // Same outlet twice is a re-post or a live-blog update, not corroboration.
    if (prepared[i].article.sourceKey === prepared[j].article.sourceKey) continue;
    if (Math.abs(prepared[i].publishedMs - prepared[j].publishedMs) > windowMs) continue;
    const { score } = overlap(
      prepared[i].terms,
      prepared[j].terms,
      idf,
      prepared[i].norm,
      prepared[j].norm,
      floor,
    );
    if (score < corroborated) continue;
    if (score < threshold && !sameEventSignal(prepared[i], prepared[j])) continue;
    confirmed.push([i, j]);
  }

  const roots = union(prepared.length, confirmed);
  const groups = new Map<number, Prepared[]>();
  for (let i = 0; i < prepared.length; i++) {
    const root = roots[i];
    const group = groups.get(root);
    if (group) group.push(prepared[i]);
    else groups.set(root, [prepared[i]]);
  }

  const stories: Story[] = [];
  let unclustered = news.length - prepared.length;

  for (const members of groups.values()) {
    const outlets = new Set(members.map((m) => m.article.sourceKey));
    if (outlets.size < minOutlets) {
      unclustered += members.length;
      continue;
    }

    const { origin, confidence, reason } = judge(members);
    const anchor = origin ?? members.slice().sort(byPublication)[0];

    const appearances = members
      .map((m) => toAppearance(m, origin, anchor, idf, floor))
      .sort((a, b) => {
        if (origin) {
          if (a.link === origin.article.link) return -1;
          if (b.link === origin.article.link) return 1;
        }
        return Date.parse(a.publishedAt) - Date.parse(b.publishedAt);
      });

    const times = members.map((m) => m.publishedMs).sort((a, b) => a - b);
    // The receipt: the terms this cluster actually shares. A provenance claim
    // that cannot show its evidence is just an assertion.
    //
    // Ranked by how much of the cluster carries a term, then by how unusual it
    // is. Weight alone surfaced the wrong words: a term appearing in only two
    // of five members scores higher than the entity all five name, so a story
    // about BlackRock offered "session" and "since" as its evidence. Coverage
    // first puts the shared subject at the top, which is what a reader checks.
    const coverage = new Map<string, number>();
    for (const member of members) {
      const shared =
        member === anchor
          ? [...anchor.terms].filter((t) => (idf.get(t) ?? 0) >= floor)
          : overlap(anchor.terms, member.terms, idf, anchor.norm, member.norm, floor).terms;
      for (const term of shared) coverage.set(term, (coverage.get(term) ?? 0) + 1);
    }
    const evidence = [...coverage.entries()]
      // A term only the anchor carries is not shared evidence.
      .filter(([, count]) => count > 1)
      .sort(
        (a, b) =>
          b[1] - a[1] || (idf.get(b[0]) ?? 0) - (idf.get(a[0]) ?? 0) || a[0].localeCompare(b[0]),
      )
      .map(([term]) => term);

    stories.push({
      id: articleStoryId(anchor.article),
      title: anchor.article.title,
      imageUrl: members.find((m) => m.article.imageUrl)?.article.imageUrl,
      category: anchor.article.category,
      outletCount: outlets.size,
      firstPublishedAt: new Date(times[0]).toISOString(),
      lastPublishedAt: new Date(times[times.length - 1]).toISOString(),
      spreadMs: times[times.length - 1] - times[0],
      originator: origin ? toAppearance(origin, origin, anchor, idf, floor) : null,
      confidence,
      confidenceReason: reason,
      appearances,
      evidence: [...new Set(evidence)].slice(0, 6),
    });
  }

  // Widest coverage first: the stories the whole industry picked up are the
  // ones where provenance is most interesting and best evidenced.
  stories.sort(
    (a, b) =>
      b.outletCount - a.outletCount ||
      Date.parse(b.firstPublishedAt) - Date.parse(a.firstPublishedAt) ||
      (a.id < b.id ? -1 : 1),
  );

  // One outlet reusing a headline for two events would produce one id twice.
  const taken = new Set<string>();
  for (const story of stories) {
    if (taken.has(story.id)) story.id = storyId(`${story.title} ${story.appearances[0].link}`);
    taken.add(story.id);
  }

  return { stories, unclustered, analysed: news.length, threshold, generatedAt };
}
