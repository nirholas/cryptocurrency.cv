import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** A fresh server process: its own copy of the budget and database modules. */
async function newProcess() {
  vi.resetModules();
  return import('./paid-ai-budget');
}

describe('paid AI budget', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'paid-ai-'));
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('DATABASE_FILE', join(dir, 'site.db'));
    vi.stubEnv('KV_REST_API_URL', '');
    vi.stubEnv('VERCEL_KV_URL', '');
    vi.stubEnv('OPENROUTER_PAID_DAILY_USD', '1');
    vi.stubEnv('OPENROUTER_PAID_MONTHLY_USD', '10');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  it('shares one budget between processes and keeps it across a restart', async () => {
    const a = await newProcess();
    const b = await newProcess();
    expect(await a.reservePaidSpend(0.6)).not.toBeNull();
    expect(await b.reservePaidSpend(0.6)).toBeNull();
    const restarted = await newProcess();
    expect(await restarted.reservePaidSpend(0.6)).toBeNull();
    expect(await restarted.reservePaidSpend(0.4)).not.toBeNull();
  });

  it('never lets a parallel burst over the limit', async () => {
    const { reservePaidSpend } = await newProcess();
    const answers = await Promise.all(Array.from({ length: 200 }, () => reservePaidSpend(0.1)));
    expect(answers.filter(Boolean).length).toBeLessThanOrEqual(10);
    expect(answers.filter(Boolean).length).toBeGreaterThan(0);
  });

  it('corrects a reservation once, to the real cost', async () => {
    const { reservePaidSpend } = await newProcess();
    const first = await reservePaidSpend(0.9);
    await first!.settle(0.1);
    await first!.release();
    expect(await reservePaidSpend(0.91)).toBeNull();
    expect(await reservePaidSpend(0.9)).not.toBeNull();
  });

  it.each([undefined, null, 'free', Number.NaN, -5])('keeps the reservation when the cost is %s', async (cost) => {
    const { reservePaidSpend } = await newProcess();
    await (await reservePaidSpend(0.9))!.settle(cost);
    expect(await reservePaidSpend(0.2)).toBeNull();
  });

  it('starts again the next day, but not past the monthly limit', async () => {
    vi.stubEnv('OPENROUTER_PAID_MONTHLY_USD', '1.5');
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-28T10:00:00Z') });
    const { reservePaidSpend } = await newProcess();
    expect(await reservePaidSpend(1)).not.toBeNull();
    vi.setSystemTime(new Date('2026-12-29T00:00:01Z'));
    expect(await reservePaidSpend(0.6)).toBeNull();
    expect(await reservePaidSpend(0.5)).not.toBeNull();
    vi.setSystemTime(new Date('2027-01-01T00:00:01Z'));
    expect(await reservePaidSpend(1)).not.toBeNull();
  });

  it.each(['0', '-1', 'two dollars', 'Infinity'])('spends nothing when the daily limit is %s', async (limit) => {
    vi.stubEnv('OPENROUTER_PAID_DAILY_USD', limit);
    expect(await (await newProcess()).reservePaidSpend(0.001)).toBeNull();
  });

  it('spends nothing in production without a shared database', async () => {
    vi.stubEnv('DATABASE_FILE', '');
    expect(await (await newProcess()).reservePaidSpend(0.001)).toBeNull();
  });

  it('spends nothing when the database fails', async () => {
    const { reservePaidSpend } = await newProcess();
    const { db } = await import('./database');
    vi.spyOn(db, 'hincrby').mockRejectedValue(new Error('disk full'));
    expect(await reservePaidSpend(0.001)).toBeNull();
  });

  it('overestimates the cost of a call', async () => {
    const { worstCaseCostUsd } = await newProcess();
    expect(worstCaseCostUsd('a'.repeat(4000), 1000)).toBeCloseTo(0.005);
    expect(worstCaseCostUsd('比特币'.repeat(1000), 0)).toBeCloseTo(0.0045);
  });
});
