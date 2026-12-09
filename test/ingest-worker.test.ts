// The generated Worker types (D1Database) are global declarations, not a module, so they cannot be imported.
// oxlint-disable-next-line typescript/triple-slash-reference
/// <reference path="../src/worker/worker-configuration.d.ts" />
import { describe, expect, it } from 'vitest';
import { toIngestProgramme, type IngestRules } from '../src/core/ingest';
import { ingest } from '../src/worker/ingest';
import { prog } from './helpers';

const rules: IngestRules = {
  channels: ['HRT 1', 'HRT 2', 'HRT 3'],
  weekdays: [1, 2, 3, 4, 5],
  window: { startHour: 16, endHour: 24 },
  overrides: { alwaysDoc: [], alwaysShow: [] },
};

/**
 * Minimal D1 stand-in: SELECT returns `storedRows`, every batched DELETE reports one change.
 * The delete decision itself is tested in prune.test.ts; this only checks the response wiring.
 */
function fakeDb(storedRows: Record<string, unknown>[]): D1Database {
  const statement = (sql: string) => ({
    sql,
    bind: () => statement(sql),
    all: async () => ({ results: storedRows }),
    run: async () => ({ meta: { changes: 0 } }),
  });
  return {
    prepare: (sql: string) => statement(sql),
    batch: async (stmts: { sql: string }[]) =>
      stmts.map((s) => ({ meta: { changes: s.sql.trimStart().startsWith('DELETE') ? 1 : 0 } })),
  } as unknown as D1Database;
}

const row = (p: ReturnType<typeof prog>, starred = 0): Record<string, unknown> => ({
  id: p.id,
  channel: p.channel,
  start_utc: new Date(p.start).toISOString(),
  title: p.title,
  starred,
});

describe('worker ingest response', () => {
  const now = Date.parse('2026-12-08T06:00:00Z');

  it('reports pruned rows and no skipped pairs', async () => {
    const fresh = prog({ start: '2026-12-08T19:04:00Z' });
    const stale = prog({ start: '2026-12-08T19:00:00Z' });
    const result = await ingest(
      fakeDb([row(fresh), row(stale)]),
      { programmes: [toIngestProgramme(fresh)] },
      rules,
      now,
    );
    expect(result).toMatchObject({ ok: true, stored: 1, pruned: 1, pruneSkipped: [] });
  });

  it('reports a pair skipped by the share guard', async () => {
    const storedProgs = Array.from({ length: 6 }, (_, i) => prog({ start: `2026-12-08T${17 + i}:00:00Z` }));
    const result = await ingest(
      fakeDb(storedProgs.map((p) => row(p))),
      { programmes: [toIngestProgramme(storedProgs[0]!), toIngestProgramme(storedProgs[1]!)] },
      rules,
      now,
    );
    expect(result).toMatchObject({ ok: true, pruned: 0, pruneSkipped: ['HRT 2 2026-12-08'] });
  });
});
