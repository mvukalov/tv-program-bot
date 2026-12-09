import { describe, expect, it } from 'vitest';
import type { Notice } from '../src/core/notices';
import {
  isEmptyPlan,
  NOTICE_MAX_AGE_MS,
  planReminders,
  type PendingNotice,
  type ReminderKind,
  type ReminderStep,
  type UpcomingStar,
} from '../src/core/reminders';
import { at, MIN } from './helpers';

// Thu 10 Dec 2026, 21:40 in Zagreb (CET, UTC+1).
const START = at('2026-12-10T20:40:00Z');
const SEC = 1000;

const star = (overrides: Partial<UpcomingStar> = {}): UpcomingStar => ({
  id: '275|2026-12-10T20:40:00.000Z',
  channel: 'HRT 3',
  title: 'Izvanzemaljci',
  start: START,
  starredAt: START - 24 * 60 * MIN,
  handled: new Set<ReminderKind>(),
  ...overrides,
});

/** Reminder steps at `before` ms before START. */
const stepsAt = (before: number, s: UpcomingStar = star()): ReminderStep[] =>
  planReminders({ now: START - before, upcomingStarred: [s], notices: [] }).reminders;

const send = (kind: ReminderKind, text: string): ReminderStep => ({
  programmeId: star().id,
  kind,
  action: 'send',
  text,
});
const skip = (kind: ReminderKind, reason: 'overdue' | 'starred-late'): ReminderStep => ({
  programmeId: star().id,
  kind,
  action: 'skip',
  reason,
});

const TEXT_120 = '⏰ Za 2 sata: 21:40 · HRT 3 · Izvanzemaljci';
const TEXT_5 = '⏰ Za 5 minuta: 21:40 · HRT 3 · Izvanzemaljci';

describe('planReminders: 2-hour reminder', () => {
  it('is due at exactly 120 minutes before the start', () => {
    expect(stepsAt(120 * MIN)).toEqual([send(120, TEXT_120)]);
  });
  it('is not due yet one second earlier', () => {
    expect(stepsAt(120 * MIN + SEC)).toEqual([]);
  });
  it('still goes out at the end of its 15-minute grace', () => {
    expect(stepsAt(105 * MIN)).toEqual([send(120, TEXT_120)]);
  });
  it('is skipped (not sent) when more than 15 minutes overdue', () => {
    expect(stepsAt(105 * MIN - SEC)).toEqual([skip(120, 'overdue')]);
  });
  it('is not repeated once handled', () => {
    expect(stepsAt(119 * MIN, star({ handled: new Set([120]) }))).toEqual([]);
  });
});

describe('planReminders: 5-minute reminder', () => {
  it('is due at exactly 5 minutes before the start', () => {
    expect(stepsAt(5 * MIN, star({ handled: new Set([120]) }))).toEqual([send(5, TEXT_5)]);
  });
  it('still goes out at the end of its 3-minute grace', () => {
    expect(stepsAt(2 * MIN, star({ handled: new Set([120]) }))).toEqual([send(5, TEXT_5)]);
  });
  it('is skipped when more than 3 minutes overdue', () => {
    expect(stepsAt(2 * MIN - SEC, star({ handled: new Set([120]) }))).toEqual([skip(5, 'overdue')]);
  });
  it('is nothing once the programme has started', () => {
    expect(stepsAt(0)).toEqual([]);
    expect(stepsAt(-MIN)).toEqual([]);
  });
});

describe('planReminders: starred less than 2 hours before the start', () => {
  const late = star({ starredAt: START - 90 * MIN });

  it('skips the 2-hour reminder', () => {
    expect(stepsAt(89 * MIN, late)).toEqual([skip(120, 'overdue')]);
    expect(stepsAt(110 * MIN, star({ starredAt: START - 110 * MIN }))).toEqual([skip(120, 'starred-late')]);
  });
  it('still sends the 5-minute reminder', () => {
    expect(stepsAt(5 * MIN, star({ starredAt: START - 90 * MIN, handled: new Set([120]) }))).toEqual([send(5, TEXT_5)]);
  });
  it('sends the 5-minute reminder even when starred 3 minutes before', () => {
    expect(stepsAt(3 * MIN, star({ starredAt: START - 3 * MIN, handled: new Set([120]) }))).toEqual([send(5, TEXT_5)]);
  });
  it('sends the 2-hour reminder when starred exactly at the 2-hour mark', () => {
    expect(stepsAt(120 * MIN, star({ starredAt: START - 120 * MIN }))).toEqual([send(120, TEXT_120)]);
  });
});

describe('planReminders across consecutive minutes', () => {
  it('sends each reminder exactly once', () => {
    const handled = new Set<ReminderKind>();
    const sent: ReminderKind[] = [];
    // Every minute from 2 h 15 min before the start until it starts; the caller marks what it handled.
    for (let before = 135 * MIN; before >= 0; before -= MIN) {
      for (const step of stepsAt(before, star({ handled }))) {
        handled.add(step.kind);
        if (step.action === 'send') sent.push(step.kind);
      }
    }
    expect(sent).toEqual([120, 5]);
  });
});

describe('planReminders: notices', () => {
  const now = START - 6 * 60 * MIN;
  const moved: Notice = { kind: 'moved', title: 'Izvanzemaljci', channel: 'HRT 3', start: START, newStart: START + 2 * MIN };
  const pending = (id: number, createdAt: number, notice: Notice | null = moved): PendingNotice => ({ id, createdAt, notice });

  it('sends a fresh notice with its text, before any reminder, in id order', () => {
    const vanished: Notice = { kind: 'vanished', title: 'Priroda', channel: 'HRT 2', start: START };
    const plan = planReminders({ now, upcomingStarred: [], notices: [pending(2, now, vanished), pending(1, now)] });
    expect(plan.notices).toEqual([
      {
        id: 1,
        kind: 'moved',
        action: 'send',
        text: '🔄 Termin pomaknut: Izvanzemaljci, 21:40 → 21:42 (HRT 3). Zvjezdica je prebačena.',
      },
      {
        id: 2,
        kind: 'vanished',
        action: 'send',
        text: '⚠️ Maknuto iz rasporeda: Priroda (HRT 2, 21:40). Zvjezdica je uklonjena.',
      },
    ]);
  });
  it('still sends a notice exactly 24 hours old', () => {
    expect(planReminders({ now, upcomingStarred: [], notices: [pending(1, now - NOTICE_MAX_AGE_MS)] }).notices[0]).toMatchObject(
      { action: 'send' },
    );
  });
  it('skips a notice older than 24 hours', () => {
    expect(planReminders({ now, upcomingStarred: [], notices: [pending(1, now - NOTICE_MAX_AGE_MS - SEC)] }).notices).toEqual([
      { id: 1, action: 'skip', reason: 'expired' },
    ]);
  });
  it('skips a notice whose payload could not be read', () => {
    expect(planReminders({ now, upcomingStarred: [], notices: [pending(1, now, null)] }).notices).toEqual([
      { id: 1, action: 'skip', reason: 'malformed' },
    ]);
  });
});

describe('planReminders: idle', () => {
  it('plans nothing without starred programmes or notices', () => {
    expect(isEmptyPlan(planReminders({ now: START, upcomingStarred: [], notices: [] }))).toBe(true);
  });
  it('plans nothing for a starred programme that is not due yet', () => {
    expect(isEmptyPlan(planReminders({ now: START - 130 * MIN, upcomingStarred: [star()], notices: [] }))).toBe(true);
  });
});
