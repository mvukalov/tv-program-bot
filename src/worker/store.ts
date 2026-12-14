import * as z from 'zod/mini';
import { ProgrammeRowSchema, rowToProgramme, type ProgrammeRow } from '../core/ingest';
import { CLEANUP_MAX_MESSAGES, DELETABLE_FOR_MS, type LoggedHeading, type LoggedMessage, type MessageScope } from '../core/messageLog';
import { noticePayload, parseNotice } from '../core/notices';
import type { StarMove, StarVanish, StoredRow } from '../core/prune';
import type { PendingNotice, ReminderKind, UpcomingStar } from '../core/reminders';
import type { Programme } from '../core/types';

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

const STORED_IN_RANGE_SQL = `SELECT p.id, p.channel, p.start_utc, p.title,
    CASE WHEN s.programme_id IS NULL THEN 0 ELSE 1 END AS starred
  FROM programmes p LEFT JOIN starred s ON s.programme_id = p.id
  WHERE p.start_utc >= ?1 AND p.start_utc < ?2`;

const SET_META_SQL = `INSERT INTO meta (key, value) VALUES (?1, ?2)
  ON CONFLICT (key) DO UPDATE SET value = excluded.value`;

const StoredRowSchema = z.object({
  id: z.string(),
  channel: z.string(),
  start_utc: z.string(),
  title: z.string(),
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
    return {
      id: row.id,
      channel: row.channel,
      start: Date.parse(row.start_utc),
      title: row.title,
      starred: row.starred === 1,
    };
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

const programmesInRangeStatement = (db: D1Database, from: number, to: number, kinds: readonly string[]): D1PreparedStatement =>
  db
    .prepare(
      `SELECT ${PROGRAMME_COLUMNS} FROM programmes
       WHERE start_utc >= ?1 AND start_utc < ?2 AND kind IN (${placeholders(kinds.length, 2)})
       ORDER BY start_utc`,
    )
    .bind(new Date(from).toISOString(), new Date(to).toISOString(), ...kinds);

/** Programmes of the given kinds starting in [from, to) (UTC ms), in start order. */
export async function programmesInRange(
  db: D1Database,
  from: number,
  to: number,
  kinds: readonly string[],
): Promise<Programme[]> {
  const { results } = await programmesInRangeStatement(db, from, to, kinds).all();
  return toProgrammes(results);
}

/** What a digest reads: programmesInRange and meta.last_ingest_at, in one batch (one query of the 50 per run). */
export async function digestData(
  db: D1Database,
  from: number,
  to: number,
  kinds: readonly string[],
): Promise<{ programmes: Programme[]; lastIngestAt: string | null }> {
  const [programmes, meta] = await db.batch<{ value?: unknown }>([
    programmesInRangeStatement(db, from, to, kinds),
    db.prepare('SELECT value FROM meta WHERE key = ?1').bind(META_LAST_INGEST_AT),
  ]);
  const value = meta?.results[0]?.value;
  return { programmes: toProgrammes(programmes?.results ?? []), lastIngestAt: typeof value === 'string' ? value : null };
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

/** meta keys starting with `prefix` (the prefix holds no LIKE wildcards: "digest:<date>:"). */
export async function metaKeysWithPrefix(db: D1Database, prefix: string): Promise<Set<string>> {
  const { results } = await db
    .prepare("SELECT key FROM meta WHERE key LIKE ?1 || '%'")
    .bind(prefix)
    .all<{ key: unknown }>();
  return new Set(results.flatMap((r) => (typeof r.key === 'string' ? [r.key] : [])));
}

// ---------------------------------------------------------------------------------------------------------------
// Phase 3: star moves and vanishes (from /ingest), notices and reminders (every-minute cron).

const INSERT_NOTICE_SQL = 'INSERT INTO notices (kind, payload, created_at) VALUES (?1, ?2, ?3)';

/**
 * Applies star moves and vanishes in one batch (one transaction): the new star keeps created_at and both
 * reminded_*_at of the old one (INSERT OR IGNORE: a twin that is already starred keeps its own row), then the old
 * star and the stale programme row go away and a notice is queued.
 */
export async function applyStarChanges(
  db: D1Database,
  moves: readonly StarMove[],
  vanished: readonly StarVanish[],
  now: number,
): Promise<void> {
  if (moves.length === 0 && vanished.length === 0) return;
  const createdAt = new Date(now).toISOString();
  const copyStar = db.prepare(`INSERT OR IGNORE INTO starred (programme_id, created_at, reminded_2h_at, reminded_5m_at)
    SELECT ?1, created_at, reminded_2h_at, reminded_5m_at FROM starred WHERE programme_id = ?2`);
  const deleteStar = db.prepare('DELETE FROM starred WHERE programme_id = ?1');
  const deleteProgramme = db.prepare('DELETE FROM programmes WHERE id = ?1');
  const insertNotice = db.prepare(INSERT_NOTICE_SQL);
  const statements: D1PreparedStatement[] = [];
  for (const m of moves) {
    statements.push(
      copyStar.bind(m.toId, m.fromId),
      deleteStar.bind(m.fromId),
      deleteProgramme.bind(m.fromId),
      insertNotice.bind(m.notice.kind, noticePayload(m.notice), createdAt),
    );
  }
  for (const v of vanished) {
    statements.push(
      deleteStar.bind(v.id),
      deleteProgramme.bind(v.id),
      insertNotice.bind(v.notice.kind, noticePayload(v.notice), createdAt),
    );
  }
  // A handful of starred rows per run: far below one batch, so this is a single transaction.
  await db.batch(statements);
}

/** At most this many notices per run; the rest wait for the next minute. */
const NOTICES_PER_RUN = 20;

const REMINDED_COLUMN: Readonly<Record<ReminderKind, string>> = { 120: 'reminded_2h_at', 5: 'reminded_5m_at' };

/**
 * SQLite drives this from idx_programmes_start_utc (the 2 h 15 min range) and looks starred up by primary key, so the
 * rows read stay small however many old stars there are. Only rows with an unhandled reminder come back.
 */
const UPCOMING_STARRED_SQL = `SELECT p.id, p.channel, p.start_utc, p.title,
    s.created_at, s.reminded_2h_at, s.reminded_5m_at
  FROM starred s JOIN programmes p ON p.id = s.programme_id
  WHERE p.start_utc > ?1 AND p.start_utc <= ?2
    AND (s.reminded_2h_at IS NULL OR s.reminded_5m_at IS NULL)`;

/** Uses the partial index idx_notices_pending. */
const PENDING_NOTICES_SQL = `SELECT id, kind, payload, created_at FROM notices
  WHERE sent_at IS NULL ORDER BY id LIMIT ${NOTICES_PER_RUN}`;

const UpcomingRowSchema = z.object({
  id: z.string(),
  channel: z.string(),
  start_utc: z.string(),
  title: z.string(),
  created_at: z.string(),
  reminded_2h_at: z.nullable(z.string()),
  reminded_5m_at: z.nullable(z.string()),
});

const NoticeRowSchema = z.object({
  id: z.number(),
  kind: z.string(),
  payload: z.string(),
  created_at: z.string(),
});

export interface PendingWork {
  upcomingStarred: UpcomingStar[];
  notices: PendingNotice[];
}

/** The every-minute read: both queries in one batch, i.e. one D1 round trip. */
export async function pendingWork(db: D1Database, now: number, lookaheadMs: number): Promise<PendingWork> {
  const [upcoming, notices] = await db.batch([
    db.prepare(UPCOMING_STARRED_SQL).bind(new Date(now).toISOString(), new Date(now + lookaheadMs).toISOString()),
    db.prepare(PENDING_NOTICES_SQL),
  ]);
  return {
    upcomingStarred: (upcoming?.results ?? []).map((raw) => {
      const row = UpcomingRowSchema.parse(raw);
      const handled = new Set<ReminderKind>();
      if (row.reminded_2h_at !== null) handled.add(120);
      if (row.reminded_5m_at !== null) handled.add(5);
      return {
        id: row.id,
        channel: row.channel,
        title: row.title,
        start: Date.parse(row.start_utc),
        starredAt: Date.parse(row.created_at),
        handled,
      };
    }),
    notices: (notices?.results ?? []).map((raw) => {
      const row = NoticeRowSchema.parse(raw);
      return { id: row.id, createdAt: Date.parse(row.created_at), notice: parseNotice(row.kind, row.payload) };
    }),
  };
}

/**
 * Reserves a reminder: writes the time only if the column is still NULL. True means this run owns it (send it,
 * or it is now recorded as skipped); false means another run got there first. Column names come from a fixed map.
 */
export async function reserveReminder(db: D1Database, programmeId: string, kind: ReminderKind, at: string): Promise<boolean> {
  const column = REMINDED_COLUMN[kind];
  const r = await db
    .prepare(`UPDATE starred SET ${column} = ?1 WHERE programme_id = ?2 AND ${column} IS NULL`)
    .bind(at, programmeId)
    .run();
  return r.meta.changes === 1;
}

/** Undoes reserveReminder after a failed send, so the next minute retries inside the grace window. */
export async function releaseReminder(db: D1Database, programmeId: string, kind: ReminderKind, at: string): Promise<void> {
  const column = REMINDED_COLUMN[kind];
  await db
    .prepare(`UPDATE starred SET ${column} = NULL WHERE programme_id = ?1 AND ${column} = ?2`)
    .bind(programmeId, at)
    .run();
}

/** Same reservation for a notice (sent_at). */
export async function reserveNotice(db: D1Database, id: number, at: string): Promise<boolean> {
  const r = await db.prepare('UPDATE notices SET sent_at = ?1 WHERE id = ?2 AND sent_at IS NULL').bind(at, id).run();
  return r.meta.changes === 1;
}

export async function releaseNotice(db: D1Database, id: number, at: string): Promise<void> {
  await db.prepare('UPDATE notices SET sent_at = NULL WHERE id = ?1 AND sent_at = ?2').bind(id, at).run();
}

// ---------------------------------------------------------------------------------------------------------------
// Message log: written after sending, read by navigation and the nightly cleanup.

/**
 * Logs the messages of one invocation in one batch. OR IGNORE: a message Telegram delivers twice is logged once.
 * A kept message (the /start reply) takes over: earlier kept ones in its chat become ordinary.
 */
export async function insertMessages(db: D1Database, messages: readonly LoggedMessage[], now: number): Promise<void> {
  const createdAt = new Date(now).toISOString();
  const unkeep = db.prepare('UPDATE messages SET keep = 0 WHERE chat_id = ?1 AND keep = 1');
  const insert = db.prepare(`INSERT OR IGNORE INTO messages
    (chat_id, telegram_message_id, kind, for_date, scope, keep, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`);
  await db.batch([
    ...messages.filter((m) => m.keep).map((m) => unkeep.bind(m.chatId)),
    ...messages.map((m) =>
      insert.bind(m.chatId, m.telegramMessageId, m.kind, m.forDate, m.scope, m.keep ? 1 : 0, createdAt),
    ),
  ]);
}

const HeadingRowSchema = z.object({ for_date: z.string(), telegram_message_id: z.number() });

/** Logged headings of the given days sent for `scope`. */
export async function loggedHeadings(
  db: D1Database,
  chatId: number,
  scope: MessageScope,
  dayKeys: readonly string[],
): Promise<LoggedHeading[]> {
  const { results } = await db
    .prepare(
      `SELECT for_date, telegram_message_id FROM messages
       WHERE chat_id = ?1 AND scope = ?2 AND kind = 'heading' AND for_date IN (${placeholders(dayKeys.length, 2)})`,
    )
    .bind(chatId, scope, ...dayKeys)
    .all();
  return results.map((raw) => {
    const row = HeadingRowSchema.parse(raw);
    return { forDate: row.for_date, telegramMessageId: row.telegram_message_id };
  });
}

const CleanupRowSchema = z.object({ id: z.number(), telegram_message_id: z.number() });

export interface CleanupRows {
  rows: { id: number; telegramMessageId: number }[];
  /** Rows dropped because Telegram no longer deletes messages that old. */
  expired: number;
}

/** One batch: drops the rows older than 48 h, then reads the oldest others. Kept messages are left alone. */
export async function takeCleanupRows(db: D1Database, chatId: number, now: number): Promise<CleanupRows> {
  const [expired, rows] = await db.batch([
    db
      .prepare('DELETE FROM messages WHERE keep = 0 AND created_at < ?1')
      .bind(new Date(now - DELETABLE_FOR_MS).toISOString()),
    db
      .prepare(
        `SELECT id, telegram_message_id FROM messages WHERE chat_id = ?1 AND keep = 0
         ORDER BY created_at, id LIMIT ${CLEANUP_MAX_MESSAGES}`,
      )
      .bind(chatId),
  ]);
  return {
    rows: (rows?.results ?? []).map((raw) => {
      const row = CleanupRowSchema.parse(raw);
      return { id: row.id, telegramMessageId: row.telegram_message_id };
    }),
    expired: expired?.meta.changes ?? 0,
  };
}

/** Deletes log rows by id in one batch, one statement per list (at most 100 ids each, D1's parameter limit). */
export async function deleteMessageRows(db: D1Database, idLists: readonly (readonly number[])[]): Promise<void> {
  if (idLists.length === 0) return;
  await db.batch(
    idLists.map((ids) => db.prepare(`DELETE FROM messages WHERE id IN (${placeholders(ids.length)})`).bind(...ids)),
  );
}
