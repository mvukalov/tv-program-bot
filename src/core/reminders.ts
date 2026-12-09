import { TEXT, type ScheduleRef } from './messages';
import { noticeText, type Notice } from './notices';
import { HOUR_MS, MINUTE_MS } from './time';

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

// ---------------------------------------------------------------------------------------------------------------
// Worker (Phase 3): the every-minute cron. selectReminders above stays the Node prototype's.

/** The two fixed reminders, in minutes before the start. */
export const REMINDER_KINDS = [120, 5] as const;
export type ReminderKind = (typeof REMINDER_KINDS)[number];

/**
 * How late a due reminder may still go out. Later it is marked skipped, so a missed cron never sends a stale
 * "in 2 hours" shortly before the start.
 */
export const REMINDER_GRACE_MIN: Readonly<Record<ReminderKind, number>> = { 120: 15, 5: 3 };

/** The cron reads starred programmes starting within this many minutes (120 + its grace). */
export const REMINDER_LOOKAHEAD_MIN = 135;

/** A queued notice older than this is marked skipped instead of sent. */
export const NOTICE_MAX_AGE_MS = 24 * HOUR_MS;

/** A starred programme starting soon, with its reminder state. */
export interface UpcomingStar extends ScheduleRef {
  id: string;
  /** When it was starred (starred.created_at), epoch ms. */
  starredAt: number;
  /** Kinds already sent or skipped (starred.reminded_2h_at / reminded_5m_at not NULL). */
  handled: ReadonlySet<ReminderKind>;
}

/** A queued notice; `notice` is null when its stored payload could not be read. */
export interface PendingNotice {
  id: number;
  createdAt: number;
  notice: Notice | null;
}

export type ReminderSkipReason = 'overdue' | 'starred-late';
export type NoticeSkipReason = 'expired' | 'malformed';

export type ReminderStep =
  | { programmeId: string; kind: ReminderKind; action: 'send'; text: string }
  | { programmeId: string; kind: ReminderKind; action: 'skip'; reason: ReminderSkipReason };

export type NoticeStep =
  | { id: number; kind: Notice['kind']; action: 'send'; text: string }
  | { id: number; action: 'skip'; reason: NoticeSkipReason };

export interface ReminderPlan {
  /** Notices first (they explain why a star moved or went away), then reminders in start order. */
  notices: NoticeStep[];
  reminders: ReminderStep[];
}

export interface ReminderInput {
  now: number;
  upcomingStarred: readonly UpcomingStar[];
  notices: readonly PendingNotice[];
}

/** One kind for one programme: nothing (not due, already handled, started), send, or skip. */
function reminderStep(star: UpcomingStar, kind: ReminderKind, now: number): ReminderStep | null {
  if (star.handled.has(kind) || now >= star.start) return null;
  const due = star.start - kind * MINUTE_MS;
  if (now < due) return null;
  if (now - due > REMINDER_GRACE_MIN[kind] * MINUTE_MS) {
    return { programmeId: star.id, kind, action: 'skip', reason: 'overdue' };
  }
  // Starred after the 2-hour mark: that reminder would arrive late, so only the 5-minute one goes out.
  if (kind === 120 && star.starredAt > due) {
    return { programmeId: star.id, kind, action: 'skip', reason: 'starred-late' };
  }
  return { programmeId: star.id, kind, action: 'send', text: TEXT.reminder(kind, star) };
}

function noticeStep(pending: PendingNotice, now: number): NoticeStep {
  if (pending.notice === null) return { id: pending.id, action: 'skip', reason: 'malformed' };
  if (now - pending.createdAt > NOTICE_MAX_AGE_MS) return { id: pending.id, action: 'skip', reason: 'expired' };
  return { id: pending.id, kind: pending.notice.kind, action: 'send', text: noticeText(pending.notice) };
}

/**
 * What the every-minute cron sends and marks. A reminder of kind k is due when start - k <= now < start; due longer
 * than its grace means skipped. 120 and 5 are 115 minutes apart, so with the graces above at most one of them can be
 * sendable in one run. The caller marks every step (send or skip) once, so nothing is repeated.
 */
export function planReminders({ now, upcomingStarred, notices }: ReminderInput): ReminderPlan {
  const reminders: ReminderStep[] = [];
  for (const star of [...upcomingStarred].sort((a, b) => a.start - b.start || a.id.localeCompare(b.id))) {
    for (const kind of REMINDER_KINDS) {
      const step = reminderStep(star, kind, now);
      if (step) reminders.push(step);
    }
  }
  return { notices: [...notices].sort((a, b) => a.id - b.id).map((n) => noticeStep(n, now)), reminders };
}

export const isEmptyPlan = (plan: ReminderPlan): boolean => plan.notices.length === 0 && plan.reminders.length === 0;
