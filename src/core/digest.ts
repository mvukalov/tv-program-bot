import { isDocumentary, type ClassifyOverrides } from './classify';
import { addDays, dayKeyOf, isoWeekday, isoWeekdayOf, localParts, localToUtc } from './time';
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
