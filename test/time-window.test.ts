import { describe, expect, it } from 'vitest';
import { digestDays, selectForDay, type DigestOptions } from '../src/core/digest';
import {
  addDays,
  dayKeyOf,
  formatDayHeader,
  formatShortDate,
  formatTime,
  HOUR_MS,
  isoWeekday,
  localToUtc,
} from '../src/core/time';
import { at, prog } from './helpers';

const opts: DigestOptions = {
  daysAhead: 5,
  weekdays: [1, 2, 3, 4, 5, 6, 7],
  window: { startHour: 16, endHour: 24 },
  channels: ['HRT 1', 'HRT 2', 'HRT 3'],
  overrides: { alwaysDoc: [], alwaysShow: [] },
};

describe('Europe/Zagreb time helpers', () => {
  it('maps instants to local calendar days (winter +1, summer +2)', () => {
    expect(dayKeyOf(at('2026-12-07T22:59:00Z'))).toBe('2026-12-07');
    expect(dayKeyOf(at('2026-12-07T23:00:00Z'))).toBe('2026-12-08');
    expect(dayKeyOf(at('2026-07-01T21:59:00Z'))).toBe('2026-07-01');
    expect(dayKeyOf(at('2026-07-01T22:00:00Z'))).toBe('2026-07-02');
  });

  it('converts local wall-clock time to UTC around the spring DST switch (29 Mar 2026)', () => {
    expect(localToUtc('2026-03-28', 16)).toBe(at('2026-03-28T15:00:00Z'));
    expect(localToUtc('2026-03-29', 0)).toBe(at('2026-03-28T23:00:00Z'));
    expect(localToUtc('2026-03-29', 16)).toBe(at('2026-03-29T14:00:00Z'));
    expect(localToUtc('2026-03-29', 24)).toBe(at('2026-03-29T22:00:00Z'));
    expect(localToUtc('2026-03-30', 0) - localToUtc('2026-03-29', 0)).toBe(23 * HOUR_MS);
  });

  it('converts local wall-clock time to UTC around the autumn DST switch (25 Oct 2026)', () => {
    expect(localToUtc('2026-10-24', 16)).toBe(at('2026-10-24T14:00:00Z'));
    expect(localToUtc('2026-10-25', 16)).toBe(at('2026-10-25T15:00:00Z'));
    expect(localToUtc('2026-10-26', 0) - localToUtc('2026-10-25', 0)).toBe(25 * HOUR_MS);
  });

  it('formats times and dates in Croatian', () => {
    expect(formatTime(at('2026-12-07T18:00:00Z'))).toBe('19:00');
    expect(formatTime(at('2026-03-29T14:00:00Z'))).toBe('16:00');
    expect(formatDayHeader('2026-12-07')).toBe('Ponedjeljak, 7. 12.');
    expect(formatShortDate(at('2026-12-13T21:00:00Z'))).toBe('ned 13. 12.');
  });

  it('does calendar arithmetic across month and year ends', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(isoWeekday('2026-12-07')).toBe(1);
    expect(isoWeekday('2026-12-13')).toBe(7);
  });
});

describe('digestDays', () => {
  it('returns today plus the next 4 days with 16:00-24:00 local windows', () => {
    const days = digestDays(at('2026-12-07T17:20:00Z'), opts);
    expect(days.map((d) => d.dayKey)).toEqual(['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11']);
    expect(days[0]).toEqual({ dayKey: '2026-12-07', from: at('2026-12-07T15:00:00Z'), to: at('2026-12-07T23:00:00Z') });
  });

  it('uses the local date, not the UTC date, just after local midnight', () => {
    expect(digestDays(at('2026-12-07T23:30:00Z'), opts)[0]?.dayKey).toBe('2026-12-08');
  });

  it('applies the weekday filter', () => {
    const days = digestDays(at('2026-12-07T12:00:00Z'), { ...opts, weekdays: [1, 3] });
    expect(days.map((d) => d.dayKey)).toEqual(['2026-12-07', '2026-12-09']);
  });

  it('shifts the window across the DST change', () => {
    const days = digestDays(at('2026-03-27T10:00:00Z'), opts);
    expect(days.find((d) => d.dayKey === '2026-03-28')?.from).toBe(at('2026-03-28T15:00:00Z'));
    expect(days.find((d) => d.dayKey === '2026-03-29')?.from).toBe(at('2026-03-29T14:00:00Z'));
  });
});

describe('selectForDay', () => {
  const now = at('2026-12-08T08:00:00Z');
  const [day] = digestDays(now, opts);
  if (!day) throw new Error('no day');
  const titleAt = (local: string, minutes = 50): ReturnType<typeof prog> =>
    prog({ start: new Date(localToUtc('2026-12-08', ...splitHm(local))).toISOString(), minutes, title: local });

  it('includes starts from 16:00 to 23:59 local and excludes the edges outside', () => {
    const list = ['15:59', '16:00', '23:59', '24:00'].map((t) => titleAt(t));
    expect(selectForDay(list, day, now, opts).map((p) => p.title)).toEqual(['16:00', '23:59']);
  });

  it('excludes started programmes, non-documentaries and other channels, sorted by start', () => {
    const started = titleAt('16:30');
    const later = titleAt('21:00');
    const earlier = titleAt('18:00');
    const notDoc = { ...titleAt('19:00'), categories: ['Serija'] };
    const otherChannel = { ...titleAt('20:00'), channel: 'RTL' };
    const t = started.start + 60_000;
    expect(selectForDay([later, started, notDoc, otherChannel, earlier], day, t, opts).map((p) => p.title)).toEqual([
      '18:00',
      '21:00',
    ]);
  });
});

function splitHm(hm: string): [number, number] {
  const [h, m] = hm.split(':').map(Number);
  return [h ?? 0, m ?? 0];
}
