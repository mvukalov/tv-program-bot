import { dayKeyOf, hourlyCache, localToUtc } from './time';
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
