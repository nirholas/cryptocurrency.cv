/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * The Durable Object that holds the Binance liquidation socket on Cloudflare Workers.
 *
 * On Node.js hosts the collector lives in the server process. A Worker isolate cannot
 * keep a socket open between requests, so on Workers one instance of this object runs
 * the same collector (`src/lib/liquidations/binance-stream-core.ts`) with the runtime's
 * WebSocket client, and `src/lib/liquidations/binance-feed.workers.ts` reads it over RPC.
 *
 * - An alarm fires every 30 seconds: it writes new events to the object's SQLite
 *   storage, drops expired ones, and reconnects the socket if it is down. The alarm also
 *   keeps the object resident between reads, so the socket keeps collecting.
 * - On a cold start (deploy, eviction, host move) the buffer is reloaded from storage,
 *   so readers never fall back to an empty feed after a restart.
 *
 * @module cloudflare/liquidation-stream
 */

import { DurableObject } from 'cloudflare:workers';

import {
  BinanceLiquidationStream,
  type BinanceLiquidationStreamStatus,
} from '../src/lib/liquidations/binance-stream-core';
import type { LiquidationEvent } from '../src/lib/liquidations/events';

/** How often the alarm persists, prunes and checks the socket. */
export const ALARM_INTERVAL_MS = 30_000;
/** The collector keeps this many events at most, newest first; storage keeps the same. */
export const MAX_EVENTS = 2000;
/** Events older than this are dropped from memory and storage. */
export const RETENTION_MS = 24 * 60 * 60_000;

export interface LiquidationStreamEnv {
  /** Optional stream URL override, the same variable the Node collector reads. */
  BINANCE_FUTURES_WS_URL?: string;
}

export interface LiquidationFeedSnapshot {
  events: LiquidationEvent[];
  status: BinanceLiquidationStreamStatus;
}

export class LiquidationStreamCollector extends DurableObject<LiquidationStreamEnv> {
  private readonly stream: BinanceLiquidationStream;
  /** Events received since the last alarm, not yet written to storage. */
  private pending: LiquidationEvent[] = [];

  constructor(ctx: DurableObjectState, env: LiquidationStreamEnv) {
    super(ctx, env);
    this.stream = new BinanceLiquidationStream({
      openSocket: (url) => new WebSocket(url),
      url: env.BINANCE_FUTURES_WS_URL,
      maxEvents: MAX_EVENTS,
      retentionMs: RETENTION_MS,
      onEvent: (event) => this.pending.push(event),
    });

    const sql = ctx.storage.sql;
    sql.exec('CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, ts INTEGER NOT NULL, body TEXT NOT NULL)');
    sql.exec('CREATE INDEX IF NOT EXISTS events_ts ON events (ts)');
    const stored = sql
      .exec<{ body: string }>('SELECT body FROM events WHERE ts >= ? ORDER BY ts DESC LIMIT ?', Date.now() - RETENTION_MS, MAX_EVENTS)
      .toArray()
      .map((row) => JSON.parse(row.body) as LiquidationEvent);
    this.stream.restore(stored);
  }

  /** Buffered events (newest first) and the socket status, starting the collector on first use. */
  async read(): Promise<LiquidationFeedSnapshot> {
    await this.ensureRunning();
    return { events: this.stream.getEvents(), status: this.stream.getStatus() };
  }

  /** Resolve true once the socket is open, or false after `timeoutMs`. */
  async waitForConnection(timeoutMs: number): Promise<boolean> {
    await this.ensureRunning();
    const deadline = Date.now() + timeoutMs;
    while (!this.stream.getStatus().connected && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return this.stream.getStatus().connected;
  }

  async alarm(): Promise<void> {
    this.persist();
    this.stream.start();
    await this.ctx.storage.setAlarm(Date.now() + ALARM_INTERVAL_MS);
  }

  private async ensureRunning(): Promise<void> {
    this.stream.start();
    if ((await this.ctx.storage.getAlarm()) === null) {
      await this.ctx.storage.setAlarm(Date.now() + ALARM_INTERVAL_MS);
    }
  }

  /** Write pending events, then drop rows past retention or beyond the newest `MAX_EVENTS`. */
  private persist(): void {
    const sql = this.ctx.storage.sql;
    const batch = this.pending;
    this.pending = [];
    for (const event of batch) {
      sql.exec('INSERT OR IGNORE INTO events (id, ts, body) VALUES (?, ?, ?)', event.id, event.timestamp, JSON.stringify(event));
    }
    sql.exec('DELETE FROM events WHERE ts < ?', Date.now() - RETENTION_MS);
    sql.exec(
      'DELETE FROM events WHERE id NOT IN (SELECT id FROM events ORDER BY ts DESC LIMIT ?)',
      MAX_EVENTS,
    );
  }
}
