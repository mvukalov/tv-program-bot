import * as z from 'zod/mini';
import { ProgrammeRowSchema, rowToProgramme, type ProgrammeRow } from '../core/ingest';
import type { Programme } from '../core/types';
import type { StoredRow } from '../core/prune';

/** Statements per D1 batch. Each batch is one transaction and counts as one query against the per-invocation limit. */
export const BATCH_SIZE = 100;

export const META_LAST_INGEST_AT = 'last_ingest_at';

const UPSERT_SQL = `INSERT INTO programmes
  (id, channel, start_utc, end_utc, title, description, genres, duration_min, kind, updated_at)
  VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
  ON CONFLICT (id) DO UPDATE SET
    channel = excluded.channel,
    start_utc = excluded.start_utc,
    end_utc = excluded.end_utc,
    title = excluded.title,
    description = excluded.description,
    genres = excluded.genres,
    duration_min = excluded.duration_min,
    kind = excluded.kind,
    updated_at = excluded.updated_at`;

/** Starred rows are protected in SQL too, not only in the plan: a star added between read and delete survives. */
const DELETE_UNSTARRED_SQL = `DELETE FROM programmes
  WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM starred WHERE programme_id = ?1)`;

const STORED_IN_RANGE_SQL = `SELECT p.id, p.channel, p.start_utc,
    CASE WHEN s.programme_id IS NULL THEN 0 ELSE 1 END AS starred
  FROM programmes p LEFT JOIN starred s ON s.programme_id = p.id
  WHERE p.start_utc >= ?1 AND p.start_utc < ?2`;

const SET_META_SQL = `INSERT INTO meta (key, value) VALUES (?1, ?2)
  ON CONFLICT (key) DO UPDATE SET value = excluded.value`;

const StoredRowSchema = z.object({
  id: z.string(),
  channel: z.string(),
  start_utc: z.string(),
  starred: z.number(),
});

async function batched(db: D1Database, statements: D1PreparedStatement[]): Promise<void> {
  for (let i = 0; i < statements.length; i += BATCH_SIZE) {
    await db.batch(statements.slice(i, i + BATCH_SIZE));
  }
}

export async function upsertProgrammes(db: D1Database, rows: readonly ProgrammeRow[]): Promise<void> {
  const stmt = db.prepare(UPSERT_SQL);
  await batched(
    db,
    rows.map((r) =>
      stmt.bind(r.id, r.channel, r.start_utc, r.end_utc, r.title, r.description, r.genres, r.duration_min, r.kind, r.updated_at),
    ),
  );
}

/** Programmes starting in [from, to) (UTC ms), with their starred flag. Uses idx_programmes_start_utc. */
export async function storedInRange(db: D1Database, from: number, to: number): Promise<StoredRow[]> {
  const { results } = await db
    .prepare(STORED_IN_RANGE_SQL)
    .bind(new Date(from).toISOString(), new Date(to).toISOString())
    .all();
  return results.map((raw) => {
    const row = StoredRowSchema.parse(raw);
    return { id: row.id, channel: row.channel, start: Date.parse(row.start_utc), starred: row.starred === 1 };
  });
}

/** Deletes the given programmes unless starred. Returns how many rows were actually deleted. */
export async function deleteUnstarred(db: D1Database, ids: readonly string[]): Promise<number> {
  const stmt = db.prepare(DELETE_UNSTARRED_SQL);
  let deleted = 0;
  for (let i = 0; i < ids.length; i += BATCH_SIZE) {
    const results = await db.batch(ids.slice(i, i + BATCH_SIZE).map((id) => stmt.bind(id)));
    for (const r of results) deleted += r.meta.changes;
  }
  return deleted;
}

export async function setMeta(db: D1Database, key: string, value: string): Promise<void> {
  await db.prepare(SET_META_SQL).bind(key, value).run();
}

/** D1 allows at most 100 bound parameters per statement; a digest message has far fewer ids. */
const MAX_IDS_PER_QUERY = 90;

const PROGRAMME_COLUMNS = 'id, channel, start_utc, end_utc, title, description, genres, duration_min, kind, updated_at';

/** "?1, ?2, ..." for n bound values (placeholders only; the values are bound, never concatenated). */
const placeholders = (n: number, offset = 0): string =>
  Array.from({ length: n }, (_, i) => `?${i + 1 + offset}`).join(', ');

const toProgrammes = (results: readonly unknown[]): Programme[] =>
  results.map((raw) => rowToProgramme(ProgrammeRowSchema.parse(raw)));

/** Programmes of the given kinds starting in [from, to) (UTC ms), in start order. */
export async function programmesInRange(
  db: D1Database,
  from: number,
  to: number,
  kinds: readonly string[],
): Promise<Programme[]> {
  const { results } = await db
    .prepare(
      `SELECT ${PROGRAMME_COLUMNS} FROM programmes
       WHERE start_utc >= ?1 AND start_utc < ?2 AND kind IN (${placeholders(kinds.length, 2)})
       ORDER BY start_utc`,
    )
    .bind(new Date(from).toISOString(), new Date(to).toISOString(), ...kinds)
    .all();
  return toProgrammes(results);
}

/** Programmes by id (at most MAX_IDS_PER_QUERY ids); missing ids are simply absent. */
export async function programmesByIds(db: D1Database, ids: readonly string[]): Promise<Programme[]> {
  if (ids.length === 0) return [];
  const capped = ids.slice(0, MAX_IDS_PER_QUERY);
  const { results } = await db
    .prepare(`SELECT ${PROGRAMME_COLUMNS} FROM programmes WHERE id IN (${placeholders(capped.length)})`)
    .bind(...capped)
    .all();
  return toProgrammes(results);
}

/** Which of the given programme ids are starred. */
export async function starredAmong(db: D1Database, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const capped = ids.slice(0, MAX_IDS_PER_QUERY);
  const { results } = await db
    .prepare(`SELECT programme_id FROM starred WHERE programme_id IN (${placeholders(capped.length)})`)
    .bind(...capped)
    .all<{ programme_id: unknown }>();
  return new Set(results.flatMap((r) => (typeof r.programme_id === 'string' ? [r.programme_id] : [])));
}

/** Starred programmes that have not ended at `now`, in start order (for /tjedan). */
export async function starredNotEnded(db: D1Database, now: number): Promise<Programme[]> {
  const { results } = await db
    .prepare(
      `SELECT ${PROGRAMME_COLUMNS.split(', ').map((c) => `p.${c}`).join(', ')}
       FROM starred s JOIN programmes p ON p.id = s.programme_id
       WHERE p.end_utc > ?1 ORDER BY p.start_utc`,
    )
    .bind(new Date(now).toISOString())
    .all();
  return toProgrammes(results);
}

/** Idempotent: a second add keeps the first created_at. */
export async function addStar(db: D1Database, programmeId: string, now: number): Promise<void> {
  await db
    .prepare('INSERT INTO starred (programme_id, created_at) VALUES (?1, ?2) ON CONFLICT (programme_id) DO NOTHING')
    .bind(programmeId, new Date(now).toISOString())
    .run();
}

export async function removeStar(db: D1Database, programmeId: string): Promise<void> {
  await db.prepare('DELETE FROM starred WHERE programme_id = ?1').bind(programmeId).run();
}

export async function getMeta(db: D1Database, key: string): Promise<string | null> {
  const row = await db.prepare('SELECT value FROM meta WHERE key = ?1').bind(key).first<{ value: unknown }>();
  return row && typeof row.value === 'string' ? row.value : null;
}

/** meta keys starting with `prefix` (the prefix holds no LIKE wildcards: "digest:<date>:"). */
export async function metaKeysWithPrefix(db: D1Database, prefix: string): Promise<Set<string>> {
  const { results } = await db
    .prepare("SELECT key FROM meta WHERE key LIKE ?1 || '%'")
    .bind(prefix)
    .all<{ key: unknown }>();
  return new Set(results.flatMap((r) => (typeof r.key === 'string' ? [r.key] : [])));
}
