import { normaliseTitle } from './classify';
import type { MovedNotice, VanishedNotice } from './notices';
import { dayKeyOf, hourlyCache, localToUtc, MINUTE_MS } from './time';
import type { Programme } from './types';

/**
 * Sync by day: MaxTV shifts start times by a few minutes between runs, and a new start is a new id, so the old row
 * would stay as a stale twin. For every (channel, Zagreb day) present in a payload, rows of that pair that the payload
 * no longer contains are deleted, except starred ones. Pairs absent from the payload are never touched.
 */

/** Below this many stored rows in a pair the share guard does not apply (a short day may legitimately shrink). */
export const PRUNE_GUARD_MIN_EXISTING = 6;
/** The payload must carry at least this share of a pair's stored rows, otherwise the pair is skipped. */
export const PRUNE_GUARD_MIN_SHARE = 0.5;

/** A stored programme row, as far as pruning needs it. */
export interface StoredRow {
  id: string;
  /** Channel display name, e.g. "HRT 2". */
  channel: string;
  /** Start instant, epoch ms. */
  start: number;
  title: string;
  starred: boolean;
}

export interface PrunePlan {
  /** Ids to delete, sorted. */
  deleteIds: string[];
  /** Pairs skipped by the share guard, as "<channel> <YYYY-MM-DD>", sorted. */
  skipped: string[];
}

/** UTC instants of a Zagreb calendar day: [local midnight, next local midnight). 23 or 25 hours on DST days. */
export function zagrebDayRange(dayKey: string): { from: number; to: number } {
  return { from: localToUtc(dayKey, 0), to: localToUtc(dayKey, 24) };
}

const pairKey = (channel: string, dayKey: string): string => `${channel} ${dayKey}`;

/** dayKeyOf with one Intl call per UTC hour instead of per instant (see hourlyCache). */
const hourlyDayKey = (): ((ms: number) => string) => hourlyCache(dayKeyOf);

/** Zagreb days the payload starts on, ascending. */
function payloadDays(payload: readonly Programme[], dayKey: (ms: number) => string): string[] {
  return [...new Set(payload.map((p) => dayKey(p.start)))].sort();
}

/** One UTC range covering every Zagreb day in the payload (stored rows are read with one query), or null if empty. */
export function pruneRange(payload: readonly Programme[]): { from: number; to: number } | null {
  const days = payloadDays(payload, hourlyDayKey());
  const first = days[0];
  const last = days[days.length - 1];
  if (first === undefined || last === undefined) return null;
  return { from: zagrebDayRange(first).from, to: zagrebDayRange(last).to };
}

/**
 * Which stored rows to delete after a payload has been upserted. `stored` may cover more than the payload's pairs
 * (e.g. another channel in the same range); only pairs present in the payload are considered.
 * Deterministic and idempotent: once the stale rows are gone, the same payload plans nothing.
 */
export function planPrune(payload: readonly Programme[], stored: readonly StoredRow[]): PrunePlan {
  const dayKey = hourlyDayKey();
  const payloadIds = new Map<string, Set<string>>();
  for (const p of payload) {
    const key = pairKey(p.channel, dayKey(p.start));
    const ids = payloadIds.get(key);
    if (ids) ids.add(p.id);
    else payloadIds.set(key, new Set([p.id]));
  }

  // Stored rows are matched to the payload's days by comparing instants with precomputed day bounds: no Intl per row.
  // Rows outside every payload day cannot belong to a payload pair and are ignored.
  const dayRanges = payloadDays(payload, dayKey).map((day) => ({ day, ...zagrebDayRange(day) }));
  const storedByPair = new Map<string, StoredRow[]>();
  for (const row of stored) {
    const day = dayRanges.find((r) => row.start >= r.from && row.start < r.to)?.day;
    if (day === undefined) continue;
    const key = pairKey(row.channel, day);
    if (!payloadIds.has(key)) continue;
    const rows = storedByPair.get(key);
    if (rows) rows.push(row);
    else storedByPair.set(key, [row]);
  }

  const deleteIds: string[] = [];
  const skipped: string[] = [];
  for (const [key, rows] of storedByPair) {
    const ids = payloadIds.get(key) ?? new Set<string>();
    if (rows.length >= PRUNE_GUARD_MIN_EXISTING && ids.size < rows.length * PRUNE_GUARD_MIN_SHARE) {
      skipped.push(key);
      continue;
    }
    for (const row of rows) {
      if (!ids.has(row.id) && !row.starred) deleteIds.push(row.id);
    }
  }
  return { deleteIds: deleteIds.sort(), skipped: skipped.sort() };
}

/** A shifted twin starts at most this far from the starred original. */
export const TWIN_MAX_SHIFT_MS = 10 * MINUTE_MS;

export interface StarMove {
  fromId: string;
  toId: string;
  notice: MovedNotice;
}

export interface StarVanish {
  id: string;
  notice: VanishedNotice;
}

export interface StarChanges {
  moves: StarMove[];
  vanished: StarVanish[];
}

/**
 * What happens to starred rows that a payload no longer contains (planPrune never deletes them). Only upcoming
 * starred rows (start > now) of pairs that are in the payload and passed the share guard (`skippedPairs` from
 * planPrune) are considered:
 * - a twin in the payload (same channel and Zagreb day, same normalised title, start within 10 minutes, nearest
 *   first, each twin taken once) means MaxTV shifted it: the star moves to the twin;
 * - no twin means it left the schedule: the star and the row go away.
 * A pair absent from the payload is never touched, so it cannot produce a "vanished" notice.
 */
export function planStarChanges(
  payload: readonly Programme[],
  stored: readonly StoredRow[],
  skippedPairs: readonly string[],
  now: number,
): StarChanges {
  const dayKey = hourlyDayKey();
  const payloadIds = new Set(payload.map((p) => p.id));
  const skipped = new Set(skippedPairs);
  const byPair = new Map<string, Programme[]>();
  for (const p of payload) {
    const key = pairKey(p.channel, dayKey(p.start));
    const list = byPair.get(key);
    if (list) list.push(p);
    else byPair.set(key, [p]);
  }

  const moves: StarMove[] = [];
  const vanished: StarVanish[] = [];
  const claimed = new Set<string>();
  const orphans = stored
    .filter((row) => row.starred && row.start > now && !payloadIds.has(row.id))
    .sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  for (const row of orphans) {
    const key = pairKey(row.channel, dayKey(row.start));
    const candidates = byPair.get(key);
    if (candidates === undefined || skipped.has(key)) continue;

    const ref = { title: row.title, channel: row.channel, start: row.start };
    const twin = nearestTwin(row, candidates, claimed);
    if (twin) {
      claimed.add(twin.id);
      moves.push({ fromId: row.id, toId: twin.id, notice: { kind: 'moved', ...ref, newStart: twin.start } });
    } else {
      vanished.push({ id: row.id, notice: { kind: 'vanished', ...ref } });
    }
  }
  return { moves, vanished };
}

/** Same normalised title, start within TWIN_MAX_SHIFT_MS, not yet claimed; nearest wins, earlier on a tie. */
function nearestTwin(row: StoredRow, candidates: readonly Programme[], claimed: ReadonlySet<string>): Programme | null {
  const title = normaliseTitle(row.title);
  let best: Programme | null = null;
  for (const p of candidates) {
    const distance = Math.abs(p.start - row.start);
    if (distance > TWIN_MAX_SHIFT_MS || claimed.has(p.id) || normaliseTitle(p.title) !== title) continue;
    const bestDistance = best ? Math.abs(best.start - row.start) : Number.POSITIVE_INFINITY;
    if (best === null || distance < bestDistance || (distance === bestDistance && p.start < best.start)) best = p;
  }
  return best;
}
