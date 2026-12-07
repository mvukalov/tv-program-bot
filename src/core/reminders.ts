import { MINUTE_MS } from './time';

export type HandledState = 'sent' | 'skipped';

export interface StarEntry {
  id: string;
  /** When the user starred it (epoch ms). */
  starredAt: number;
  /** Offsets already dealt with, keyed by offset in minutes ("120", "5"). */
  handled: Readonly<Record<string, HandledState>>;
}

export type SkipReason = 'starred-late' | 'superseded';

export type ReminderDecision =
  | { id: string; offsetMin: number; action: 'send' }
  | { id: string; offsetMin: number; action: 'skip'; reason: SkipReason };

/**
 * Decides which reminders to send now. For each starred programme and offset o:
 * - due when start - o <= now < start (nothing once the programme has started);
 * - skipped as "starred-late" when the star came after start - o (e.g. starred 1 h before → no 2 h reminder).
 *   The smallest offset (the last call, 5 min) is exempt: it always goes out while the programme has not started;
 * - if several offsets are due at once (bot was offline), only the nearest one is sent,
 *   the others are skipped as "superseded".
 * The caller records every decision in `handled`, so nothing is sent twice.
 */
export function selectReminders(
  stars: readonly StarEntry[],
  startOf: (id: string) => number | undefined,
  now: number,
  offsetsMin: readonly number[],
): ReminderDecision[] {
  const decisions: ReminderDecision[] = [];
  const lastCall = Math.min(...offsetsMin);
  for (const star of stars) {
    const start = startOf(star.id);
    if (start === undefined || now >= start) continue;

    const due = offsetsMin
      .filter((o) => !Object.hasOwn(star.handled, String(o)) && now >= start - o * MINUTE_MS)
      .sort((a, b) => a - b);

    const onTime: number[] = [];
    for (const o of due) {
      if (o !== lastCall && star.starredAt > start - o * MINUTE_MS) {
        decisions.push({ id: star.id, offsetMin: o, action: 'skip', reason: 'starred-late' });
      } else {
        onTime.push(o);
      }
    }

    const [nearest, ...older] = onTime;
    if (nearest !== undefined) decisions.push({ id: star.id, offsetMin: nearest, action: 'send' });
    for (const o of older) decisions.push({ id: star.id, offsetMin: o, action: 'skip', reason: 'superseded' });
  }
  return decisions;
}

/** "120,5" → [120, 5] (unique, descending). Throws on anything that is not a positive integer. */
export function parseOffsets(raw: string): number[] {
  const parts = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const values = parts.map(Number);
  if (values.length === 0 || values.some((v) => !Number.isInteger(v) || v <= 0)) {
    throw new Error(`REMINDER_OFFSETS_MIN must be positive whole minutes, e.g. "120,5" (got "${raw}")`);
  }
  return [...new Set(values)].sort((a, b) => b - a);
}
