import { describe, expect, it } from 'vitest';
import { parseWeekdays } from '../src/core/config';
import { classify } from '../src/core/classify';
import { dedupe } from '../src/core/dedupe';
import { isInWindow, windowFilter } from '../src/core/digest';
import {
  descriptionShares,
  fromIngestProgramme,
  groupByChannelDay,
  groupByLocalDay,
  IngestPayloadSchema,
  MAX_INGEST_PROGRAMMES,
  passesRule1,
  ProgrammeRowSchema,
  rowToProgramme,
  selectForIngest,
  toIngestProgramme,
  toProgrammeRow,
  type ClassifiedProgramme,
  type IngestDay,
  type IngestRules,
} from '../src/core/ingest';
import { dayKeyOf, isoWeekday, isoWeekdayOf, localToUtc } from '../src/core/time';
import type { Programme } from '../src/core/types';
import { at, MIN, prog } from './helpers';

const MON_FRI = [1, 2, 3, 4, 5];
const WINDOW = { startHour: 16, endHour: 24 };

describe('isInWindow (Europe/Zagreb, Mon-Fri 16:00-23:59)', () => {
  const inWin = (iso: string): boolean => isInWindow(at(iso), MON_FRI, WINDOW);

  it('uses local winter time (UTC+1): Tue 8 Dec 2026', () => {
    expect(inWin('2026-12-08T14:59:00Z')).toBe(false); // 15:59 local
    expect(inWin('2026-12-08T15:00:00Z')).toBe(true); // 16:00 local
    expect(inWin('2026-12-08T22:59:00Z')).toBe(true); // 23:59 local
    expect(inWin('2026-12-08T23:00:00Z')).toBe(false); // 00:00 Wed local
  });

  it('uses local summer time (UTC+2): Wed 1 Jul 2026', () => {
    expect(inWin('2026-07-01T13:59:00Z')).toBe(false); // 15:59 local
    expect(inWin('2026-07-01T14:00:00Z')).toBe(true); // 16:00 local
    expect(inWin('2026-07-01T21:59:00Z')).toBe(true); // 23:59 local
    expect(inWin('2026-07-01T22:00:00Z')).toBe(false); // 00:00 Thu local
  });

  it('handles the autumn DST switch (Sun 31 Oct 2027): Fri before in CEST, Mon after in CET', () => {
    // 31 Oct 2027 (Sun) switches back to winter time; Fri 29 Oct is still summer, Mon 1 Nov is winter.
    expect(inWin('2027-10-29T14:00:00Z')).toBe(true); // Fri 16:00 CEST
    expect(inWin('2027-10-29T13:30:00Z')).toBe(false); // Fri 15:30 CEST
    expect(inWin('2027-11-01T15:00:00Z')).toBe(true); // Mon 16:00 CET
    expect(inWin('2027-11-01T14:30:00Z')).toBe(false); // Mon 15:30 CET, would be 16:30 under summer time
  });

  it('handles the spring DST switch: Mon 30 Mar 2026 after Sun 29 Mar', () => {
    expect(inWin('2026-03-27T15:00:00Z')).toBe(true); // Fri 16:00 CET
    expect(inWin('2026-03-30T14:00:00Z')).toBe(true); // Mon 16:00 CEST
    expect(inWin('2026-03-30T14:30:00Z')).toBe(true);
    expect(inWin('2026-03-30T13:59:00Z')).toBe(false); // Mon 15:59 CEST
  });

  it('decides the weekday in local time, not UTC', () => {
    // Fri 23:30 local is Fri 22:30 UTC: in. Sun 23:30 UTC is already Mon 00:30 local: out (after midnight).
    expect(inWin('2026-12-11T22:30:00Z')).toBe(true);
    expect(inWin('2026-12-13T23:30:00Z')).toBe(false);
    // Saturday and Sunday evenings are excluded.
    expect(inWin('2026-12-12T19:00:00Z')).toBe(false);
    expect(inWin('2026-12-13T19:00:00Z')).toBe(false);
  });
});

describe('isInWindow equivalence with the instant-based formula', () => {
  /** The pre-optimisation definition: start in [localToUtc(day, startHour), localToUtc(day, endHour)). */
  const reference = (start: number, weekdays: readonly number[], window: typeof WINDOW): boolean => {
    const dayKey = dayKeyOf(start);
    if (!weekdays.includes(isoWeekday(dayKey))) return false;
    return start >= localToUtc(dayKey, window.startHour) && start < localToUtc(dayKey, window.endHour);
  };

  it('maps getUTCDay Sunday 0 to ISO 7 and Monday to 1', () => {
    expect(isoWeekdayOf(2026, 12, 13)).toBe(7); // Sunday
    expect(isoWeekdayOf(2026, 12, 14)).toBe(1); // Monday
    expect(isoWeekdayOf(2026, 12, 12)).toBe(6); // Saturday
  });

  it('matches every 15 minutes through 2026-2027 (both DST switches each year), Mon-Fri and Sunday-only', () => {
    const SUNDAY_ONLY = [7];
    const step = 15 * MIN;
    const end = at('2028-01-01T00:00:00Z');
    let checked = 0;
    let sundayHits = 0;
    const mismatches: string[] = [];
    for (let t = at('2026-01-01T00:00:00Z'); t < end; t += step) {
      for (const weekdays of [MON_FRI, SUNDAY_ONLY]) {
        const got = isInWindow(t, weekdays, WINDOW);
        if (got !== reference(t, weekdays, WINDOW)) mismatches.push(`${new Date(t).toISOString()} [${weekdays.join(',')}]`);
        if (got && weekdays === SUNDAY_ONLY) sundayHits++;
        checked++;
      }
    }
    expect(mismatches.slice(0, 5)).toEqual([]);
    expect(checked).toBe(2 * 730 * 96); // 2 weekday sets x 730 days x 96 quarter hours
    // Sunday evenings (ISO 7) are actually selected: 104 Sundays in 2026-2027 x 32 quarter hours from 16:00 to 24:00.
    expect(sundayHits).toBe(104 * 32);
  });
});

describe('parseWeekdays', () => {
  it('parses, dedupes and sorts', () => {
    expect(parseWeekdays('5, 1,2,3,4,1')).toEqual([1, 2, 3, 4, 5]);
  });
  it('rejects values outside 1-7 and empty input', () => {
    expect(() => parseWeekdays('0,1')).toThrow();
    expect(() => parseWeekdays('8')).toThrow();
    expect(() => parseWeekdays('mon')).toThrow();
    expect(() => parseWeekdays('')).toThrow();
  });
});

const rules: IngestRules = {
  channels: ['HRT 1', 'HRT 2', 'HRT 3'],
  weekdays: MON_FRI,
  window: WINDOW,
  overrides: { alwaysDoc: ['Zov divljine'], alwaysShow: ['Plodovi Plodova'] },
};

describe('selectForIngest', () => {
  it('dedupes, keeps only rule-1 programmes and classifies all kinds', () => {
    const doc = prog({ start: '2026-12-08T19:15:00Z', minutes: 50 });
    const docDuplicate = prog({ start: '2026-12-08T19:15:00Z', minutes: 45 });
    const film = prog({ start: '2026-12-08T20:15:00Z', minutes: 100, title: 'Bosonoga kontesa, film', categories: ['Film'] });
    const show = prog({ start: '2026-12-08T17:00:00Z', minutes: 30, title: 'Plodovi Plodova' });
    const morning = prog({ start: '2026-12-08T08:00:00Z' });
    const otherChannel = prog({ start: '2026-12-08T19:00:00Z', channel: 'HRT 4', channelId: '276770344339' });
    const saturday = prog({ start: '2026-12-12T19:00:00Z' });

    const result = selectForIngest([doc, docDuplicate, film, show, morning, otherChannel, saturday], rules);
    expect(result.map((r) => [r.programme.title, r.kind])).toEqual([
      ['Plodovi Plodova', 'show'],
      ['Nacionalni parkovi iz zraka', 'documentary'],
      ['Bosonoga kontesa, film', 'film'],
    ]);
  });
});

describe('selectForIngest with the per-hour cache equals the reference', () => {
  /** The uncached definition: passesRule1 (one Intl call per programme). */
  const reference = (programmes: readonly Programme[], r: IngestRules): ClassifiedProgramme[] =>
    dedupe(programmes)
      .filter((p) => passesRule1(p, r))
      .map((programme) => ({ programme, kind: classify(programme, r.overrides) }));

  const SUNDAY_ONLY: IngestRules = { ...rules, weekdays: [7] };

  it('windowFilter matches isInWindow every 7 minutes through 2026 (both DST days), Mon-Fri and Sunday-only', () => {
    for (const weekdays of [MON_FRI, [7]]) {
      const cached = windowFilter(weekdays, WINDOW);
      for (let t = at('2026-01-01T00:00:00Z'); t < at('2027-01-01T00:00:00Z'); t += 7 * MIN) {
        expect(cached(t), new Date(t).toISOString()).toBe(isInWindow(t, weekdays, WINDOW));
      }
    }
  });

  /** Programmes at irregular minutes over 3 local days around a centre, on configured and other channels. */
  function sample(centre: number, seed: number): Programme[] {
    let a = seed;
    const rand = (): number => {
      a = (a * 1103515245 + 12345) % 2147483648;
      return a / 2147483648;
    };
    const channels = [
      { channel: 'HRT 1', channelId: '274913832105' },
      { channel: 'HRT 2', channelId: '276770344331' },
      { channel: 'HRT 3', channelId: '276771368111' },
      { channel: 'HRT 4', channelId: '276770344339' },
    ];
    const out: Programme[] = [];
    for (let t = centre - 36 * 60 * MIN; t < centre + 36 * 60 * MIN; t += Math.floor(1 + rand() * 30) * MIN) {
      const ch = channels[Math.floor(rand() * channels.length)]!;
      out.push(prog({ ...ch, start: new Date(t).toISOString(), minutes: 10 + Math.floor(rand() * 90) }));
    }
    return out;
  }

  it.each([
    ['spring DST, Sun 29 Mar 2026', '2026-03-29T01:00:00Z'],
    ['autumn DST, Sun 25 Oct 2026', '2026-10-25T01:00:00Z'],
    ['winter week, Tue 8 Dec 2026', '2026-12-08T18:00:00Z'],
    ['summer week, Wed 1 Jul 2026', '2026-07-01T18:00:00Z'],
  ])('%s: 100 random samples, Mon-Fri and Sunday-only', (_label, centreIso) => {
    for (let seed = 1; seed <= 100; seed++) {
      const programmes = sample(at(centreIso), seed);
      for (const r of [rules, SUNDAY_ONLY]) {
        expect(selectForIngest(programmes, r)).toEqual(reference(programmes, r));
      }
    }
  });
});

describe('groupByLocalDay', () => {
  const doc = (start: string, channel = 'HRT 2', channelId = '276770344331'): ClassifiedProgramme => ({
    programme: prog({ start, channel, channelId }),
    kind: 'documentary',
  });
  const shape = (days: IngestDay[]): [string, string[]][] =>
    days.map((d) => [d.dayKey, d.items.map((s) => new Date(s.programme.start).toISOString())]);

  it('groups by Zagreb day, days ascending, programmes in start order within a day', () => {
    const input = [
      doc('2026-12-09T19:00:00Z'),
      doc('2026-12-08T20:00:00Z'),
      doc('2026-12-08T17:00:00Z', 'HRT 1', '274913832105'),
      doc('2026-12-08T17:00:00Z'),
    ];
    const days = groupByLocalDay(input);
    expect(shape(days)).toEqual([
      ['2026-12-08', ['2026-12-08T17:00:00.000Z', '2026-12-08T17:00:00.000Z', '2026-12-08T20:00:00.000Z']],
      ['2026-12-09', ['2026-12-09T19:00:00.000Z']],
    ]);
    // Same start: compareProgrammes orders by channel name.
    expect(days[0]?.items.map((s) => s.programme.channel).slice(0, 2)).toEqual(['HRT 1', 'HRT 2']);
  });

  it('splits at local midnight in winter (UTC+1) and summer (UTC+2)', () => {
    expect(groupByLocalDay([doc('2026-12-08T22:59:00Z'), doc('2026-12-08T23:00:00Z')]).map((d) => d.dayKey)).toEqual([
      '2026-12-08',
      '2026-12-09',
    ]);
    expect(groupByLocalDay([doc('2026-07-01T21:59:00Z'), doc('2026-07-01T22:00:00Z')]).map((d) => d.dayKey)).toEqual([
      '2026-07-01',
      '2026-07-02',
    ]);
  });

  it('handles the spring DST switch (Sun 29 Mar 2026: 23:30 CEST is Sunday, 00:30 CEST is Monday)', () => {
    const days = groupByLocalDay([doc('2026-03-29T21:30:00Z'), doc('2026-03-29T22:30:00Z')]);
    expect(days.map((d) => d.dayKey)).toEqual(['2026-03-29', '2026-03-30']);
  });

  it('handles the autumn DST switch (Sun 25 Oct 2026: 23:30 CET is Sunday, 00:30 CET is Monday)', () => {
    const days = groupByLocalDay([doc('2026-10-25T22:30:00Z'), doc('2026-10-25T23:30:00Z')]);
    expect(days.map((d) => d.dayKey)).toEqual(['2026-10-25', '2026-10-26']);
  });

  it('returns an empty list for empty input', () => {
    expect(groupByLocalDay([])).toEqual([]);
  });

  it('keeps every programme exactly once: the per-day counts add up to the input', () => {
    const input = Array.from({ length: 60 }, (_, i) =>
      doc(new Date(at('2026-12-07T15:00:00Z') + i * 157 * MIN).toISOString()),
    );
    const days = groupByLocalDay(input);
    expect(days.reduce((n, d) => n + d.items.length, 0)).toBe(input.length);
    expect(new Set(days.flatMap((d) => d.items.map((s) => s.programme.id))).size).toBe(input.length);
  });
});

describe('ingest payload', () => {
  const p = prog({ start: '2026-12-08T19:15:00Z', minutes: 50, categories: ['Dokumentarni', 'Priroda'] });

  it('round-trips a programme through the JSON payload with UTC ISO times', () => {
    const item = toIngestProgramme(p);
    expect(item.start).toBe('2026-12-08T19:15:00.000Z');
    expect(item.stop).toBe('2026-12-08T20:05:00.000Z');
    const parsed = IngestPayloadSchema.parse(JSON.parse(JSON.stringify({ programmes: [item] })));
    const back = parsed.programmes[0];
    expect(back && fromIngestProgramme(back)).toEqual(p);
  });

  it('uses "channel|start_utc" as id', () => {
    expect(p.id).toBe('276770344331|2026-12-08T19:15:00.000Z');
  });

  it('rejects local-offset times, missing fields, stop before start and oversized payloads', () => {
    const item = toIngestProgramme(p);
    const bad = (programmes: unknown[]): boolean => IngestPayloadSchema.safeParse({ programmes }).success;
    expect(bad([{ ...item, start: '2026-12-08T20:15:00+01:00' }])).toBe(false);
    expect(bad([{ ...item, start: '20261208191500 +0000' }])).toBe(false);
    expect(bad([{ ...item, channelId: undefined }])).toBe(false);
    expect(bad([{ ...item, stop: '2026-12-08T19:00:00.000Z' }])).toBe(false);
    expect(bad(Array.from({ length: MAX_INGEST_PROGRAMMES + 1 }, () => item))).toBe(false);
    expect(IngestPayloadSchema.safeParse({}).success).toBe(false);
    expect(bad([item])).toBe(true);
  });
});

describe('toProgrammeRow', () => {
  it('stores UTC ISO times, JSON genres, whole-minute duration and the kind', () => {
    const p = prog({ start: '2026-12-08T19:15:00Z', minutes: 46, categories: ['Dokumentarni'] });
    expect(toProgrammeRow({ programme: p, kind: 'documentary' }, at('2026-12-08T04:00:00Z'))).toEqual({
      id: '276770344331|2026-12-08T19:15:00.000Z',
      channel: 'HRT 2',
      start_utc: '2026-12-08T19:15:00.000Z',
      end_utc: '2026-12-08T20:01:00.000Z',
      title: 'Nacionalni parkovi iz zraka',
      description: 'Opis emisije.',
      genres: '["Dokumentarni"]',
      duration_min: 46,
      kind: 'documentary',
      updated_at: '2026-12-08T04:00:00.000Z',
    });
  });
});

describe('groupByChannelDay', () => {
  const CHANNELS = [
    { channel: 'HRT 1', channelId: '274913832105' },
    { channel: 'HRT 2', channelId: '276770344331' },
    { channel: 'HRT 3', channelId: '276771368111' },
  ];

  /** Rule-1 programmes of a winter week (Mon 7 - Fri 11 Dec 2026), every 20 minutes, channels round robin. */
  const week = (): ClassifiedProgramme[] => {
    const out: ClassifiedProgramme[] = [];
    let n = 0;
    for (let t = at('2026-12-07T15:00:00Z'); t < at('2026-12-11T23:00:00Z'); t += 20 * MIN) {
      const ch = CHANNELS[n++ % CHANNELS.length]!;
      const p = prog({ ...ch, start: new Date(t).toISOString() });
      if (passesRule1(p, rules)) out.push({ programme: p, kind: 'documentary' });
    }
    return out;
  };

  it('splits into (channel, day) batches that add up to the input: nothing lost, nothing duplicated', () => {
    const input = week();
    const batches = groupByChannelDay([...input].reverse());
    const ids = batches.flatMap((b) => b.items.map((s) => s.programme.id));
    expect(ids).toHaveLength(input.length);
    expect(new Set(ids).size).toBe(input.length);
    expect([...ids].sort()).toEqual(input.map((s) => s.programme.id).sort());
    expect(batches).toHaveLength(15); // 5 days x 3 channels
  });

  it('puts each programme in the batch of its own channel and Zagreb day', () => {
    for (const b of groupByChannelDay(week())) {
      for (const s of b.items) {
        expect(s.programme.channel).toBe(b.channel);
        expect(dayKeyOf(s.programme.start)).toBe(b.dayKey);
      }
    }
  });

  it('orders batches by day, then channel, with programmes in start order', () => {
    const batches = groupByChannelDay([...week()].reverse());
    expect(batches.slice(0, 4).map((b) => `${b.dayKey} ${b.channel}`)).toEqual([
      '2026-12-07 HRT 1',
      '2026-12-07 HRT 2',
      '2026-12-07 HRT 3',
      '2026-12-08 HRT 1',
    ]);
    for (const b of batches) {
      const starts = b.items.map((s) => s.programme.start);
      expect(starts).toEqual([...starts].sort((a, c) => a - c));
    }
  });

  it('assigns 23:30 local to the same day and 00:30 local to the next (Zagreb, not UTC)', () => {
    const late = { programme: prog({ ...CHANNELS[0]!, start: '2026-12-08T22:30:00Z' }), kind: 'documentary' as const };
    const early = { programme: prog({ ...CHANNELS[0]!, start: '2026-12-08T23:30:00Z' }), kind: 'documentary' as const };
    expect(groupByChannelDay([late, early]).map((b) => [b.dayKey, b.items.length])).toEqual([
      ['2026-12-08', 1],
      ['2026-12-09', 1],
    ]);
  });

  it('is empty for no programmes', () => {
    expect(groupByChannelDay([])).toEqual([]);
  });
});

describe('rowToProgramme', () => {
  it('round-trips a stored row back to the programme (channelId from the id prefix)', () => {
    const p = prog({ start: '2026-12-08T19:15:00Z', categories: ['Dokumentarni', 'Priroda'] });
    const row = ProgrammeRowSchema.parse(toProgrammeRow({ programme: p, kind: 'documentary' }, at('2026-12-08T06:00:00Z')));
    expect(rowToProgramme(row)).toEqual(p);
  });

  it('falls back to no categories when genres is not a JSON string array', () => {
    const p = prog({ start: '2026-12-08T19:15:00Z' });
    const row = toProgrammeRow({ programme: p, kind: 'documentary' }, 0);
    expect(rowToProgramme({ ...row, genres: 'not json' }).categories).toEqual([]);
    expect(rowToProgramme({ ...row, genres: '[1, 2]' }).categories).toEqual([]);
  });

  it('rejects a row with an unknown kind', () => {
    const row = toProgrammeRow({ programme: prog({ start: '2026-12-08T19:15:00Z' }), kind: 'documentary' }, 0);
    expect(ProgrammeRowSchema.safeParse({ ...row, kind: 'news' }).success).toBe(false);
  });
});

describe('descriptionShares', () => {
  it('counts deduplicated programmes per channel', () => {
    const shares = descriptionShares([
      prog({ start: '2026-12-08T19:00:00Z' }),
      prog({ start: '2026-12-08T19:00:00Z', desc: '' }), // duplicate, merged: keeps the description
      prog({ start: '2026-12-08T20:00:00Z', desc: '' }),
      prog({ start: '2026-12-08T19:00:00Z', channel: 'HRT 1', channelId: '274913832105' }),
    ]);
    expect(shares).toEqual([
      { channel: 'HRT 1', total: 1, withDesc: 1, share: 1 },
      { channel: 'HRT 2', total: 2, withDesc: 1, share: 0.5 },
    ]);
  });
});
