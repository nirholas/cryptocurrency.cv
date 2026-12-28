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
 * Spending limit for AI models that bill the site's own account.
 *
 * The most a call can cost is reserved before it is sent and corrected to the
 * reported cost afterwards. Counting only finished answers let a burst of
 * parallel requests all pass the check, and never counted a call that timed out
 * here but was still billed.
 *
 * The totals live in the site database, so every replica draws on one budget
 * and a restart does not start it again. In production there are no paid calls
 * without a database that all replicas share.
 *
 * @module paid-ai-budget
 */

const DEFAULT_DAILY_USD = 1;
const DEFAULT_MONTHLY_USD = 10;

/** USD per million tokens. Sent as OpenRouter's `max_price`, so no call can cost more. */
export const PAID_MAX_PRICE = Object.freeze({ prompt: 1, completion: 3 });

/** Totals per UTC day and month, in millionths of a dollar. */
const SPEND_KEY = 'ai:paid-spend';
const MICROS = 1_000_000;

/** Backends every server process sees. The others count per process. */
const SHARED_BACKENDS: ReadonlySet<string> = new Set(['sqlite', 'vercel-kv']);

export interface PaidReservation {
  /** Replace the reserved amount with the real cost. Without a valid cost the reservation stands. */
  settle(costUsd: unknown): Promise<void>;
  /** Give the whole reservation back: the provider refused the call and billed nothing. */
  release(): Promise<void>;
}

/** A limit from the environment. One that is not a number means no spending. */
function limitMicros(name: string, fallbackUsd: number): number {
  const raw = process.env[name]?.trim();
  const usd = raw ? Number(raw) : fallbackUsd;
  return Number.isFinite(usd) && usd > 0 ? Math.floor(usd * MICROS) : 0;
}

/**
 * The most a call can cost, in USD. Two bytes per token overestimates every
 * language: English is nearer four, Chinese and Japanese about three.
 */
export function worstCaseCostUsd(prompt: string, maxTokens: number): number {
  const promptTokens = Math.ceil(new TextEncoder().encode(prompt).length / 2);
  return (promptTokens * PAID_MAX_PRICE.prompt + maxTokens * PAID_MAX_PRICE.completion) / 1_000_000;
}

/** Reserve `usd` from today's and this month's budget, or null when either has too little left. */
export async function reservePaidSpend(usd: number): Promise<PaidReservation | null> {
  const daily = limitMicros('OPENROUTER_PAID_DAILY_USD', DEFAULT_DAILY_USD);
  const monthly = limitMicros('OPENROUTER_PAID_MONTHLY_USD', DEFAULT_MONTHLY_USD);
  const reserved = Math.ceil(usd * MICROS);
  if (!(reserved > 0) || reserved > daily || reserved > monthly) return null;

  const day = new Date().toISOString().slice(0, 10);
  const month = day.slice(0, 7);
  try {
    // Loaded here so that only a site with a paid model opens the database for it.
    const { db } = await import('./database');
    if (process.env.NODE_ENV === 'production' && !SHARED_BACKENDS.has(db.getStats().backend)) {
      console.error('Paid AI is off: it needs a database shared by all server processes (DATABASE_FILE)');
      return null;
    }
    const add = async (micros: number) => {
      const dayTotal = await db.hincrby(SPEND_KEY, day, micros);
      const monthTotal = await db.hincrby(SPEND_KEY, month, micros);
      return { dayTotal, monthTotal };
    };

    const { dayTotal, monthTotal } = await add(reserved);
    let open = true;
    const correct = async (micros: number) => {
      if (!open) return;
      open = false;
      try {
        if (micros !== 0) await add(micros);
      } catch (error) {
        // The reservation stays counted: too high is the safe side.
        console.error('Paid AI spend could not be corrected:', (error as Error).message);
      }
    };

    if (dayTotal > daily || monthTotal > monthly) {
      await correct(-reserved);
      console.warn(`Paid AI budget reached for ${dayTotal > daily ? day : month}`);
      return null;
    }
    return {
      settle: (costUsd) =>
        correct(
          typeof costUsd === 'number' && Number.isFinite(costUsd) && costUsd >= 0
            ? Math.ceil(costUsd * MICROS) - reserved
            : 0,
        ),
      release: () => correct(-reserved),
    };
  } catch (error) {
    console.error('Paid AI is off: the spend total cannot be read:', (error as Error).message);
    return null;
  }
}
