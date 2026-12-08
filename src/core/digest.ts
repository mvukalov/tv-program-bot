import { isDocumentary, type ClassifyOverrides } from './classify';
import { addDays, dayKeyOf, hourlyCache, isoWeekday, isoWeekdayOf, localParts, localToUtc } from './time';
import { compareProgrammes, type Programme } from './types';

export interface DigestWindow {
  /** Local hour the window opens, e.g. 16. */
  startHour: number;
  /** Local hour the window closes (exclusive), 24 = midnight. */
  endHour: number;
}

export interface DigestOptions {
  /** Calendar days including today. */
  daysAhead: number;
  /** ISO weekdays to include (1 = Monday ... 7 = Sunday). */
  weekdays: readonly number[];
  window: DigestWindow;
  /** Channel display names to include, e.g. ["HRT 1", "HRT 2", "HRT 3"]. */
  channels: readonly string[];
  overrides: ClassifyOverrides;
}

export interface DigestDay {
  dayKey: string;
  /** Window as instants: start in [from, to). */
  from: number;
  to: number;
}

/**
 * Rule 1 time part: the programme STARTS on one of the weekdays, at a local wall-clock hour in
 * [startHour, endHour) (endHour 24 = until midnight), in Europe/Zagreb. Programmes starting after midnight
 * belong to the next day. One Intl call per programme: it runs for every ingested programme in the Worker.
 */
export function isInWindow(start: number, weekdays: readonly number[], window: DigestWindow): boolean {
  const local = localParts(start);
  if (!weekdays.includes(isoWeekdayOf(local.year, local.month, local.day))) return false;
  return local.hour >= window.startHour && local.hour < window.endHour;
}

/**
 * isInWindow for many instants with one Intl call per UTC hour (see hourlyCache): the result depends only on the
 * local date and hour, which are constant within a UTC hour. Same results as isInWindow; one filter per batch.
 */
export function windowFilter(weekdays: readonly number[], window: DigestWindow): (start: number) => boolean {
  return hourlyCache((hourStart) => isInWindow(hourStart, weekdays, window));
}

/** Today and the following days (daysAhead in total), filtered by weekday, with their evening windows. */
export function digestDays(now: number, opts: DigestOptions): DigestDay[] {
  const today = dayKeyOf(now);
  const days: DigestDay[] = [];
  for (let i = 0; i < opts.daysAhead; i++) {
    const dayKey = addDays(today, i);
    if (!opts.weekdays.includes(isoWeekday(dayKey))) continue;
    days.push({
      dayKey,
      from: localToUtc(dayKey, opts.window.startHour),
      to: localToUtc(dayKey, opts.window.endHour),
    });
  }
  return days;
}

/** Documentaries on the configured channels starting inside the day's window and not started yet, in start order. */
export function selectForDay(
  programmes: readonly Programme[],
  day: DigestDay,
  now: number,
  opts: Pick<DigestOptions, 'channels' | 'overrides'>,
): Programme[] {
  return programmes
    .filter(
      (p) =>
        opts.channels.includes(p.channel) &&
        p.start >= day.from &&
        p.start < day.to &&
        p.start > now &&
        isDocumentary(p, opts.overrides),
    )
    .sort(compareProgrammes);
}

/**
 * The next `count` days whose weekday is included, counting from today (on a Sunday with Mon-Fri: Mon-Fri),
 * with their evening windows. Stops after `count` weeks of calendar days if the weekday list is empty.
 */
export function nextDigestDays(
  now: number,
  count: number,
  opts: Pick<DigestOptions, 'weekdays' | 'window'>,
): DigestDay[] {
  const today = dayKeyOf(now);
  const days: DigestDay[] = [];
  for (let i = 0; days.length < count && i < count * 7; i++) {
    const dayKey = addDays(today, i);
    if (!opts.weekdays.includes(isoWeekday(dayKey))) continue;
    days.push({
      dayKey,
      from: localToUtc(dayKey, opts.window.startHour),
      to: localToUtc(dayKey, opts.window.endHour),
    });
  }
  return days;
}

export interface DigestSchedule {
  /** Local hour on Sunday from which the digest is sent (>=, so later hours retry). */
  digestHour: number;
  /** How many included days one digest covers (5: Mon-Fri). */
  dayCount: number;
  weekdays: readonly number[];
  window: DigestWindow;
}

/** ISO weekday of the digest: Sunday. */
export const DIGEST_WEEKDAY = 7;

/** meta key marking one day's digest message as sent: "digest:<mondayDate>:<dayKey>". */
export const digestMetaKey = (mondayKey: string, dayKey: string): string => `digest:${mondayKey}:${dayKey}`;

/** meta key marking the data warning as sent for one week: at most one warning per digest. */
export const digestWarningKey = (mondayKey: string): string => `digest:${mondayKey}:warning`;

/** The Monday a digest belongs to: the coming Monday (tomorrow on a Sunday). */
export function digestMondayKey(now: number): string {
  const today = dayKeyOf(now);
  return addDays(today, 8 - isoWeekday(today));
}

/**
 * Which day messages the Sunday cron should send now: none unless it is Sunday in Zagreb at or after digestHour,
 * otherwise the coming days whose meta key is not in `sentKeys`. DST-safe: the local hour comes from Intl.
 */
export function shouldSendDigest(
  now: number,
  sentKeys: ReadonlySet<string>,
  schedule: DigestSchedule,
): { mondayKey: string; days: DigestDay[] } {
  const mondayKey = digestMondayKey(now);
  const local = localParts(now);
  if (isoWeekdayOf(local.year, local.month, local.day) !== DIGEST_WEEKDAY || local.hour < schedule.digestHour) {
    return { mondayKey, days: [] };
  }
  const days = nextDigestDays(now, schedule.dayCount, schedule).filter(
    (d) => !sentKeys.has(digestMetaKey(mondayKey, d.dayKey)),
  );
  return { mondayKey, days };
}

/** The schedule data counts as stale when the last successful ingest is missing or older than this. */
export const INGEST_STALE_AFTER_MS = 36 * 60 * 60 * 1000;

/** True when `meta.last_ingest_at` is missing, unparsable or older than 36 hours. */
export function isIngestStale(lastIngestAt: string | null, now: number): boolean {
  if (lastIngestAt === null) return true;
  const at = Date.parse(lastIngestAt);
  return Number.isNaN(at) || now - at > INGEST_STALE_AFTER_MS;
}

export type DigestMode = 'cron' | 'force';

export interface DigestPlanInput {
  now: number;
  /** cron: Sunday from digestHour, unsent days only, marks what it sends. force (/digest): everything now, marks nothing. */
  mode: DigestMode;
  schedule: DigestSchedule;
  /** meta keys already written for the coming week ("digest:<monday>:..."); ignored by force. */
  sentKeys: ReadonlySet<string>;
  /** Documentaries stored for the whole digest range (all days, sent or not): decides "no data". */
  weekProgrammes: readonly Programme[];
  /** Every digest day with its selected items (documentaries in the window that have not started). */
  days: readonly { day: DigestDay; items: readonly Programme[] }[];
  /** meta.last_ingest_at missing or older than 36 hours. */
  stale: boolean;
}

export interface DigestPlan {
  mondayKey: string;
  /** Day messages to send, in order; markKey is the meta key to write right after the send (null: force). */
  send: { day: DigestDay; items: readonly Programme[]; markKey: string | null }[];
  /** Empty days not sent because the data looks missing or stale: neither sent nor marked, the next hour retries. */
  heldBack: string[];
  /** Send the data warning before the days. */
  warn: boolean;
  /** meta key to write after the warning (cron only), so it is sent at most once per week. */
  warningKey: string | null;
}

/**
 * What one digest run does (pure; runDigest in the Worker executes it).
 * - cron sends nothing unless it is Sunday from digestHour, and skips days already marked.
 * - "No data" is decided on the whole week, not on the unsent days: a run that resumes after Thursday with an
 *   empty Friday sends Friday's short line and marks it, without a warning.
 * - With missing or stale data: one warning (once per week for cron), days with items are still sent,
 *   empty days are held back.
 * - A day without documentaries otherwise sends its short line and is marked like any other day.
 * - force marks nothing (neither days nor the warning).
 */
export function planDigest(input: DigestPlanInput): DigestPlan {
  const mondayKey = digestMondayKey(input.now);
  const pending =
    input.mode === 'cron'
      ? new Set(shouldSendDigest(input.now, input.sentKeys, input.schedule).days.map((d) => d.dayKey))
      : new Set(input.days.map((d) => d.day.dayKey));
  const plan: DigestPlan = { mondayKey, send: [], heldBack: [], warn: false, warningKey: null };
  if (pending.size === 0) return plan;

  const dataProblem = input.stale || input.weekProgrammes.length === 0;
  const warningKey = digestWarningKey(mondayKey);
  if (dataProblem && !(input.mode === 'cron' && input.sentKeys.has(warningKey))) {
    plan.warn = true;
    plan.warningKey = input.mode === 'cron' ? warningKey : null;
  }

  for (const { day, items } of input.days) {
    if (!pending.has(day.dayKey)) continue;
    if (items.length === 0 && dataProblem) {
      plan.heldBack.push(day.dayKey);
      continue;
    }
    plan.send.push({ day, items, markKey: input.mode === 'cron' ? digestMetaKey(mondayKey, day.dayKey) : null });
  }
  return plan;
}
