/**
 * Europe/Zagreb helpers built on Intl only (no date library), DST-safe.
 * A "day key" is a local calendar date in Zagreb: "YYYY-MM-DD".
 */
export const TIME_ZONE = 'Europe/Zagreb';
export const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;

const partsFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
});

export interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

/** Wall-clock time in Zagreb for an instant. */
export function localParts(ms: number): LocalParts {
  const parts: Partial<Record<Intl.DateTimeFormatPartTypes, number>> = {};
  for (const part of partsFormatter.formatToParts(ms)) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  }
  return {
    year: parts.year ?? NaN,
    month: parts.month ?? NaN,
    day: parts.day ?? NaN,
    hour: parts.hour ?? NaN,
    minute: parts.minute ?? NaN,
    second: parts.second ?? NaN,
  };
}

/** Zagreb UTC offset in ms at a given instant (+1 h in winter, +2 h in summer). */
export function offsetMs(ms: number): number {
  const p = localParts(ms);
  const wholeSecond = ms - (((ms % 1000) + 1000) % 1000);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - wholeSecond;
}

/**
 * Memoises a function of the Zagreb wall clock per UTC hour: fn gets the start of the UTC hour, one call per hour.
 * Zagreb's offset is a whole number of hours and changes only on a UTC hour boundary, so the local date, weekday
 * and hour are the same for every instant of one UTC hour. Saves Intl calls on the Worker's cold start (10 ms CPU).
 */
export function hourlyCache<T>(fn: (hourStart: number) => T): (ms: number) => T {
  const cache = new Map<number, T>();
  return (ms) => {
    const hour = Math.floor(ms / HOUR_MS);
    if (cache.has(hour)) return cache.get(hour) as T;
    const value = fn(hour * HOUR_MS);
    cache.set(hour, value);
    return value;
  };
}

const pad = (n: number): string => String(n).padStart(2, '0');

export function parseDayKey(key: string): { year: number; month: number; day: number } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!m) throw new Error(`Invalid day key: "${key}"`);
  return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
}

export function dayKeyOf(ms: number): string {
  const p = localParts(ms);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

export function addDays(key: string, days: number): string {
  const { year, month, day } = parseDayKey(key);
  const d = new Date(Date.UTC(year, month - 1, day + days));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** ISO weekday of a calendar date: 1 = Monday ... 7 = Sunday (getUTCDay's Sunday 0 becomes 7). Plain arithmetic, no Intl. */
export function isoWeekdayOf(year: number, month: number, day: number): number {
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return dow === 0 ? 7 : dow;
}

/** ISO weekday of a day key: 1 = Monday ... 7 = Sunday. */
export function isoWeekday(key: string): number {
  const { year, month, day } = parseDayKey(key);
  return isoWeekdayOf(year, month, day);
}

/**
 * Instant of a Zagreb wall-clock time on a given day. hour may be 24 (= next midnight).
 * Valid for all times except the skipped hour 02:00-03:00 on the spring DST day.
 */
export function localToUtc(key: string, hour = 0, minute = 0): number {
  const { year, month, day } = parseDayKey(key);
  const naive = Date.UTC(year, month - 1, day, hour, minute);
  const firstGuess = naive - offsetMs(naive);
  return naive - offsetMs(firstGuess);
}

export const formatTime = (ms: number): string => {
  const p = localParts(ms);
  return `${pad(p.hour)}:${pad(p.minute)}`;
};

const WEEKDAYS = ['Ponedjeljak', 'Utorak', 'Srijeda', 'Četvrtak', 'Petak', 'Subota', 'Nedjelja'];
const WEEKDAYS_SHORT = ['pon', 'uto', 'sri', 'čet', 'pet', 'sub', 'ned'];

/** "Ponedjeljak, 7. 12." */
export function formatDayHeader(key: string): string {
  const { month, day } = parseDayKey(key);
  return `${WEEKDAYS[isoWeekday(key) - 1]}, ${day}. ${month}.`;
}

/** "pon 7. 12." for an instant. */
export function formatShortDate(ms: number): string {
  const key = dayKeyOf(ms);
  const { month, day } = parseDayKey(key);
  return `${WEEKDAYS_SHORT[isoWeekday(key) - 1]} ${day}. ${month}.`;
}
