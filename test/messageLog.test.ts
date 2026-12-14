import { describe, expect, it } from 'vitest';
import { chunks, hourlyTask, navigationTarget } from '../src/core/messageLog';
import { HOUR_MS } from '../src/core/time';
import { at } from './helpers';

/** The UTC hours of [from, from + hours) at which the hourly cron does `task`. */
const hoursWith = (task: string, from: string, hours: number): string[] =>
  Array.from({ length: hours }, (_, i) => at(from) + i * HOUR_MS)
    .filter((ms) => hourlyTask(ms, 19) === task)
    .map((ms) => new Date(ms).toISOString().slice(0, 13));

describe('hourlyTask', () => {
  it('cleans up once a day at midnight Zagreb, winter and summer', () => {
    expect(hoursWith('cleanup', '2026-12-14T00:00:00Z', 48)).toEqual(['2026-12-14T23', '2026-12-15T23']);
    expect(hoursWith('cleanup', '2026-07-01T00:00:00Z', 48)).toEqual(['2026-07-01T22', '2026-07-02T22']);
  });

  it('runs the digest on Sunday from digestHour to midnight only', () => {
    // The whole week from Monday 7 Dec to Sunday 13 Dec 2026.
    expect(hoursWith('weekly', '2026-12-07T00:00:00Z', 7 * 24)).toEqual([
      '2026-12-13T18',
      '2026-12-13T19',
      '2026-12-13T20',
      '2026-12-13T21',
      '2026-12-13T22',
    ]);
  });

  it('spring clock change (Sunday 28 Mar 2027): one cleanup per day, digest from 19:00 summer time', () => {
    expect(hoursWith('cleanup', '2027-03-27T12:00:00Z', 48)).toEqual(['2027-03-27T23', '2027-03-28T22']);
    expect(hoursWith('weekly', '2027-03-27T12:00:00Z', 48)[0]).toBe('2027-03-28T17');
  });

  it('autumn clock change (Sunday 25 Oct 2026): one cleanup per day, digest from 19:00 winter time', () => {
    expect(hoursWith('cleanup', '2026-10-24T12:00:00Z', 48)).toEqual(['2026-10-24T22', '2026-10-25T23']);
    expect(hoursWith('weekly', '2026-10-24T12:00:00Z', 48)[0]).toBe('2026-10-25T18');
  });

  it('a cron that starts late in its hour decides the same', () => {
    expect(hourlyTask(at('2026-12-14T23:59:59Z'), 19)).toBe('cleanup');
    expect(hourlyTask(at('2026-12-15T00:00:00Z'), 19)).toBe('none');
  });
});

describe('navigationTarget', () => {
  const mon = { forDate: '2026-12-14', telegramMessageId: 10 };
  const tue = { forDate: '2026-12-15', telegramMessageId: 20 };

  it('is the first day, only when every day has a heading', () => {
    expect(navigationTarget([tue, mon], ['2026-12-14', '2026-12-15'])).toBe(10);
    expect(navigationTarget([mon], ['2026-12-14', '2026-12-15'])).toBeNull();
    expect(navigationTarget([], ['2026-12-14'])).toBeNull();
    expect(navigationTarget([mon], [])).toBeNull();
  });

  it('the newest heading of a day wins, in any order', () => {
    const newer = { ...mon, telegramMessageId: 30 };
    expect(navigationTarget([mon, newer], ['2026-12-14'])).toBe(30);
    expect(navigationTarget([newer, mon], ['2026-12-14'])).toBe(30);
  });
});

describe('chunks', () => {
  it('splits in order without empty parts', () => {
    expect(chunks([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunks([1, 2], 2)).toEqual([[1, 2]]);
    expect(chunks([], 2)).toEqual([]);
  });
});
