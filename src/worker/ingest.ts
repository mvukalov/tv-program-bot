import type { Kind } from '../core/classify';
import {
  fromIngestProgramme,
  IngestPayloadSchema,
  selectForIngest,
  toProgrammeRow,
  type IngestRules,
  type ProgrammeRow,
} from '../core/ingest';

export type IngestResult =
  | { ok: true; received: number; stored: number; byKind: Record<Kind, number> }
  | { ok: false; status: 400; error: string; issues: string[] };

/** Statements per D1 batch. Each batch is one transaction and counts as one query against the per-invocation limit. */
const BATCH_SIZE = 100;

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

const upsert = (db: D1Database, r: ProgrammeRow): D1PreparedStatement =>
  db
    .prepare(UPSERT_SQL)
    .bind(r.id, r.channel, r.start_utc, r.end_utc, r.title, r.description, r.genres, r.duration_min, r.kind, r.updated_at);

/** Validate, dedupe, apply rule 1, classify, upsert. Idempotent: re-sending the same payload changes only updated_at. */
export async function ingest(db: D1Database, body: unknown, rules: IngestRules, now: number): Promise<IngestResult> {
  const parsed = IngestPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return {
      ok: false,
      status: 400,
      error: 'invalid payload',
      // Paths and messages only, never the submitted values.
      issues: parsed.error.issues.slice(0, 10).map((i) => `${i.path.join('.')}: ${i.message}`),
    };
  }

  const selected = selectForIngest(parsed.data.programmes.map(fromIngestProgramme), rules);
  const rows = selected.map((s) => toProgrammeRow(s, now));
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    await db.batch(rows.slice(i, i + BATCH_SIZE).map((r) => upsert(db, r)));
  }

  const byKind: Record<Kind, number> = { documentary: 0, film: 0, show: 0 };
  for (const s of selected) byKind[s.kind]++;
  return { ok: true, received: parsed.data.programmes.length, stored: rows.length, byKind };
}

