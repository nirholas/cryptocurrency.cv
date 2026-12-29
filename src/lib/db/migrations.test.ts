/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { getTableName, is } from 'drizzle-orm';
import { PgTable } from 'drizzle-orm/pg-core';
import * as schema from './schema';

const dir = path.join(process.cwd(), 'src/lib/db/migrations');
const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();

describe('database migrations', () => {
  it('lists every migration file in the journal, or drizzle-kit skips it', () => {
    const journal = JSON.parse(readFileSync(path.join(dir, 'meta/_journal.json'), 'utf8'));
    expect(journal.entries.map((e: { tag: string }) => `${e.tag}.sql`)).toEqual(files);
  });

  it('creates every table in the schema', () => {
    const sql = files.map((f) => readFileSync(path.join(dir, f), 'utf8')).join('\n');
    const created = new Set(
      [...sql.matchAll(/CREATE TABLE IF NOT EXISTS "?(\w+)"?/g)].map((m) => m[1]),
    );
    const tables = Object.values(schema).filter((v) => is(v, PgTable)).map((t) => getTableName(t as PgTable));
    expect(tables.filter((t) => !created.has(t))).toEqual([]);
  });
});
