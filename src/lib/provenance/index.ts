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
 * Story provenance: who broke it, and who followed.
 *
 * An aggregator with 300+ sources sees the same event arrive 40 times. Every
 * other reader of that firehose gets 40 headlines. This turns them into one
 * story with a timeline: the outlet that published first, then everyone who
 * followed and how far behind they were.
 *
 * ```ts
 * import { analyseProvenance } from '@/lib/provenance';
 *
 * const report = await analyseProvenance();
 * report.stories[0].originator?.source;   // "The Block"
 * report.stories[0].appearances.length;   // 23
 * report.stories[0].confidence;           // "high"
 * ```
 *
 * The engine is pure and deterministic (see ./cluster); this module is the thin
 * layer that feeds it the live corpus and caches the result, because clustering
 * a few hundred articles is cheap but not free and the answer changes on the
 * timescale that news arrives, not per request.
 *
 * @module lib/provenance
 */

import { getLatestNews } from '@/lib/crypto-news';
import { withCache, newsCache } from '@/lib/cache';
import { redisGet, redisSet } from '@/lib/redis';

import {
  articleStoryId,
  clusterStories,
  DEFAULT_THRESHOLD,
  DEFAULT_WINDOW_MS,
} from './cluster';
import { buildLeaderboard } from './leaderboard';
import type { ProvenanceInput, ProvenanceReport, SourceScore, Story } from './types';

export {
  articleStoryId,
  clusterStories,
  DEFAULT_THRESHOLD,
  DEFAULT_WINDOW_MS,
  formatLag,
  isSyntheticPost,
  storyId,
} from './cluster';
export { buildLeaderboard, MIN_STORIES_FOR_RATE } from './leaderboard';
export { tokenise } from './text';
export { buildIdf, idfNorm, informativeFloor, overlap, MIN_SHARED_TERMS } from './similarity';
export { estimateSimilarity, signature } from './minhash';
export type {
  ProvenanceConfidence,
  ProvenanceInput,
  ProvenanceReport,
  SourceScore,
  Story,
  StoryAppearance,
} from './types';

/** Clustering is stable for a few minutes; news does not arrive faster than this matters. */
const CACHE_TTL_SECONDS = 300;

/**
 * How many articles to analyse. Every endpoint uses this one window, so they
 * share a clustering pass and agree on story ids. 50 live articles contain no
 * two outlets on one event; 500 (three to six days of news) contain about 24
 * multi-outlet stories, measured 2026-12-28.
 */
export const CORPUS_SIZE = 500;

/**
 * The window searched for an id that the normal one does not hold: the whole
 * feed, because a category view reaches further back than the front page.
 */
const LOOKUP_CORPUS_SIZE = 5000;

/** Limits how often requests for unknown ids can cluster the whole feed. */
const LOOKUP_CACHE_TTL_SECONDS = 60;

/** How long a story stays resolvable after it was last returned by a listing. */
const STORY_INDEX_TTL_SECONDS = 30 * 60;

/** Bounds the size of the shared index entry. The oldest stories go first. */
const MAX_INDEXED_STORIES = 2000;

/**
 * One entry for the whole index. `redisSet` mirrors each key into `newsCache`,
 * which holds 500 entries, so a key per story would evict every cached feed.
 */
const STORY_INDEX_KEY = 'provenance:story-index:v1';

export interface AnalyseOptions {
  /** Articles to pull into the corpus (clamped to CORPUS_SIZE, the default). */
  limit?: number;
  /** Restrict the corpus to one category slug. */
  category?: string;
  /** Similarity required to call two articles one story. */
  threshold?: number;
  /** How far apart two articles may publish and still group. */
  windowMs?: number;
  /** Fewest outlets a returned story may have. 1 includes exclusives. Default 2. */
  minOutlets?: number;
  /** Injected clock, for determinism in tests. */
  now?: Date;
}

/**
 * The newest `size` articles as clustering input.
 *
 * `getLatestNews` clamps its `limit` argument to 50 but not `perPage`, so the
 * window size has to be passed as the page size.
 */
async function fetchCorpus(size: number, category?: string): Promise<ProvenanceInput[]> {
  const news = await getLatestNews(size, undefined, { category, perPage: size });
  return news.articles.map((a) => ({
    title: a.title,
    link: a.link,
    description: a.description,
    pubDate: a.pubDate,
    dateEstimated: a.dateEstimated,
    source: a.source,
    sourceKey: a.sourceKey,
    category: a.category,
    imageUrl: a.imageUrl,
  }));
}

/**
 * Pull a corpus from the live aggregate feed and cluster it.
 *
 * Cached for {@link CACHE_TTL_SECONDS} on the options that change the
 * clustering. `minOutlets` only filters the result, so every value of it shares
 * one pass, and every story in that pass, exclusives included, is indexed for
 * {@link getStory}.
 */
export async function analyseProvenance(opts: AnalyseOptions = {}): Promise<ProvenanceReport> {
  const limit = Math.min(Math.max(20, opts.limit ?? CORPUS_SIZE), CORPUS_SIZE);
  const threshold = opts.threshold ?? DEFAULT_THRESHOLD;
  const windowMs = opts.windowMs ?? DEFAULT_WINDOW_MS;
  const minOutlets = opts.minOutlets ?? 2;
  const key = `provenance:${limit}:${opts.category ?? 'all'}:${threshold}:${windowMs}`;
  const isDefaultView =
    limit === CORPUS_SIZE &&
    !opts.category &&
    threshold === DEFAULT_THRESHOLD &&
    windowMs === DEFAULT_WINDOW_MS;

  const report = await withCache(
    newsCache,
    key,
    CACHE_TTL_SECONDS,
    async () => {
      const corpus = await fetchCorpus(limit, opts.category);
      const full = clusterStories(corpus, { threshold, windowMs, minOutlets: 1, now: opts.now });
      await indexStories(full.stories, isDefaultView);
      return full;
    },
    // An upstream blip should leave the last clustering standing rather than
    // emptying a page that was full a minute ago, and an empty corpus must
    // never be cached over a good one.
    { serveStaleOnError: true, shouldCache: (r) => r.analysed > 0 },
  );

  if (minOutlets <= 1) return report;
  const stories = report.stories.filter((s) => s.outletCount >= minOutlets);
  const kept = stories.reduce((n, s) => n + s.appearances.length, 0);
  const all = report.stories.reduce((n, s) => n + s.appearances.length, 0);
  return { ...report, stories, unclustered: report.unclustered + all - kept };
}

/** Recently returned stories, and the id of every article in them. */
interface StoryIndex {
  stories: Record<string, { story: Story; indexedAt: number }>;
  /** Id of any member article to the id of its story. */
  members: Record<string, string>;
}

function findInIndex(index: StoryIndex | null, id: string): Story | null {
  if (!index) return null;
  const storyKey = Object.hasOwn(index.members, id) ? index.members[id] : id;
  return Object.hasOwn(index.stories, storyKey) ? index.stories[storyKey].story : null;
}

function findInReport(report: ProvenanceReport, id: string): Story | null {
  return (
    report.stories.find((s) => s.id === id) ??
    report.stories.find((s) => s.appearances.some((a) => articleStoryId(a) === id)) ??
    null
  );
}

/** Index writes run one at a time, so two views cannot drop each other's stories. */
let indexQueue: Promise<void> = Promise.resolve();

/**
 * Remember stories so that {@link getStory} resolves them on any instance.
 *
 * @param authoritative whether these stories replace what is known about an
 *   article. Only the default view does: a category view or a loose threshold
 *   groups the same articles differently, and should only add missing ids.
 */
function indexStories(stories: readonly Story[], authoritative: boolean): Promise<void> {
  indexQueue = indexQueue
    .then(async () => {
      const now = Date.now();
      const previous = await redisGet<StoryIndex>(STORY_INDEX_KEY);
      const older = Object.entries(previous?.stories ?? {}).filter(
        ([, entry]) => now - entry.indexedAt < STORY_INDEX_TTL_SECONDS * 1000,
      );
      const newer = stories.map((story): [string, { story: Story; indexedAt: number }] => [
        story.id,
        { story, indexedAt: now },
      ]);

      // The first claim on an id wins, so the order here is the precedence.
      const ranked = authoritative ? [...newer, ...older] : [...older, ...newer];
      const kept = new Map<string, { story: Story; indexedAt: number }>();
      const members = new Map<string, string>();
      for (const [id, entry] of ranked) {
        if (kept.size >= MAX_INDEXED_STORIES) break;
        const ids = [id, ...entry.story.appearances.map(articleStoryId)];
        const unclaimed = ids.filter((memberId) => !members.has(memberId));
        if (unclaimed.length === 0) continue;
        if (!kept.has(id)) kept.set(id, entry);
        for (const memberId of unclaimed) members.set(memberId, id);
      }

      await redisSet<StoryIndex>(
        STORY_INDEX_KEY,
        { stories: Object.fromEntries(kept), members: Object.fromEntries(members) },
        STORY_INDEX_TTL_SECONDS,
      );
    })
    .catch((error) => {
      // A listing is still correct without the index; lookups re-derive.
      console.error('[provenance] story index write failed:', error);
    });
  return indexQueue;
}

/**
 * One story by id, or null when it has left the feed.
 *
 * Ids are a hash of the earliest article's headline, so any instance that sees
 * the same articles derives the same id. The lookup tries this instance's
 * index, then the one shared through Redis, then clusters the current feed.
 *
 * The id of any article in the story resolves. That keeps an id working when an
 * earlier article turns up and takes over as the one the story is named after,
 * in which case the returned `story.id` is the new one.
 */
export async function getStory(id: string): Promise<Story | null> {
  const known =
    findInIndex(newsCache.get<StoryIndex>(STORY_INDEX_KEY), id) ??
    findInIndex(await redisGet<StoryIndex>(STORY_INDEX_KEY), id);
  if (known) return known;

  const current = findInReport(await analyseProvenance({ minOutlets: 1 }), id);
  if (current) return current;

  const everything = await withCache(
    newsCache,
    'provenance:lookup',
    LOOKUP_CACHE_TTL_SECONDS,
    async () => clusterStories(await fetchCorpus(LOOKUP_CORPUS_SIZE), { minOutlets: 1 }),
    { serveStaleOnError: true, shouldCache: (r) => r.analysed > 0 },
  );
  return findInReport(everything, id);
}

/**
 * The outlet scoreboard over the current corpus.
 *
 * Exclusives are part of it, so an outlet's solo coverage shows in its row
 * instead of being dropped.
 */
export async function getSourceLeaderboard(opts: AnalyseOptions = {}): Promise<{
  scores: SourceScore[];
  report: ProvenanceReport;
}> {
  const report = await analyseProvenance({ ...opts, minOutlets: 1 });
  const corpus: ProvenanceInput[] = report.stories.flatMap((s) =>
    s.appearances.map((a) => ({
      title: a.title,
      link: a.link,
      pubDate: a.publishedAt,
      source: a.source,
      sourceKey: a.sourceKey,
    })),
  );
  return { scores: buildLeaderboard(report.stories, corpus), report };
}
