import { describe, expect, it } from 'vitest';
import {
  digestMetaKey,
  digestMondayKey,
  digestWarningKey,
  planDigest,
  selectForDay,
  type DigestPlanInput,
  isIngestStale,
  nextDigestDays,
  shouldSendDigest,
  type DigestSchedule,
} from '../src/core/digest';
import type { Programme } from '../src/core/types';
import { at, prog } from './helpers';

const SCHEDULE: DigestSchedule = {
  digestHour: 19,
  dayCount: 5,
  weekdays: [1, 2, 3, 4, 5],
  window: { startHour: 16, endHour: 24 },
};
const NONE = new Set<string>();
const dayKeys = (now: number, sent = NONE): string[] => shouldSendDigest(now, sent, SCHEDULE).days.map((d) => d.dayKey);
const WINTER_WEEK = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18'];

describe('shouldSendDigest', () => {
  it('winter (UTC+1): nothing at Sunday 18:59 local, Mon-Fri at 19:00 local', () => {
    expect(dayKeys(at('2026-12-13T17:59:00Z'))).toEqual([]);
    expect(dayKeys(at('2026-12-13T18:00:00Z'))).toEqual(WINTER_WEEK);
  });

  it('summer (UTC+2): nothing at Sunday 18:59 local, Mon-Fri at 19:00 local', () => {
    expect(dayKeys(at('2026-07-05T16:59:00Z'))).toEqual([]);
    expect(dayKeys(at('2026-07-05T17:00:00Z'))).toEqual(['2026-07-06', '2026-07-07', '2026-07-08', '2026-07-09', '2026-07-10']);
  });

  it('retries at 20:00 and 23:00 local when days are still unsent', () => {
    expect(dayKeys(at('2026-12-13T19:00:00Z'))).toEqual(WINTER_WEEK);
    expect(dayKeys(at('2026-12-13T22:00:00Z'))).toEqual(WINTER_WEEK);
  });

  it('never acts on other weekdays, also not on Saturday evening or Monday 00:30 local', () => {
    expect(dayKeys(at('2026-12-12T20:00:00Z'))).toEqual([]); // Sat 21:00
    expect(dayKeys(at('2026-12-13T23:30:00Z'))).toEqual([]); // Mon 00:30 local (Sun in UTC)
    expect(dayKeys(at('2026-12-09T18:00:00Z'))).toEqual([]); // Wed 19:00
  });

  it('skips the days already sent and sends nothing when the week is complete', () => {
    const monday = '2026-12-14';
    const sent = new Set([digestMetaKey(monday, '2026-12-14'), digestMetaKey(monday, '2026-12-15')]);
    expect(dayKeys(at('2026-12-13T19:00:00Z'), sent)).toEqual(WINTER_WEEK.slice(2));
    const all = new Set(WINTER_WEEK.map((d) => digestMetaKey(monday, d)));
    expect(dayKeys(at('2026-12-13T19:00:00Z'), all)).toEqual([]);
  });

  it('ignores keys of another week', () => {
    const lastWeek = new Set(['2026-12-07', '2026-12-08'].map((d) => digestMetaKey('2026-12-07', d)));
    expect(dayKeys(at('2026-12-13T18:00:00Z'), lastWeek)).toEqual(WINTER_WEEK);
  });

  it('uses the coming Monday as the week key', () => {
    expect(shouldSendDigest(at('2026-12-13T18:00:00Z'), NONE, SCHEDULE).mondayKey).toBe('2026-12-14');
    expect(digestMetaKey('2026-12-14', '2026-12-15')).toBe('digest:2026-12-14:2026-12-15');
  });

  it('works on the DST Sundays: 29 Mar 2026 (summer starts) and 25 Oct 2026 (winter starts)', () => {
    expect(dayKeys(at('2026-03-29T16:59:00Z'))).toEqual([]); // 18:59 CEST
    expect(dayKeys(at('2026-03-29T17:00:00Z'))).toHaveLength(5); // 19:00 CEST
    expect(dayKeys(at('2026-10-25T17:59:00Z'))).toEqual([]); // 18:59 CET
    expect(dayKeys(at('2026-10-25T18:00:00Z'))[0]).toBe('2026-10-26'); // 19:00 CET
  });
});

describe('digestMondayKey', () => {
  it('is the next Monday, for every weekday (local date)', () => {
    expect(digestMondayKey(at('2026-12-13T22:30:00Z'))).toBe('2026-12-14'); // Sun 23:30 local
    expect(digestMondayKey(at('2026-12-13T23:30:00Z'))).toBe('2026-12-21'); // Mon 00:30 local
    expect(digestMondayKey(at('2026-12-10T12:00:00Z'))).toBe('2026-12-14'); // Thu
  });
});

describe('nextDigestDays', () => {
  it('counts included days from today: on a Wednesday, Wed-Fri then Mon-Tue', () => {
    const days = nextDigestDays(at('2026-12-09T10:00:00Z'), 5, SCHEDULE).map((d) => d.dayKey);
    expect(days).toEqual(['2026-12-09', '2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15']);
  });

  it('gives the evening window as instants (winter: 15:00-23:00 UTC)', () => {
    const [day] = nextDigestDays(at('2026-12-09T10:00:00Z'), 1, SCHEDULE);
    expect(day).toEqual({ dayKey: '2026-12-09', from: at('2026-12-09T15:00:00Z'), to: at('2026-12-09T23:00:00Z') });
  });

  it('stops instead of looping when no weekday is included', () => {
    expect(nextDigestDays(at('2026-12-09T10:00:00Z'), 5, { ...SCHEDULE, weekdays: [] })).toEqual([]);
  });
});

describe('isIngestStale', () => {
  const now = at('2026-12-13T18:00:00Z');
  it('is stale when missing or unparsable', () => {
    expect(isIngestStale(null, now)).toBe(true);
    expect(isIngestStale('nope', now)).toBe(true);
  });
  it('is fresh up to 36 hours, stale after', () => {
    expect(isIngestStale('2026-12-12T06:00:00.000Z', now)).toBe(false); // exactly 36 h
    expect(isIngestStale('2026-12-12T05:59:00.000Z', now)).toBe(true);
    expect(isIngestStale('2026-12-13T03:31:00.000Z', now)).toBe(false);
  });
});

describe('planDigest', () => {
  const MONDAY = '2026-12-14';
  const SUNDAY_19 = at('2026-12-13T18:00:00Z'); // Sun 19:00 local (winter)
  const opts = { channels: ['HRT 1', 'HRT 2', 'HRT 3'], overrides: { alwaysDoc: [], alwaysShow: [] } };
  /** One documentary at 20:00 local (19:00 UTC) on each given day. */
  const docsOn = (dayKeys: string[]): Programme[] => dayKeys.map((d) => prog({ start: `${d}T19:00:00Z` }));

  function input(over: Partial<DigestPlanInput> & { weekProgrammes: Programme[] }): DigestPlanInput {
    const now = over.now ?? SUNDAY_19;
    const days = nextDigestDays(now, SCHEDULE.dayCount, SCHEDULE).map((day) => ({
      day,
      items: selectForDay(over.weekProgrammes, day, now, opts),
    }));
    return { now, mode: 'cron', schedule: SCHEDULE, sentKeys: NONE, days, stale: false, ...over };
  }
  const sentDays = (plan: ReturnType<typeof planDigest>) => plan.send.map((s) => s.day.dayKey);
  const marks = (plan: ReturnType<typeof planDigest>) => plan.send.map((s) => s.markKey);

  it('Sunday 19:00 with fresh data: sends and marks Mon-Fri, no warning', () => {
    const plan = planDigest(input({ weekProgrammes: docsOn(WINTER_WEEK) }));
    expect(sentDays(plan)).toEqual(WINTER_WEEK);
    expect(marks(plan)).toEqual(WINTER_WEEK.map((d) => digestMetaKey(MONDAY, d)));
    expect(plan).toMatchObject({ mondayKey: MONDAY, warn: false, warningKey: null, heldBack: [] });
  });

  it('resuming after Thursday with an empty Friday: no warning, Friday is sent (short line) and marked', () => {
    const sentKeys = new Set(WINTER_WEEK.slice(0, 4).map((d) => digestMetaKey(MONDAY, d)));
    const plan = planDigest(input({ weekProgrammes: docsOn(WINTER_WEEK.slice(0, 4)), sentKeys }));
    expect(plan.warn).toBe(false);
    expect(plan.send).toEqual([
      { day: expect.objectContaining({ dayKey: '2026-12-18' }), items: [], markKey: digestMetaKey(MONDAY, '2026-12-18') },
    ]);
    expect(plan.heldBack).toEqual([]);
  });

  it('a really empty week: one warning, marked; days held back; the next hour does not warn again', () => {
    const first = planDigest(input({ weekProgrammes: [] }));
    expect(first).toMatchObject({ warn: true, warningKey: digestWarningKey(MONDAY), send: [], heldBack: WINTER_WEEK });
    const next = planDigest(input({ now: at('2026-12-13T19:00:00Z'), weekProgrammes: [], sentKeys: new Set([digestWarningKey(MONDAY)]) }));
    expect(next).toMatchObject({ warn: false, warningKey: null, send: [], heldBack: WINTER_WEEK });
  });

  it('stale data: warning, days with items are still sent, empty days held back', () => {
    const plan = planDigest(input({ weekProgrammes: docsOn(['2026-12-14', '2026-12-16']), stale: true }));
    expect(plan.warn).toBe(true);
    expect(sentDays(plan)).toEqual(['2026-12-14', '2026-12-16']);
    expect(plan.heldBack).toEqual(['2026-12-15', '2026-12-17', '2026-12-18']);
  });

  it('skips days already sent', () => {
    const sentKeys = new Set(['2026-12-14', '2026-12-15'].map((d) => digestMetaKey(MONDAY, d)));
    expect(sentDays(planDigest(input({ weekProgrammes: docsOn(WINTER_WEEK), sentKeys })))).toEqual(WINTER_WEEK.slice(2));
  });

  it('force: sends everything now, marks nothing (days or warning), ignores sent keys', () => {
    const sentKeys = new Set([...WINTER_WEEK.map((d) => digestMetaKey(MONDAY, d)), digestWarningKey(MONDAY)]);
    const wed = at('2026-12-09T10:00:00Z');
    const plan = planDigest(input({ now: wed, mode: 'force', weekProgrammes: [], sentKeys, stale: true }));
    expect(plan).toMatchObject({ warn: true, warningKey: null });
    const fresh = planDigest(input({ now: wed, mode: 'force', weekProgrammes: docsOn(['2026-12-09', '2026-12-10']), sentKeys }));
    expect(sentDays(fresh)).toEqual(['2026-12-09', '2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15']);
    expect(marks(fresh).every((m) => m === null)).toBe(true);
  });

  it('cron sends nothing before digestHour or outside Sunday (not even a warning)', () => {
    for (const now of [at('2026-12-13T17:59:00Z'), at('2026-12-12T19:00:00Z'), at('2026-12-14T18:00:00Z')]) {
      expect(planDigest(input({ now, weekProgrammes: [], stale: true }))).toMatchObject({ send: [], heldBack: [], warn: false });
    }
  });
});
