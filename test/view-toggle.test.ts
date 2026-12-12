import { describe, expect, it } from 'vitest';
import {
  buildDayMessage,
  DESC_MAX_CHARS,
  evenBudget,
  idsFromKeyboard,
  modeFromKeyboard,
  parseStarCallback,
  parseViewCallback,
  STARRED_MARKER,
  starButtonLabel,
  TELEGRAM_TEXT_LIMIT,
  TEXT,
  toggleCallbackData,
  UNSTARRED_MARKER,
  type KeyboardButton,
} from '../src/core/messages';
import { asOldNumberedKeyboard, at, MIN, OLD_MARKER_PAIRS, prog } from './helpers';

const window = { startHour: 16, endHour: 24 };
const day = '2026-12-08';
const toTelegram = (rows: KeyboardButton[][]) => rows.map((r) => r.map((b) => ({ text: b.text, callback_data: b.data })));
/** Programme lines of a day message (no numbers: "[★ ]HH:MM · channel · …"). */
const programmeLines = (text: string): string[] =>
  text.split('\n').filter((l) => /^\d\d:\d\d · /.test(l.replace(`${STARRED_MARKER} `, '')));
/** Description of the n-th programme line (1-based). */
const descOf = (text: string, n: number): string => programmeLines(text)[n - 1]?.split(' – ')[1] ?? '';
const longDesc = 'Dugi opis emisije o prirodi i ljudima. '.repeat(10).trim();
const items = [
  prog({ start: '2026-12-08T17:00:00Z', title: 'Prvi', desc: longDesc }),
  prog({ start: '2026-12-08T18:00:00Z', title: 'Drugi', desc: 'Kratko.' }),
  prog({ start: '2026-12-08T19:00:00Z', title: 'Treći', desc: longDesc }),
];
/** Many programmes 4 minutes apart, from 15:00 UTC. */
const manyItems = (n: number, desc: (i: number) => string, title = 'Dokumentarac') =>
  Array.from({ length: n }, (_, i) =>
    prog({ start: new Date(at('2026-12-08T15:00:00Z') + i * 4 * MIN).toISOString(), title: `${title} ${i + 1}`, desc: desc(i) }),
  );

describe('full and short view', () => {
  it('full view shows the whole description; short view is unchanged from the default', () => {
    const full = buildDayMessage(day, items, new Set(), window, { view: 'full' });
    const short = buildDayMessage(day, items, new Set(), window, { view: 'short' });
    expect(descOf(full.text, 1)).toBe(longDesc);
    expect(descOf(full.text, 3)).toBe(longDesc);
    expect(descOf(short.text, 1).length).toBeLessThanOrEqual(DESC_MAX_CHARS);
    expect(descOf(short.text, 1).endsWith('…')).toBe(true);
    expect(short).toEqual(buildDayMessage(day, items, new Set(), window));
  });

  it('keeps ids and star buttons the same in both views', () => {
    const starred = new Set([items[1]!.id]);
    const full = buildDayMessage(day, items, starred, window, { view: 'full' });
    const short = buildDayMessage(day, items, starred, window, { view: 'short' });
    expect(full.ids).toEqual(short.ids);
    expect(full.keyboard.slice(1)).toEqual(short.keyboard.slice(1));
    expect(full.text).toContain(`\n${STARRED_MARKER} 19:00 · HRT 2 · Drugi`);
  });
});

describe('toggle button', () => {
  it('short view offers "📖 Cijeli opisi" (x:full), full view offers "📄 Kraće" (x:short), as the first row, above the stars', () => {
    const short = buildDayMessage(day, items, new Set(), window);
    const full = buildDayMessage(day, items, new Set(), window, { view: 'full' });
    expect(short.keyboard[0]).toEqual([{ text: '📖 Cijeli opisi', data: 'x:full' }]);
    expect(full.keyboard[0]).toEqual([{ text: '📄 Kraće', data: 'x:short' }]);
    expect(TEXT.viewFullButton).toBe('📖 Cijeli opisi');
    expect(TEXT.viewShortButton).toBe('📄 Kraće');
  });

  it('has no keyboard and no toggle on a day without programmes', () => {
    expect(buildDayMessage(day, [], new Set(), window).keyboard).toEqual([]);
    expect(buildDayMessage(day, [], new Set(), window, { view: 'full' }).keyboard).toEqual([]);
  });

  it('is left out when toggle is off (Node prototype)', () => {
    const msg = buildDayMessage(day, items, new Set(), window, { toggle: false });
    expect(msg.keyboard.flat().every((b) => b.data.startsWith('t:'))).toBe(true);
    expect(msg.keyboard.flat()).toHaveLength(items.length);
  });

  it('callback data: x:full / x:short, parsed back, well under 64 bytes, never read as a star', () => {
    expect(toggleCallbackData('full')).toBe('x:full');
    expect(toggleCallbackData('short')).toBe('x:short');
    expect(parseViewCallback('x:full')).toBe('full');
    expect(parseViewCallback('x:short')).toBe('short');
    expect(parseViewCallback('x:other')).toBeNull();
    expect(parseViewCallback(`t:${items[0]!.id}`)).toBeNull();
    expect(parseStarCallback('x:full')).toBeNull();
    for (const data of ['x:full', 'x:short']) expect(new TextEncoder().encode(data).length).toBeLessThan(64);
  });
});

describe('modeFromKeyboard and idsFromKeyboard with the toggle row', () => {
  it('reads full, short, and short for a keyboard without a toggle', () => {
    const full = buildDayMessage(day, items, new Set(), window, { view: 'full' });
    const short = buildDayMessage(day, items, new Set(), window);
    const plain = buildDayMessage(day, items, new Set(), window, { toggle: false });
    expect(modeFromKeyboard(toTelegram(full.keyboard))).toBe('full');
    expect(modeFromKeyboard(toTelegram(short.keyboard))).toBe('short');
    expect(modeFromKeyboard(toTelegram(plain.keyboard))).toBe('short');
    expect(modeFromKeyboard([])).toBe('short');
    expect(modeFromKeyboard([[{ text: 'url only' }]])).toBe('short');
  });

  it('still returns the programme ids in message order', () => {
    const seven = manyItems(7, () => 'Opis.');
    for (const view of ['short', 'full'] as const) {
      const msg = buildDayMessage(day, seven, new Set(), window, { view });
      expect(idsFromKeyboard(toTelegram(msg.keyboard))).toEqual(seven.map((p) => p.id));
    }
  });
});

describe('toggle row position', () => {
  const seven = manyItems(7, () => 'Opis.');
  /** The layout sent before the toggle moved to the top: star rows first, toggle row last. */
  const legacyKeyboard = (view: 'short' | 'full') => {
    const [toggleRow, ...starRows] = buildDayMessage(day, seven, new Set(), window, { view }).keyboard;
    return toTelegram([...starRows, toggleRow!]);
  };

  it('is the first row, above the star rows, in the short and in the full view', () => {
    for (const view of ['short', 'full'] as const) {
      const msg = buildDayMessage(day, seven, new Set(), window, { view });
      expect(msg.keyboard.map((r) => r.length)).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
      expect(msg.keyboard[0]?.[0]?.data).toBe(view === 'short' ? 'x:full' : 'x:short');
      expect(msg.keyboard.slice(1).flat().every((b) => b.data.startsWith('t:'))).toBe(true);
    }
  });

  it('old messages with the toggle at the bottom: view and ids are read from callback_data, not the row index', () => {
    expect(legacyKeyboard('full').at(-1)?.[0]?.callback_data).toBe('x:short');
    expect(modeFromKeyboard(legacyKeyboard('full'))).toBe('full');
    expect(modeFromKeyboard(legacyKeyboard('short'))).toBe('short');
    expect(idsFromKeyboard(legacyKeyboard('full'))).toEqual(seven.map((p) => p.id));
  });

  it('old messages are redrawn in the new layout after a tap, keeping their view', () => {
    const old = legacyKeyboard('full');
    const rebuilt = buildDayMessage(day, seven, new Set([seven[0]!.id]), window, { view: modeFromKeyboard(old) });
    expect(rebuilt.keyboard[0]).toEqual([{ text: '📄 Kraće', data: 'x:short' }]);
    expect(rebuilt.keyboard[1]?.[0]).toEqual({ text: starButtonLabel(seven[0]!, true), data: `t:${seven[0]!.id}` });
    expect(idsFromKeyboard(toTelegram(rebuilt.keyboard))).toEqual(idsFromKeyboard(old));
  });

  it('old numbered messages (🔔 / 🔕 and ✅ / ⭐) keep ids and view and are redrawn with one ★ / ☆ button each', () => {
    for (const markers of OLD_MARKER_PAIRS) {
      for (const view of ['short', 'full'] as const) {
        const sent = buildDayMessage(day, seven, new Set([seven[1]!.id]), window, { view });
        const old = asOldNumberedKeyboard(toTelegram(sent.keyboard), markers);
        expect(old.map((r) => r.length)).toEqual([1, 5, 2]);
        expect(old[1]?.slice(0, 2).map((b) => b.text)).toEqual([`${markers.unstarred} 1`, `${markers.starred} 2`]);
        expect(idsFromKeyboard(old)).toEqual(seven.map((p) => p.id));
        expect(modeFromKeyboard(old)).toBe(view);

        const rebuilt = buildDayMessage(day, seven, new Set([seven[1]!.id]), window, { view: modeFromKeyboard(old) });
        expect(rebuilt.keyboard.map((r) => r.length)).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
        const texts = rebuilt.keyboard.slice(1).flat().map((b) => b.text);
        expect(texts.slice(0, 2)).toEqual([starButtonLabel(seven[0]!, false), starButtonLabel(seven[1]!, true)]);
        expect(rebuilt.text).toContain(`\n${STARRED_MARKER} 16:04 · `);
        expect(rebuilt.text).not.toMatch(/^(?:\S+ )?\d+\. /m);
        for (const marker of [markers.starred, markers.unstarred]) {
          expect(rebuilt.text).not.toContain(marker);
          expect(texts.some((t) => t.includes(marker))).toBe(false);
        }
      }
    }
  });
});

describe('star and view toggles keep each other', () => {
  /** What the Worker does on a tap: read view and ids from the tapped keyboard, rebuild with the new stars. */
  const rebuildAfterStar = (keyboard: KeyboardButton[][], starred: ReadonlySet<string>) =>
    buildDayMessage(day, items, starred, window, { view: modeFromKeyboard(toTelegram(keyboard)) });

  it('a star tap in the full view keeps the full view', () => {
    const full = buildDayMessage(day, items, new Set(), window, { view: 'full' });
    const after = rebuildAfterStar(full.keyboard, new Set([items[0]!.id]));
    expect(modeFromKeyboard(toTelegram(after.keyboard))).toBe('full');
    expect(after.keyboard[0]).toEqual([{ text: '📄 Kraće', data: 'x:short' }]);
    expect(descOf(after.text, 1)).toBe(longDesc);
    expect(after.text).toContain(`${STARRED_MARKER} 18:00 · HRT 2 · Prvi`);
  });

  it('a star tap in the short view keeps the short view', () => {
    const short = buildDayMessage(day, items, new Set(), window);
    const after = rebuildAfterStar(short.keyboard, new Set([items[2]!.id]));
    expect(modeFromKeyboard(toTelegram(after.keyboard))).toBe('short');
    expect(descOf(after.text, 3).length).toBeLessThanOrEqual(DESC_MAX_CHARS);
  });

  it('a view toggle keeps the stars', () => {
    const starred = new Set([items[0]!.id, items[2]!.id]);
    const full = buildDayMessage(day, items, starred, window, { view: 'full' });
    const back = buildDayMessage(day, items, starred, window, { view: 'short' });
    for (const msg of [full, back]) {
      expect(msg.keyboard.flat().map((b) => b.text).slice(1, 4)).toEqual([
        `${STARRED_MARKER} 18:00 Prvi`,
        `${UNSTARRED_MARKER} 19:00 Drugi`,
        `${STARRED_MARKER} 20:00 Treći`,
      ]);
      expect(msg.text.split('\n').filter((l) => l.startsWith(`${STARRED_MARKER} `))).toHaveLength(2);
    }
  });
});

describe('evenBudget', () => {
  it('gives every description the same cap when all are long', () => {
    expect(evenBudget([500, 500, 500], 300)).toBe(100);
  });

  it('keeps short descriptions whole and hands their unused share to the long ones', () => {
    // 10 stays whole; 290 left for two long ones -> 145 each.
    expect(evenBudget([400, 10, 400], 300)).toBe(145);
  });

  it('is unlimited when everything fits, and 0 without room', () => {
    expect(evenBudget([10, 20], 100)).toBe(Number.POSITIVE_INFINITY);
    expect(evenBudget([10, 20], 0)).toBe(0);
  });
});

describe('full view over the 4096 limit', () => {
  it('shortens descriptions evenly first: no item dropped, short ones whole, long ones cut to one budget', () => {
    const msg = buildDayMessage(
      day,
      manyItems(20, (i) => (i % 5 === 0 ? 'Kratak opis.' : `Opis ${i}: ${'riječ '.repeat(80).trim()}`)),
      new Set(),
      window,
      { view: 'full' },
    );
    expect(msg.text.length).toBeLessThanOrEqual(TELEGRAM_TEXT_LIMIT);
    expect(msg.ids).toHaveLength(20);
    expect(msg.text).not.toContain('… i još');
    const descs = Array.from({ length: 20 }, (_, i) => descOf(msg.text, i + 1));
    expect(descs.every((d) => d.length > 0)).toBe(true);
    expect(descs.filter((_, i) => i % 5 === 0).every((d) => d === 'Kratak opis.')).toBe(true);
    const cut = descs.filter((_, i) => i % 5 !== 0);
    expect(cut.every((d) => d.endsWith('…'))).toBe(true);
    // Evenly: cut at word boundaries of the same budget, so their lengths differ by less than one word.
    const lengths = cut.map((d) => d.length);
    expect(Math.max(...lengths) - Math.min(...lengths)).toBeLessThan(10);
    // Uses the room: longer than the short view's cut.
    expect(Math.min(...lengths)).toBeGreaterThan(DESC_MAX_CHARS);
  });

  it('a day with one programme and a description longer than 4096 keeps the programme and cuts the description', () => {
    const desc = 'riječ '.repeat(1000).trim();
    expect(desc.length).toBeGreaterThan(TELEGRAM_TEXT_LIMIT);
    const one = [prog({ start: '2026-12-08T19:00:00Z', title: 'Jedina', desc })];
    const msg = buildDayMessage(day, one, new Set(), window, { view: 'full' });
    expect(msg.text.length).toBeLessThanOrEqual(TELEGRAM_TEXT_LIMIT);
    expect(msg.ids).toEqual([one[0]!.id]);
    expect(msg.text).not.toContain('… i još');
    const cut = descOf(msg.text, 1);
    expect(cut.endsWith('riječ…')).toBe(true);
    expect(cut.length).toBeGreaterThan(DESC_MAX_CHARS);
    expect(msg.keyboard).toEqual([
      [{ text: '📄 Kraće', data: 'x:short' }],
      [{ text: `${UNSTARRED_MARKER} 20:00 Jedina`, data: `t:${one[0]!.id}` }],
    ]);
  });

  it('falls back to dropping descriptions (all items kept) when the budget would be too small to say anything', () => {
    // 40 items with long titles leave about 10 characters per description.
    const msg = buildDayMessage(day, manyItems(40, () => 'z'.repeat(300), 'T'.repeat(55)), new Set(), window, {
      view: 'full',
    });
    expect(msg.text.length).toBeLessThanOrEqual(TELEGRAM_TEXT_LIMIT);
    expect(msg.ids).toHaveLength(40);
    expect(msg.text).not.toContain(' – ');
    expect(msg.keyboard[0]).toEqual([{ text: '📄 Kraće', data: 'x:short' }]);
  });

  it('as the last resort cuts items from the end with a footer, lines and keyboard consistent', () => {
    const msg = buildDayMessage(day, manyItems(120, () => 'z'.repeat(300), 'T'.repeat(60)), new Set(), window, {
      view: 'full',
    });
    expect(msg.text.length).toBeLessThanOrEqual(TELEGRAM_TEXT_LIMIT);
    const shown = msg.ids.length;
    expect(shown).toBeLessThan(120);
    expect(msg.text).toContain(`… i još ${120 - shown} `);
    expect(idsFromKeyboard(toTelegram(msg.keyboard))).toEqual(msg.ids);
    expect(modeFromKeyboard(toTelegram(msg.keyboard))).toBe('full');
  });
});
