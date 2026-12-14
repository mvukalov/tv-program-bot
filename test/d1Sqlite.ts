// The generated Worker types (D1Database) are global declarations, not a module, so they cannot be imported.
// oxlint-disable-next-line typescript/triple-slash-reference
/// <reference path="../src/worker/worker-configuration.d.ts" />
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

/**
 * Test-only D1 stand-in over Node's built-in SQLite, with the real migrations applied. Covers what the Worker uses:
 * prepare, bind, run (meta.changes as D1 reports it), all, first, batch (one transaction). Not a full D1.
 * Counts queries like the Workers Free limit does: a batch is one.
 */

const MIGRATIONS_DIR = join(import.meta.dirname, '..', 'migrations');

class Statement {
  constructor(
    private readonly sqlite: DatabaseSync,
    readonly sql: string,
    private readonly counter: { queries: number },
    private readonly params: SQLInputValue[] = [],
  ) {}

  bind(...values: unknown[]): Statement {
    return new Statement(this.sqlite, this.sql, this.counter, values.map(toSqlValue));
  }

  runSync(): { success: true; results: []; meta: { changes: number; last_row_id: number } } {
    const r = this.sqlite.prepare(this.sql).run(...this.params);
    return { success: true, results: [], meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }

  allSync(): { success: true; results: Record<string, unknown>[]; meta: { changes: number } } {
    const rows = this.sqlite.prepare(this.sql).all(...this.params);
    return { success: true, results: rows.map((r) => ({ ...r })), meta: { changes: 0 } };
  }

  async run() {
    this.counter.queries++;
    return this.runSync();
  }

  async all() {
    this.counter.queries++;
    return this.allSync();
  }

  async first(column?: string): Promise<unknown> {
    this.counter.queries++;
    const row = this.allSync().results[0];
    if (row === undefined) return null;
    return column === undefined ? row : row[column];
  }
}

function toSqlValue(v: unknown): SQLInputValue {
  if (v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'bigint') return v;
  throw new Error(`d1Sqlite: unsupported bind value (${typeof v})`);
}

const isReader = (sql: string): boolean => /^\s*(SELECT|WITH)\b/i.test(sql);

export interface TestD1 {
  db: D1Database;
  /** Direct access for arranging and asserting state. */
  sqlite: DatabaseSync;
  /** Queries sent so far; a batch counts as one. */
  counter: { queries: number };
}

/** A fresh in-memory database with every migration in migrations/ applied in name order. */
export function createTestD1(): TestD1 {
  const sqlite = new DatabaseSync(':memory:');
  for (const file of readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
  }
  const counter = { queries: 0 };
  const db = {
    prepare: (sql: string) => new Statement(sqlite, sql, counter),
    batch: async (statements: Statement[]) => {
      counter.queries++;
      sqlite.exec('BEGIN');
      try {
        const results = statements.map((s) => (isReader(s.sql) ? s.allSync() : s.runSync()));
        sqlite.exec('COMMIT');
        return results;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
  };
  return { db: db as unknown as D1Database, sqlite, counter };
}
