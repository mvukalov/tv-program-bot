import { describe, expect, it } from 'vitest';
import { parseOffsets, selectReminders, type HandledState, type StarEntry } from '../src/core/reminders';
import { at } from './helpers';

const SEC = 1000;
const MIN = 60 * SEC;
const START = at('2026-12-08T19:15:00Z');
const OFFSETS = [120, 5];

const star = (starredBefore: number, handled: Record<string, HandledState> = {}): StarEntry => ({
  id: 'p',
  starredAt: START - starredBefore,
  handled,
});
/** Decisions at `before` ms before the programme starts. */
const decide = (s: StarEntry, before: number, offsets = OFFSETS) =>
  selectReminders([s], (id) => (id === 'p' ? START : undefined), START - before, offsets);

const early = star(24 * 60 * MIN);

describe('selectReminders: 2-hour reminder boundaries', () => {
  it('sends at exactly 120:00 before start', () => {
    expect(decide(early, 120 * MIN)).toEqual([{ id: 'p', offsetMin: 120, action: 'send' }]);
  });
  it('sends at 119:59 if it has not been sent yet (e.g. first check after the boundary)', () => {
    expect(decide(early, 120 * MIN - SEC)).toEqual([{ id: 'p', offsetMin: 120, action: 'send' }]);
  });
  it('sends nothing at 120:01', () => {
    expect(decide(early, 120 * MIN + SEC)).toEqual([]);
  });
});

describe('selectReminders: 5-minute reminder boundaries', () => {
  const after2h = star(24 * 60 * MIN, { '120': 'sent' });
  it('sends at exactly 5:00 before start', () => {
    expect(decide(after2h, 5 * MIN)).toEqual([{ id: 'p', offsetMin: 5, action: 'send' }]);
  });
  it('sends at 4:59', () => {
    expect(decide(after2h, 5 * MIN - SEC)).toEqual([{ id: 'p', offsetMin: 5, action: 'send' }]);
  });
  it('sends nothing at 5:01 (2h already sent)', () => {
    expect(decide(after2h, 5 * MIN + SEC)).toEqual([]);
  });
});

describe('selectReminders: special cases', () => {
  it('skips the 2h reminder when starred less than 2h before start, but still sends the 5-min one', () => {
    const late = star(120 * MIN - SEC);
    expect(decide(late, 120 * MIN - SEC)).toEqual([
      { id: 'p', offsetMin: 120, action: 'skip', reason: 'starred-late' },
    ]);
    expect(decide(star(119 * MIN, { '120': 'skipped' }), 5 * MIN)).toEqual([{ id: 'p', offsetMin: 5, action: 'send' }]);
  });

  it('the 5-minute (last-call) reminder is sent even when starred less than 5 minutes before start', () => {
    expect(decide(star(3 * MIN), 3 * MIN)).toEqual([
      { id: 'p', offsetMin: 120, action: 'skip', reason: 'starred-late' },
      { id: 'p', offsetMin: 5, action: 'send' },
    ]);
  });

  it('starring exactly 2h before start still counts as on time', () => {
    expect(decide(star(120 * MIN), 120 * MIN)).toEqual([{ id: 'p', offsetMin: 120, action: 'send' }]);
  });

  it('never repeats a reminder that was already sent or skipped', () => {
    const both = star(24 * 60 * MIN, { '120': 'sent', '5': 'sent' });
    expect(decide(both, 1 * MIN)).toEqual([]);
    expect(decide(star(24 * 60 * MIN, { '120': 'sent' }), 60 * MIN)).toEqual([]);
  });

  it('sends nothing once the programme has started (exactly at start or later)', () => {
    expect(decide(early, 0)).toEqual([]);
    expect(decide(early, -10 * MIN)).toEqual([]);
  });

  it('when several reminders are due at once (bot was offline), sends only the nearest', () => {
    expect(decide(early, 4 * MIN)).toEqual([
      { id: 'p', offsetMin: 5, action: 'send' },
      { id: 'p', offsetMin: 120, action: 'skip', reason: 'superseded' },
    ]);
  });

  it('ignores stars whose programme is not in the guide', () => {
    expect(selectReminders([{ id: 'gone', starredAt: 0, handled: {} }], () => undefined, START, OFFSETS)).toEqual([]);
  });

  it('works with test offsets like 3,1', () => {
    expect(decide(early, 3 * MIN, [3, 1])).toEqual([{ id: 'p', offsetMin: 3, action: 'send' }]);
    expect(decide(star(60 * MIN, { '3': 'sent' }), 1 * MIN, [3, 1])).toEqual([
      { id: 'p', offsetMin: 1, action: 'send' },
    ]);
  });
});

describe('parseOffsets', () => {
  it('parses, de-duplicates and sorts descending', () => {
    expect(parseOffsets('5, 120,5')).toEqual([120, 5]);
    expect(parseOffsets('3,1')).toEqual([3, 1]);
  });
  it('rejects invalid values', () => {
    expect(() => parseOffsets('')).toThrow();
    expect(() => parseOffsets('120,abc')).toThrow();
    expect(() => parseOffsets('0')).toThrow();
    expect(() => parseOffsets('2.5')).toThrow();
  });
});
