/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SqliteBackend } from '@/lib/database';

let dir: string;
let file: string;
const open: SqliteBackend[] = [];
const connect = () => {
  const backend = new SqliteBackend(file);
  open.push(backend);
  return backend;
};

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'ccv-db-'));
  file = path.join(dir, 'data', 'site.db');
});
afterEach(() => {
  vi.useRealTimers();
  for (const backend of open.splice(0)) backend.close();
  rmSync(dir, { recursive: true });
});

describe('SqliteBackend', () => {
  it('keeps data after a restart and shares it between processes', async () => {
    const first = connect();
    const second = connect();
    await first.set('a', '1');
    expect(await second.get('a')).toBe('1');
    await second.zadd('index', 2, 'new');
    await first.zadd('index', 1, 'old');
    expect(await second.zrevrange('index', 0, -1)).toEqual(['new', 'old']);
    expect(await connect().zrange('index', 0, -1)).toEqual(['old', 'new']);
    expect(await second.delete('a')).toBe(true);
    expect(await first.get('a')).toBeNull();
  });

  it('is readable by its owner only', () => {
    connect();
    for (const suffix of ['', '-wal', '-shm']) {
      expect(statSync(file + suffix).mode & 0o777, suffix).toBe(0o600);
    }
  });

  it('forgets a value when its time is up, and keeps the expiry on updates', async () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const backend = connect();
    await backend.set('session', 'x', 10);
    await backend.incr('hits');
    expect(await backend.expire('hits', 10)).toBe(true);
    expect(await backend.incr('hits')).toBe(2);
    vi.setSystemTime(1_010_001);
    expect(await backend.get('session')).toBeNull();
    expect(await backend.keys('*')).toEqual([]);
    expect(await backend.incr('hits')).toBe(1);
  });

  it('matches keys literally except for *', async () => {
    const backend = connect();
    for (const key of ['alerts:1', 'alerts:[a]', 'alertsX1']) await backend.set(key, '1');
    expect((await backend.keys('alerts:*')).sort()).toEqual(['alerts:1', 'alerts:[a]']);
    expect(await backend.keys('alerts:[a]')).toEqual(['alerts:[a]']);
    expect(await backend.keys('alerts?1')).toEqual([]);
  });

  it('supports the list and hash operations', async () => {
    const backend = connect();
    expect(await backend.lpush('list', 'a', 'b')).toBe(2);
    await backend.lpush('list', 'c');
    await backend.ltrim('list', 0, 1);
    expect(await backend.lrange('list', 0, -1)).toEqual(['c', 'b']);
    expect(await backend.hset('hash', 'f', '1')).toBe(1);
    expect(await backend.hincrby('hash', 'f', 4)).toBe(5);
    expect(await backend.hgetall('hash')).toEqual({ f: '5' });
  });

  it('waits for another process that is writing instead of losing the change', async () => {
    const backend = connect();
    await backend.set('n', '0');
    // Another process adds 200, one transaction each, while this one adds 200
    const script = `
      const { DatabaseSync } = require('node:sqlite');
      const db = new DatabaseSync(${JSON.stringify(file)});
      db.exec('PRAGMA busy_timeout = 5000');
      for (let i = 0; i < 200; i++) {
        db.exec('BEGIN IMMEDIATE');
        const { value } = db.prepare("SELECT value FROM entries WHERE key = 'n'").get();
        db.prepare("UPDATE entries SET value = ? WHERE key = 'n'").run(String(Number(value) + 1));
        db.exec('COMMIT');
      }`;
    const other = promisify(execFile)(process.execPath, ['-e', script]);
    for (let i = 0; i < 200; i++) {
      await backend.incr('n');
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    await other;
    expect(await backend.get('n')).toBe('400');
  });
});
