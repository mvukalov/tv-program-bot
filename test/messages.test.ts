import { describe, expect, it } from 'vitest';
import {
  buildDayMessage,
  buildStarredList,
  croatianPlural,
  DESC_MAX_CHARS,
  formatOffset,
  formatReminder,
  idsFromKeyboard,
  modeFromKeyboard,
  parseStarCallback,
  QUICK_BUTTON_STARRED,
  QUICK_BUTTON_TODAY,
  QUICK_BUTTON_WEEK,
  QUICK_BUTTONS,
  STARRED_MARKER,
  TELEGRAM_TEXT_LIMIT,
  TEXT,
  truncate,
  UNSTARRED_MARKER,
} from '../src/core/messages';
import { at, MIN, OLD_STARRED_MARKER, OLD_UNSTARRED_MARKER, prog, withOldMarkers } from './helpers';

const window = { startHour: 16, endHour: 24 };
const toTelegram = (rows: { text: string; data: string }[][]) =>
  rows.map((r) => r.map((b) => ({ text: b.text, callback_data: b.data })));
const day = '2026-12-08';
const items = [
  prog({ start: '2026-12-08T18:25:00Z', title: 'Nacionalni parkovi iz zraka: Island', desc: 'Kratki opis.' }),
  prog({
    start: '2026-12-08T19:15:00Z',
    channelId: '274913832105',
    channel: 'HRT 1',
    title: 'Digitalna klopka',
    categories: ['Dokumentarni', 'Znanost'],
    desc: 'x'.repeat(300),
  }),
];

describe('buildDayMessage', () => {
  it('numbers the lines and uses "HH:MM · channel · title (genres) – description"', () => {
    const msg = buildDayMessage(day, items, new Set(), window);
    expect(msg.text).toContain('📺 Utorak, 8. 12. · dokumentarci 16–24 h');
    expect(msg.text).toContain('1. 19:25 · HRT 2 · Nacionalni parkovi iz zraka: Island (Dokumentarni) – Kratki opis.');
    expect(msg.text).toMatch(/\n2\. 20:15 · HRT 1 · Digitalna klopka \(Dokumentarni, Znanost\) – x+…/);
    expect(msg.ids).toEqual(items.map((p) => p.id));
  });

  it('shortens descriptions to about 100 characters', () => {
    const line = buildDayMessage(day, items, new Set(), window).text.split('\n').find((l) => l.startsWith('2.')) ?? '';
    const desc = line.split(' – ')[1] ?? '';
    expect(desc.length).toBeLessThanOrEqual(DESC_MAX_CHARS);
    expect(desc.endsWith('…')).toBe(true);
  });

  it('builds 🔕 buttons carrying the programme id, five per row, and 🔔 for starred items', () => {
    const seven = Array.from({ length: 7 }, (_, i) => prog({ start: `2026-12-08T${16 + i}:00:00Z`, title: `D${i}` }));
    const starred = new Set([seven[1]?.id ?? '']);
    const msg = buildDayMessage(day, seven, starred, window);
    expect(msg.keyboard.map((r) => r.length)).toEqual([1, 5, 2]);
    expect(msg.keyboard[1]?.[0]).toEqual({ text: `${UNSTARRED_MARKER} 1`, data: `t:${seven[0]?.id}` });
    expect(msg.keyboard[1]?.[1]).toEqual({ text: `${STARRED_MARKER} 2`, data: `t:${seven[1]?.id}` });
    expect(msg.text).toContain(`\n${STARRED_MARKER} 2. `);
  });

  it('prefixes only starred lines with 🔔; unstarred lines have no marker', () => {
    const two = [prog({ start: '2026-12-08T17:00:00Z', title: 'A' }), prog({ start: '2026-12-08T18:00:00Z', title: 'B' })];
    const lines = buildDayMessage(day, two, new Set([two[0]!.id]), window).text.split('\n');
    expect(lines.filter((l) => l.startsWith(`${STARRED_MARKER} 1. `))).toHaveLength(1);
    expect(lines.filter((l) => l.startsWith('2. '))).toHaveLength(1);
    expect(lines.some((l) => l.startsWith(UNSTARRED_MARKER))).toBe(false);
    expect(STARRED_MARKER).toBe('🔔');
    expect(UNSTARRED_MARKER).toBe('🔕');
  });

  it('reads ids and view from an old keyboard (✅ / ⭐ buttons) exactly like from a new one', () => {
    const three = ['17', '18', '19'].map((h) => prog({ start: `2026-12-08T${h}:00:00Z` }));
    for (const view of ['short', 'full'] as const) {
      const sent = toTelegram(buildDayMessage(day, three, new Set([three[1]!.id]), window, { view }).keyboard);
      const old = withOldMarkers(sent);
      expect(old.flat().map((b) => b.text).slice(1)).toEqual([
        `${OLD_UNSTARRED_MARKER} 1`,
        `${OLD_STARRED_MARKER} 2`,
        `${OLD_UNSTARRED_MARKER} 3`,
      ]);
      expect(idsFromKeyboard(old)).toEqual(idsFromKeyboard(sent));
      expect(modeFromKeyboard(old)).toBe(view);
    }
  });

  it('keeps callback data within Telegram’s 64-byte limit', () => {
    const msg = buildDayMessage(day, items, new Set(), window);
    for (const b of msg.keyboard.flat()) expect(new TextEncoder().encode(b.data).length).toBeLessThanOrEqual(64);
  });

  it('recovers the listed ids, in number order, from the message keyboard', () => {
    const msg = buildDayMessage(day, items, new Set(), window);
    const telegramKeyboard = msg.keyboard.map((r) => r.map((b) => ({ text: b.text, callback_data: b.data })));
    expect(idsFromKeyboard(telegramKeyboard)).toEqual(msg.ids);
    expect(idsFromKeyboard([[{ text: 'x', callback_data: 'other' }, { text: 'url' }]])).toEqual([]);
  });

  it('returns one short line and no keyboard for a day without documentaries', () => {
    const msg = buildDayMessage(day, [], new Set(), window);
    expect(msg).toEqual({ text: '📺 Utorak, 8. 12.: nema dokumentaraca u terminu 16–24 h.', keyboard: [], ids: [] });
  });

  it('drops descriptions first when the text would exceed 4096 characters', () => {
    const many = Array.from({ length: 30 }, (_, i) =>
      prog({ start: new Date(at('2026-12-08T15:00:00Z') + i * 15 * MIN).toISOString(), desc: 'y'.repeat(200) }),
    );
    const msg = buildDayMessage(day, many, new Set(), window);
    expect(msg.text.length).toBeLessThanOrEqual(TELEGRAM_TEXT_LIMIT);
    expect(msg.ids).toHaveLength(30);
    expect(msg.text).not.toContain(' – ');
  });

  it('cuts items from the end with a footer when even short lines exceed the limit, keeping numbering consistent', () => {
    const many = Array.from({ length: 120 }, (_, i) =>
      prog({ start: new Date(at('2026-12-08T15:00:00Z') + i * 4 * MIN).toISOString(), title: 'T'.repeat(60) }),
    );
    const msg = buildDayMessage(day, many, new Set(), window);
    expect(msg.text.length).toBeLessThanOrEqual(TELEGRAM_TEXT_LIMIT);
    const numbers = msg.text
      .split('\n')
      .map((l) => /^(\d+)\. /.exec(l)?.[1])
      .filter((n): n is string => n !== undefined)
      .map(Number);
    expect(numbers).toEqual(Array.from({ length: numbers.length }, (_, i) => i + 1));
    expect(msg.ids).toHaveLength(numbers.length);
    expect(idsFromKeyboard(toTelegram(msg.keyboard))).toHaveLength(numbers.length);
    expect(msg.text).toContain(`… i još ${120 - numbers.length} `);
  });
});

describe('star callback data', () => {
  it('parses only t:<id>', () => {
    expect(parseStarCallback('t:276770344331|2026-12-08T19:25:00.000Z')).toBe('276770344331|2026-12-08T19:25:00.000Z');
    expect(parseStarCallback('t:')).toBeNull();
    expect(parseStarCallback('x:3')).toBeNull();
  });
});

describe('truncate', () => {
  it('leaves short text alone and cuts long text at a word boundary', () => {
    expect(truncate('  kratko  ', 100)).toBe('kratko');
    const out = truncate('riječ '.repeat(40), 100);
    expect(out.length).toBeLessThanOrEqual(100);
    expect(out).toMatch(/riječ…$/);
  });
});

describe('buildStarredList', () => {
  const now = at('2026-12-08T19:30:00Z');
  it('lists upcoming and running starred programmes with start times, hides finished ones', () => {
    const running = prog({ start: '2026-12-08T19:15:00Z', title: 'U tijeku' });
    const upcoming = prog({ start: '2026-12-09T19:15:00Z', title: 'Sutra' });
    const done = prog({ start: '2026-12-07T19:15:00Z', title: 'Jučer' });
    const text = buildStarredList([upcoming, done, running], now);
    expect(text).toBe(
      `${STARRED_MARKER} Označene emisije:\n\n• uto 8. 12. 20:15 · HRT 2 · U tijeku (u tijeku)\n• sri 9. 12. 20:15 · HRT 2 · Sutra`,
    );
    expect(text).not.toContain(OLD_UNSTARRED_MARKER);
  });
  it('explains when nothing is starred', () => {
    expect(buildStarredList([], now)).toBe(
      `Nemaš označenih emisija koje tek dolaze. Pošalji /danas ili /digest i označi ${STARRED_MARKER}.`,
    );
  });
  it('/start and the star toast use the new marker', () => {
    expect(TEXT.start).toContain(`Označi ${STARRED_MARKER} one koje želiš gledati.`);
    expect(TEXT.starAdded).toBe(`${STARRED_MARKER} Označeno`);
    for (const text of [TEXT.start, TEXT.starAdded]) {
      expect(text).not.toContain(OLD_UNSTARRED_MARKER);
      expect(text).not.toContain(OLD_STARRED_MARKER);
    }
  });
});

describe('quick buttons', () => {
  it('has three labels in order: week, today, starred', () => {
    expect(QUICK_BUTTONS).toEqual(['📅 Tjedan', '📆 Danas', '🔔 Favoriti']);
    expect(QUICK_BUTTONS).toEqual([QUICK_BUTTON_WEEK, QUICK_BUTTON_TODAY, QUICK_BUTTON_STARRED]);
  });
  it('labels are distinct and none starts with "/" (a label must never look like a command)', () => {
    expect(new Set(QUICK_BUTTONS).size).toBe(QUICK_BUTTONS.length);
    for (const label of QUICK_BUTTONS) expect(label.startsWith('/')).toBe(false);
  });
  it('/start mentions the buttons below the field', () => {
    expect(TEXT.start.endsWith('\n\nIli koristi gumbe ispod polja za poruku.')).toBe(true);
  });
});

describe('reminder text and Croatian plurals', () => {
  it('picks the right plural form', () => {
    const forms = [1, 2, 4, 5, 11, 12, 14, 21, 22, 25].map((n) => croatianPlural(n, 'one', 'few', 'many'));
    expect(forms).toEqual(['one', 'few', 'few', 'many', 'many', 'many', 'many', 'one', 'few', 'many']);
  });
  it('formats offsets', () => {
    expect(formatOffset(120)).toBe('2 sata');
    expect(formatOffset(60)).toBe('1 sat');
    expect(formatOffset(300)).toBe('5 sati');
    expect(formatOffset(5)).toBe('5 minuta');
    expect(formatOffset(3)).toBe('3 minute');
    expect(formatOffset(1)).toBe('1 minutu');
    expect(formatOffset(90)).toBe('90 minuta');
  });
  it('builds the reminder message with a description snippet', () => {
    const p = prog({ start: '2026-12-08T19:15:00Z', channel: 'HRT 1', title: 'Digitalna klopka', desc: 'Big tech.' });
    expect(formatReminder(p, 120)).toBe('⏰ Za 2 sata: 20:15 · HRT 1 · Digitalna klopka\nBig tech.');
    expect(formatReminder({ ...p, desc: '' }, 5)).toBe('⏰ Za 5 minuta: 20:15 · HRT 1 · Digitalna klopka');
  });
});

describe('reminder and notice texts (Phase 3)', () => {
  const ref = { title: 'Izvanzemaljci', channel: 'HRT 3', start: at('2026-12-10T20:40:00Z') };

  it('builds the two reminders in Zagreb time', () => {
    expect(TEXT.reminder(120, ref)).toBe('⏰ Za 2 sata: 21:40 · HRT 3 · Izvanzemaljci');
    expect(TEXT.reminder(5, ref)).toBe('⏰ Za 5 minuta: 21:40 · HRT 3 · Izvanzemaljci');
  });

  it('builds the moved and vanished notices', () => {
    expect(TEXT.moved(ref, ref.start + 2 * 60_000)).toBe(
      '🔄 Termin pomaknut: Izvanzemaljci, 21:40 → 21:42 (HRT 3). Zvjezdica je prebačena.',
    );
    expect(TEXT.vanished(ref)).toBe('⚠️ Maknuto iz rasporeda: Izvanzemaljci (HRT 3, 21:40). Zvjezdica je uklonjena.');
  });

  it('uses summer time (UTC+2) in July', () => {
    expect(TEXT.reminder(5, { ...ref, start: at('2026-07-01T19:40:00Z') })).toBe(
      '⏰ Za 5 minuta: 21:40 · HRT 3 · Izvanzemaljci',
    );
  });
});
