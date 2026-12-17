import { describe, expect, it } from 'vitest';
import { CALLBACK_DATA_MAX_BYTES, TEXT } from '../src/core/messages';
import {
  buildDetailView,
  buildListView,
  CARD_DESC_MAX_CHARS,
  dayButtonData,
  defaultDay,
  escapeHtml,
  keyboardView,
  LIST_MAX_PROGRAMMES,
  LIST_TITLE_MAX_CHARS,
  listButtonLabel,
  parseScheduleCallback,
  pickDay,
  programmeButtonData,
  type ScheduleDay,
} from '../src/core/schedule';
import type { Programme } from '../src/core/types';
import { at, MIN, prog } from './helpers';

const WINDOW = { startHour: 16, endHour: 24 };
const HINT = '<i>Tapni naslov da ga spremiš u favorite. Opis otvara cijeli opis.</i>';
const KEYS = ['14', '15', '16', '17', '18'].map((d) => `2026-12-${d}`);

/** n programmes on one December day, 5 minutes apart from 16:00 Zagreb (CET). */
const onDay = (day: number, n: number): Programme[] =>
  Array.from({ length: n }, (_, i) =>
    prog({ start: new Date(at(`2026-12-${day}T15:00:00Z`) + i * 5 * MIN).toISOString(), title: `D${day}-${i + 1}` }),
  );
/** The week Mon 14 - Fri 18 Dec, with the given programmes per day of month. */
const week = (perDay: Partial<Record<number, Programme[]>>): ScheduleDay[] =>
  KEYS.map((dayKey, i) => ({ dayKey, items: perDay[14 + i] ?? [] }));
const tabsOf = (keyboard: { text: string; data: string }[][]) => keyboard.at(-1);
const telegramRows = (keyboard: { text: string; data: string }[][]) =>
  keyboard.map((row) => row.map((b) => ({ text: b.text, callback_data: b.data })));

describe('escapeHtml', () => {
  it('escapes &, < and > (in that order, so nothing is escaped twice)', () => {
    expect(escapeHtml('Rock & <Roll> &amp;')).toBe('Rock &amp; &lt;Roll&gt; &amp;amp;');
  });
});

describe('schedule callback_data', () => {
  const p = prog({ start: '2026-12-17T16:05:00Z' });

  it('round-trips every button and stays within 64 bytes', () => {
    const cases = [
      [programmeButtonData('set', p.id), { action: 'set', id: p.id }],
      [programmeButtonData('unset', p.id), { action: 'unset', id: p.id }],
      [programmeButtonData('view', p.id), { action: 'view', id: p.id }],
      [dayButtonData('back', '2026-12-17'), { action: 'back', dayKey: '2026-12-17' }],
      [dayButtonData('day', '2026-12-17'), { action: 'day', dayKey: '2026-12-17' }],
    ] as const;
    for (const [data, parsed] of cases) {
      expect(parseScheduleCallback(data)).toEqual(parsed);
      expect(new TextEncoder().encode(data).length).toBeLessThanOrEqual(CALLBACK_DATA_MAX_BYTES);
    }
    expect(programmeButtonData('set', p.id)).toBe(`s:${p.id}`);
    expect(dayButtonData('day', '2026-12-17')).toBe('d:2026-12-17');
  });

  it('is null for old list and card buttons, empty ids and invalid dates', () => {
    for (const data of [`t:${p.id}`, 'x:full', `o:${p.id}`, `c:${p.id}`, 's:', 'v:', 'd:', 'd:17.12.', 'b:2026-12-1', 'nope']) {
      expect(parseScheduleCallback(data)).toBeNull();
    }
  });

  it('refuses callback_data over 64 bytes', () => {
    expect(() => programmeButtonData('view', 'x'.repeat(63))).toThrow('callback_data too long');
  });
});

describe('keyboardView', () => {
  const p = prog({ start: '2026-12-17T16:05:00Z' });
  const button = (data: string) => ({ text: 'x', callback_data: data });

  it('a "b:" button is the detail view, a "d:" tab the list view', () => {
    expect(keyboardView([[button(`s:${p.id}`)], [button('b:2026-12-17')]])).toBe('detail');
    expect(keyboardView([[button(`s:${p.id}`), button(`v:${p.id}`)], [button('d:2026-12-17')]])).toBe('list');
  });

  it('old cards, old lists and a missing keyboard are legacy', () => {
    expect(keyboardView([[button(`o:${p.id}`), button(`s:${p.id}`)]])).toBe('legacy');
    expect(keyboardView([[button(`u:${p.id}`)]])).toBe('legacy');
    expect(keyboardView([[button('x:full')], [button(`t:${p.id}`)]])).toBe('legacy');
    expect(keyboardView(undefined)).toBe('legacy');
    expect(keyboardView([])).toBe('legacy');
  });

  it('reads callback_data only, never labels', () => {
    expect(keyboardView([[{ text: '← Natrag na popis', callback_data: `s:${p.id}` }]])).toBe('legacy');
    expect(keyboardView([[{ text: 'Pon' }]])).toBe('legacy');
  });
});

describe('defaultDay and pickDay', () => {
  const days = week({ 15: onDay(15, 1), 17: onDay(17, 2) });

  it('today when it has programmes, else the first day that has, else the first day', () => {
    expect(defaultDay(days, '2026-12-17')).toBe('2026-12-17');
    expect(defaultDay(days, '2026-12-14')).toBe('2026-12-15');
    expect(defaultDay(days, '2026-12-13')).toBe('2026-12-15');
    expect(defaultDay(week({}), '2026-12-13')).toBe('2026-12-14');
    expect(defaultDay([], '2026-12-13')).toBeNull();
  });

  it('a requested day in the range is kept, also when empty; a past day falls back to defaultDay', () => {
    expect(pickDay(days, '2026-12-16', '2026-12-14')).toBe('2026-12-16');
    expect(pickDay(days, '2026-12-10', '2026-12-14')).toBe('2026-12-15');
    expect(pickDay(days, '2026-12-10', '2026-12-17')).toBe('2026-12-17');
  });
});

describe('buildListView', () => {
  it('heading, count, hint; one row per programme and the day tabs last', () => {
    const items = onDay(17, 2);
    const view = buildListView(week({ 15: onDay(15, 1), 17: items }), '2026-12-17', new Set([items[1]!.id]), WINDOW);
    expect(view.text).toBe(`<b>ČETVRTAK, 17. 12.</b>\n2 dokumentarca · 16–24 h\n${HINT}`);
    expect(view.keyboard).toEqual([
      [
        { text: '☆ 16:00 D17-1', data: `s:${items[0]!.id}` },
        { text: 'Opis', data: `v:${items[0]!.id}` },
      ],
      [
        { text: '⭐ 16:05 D17-2', data: `u:${items[1]!.id}` },
        { text: 'Opis', data: `v:${items[1]!.id}` },
      ],
      [
        { text: 'Uto', data: 'd:2026-12-15' },
        { text: '• Čet', data: 'd:2026-12-17' },
      ],
    ]);
    expect(keyboardView(telegramRows(view.keyboard))).toBe('list');
  });

  it('tabs: every day with programmes, in date order, Pon to Pet', () => {
    const all = week({ 14: onDay(14, 1), 15: onDay(15, 1), 16: onDay(16, 1), 17: onDay(17, 1), 18: onDay(18, 1) });
    expect(tabsOf(buildListView(all, '2026-12-14', new Set(), WINDOW).keyboard)?.map((b) => b.text)).toEqual([
      '• Pon',
      'Uto',
      'Sri',
      'Čet',
      'Pet',
    ]);
  });

  it('an empty selected day keeps the bold heading, has no hint and keeps its tab next to the days with data', () => {
    const view = buildListView(week({ 17: onDay(17, 1) }), '2026-12-14', new Set(), WINDOW);
    expect(view.text).toBe('<b>PONEDJELJAK, 14. 12.</b>\nNema dokumentaraca.');
    expect(view.keyboard).toEqual([
      [
        { text: '• Pon', data: 'd:2026-12-14' },
        { text: 'Čet', data: 'd:2026-12-17' },
      ],
    ]);
  });

  it('a whole empty week still has the selected tab, so a tap recognises the list view', () => {
    expect(buildListView(week({}), '2026-12-14', new Set(), WINDOW).keyboard).toEqual([
      [{ text: '• Pon', data: 'd:2026-12-14' }],
    ]);
  });

  it(`shows at most ${LIST_MAX_PROGRAMMES} programmes and says so; the count is the whole day`, () => {
    const items = onDay(17, 45);
    const view = buildListView(week({ 17: items }), '2026-12-17', new Set(), WINDOW);
    expect(view.text).toBe(`<b>ČETVRTAK, 17. 12.</b>\n45 dokumentaraca · 16–24 h\n${HINT}\nPrikazano prvih 40.`);
    expect(view.keyboard).toHaveLength(LIST_MAX_PROGRAMMES + 1);
    expect(view.keyboard.flat().length).toBeLessThanOrEqual(100);
    expect(view.keyboard.every((row) => row.length <= 8)).toBe(true);
  });

  it('cuts long titles in the button label and escapes nothing there (labels are not HTML)', () => {
    const long = prog({ start: '2026-12-17T16:05:00Z', title: 'Divlja priroda Hrvatske: rijeke, jezera & <močvare> zimi' });
    const label = listButtonLabel(long, false);
    expect(label.startsWith('☆ 17:05 ')).toBe(true);
    const title = label.slice('☆ 17:05 '.length);
    expect(title.length).toBeLessThanOrEqual(LIST_TITLE_MAX_CHARS);
    expect(title.endsWith('…')).toBe(true);
    expect(listButtonLabel(prog({ start: '2026-12-17T16:05:00Z', title: 'A & B' }), true)).toBe('⭐ 17:05 A & B');
  });

  it('every callback_data in a full week fits 64 bytes', () => {
    const all = week({ 14: onDay(14, 40), 15: onDay(15, 40), 16: onDay(16, 1), 17: onDay(17, 1), 18: onDay(18, 1) });
    const view = buildListView(all, '2026-12-14', new Set(), WINDOW);
    for (const b of view.keyboard.flat()) {
      expect(new TextEncoder().encode(b.data).length).toBeLessThanOrEqual(CALLBACK_DATA_MAX_BYTES);
    }
  });
});

describe('buildDetailView', () => {
  const p = prog({ start: '2026-12-17T16:05:00Z', channel: 'HRT 1', title: 'Život <oceana>', desc: 'Kit & morski pas.' });

  it('bold programme line, star status, escaped description; save and back buttons', () => {
    const view = buildDetailView(p, false, '2026-12-17');
    expect(view.text).toBe('<b>17:05 · HRT 1 · Život &lt;oceana&gt;</b>\nNije u favoritima\n\nKit &amp; morski pas.');
    expect(view.keyboard).toEqual([
      [{ text: '⭐ Spremi u favorite', data: `s:${p.id}` }],
      [{ text: '← Natrag na popis', data: 'b:2026-12-17' }],
    ]);
    expect(keyboardView(telegramRows(view.keyboard))).toBe('detail');
  });

  it('starred: status and remove button', () => {
    const view = buildDetailView(p, true, '2026-12-17');
    expect(view.text.split('\n')[1]).toBe(TEXT.detailStarred);
    expect(view.keyboard[0]).toEqual([{ text: '☆ Ukloni iz favorita', data: `u:${p.id}` }]);
  });

  it('escapes <, > and & in the channel, the title and the description', () => {
    const odd = prog({ start: '2026-12-17T16:05:00Z', channel: 'HRT <3> & co', title: 'A & B', desc: 'Ribe <i>i</i> & <b>kitovi</b> > sve' });
    expect(buildDetailView(odd, false, '2026-12-17').text).toBe(
      '<b>17:05 · HRT &lt;3&gt; &amp; co · A &amp; B</b>\nNije u favoritima\n\n' +
        'Ribe &lt;i&gt;i&lt;/i&gt; &amp; &lt;b&gt;kitovi&lt;/b&gt; &gt; sve',
    );
  });

  it('without a description only the description part is left out', () => {
    expect(buildDetailView({ ...p, desc: '' }, false, '2026-12-17').text).toBe(
      '<b>17:05 · HRT 1 · Život &lt;oceana&gt;</b>\nNije u favoritima',
    );
  });

  it(`cuts the description to ${CARD_DESC_MAX_CHARS} characters before escaping`, () => {
    const view = buildDetailView({ ...p, desc: 'riječ '.repeat(400) }, false, '2026-12-17');
    const desc = view.text.split('\n\n')[1] ?? '';
    expect(desc.length).toBeLessThanOrEqual(CARD_DESC_MAX_CHARS);
    expect(desc.endsWith('…')).toBe(true);
    expect(view.text.length).toBeLessThan(4096);
  });
});
