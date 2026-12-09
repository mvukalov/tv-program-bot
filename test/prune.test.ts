import { describe, expect, it } from 'vitest';
import {
  planPrune,
  planStarChanges,
  PRUNE_GUARD_MIN_EXISTING,
  PRUNE_GUARD_MIN_SHARE,
  pruneRange,
  zagrebDayRange,
  type PrunePlan,
  type StoredRow,
} from '../src/core/prune';
import { dayKeyOf } from '../src/core/time';
import type { Programme } from '../src/core/types';
import { at, MIN, prog } from './helpers';

const HRT1 = { channel: 'HRT 1', channelId: '274913832105' };
const HRT2 = { channel: 'HRT 2', channelId: '276770344331' };

const stored = (p: Programme, starred = false): StoredRow => ({
  id: p.id,
  channel: p.channel,
  start: p.start,
  title: p.title,
  starred,
});

/** Tue 8 Dec 2026 evening on HRT 2, every 30 minutes from 19:00 local (18:00 UTC). */
const tuesdayHrt2 = (count: number, shiftMin = 0): Programme[] =>
  Array.from({ length: count }, (_, i) => {
    const minutes = 18 * 60 + i * 30 + shiftMin;
    const iso = `2026-12-08T${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}:00Z`;
    return prog({ ...HRT2, start: iso, minutes: 25 });
  });

describe('zagrebDayRange', () => {
  it('is 24 hours in winter (UTC+1)', () => {
    expect(zagrebDayRange('2026-12-08')).toEqual({ from: at('2026-12-07T23:00:00Z'), to: at('2026-12-08T23:00:00Z') });
  });

  it('is 24 hours in summer (UTC+2)', () => {
    expect(zagrebDayRange('2026-07-01')).toEqual({ from: at('2026-06-30T22:00:00Z'), to: at('2026-07-01T22:00:00Z') });
  });

  it('is 23 hours on the spring DST day (Sun 29 Mar 2026)', () => {
    const r = zagrebDayRange('2026-03-29');
    expect(r).toEqual({ from: at('2026-03-28T23:00:00Z'), to: at('2026-03-29T22:00:00Z') });
    expect(zagrebDayRange('2026-03-30').from).toBe(r.to);
  });

  it('is 25 hours on the autumn DST day (Sun 25 Oct 2026)', () => {
    const r = zagrebDayRange('2026-10-25');
    expect(r).toEqual({ from: at('2026-10-24T22:00:00Z'), to: at('2026-10-25T23:00:00Z') });
    expect(zagrebDayRange('2026-10-24').to).toBe(r.from);
  });
});

describe('pruneRange', () => {
  it('is null for an empty payload', () => {
    expect(pruneRange([])).toBeNull();
  });

  it('covers every Zagreb day of the payload, from first to last', () => {
    const payload = [
      prog({ ...HRT1, start: '2026-12-10T19:00:00Z' }),
      prog({ ...HRT1, start: '2026-12-08T22:30:00Z' }), // 23:30 local, still Tue
    ];
    expect(pruneRange(payload)).toEqual({ from: at('2026-12-07T23:00:00Z'), to: at('2026-12-10T23:00:00Z') });
  });
});

describe('planPrune', () => {
  it('deletes stale twins whose start time moved', () => {
    const old = tuesdayHrt2(4);
    const shifted = tuesdayHrt2(4, 3);
    const plan = planPrune(shifted, [...old, ...shifted].map((p) => stored(p)));
    expect(plan.deleteIds).toEqual(old.map((p) => p.id).sort());
    expect(plan.skipped).toEqual([]);
  });

  it('keeps starred rows even when the payload no longer has them', () => {
    const old = tuesdayHrt2(4);
    const shifted = tuesdayHrt2(4, 3);
    const plan = planPrune(shifted, [
      stored(old[0]!, true),
      ...old.slice(1).map((p) => stored(p)),
      ...shifted.map((p) => stored(p)),
    ]);
    expect(plan.deleteIds).not.toContain(old[0]!.id);
    expect(plan.deleteIds).toHaveLength(3);
  });

  it('never touches a (channel, day) pair absent from the payload', () => {
    const hrt2 = tuesdayHrt2(3);
    const hrt1Same = prog({ ...HRT1, start: '2026-12-08T19:00:00Z' }); // same day, other channel
    const hrt2Wed = prog({ ...HRT2, start: '2026-12-09T19:00:00Z' }); // same channel, other day
    const plan = planPrune(hrt2, [...hrt2, hrt1Same, hrt2Wed].map((p) => stored(p)));
    expect(plan.deleteIds).toEqual([]);
  });

  it('assigns rows to the Zagreb day, not the UTC day', () => {
    // 23:30 UTC Tue is 00:30 local Wed: a different pair than the Tuesday payload.
    const payload = tuesdayHrt2(2);
    const lateUtc = prog({ ...HRT2, start: '2026-12-08T23:30:00Z' });
    expect(planPrune(payload, [...payload, lateUtc].map((p) => stored(p))).deleteIds).toEqual([]);
  });

  it('skips a pair when the payload has under 50% of 6+ stored rows', () => {
    const storedRows = tuesdayHrt2(8); // 8 stored
    const payload = storedRows.slice(0, 3); // 3 < 4
    const plan = planPrune(payload, storedRows.map((p) => stored(p)));
    expect(plan.deleteIds).toEqual([]);
    expect(plan.skipped).toEqual(['HRT 2 2026-12-08']);
  });

  it('prunes at exactly 50% of the stored rows', () => {
    const storedRows = tuesdayHrt2(8);
    const plan = planPrune(storedRows.slice(0, 4), storedRows.map((p) => stored(p)));
    expect(plan.deleteIds).toHaveLength(4);
    expect(plan.skipped).toEqual([]);
  });

  it('does not apply the guard below 6 stored rows', () => {
    const storedRows = tuesdayHrt2(5);
    const plan = planPrune(storedRows.slice(0, 1), storedRows.map((p) => stored(p)));
    expect(plan.deleteIds).toHaveLength(4);
    expect(plan.skipped).toEqual([]);
  });

  it('guards each pair on its own', () => {
    const hrt2 = tuesdayHrt2(8);
    const hrt1Old = prog({ ...HRT1, start: '2026-12-08T19:00:00Z' });
    const hrt1New = prog({ ...HRT1, start: '2026-12-08T19:04:00Z' });
    const plan = planPrune([hrt2[0]!, hrt1New], [...hrt2, hrt1Old, hrt1New].map((p) => stored(p)));
    expect(plan.deleteIds).toEqual([hrt1Old.id]);
    expect(plan.skipped).toEqual(['HRT 2 2026-12-08']);
  });

  it('is idempotent: after the deletes, the same payload plans nothing', () => {
    const old = tuesdayHrt2(4);
    const shifted = tuesdayHrt2(4, 3);
    const first = planPrune(shifted, [...old, ...shifted].map((p) => stored(p)));
    const remaining = [...old, ...shifted].filter((p) => !first.deleteIds.includes(p.id));
    expect(planPrune(shifted, remaining.map((p) => stored(p)))).toEqual({ deleteIds: [], skipped: [] });
  });
});

/** The first, straightforward planPrune: one dayKeyOf (Intl) call per payload programme and per stored row. */
function referencePlanPrune(payload: readonly Programme[], storedRows: readonly StoredRow[]): PrunePlan {
  const key = (channel: string, ms: number): string => `${channel} ${dayKeyOf(ms)}`;
  const payloadIds = new Map<string, Set<string>>();
  for (const p of payload) {
    const k = key(p.channel, p.start);
    payloadIds.set(k, (payloadIds.get(k) ?? new Set()).add(p.id));
  }
  const byPair = new Map<string, StoredRow[]>();
  for (const row of storedRows) {
    const k = key(row.channel, row.start);
    if (payloadIds.has(k)) byPair.set(k, [...(byPair.get(k) ?? []), row]);
  }
  const deleteIds: string[] = [];
  const skipped: string[] = [];
  for (const [k, rows] of byPair) {
    const ids = payloadIds.get(k) ?? new Set<string>();
    if (rows.length >= PRUNE_GUARD_MIN_EXISTING && ids.size < rows.length * PRUNE_GUARD_MIN_SHARE) skipped.push(k);
    else for (const row of rows) if (!ids.has(row.id) && !row.starred) deleteIds.push(row.id);
  }
  return { deleteIds: deleteIds.sort(), skipped: skipped.sort() };
}

/** Deterministic PRNG (mulberry32), so the sample is the same on every run. */
function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('planPrune equals the reference implementation', () => {
  const CHANNELS = [HRT1, HRT2, { channel: 'HRT 3', channelId: '276771368111' }];

  /**
   * A payload and its stored rows around one centre instant: programmes every few minutes over ~3 local days on
   * random channels, some shifted (stale twins), some dropped from the payload, some starred, and stored rows
   * outside the payload's days. Large dropped shares trigger the guard.
   */
  function scenario(centre: number, seed: number): { payload: Programme[]; stored: StoredRow[] } {
    const rand = rng(seed);
    const payload: Programme[] = [];
    const storedRows: StoredRow[] = [];
    const dropShare = rand() < 0.3 ? 0.7 : 0.15;
    for (let t = centre - 36 * 60 * MIN; t < centre + 36 * 60 * MIN; t += Math.floor(5 + rand() * 40) * MIN) {
      const ch = CHANNELS[Math.floor(rand() * CHANNELS.length)]!;
      const p = prog({ ...ch, start: new Date(t).toISOString(), minutes: 20 });
      const inPayload = rand() >= dropShare;
      if (inPayload) payload.push(p);
      storedRows.push(stored(p, rand() < 0.05));
      if (rand() < 0.2) {
        // Stale twin: the same programme stored earlier with a start a few minutes off.
        const twin = prog({ ...ch, start: new Date(t - Math.floor(1 + rand() * 6) * MIN).toISOString(), minutes: 20 });
        storedRows.push(stored(twin, rand() < 0.1));
      }
    }
    return { payload, stored: storedRows };
  }

  const CENTRES: [string, string][] = [
    ['spring DST day, Sun 29 Mar 2026 (02:00 -> 03:00)', '2026-03-29T01:00:00Z'],
    ['autumn DST day, Sun 25 Oct 2026 (03:00 -> 02:00)', '2026-10-25T01:00:00Z'],
    ['local midnight in winter', '2026-12-08T23:00:00Z'],
    ['local midnight in summer', '2026-07-01T22:00:00Z'],
  ];

  it.each(CENTRES)('%s: 200 random scenarios', (_label, centreIso) => {
    let checked = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const { payload, stored: storedRows } = scenario(at(centreIso), seed);
      expect(planPrune(payload, storedRows)).toEqual(referencePlanPrune(payload, storedRows));
      checked += storedRows.length;
    }
    expect(checked).toBeGreaterThan(10_000);
  });

  it('matches every 15 minutes through 2026, one programme per payload, with neighbours stored', () => {
    for (let t = at('2026-01-01T00:00:00Z'); t < at('2027-01-01T00:00:00Z'); t += 15 * MIN) {
      const p = prog({ ...HRT1, start: new Date(t).toISOString() });
      const around = [-60, -1, 1, 60].map((d) => prog({ ...HRT1, start: new Date(t + d * MIN).toISOString() }));
      const storedRows = [p, ...around].map((x) => stored(x));
      expect(planPrune([p], storedRows)).toEqual(referencePlanPrune([p], storedRows));
    }
  });

  it('pruneRange matches the per-programme day keys across both DST days', () => {
    for (const centre of ['2026-03-29T01:00:00Z', '2026-10-25T01:00:00Z']) {
      const { payload } = scenario(at(centre), 7);
      const days = [...new Set(payload.map((p) => dayKeyOf(p.start)))].sort();
      expect(pruneRange(payload)).toEqual({
        from: zagrebDayRange(days[0]!).from,
        to: zagrebDayRange(days[days.length - 1]!).to,
      });
    }
  });
});

describe('planStarChanges (twin matching)', () => {
  // Tue 8 Dec 2026, 06:00 UTC: everything in the evening is still upcoming.
  const now = at('2026-12-08T06:00:00Z');
  const title = 'Izvanzemaljci: Ponovno otvoreni dosjei';
  const starredOld = prog({ ...HRT2, title, start: '2026-12-08T20:40:00Z' });
  const other = prog({ ...HRT2, title: 'Priroda', start: '2026-12-08T18:00:00Z' });

  /** Runs planPrune first, exactly as /ingest does, and hands its skipped pairs on. */
  const changes = (payload: Programme[], storedRows: StoredRow[], at = now) =>
    planStarChanges(payload, storedRows, planPrune(payload, storedRows).skipped, at);

  it('moves the star to a twin shifted within 10 minutes and records a moved notice', () => {
    const twin = prog({ ...HRT2, title: 'izvanzemaljci:  ponovno otvoreni DOSJEI', start: '2026-12-08T20:50:00Z' });
    expect(changes([other, twin], [stored(other), stored(starredOld, true)])).toEqual({
      moves: [
        {
          fromId: starredOld.id,
          toId: twin.id,
          notice: { kind: 'moved', title, channel: 'HRT 2', start: starredOld.start, newStart: twin.start },
        },
      ],
      vanished: [],
    });
  });

  it('picks the nearest of two candidates', () => {
    const far = prog({ ...HRT2, title, start: '2026-12-08T20:34:00Z' });
    const near = prog({ ...HRT2, title, start: '2026-12-08T20:42:00Z' });
    expect(changes([far, near], [stored(starredOld, true)]).moves.map((m) => m.toId)).toEqual([near.id]);
  });

  it('picks the earlier candidate on a tie', () => {
    const before = prog({ ...HRT2, title, start: '2026-12-08T20:37:00Z' });
    const after = prog({ ...HRT2, title, start: '2026-12-08T20:43:00Z' });
    expect(changes([after, before], [stored(starredOld, true)]).moves.map((m) => m.toId)).toEqual([before.id]);
  });

  it('gives one twin to one star only', () => {
    const secondOld = prog({ ...HRT2, title, start: '2026-12-08T20:44:00Z' });
    const twin = prog({ ...HRT2, title, start: '2026-12-08T20:42:00Z' });
    const result = changes([twin], [stored(starredOld, true), stored(secondOld, true)]);
    expect(result.moves.map((m) => [m.fromId, m.toId])).toEqual([[starredOld.id, twin.id]]);
    expect(result.vanished.map((v) => v.id)).toEqual([secondOld.id]);
  });

  it('does not match a shift of more than 10 minutes', () => {
    const tooFar = prog({ ...HRT2, title, start: '2026-12-08T20:51:00Z' });
    expect(changes([tooFar], [stored(starredOld, true)]).moves).toEqual([]);
  });

  it('does not match a different title', () => {
    const differentTitle = prog({ ...HRT2, title: 'Izvanzemaljci: Novi slučajevi', start: '2026-12-08T20:42:00Z' });
    const result = changes([differentTitle], [stored(starredOld, true)]);
    expect(result.moves).toEqual([]);
    expect(result.vanished.map((v) => v.id)).toEqual([starredOld.id]);
  });

  it('does not match the same title on another channel, and leaves that pair alone', () => {
    const otherChannel = prog({ ...HRT1, title, start: '2026-12-08T20:42:00Z' });
    expect(changes([otherChannel], [stored(starredOld, true)])).toEqual({ moves: [], vanished: [] });
  });

  it('records a vanished notice when there is no twin', () => {
    expect(changes([other], [stored(other), stored(starredOld, true)])).toEqual({
      moves: [],
      vanished: [{ id: starredOld.id, notice: { kind: 'vanished', title, channel: 'HRT 2', start: starredOld.start } }],
    });
  });

  it('announces nothing for a pair skipped by the share guard', () => {
    const day = tuesdayHrt2(PRUNE_GUARD_MIN_EXISTING);
    const storedRows = [...day.map((p) => stored(p)), stored(starredOld, true)];
    expect(planPrune(day.slice(0, 2), storedRows).skipped).toEqual(['HRT 2 2026-12-08']);
    expect(changes(day.slice(0, 2), storedRows)).toEqual({ moves: [], vanished: [] });
  });

  it('announces nothing for a pair without rows in the payload (another day of the same channel)', () => {
    const wednesday = prog({ ...HRT2, title: 'Priroda', start: '2026-12-09T18:00:00Z' });
    expect(changes([wednesday], [stored(wednesday), stored(starredOld, true)])).toEqual({ moves: [], vanished: [] });
  });

  it('ignores a starred programme that has already started', () => {
    const twin = prog({ ...HRT2, title, start: '2026-12-08T20:42:00Z' });
    expect(changes([twin], [stored(starredOld, true)], starredOld.start)).toEqual({ moves: [], vanished: [] });
  });

  it('ignores unstarred rows and starred rows still in the payload', () => {
    const missing = prog({ ...HRT2, title: 'Nestalo', start: '2026-12-08T19:00:00Z' });
    expect(changes([starredOld], [stored(starredOld, true), stored(missing)])).toEqual({ moves: [], vanished: [] });
  });
});
