import { describe, expect, it } from 'vitest';
import {
  buildCard,
  CARD_BUTTON_CLOSE,
  CARD_BUTTON_OPEN,
  CARD_BUTTON_REMOVE,
  CARD_BUTTON_SAVE,
  CARD_DESC_MAX_CHARS,
  cardCallbackData,
  cardDayMessages,
  cardViewAfter,
  dayHeading,
  parseCardCallback,
  planCards,
  skippedLine,
  todayMessages,
} from '../src/core/cards';
import { DESC_MAX_CHARS, parseStarCallback, parseViewCallback } from '../src/core/messages';
import { at, MIN, prog } from './helpers';

const many = (n: number, day = '2026-12-14') =>
  Array.from({ length: n }, (_, i) =>
    prog({ start: new Date(at(`${day}T15:00:00Z`) + i * 5 * MIN).toISOString(), title: `D${i + 1}` }),
  );
const p = prog({
  start: '2026-12-08T18:30:00Z',
  channel: 'HRT 1',
  title: 'Planet oceana',
  categories: ['Dokumentarni', 'Priroda'],
  desc: 'Opis.',
});

describe('buildCard', () => {
  it('short description: the programme line, the whole description and only the star button', () => {
    expect(buildCard(p, false)).toEqual({
      text: '19:30 · HRT 1 · Planet oceana (Dokumentarni, Priroda)\nOpis.',
      keyboard: [[{ text: '☆ Spremi', data: `s:${p.id}` }]],
      silent: true,
    });
    expect(buildCard(p, true)).toEqual({
      text: '⭐ 19:30 · HRT 1 · Planet oceana (Dokumentarni, Priroda)\nOpis.',
      keyboard: [[{ text: '⭐ Ukloni', data: `u:${p.id}` }]],
      silent: true,
    });
  });

  it('is a single line without a description', () => {
    expect(buildCard({ ...p, desc: ' ', categories: [] }, false).text).toBe('19:30 · HRT 1 · Planet oceana');
  });

  const long = 'riječ '.repeat(30).trim();
  const HEAD = '19:30 · HRT 1 · Planet oceana (Dokumentarni, Priroda)';

  it('button labels', () => {
    expect([CARD_BUTTON_OPEN, CARD_BUTTON_CLOSE, CARD_BUTTON_SAVE, CARD_BUTTON_REMOVE]).toEqual([
      '📖 Cijeli opis',
      'Skrati opis',
      '☆ Spremi',
      '⭐ Ukloni',
    ]);
  });

  it('long description, short view (default): cut, with the open and star buttons in one row', () => {
    const card = buildCard({ ...p, desc: long }, false);
    const [head, desc = ''] = card.text.split('\n');
    expect(head).toBe(HEAD);
    expect(desc.length).toBeLessThanOrEqual(DESC_MAX_CHARS);
    expect(desc.endsWith('riječ…')).toBe(true);
    expect(card.keyboard).toEqual([
      [
        { text: CARD_BUTTON_OPEN, data: `o:${p.id}` },
        { text: CARD_BUTTON_SAVE, data: `s:${p.id}` },
      ],
    ]);
    expect(buildCard({ ...p, desc: long }, false, 'short')).toEqual(card);
  });

  it('long description, open view: whole, with the close and star buttons in one row', () => {
    expect(buildCard({ ...p, desc: long }, true, 'full')).toEqual({
      text: `⭐ ${HEAD}\n${long}`,
      keyboard: [
        [
          { text: CARD_BUTTON_CLOSE, data: `c:${p.id}` },
          { text: CARD_BUTTON_REMOVE, data: `u:${p.id}` },
        ],
      ],
      silent: true,
    });
  });

  it('the description button appears only when the short view cuts something', () => {
    const buttons = (desc: string, view: 'short' | 'full') =>
      buildCard({ ...p, desc }, false, view).keyboard.flat().map((b) => b.text);
    for (const view of ['short', 'full'] as const) {
      for (const desc of ['', '  ', 'a'.repeat(DESC_MAX_CHARS), `  ${'a'.repeat(DESC_MAX_CHARS)}\n`]) {
        expect(buttons(desc, view)).toEqual([CARD_BUTTON_SAVE]);
      }
      expect(buttons('a'.repeat(DESC_MAX_CHARS + 1), view)).toHaveLength(2);
    }
  });

  it('open view: keeps a description of exactly the limit whole and cuts a longer one with "…"', () => {
    const descOf = (desc: string) => buildCard({ ...p, desc }, false, 'full').text.split('\n')[1] ?? '';
    const exact = 'a'.repeat(CARD_DESC_MAX_CHARS);
    expect(descOf(exact)).toBe(exact);
    const cut = descOf('riječ '.repeat(400));
    expect(cut.length).toBeLessThanOrEqual(CARD_DESC_MAX_CHARS);
    expect(cut.length).toBeGreaterThan(CARD_DESC_MAX_CHARS - 10);
    expect(cut.endsWith('riječ…')).toBe(true);
  });
});

describe('card callback data', () => {
  it('an unstarred card sets, a starred card removes; both parse back', () => {
    expect(cardCallbackData('set', p.id)).toBe(`s:${p.id}`);
    expect(cardCallbackData('unset', p.id)).toBe(`u:${p.id}`);
    expect(parseCardCallback(`s:${p.id}`)).toEqual({ action: 'set', id: p.id });
    expect(parseCardCallback(`u:${p.id}`)).toEqual({ action: 'unset', id: p.id });
    expect(cardCallbackData('open', p.id)).toBe(`o:${p.id}`);
    expect(cardCallbackData('close', p.id)).toBe(`c:${p.id}`);
    expect(parseCardCallback(`o:${p.id}`)).toEqual({ action: 'open', id: p.id });
    expect(parseCardCallback(`c:${p.id}`)).toEqual({ action: 'close', id: p.id });
  });

  it('card and list data never read as each other', () => {
    for (const data of [`t:${p.id}`, 'x:full', 's:', 'u:', 'o:', 'c:', '', 'nope']) expect(parseCardCallback(data)).toBeNull();
    for (const action of ['set', 'unset', 'open', 'close'] as const) {
      const data = cardCallbackData(action, p.id);
      expect(parseStarCallback(data)).toBeNull();
      expect(parseViewCallback(data)).toBeNull();
    }
  });

  it('stays within 64 bytes, also for the longest channel id /ingest accepts; a longer id throws', () => {
    for (const action of ['set', 'unset', 'open', 'close'] as const) {
      const bytes = (id: string) => new TextEncoder().encode(cardCallbackData(action, id)).length;
      expect(bytes(p.id)).toBeLessThanOrEqual(64);
      expect(bytes(`${'9'.repeat(32)}|2026-12-08T18:30:00.000Z`)).toBeLessThanOrEqual(64);
      expect(() => cardCallbackData(action, 'x'.repeat(63))).toThrow('callback_data too long');
    }
  });
});

describe('cardViewAfter', () => {
  const row = (...data: string[]) => [data.map((callback_data) => ({ text: 'x', callback_data }))];

  it('the description buttons name the view, whatever the message shows', () => {
    for (const kb of [undefined, row(`o:${p.id}`, `s:${p.id}`), row(`c:${p.id}`, `s:${p.id}`)]) {
      expect(cardViewAfter('open', kb)).toBe('full');
      expect(cardViewAfter('close', kb)).toBe('short');
    }
  });

  it('a star tap keeps the view; one-button cards and messages without a keyboard are short', () => {
    for (const action of ['set', 'unset'] as const) {
      expect(cardViewAfter(action, row(`c:${p.id}`, `s:${p.id}`))).toBe('full');
      expect(cardViewAfter(action, row(`o:${p.id}`, `s:${p.id}`))).toBe('short');
      expect(cardViewAfter(action, row(`s:${p.id}`))).toBe('short');
      expect(cardViewAfter(action, undefined)).toBe('short');
    }
  });

  it('reads callback_data, never the label', () => {
    expect(cardViewAfter('set', [[{ text: CARD_BUTTON_CLOSE, callback_data: `o:${p.id}` }]])).toBe('short');
    expect(cardViewAfter('set', [[{ text: CARD_BUTTON_OPEN, callback_data: `c:${p.id}` }]])).toBe('full');
    expect(cardViewAfter('set', [[{ text: CARD_BUTTON_CLOSE }]])).toBe('short');
  });
});

describe('texts', () => {
  it('heading: day, date and the right plural; empty day names the day', () => {
    const counts = [1, 2, 4, 5, 11, 21].map((n) => dayHeading('2026-12-15', n));
    expect(counts).toEqual([
      '📺 Utorak, 15. 12. · 1 dokumentarac',
      '📺 Utorak, 15. 12. · 2 dokumentarca',
      '📺 Utorak, 15. 12. · 4 dokumentarca',
      '📺 Utorak, 15. 12. · 5 dokumentaraca',
      '📺 Utorak, 15. 12. · 11 dokumentaraca',
      '📺 Utorak, 15. 12. · 21 dokumentarac',
    ]);
    expect(dayHeading('2026-12-15', 0)).toBe('📺 Utorak, 15. 12. · Nema dokumentaraca.');
  });

  it('skipped line inside /danas has the count only', () => {
    expect(skippedLine(6, 'danas')).toBe('Još 6 emisija nije prikazano.');
  });

  it('skipped line in the digest: count with the right form and the /danas hint', () => {
    const hint = 'Naredba /danas prikazuje dokumentarce za taj dan kad on dođe.';
    expect(skippedLine(1, 'digest')).toBe(`Još 1 emisija nije prikazana. ${hint}`);
    expect(skippedLine(3, 'digest')).toBe(`Još 3 emisije nisu prikazane. ${hint}`);
    expect(skippedLine(6, 'digest')).toBe(`Još 6 emisija nije prikazano. ${hint}`);
  });
});

describe('planCards', () => {
  const days = (...counts: number[]) => counts.map((n, i) => ({ dayKey: `2026-12-${14 + i}`, items: many(n) }));
  const messages = (plan: ReturnType<typeof planCards>) =>
    plan.days.length + plan.days.reduce((n, d) => n + d.items.length, 0) + (plan.skipped > 0 ? 1 : 0);

  it('keeps everything when it fits exactly', () => {
    const plan = planCards(days(7, 7, 7, 7, 7), 40);
    expect(plan.skipped).toBe(0);
    expect(messages(plan)).toBe(40);
  });

  it('one programme too many: cuts two cards from the end to make room for the skipped line', () => {
    const plan = planCards(days(7, 7, 7, 7, 8), 40);
    expect(plan.days.map((d) => d.items.length)).toEqual([7, 7, 7, 7, 6]);
    expect(plan.skipped).toBe(2);
    expect(messages(plan)).toBe(40);
  });

  it('later days keep their heading with the full count and lose their cards', () => {
    const plan = planCards(days(20, 20, 0, 3), 40);
    expect(plan.days.map((d) => [d.items.length, d.total])).toEqual([[20, 20], [15, 20], [0, 0], [0, 3]]);
    expect(plan.skipped).toBe(8);
    expect(messages(plan)).toBe(40);
  });

  it('never exceeds the cap and never loses count', () => {
    for (const cap of [40, 45]) {
      for (let n = 0; n <= 60; n++) {
        const plan = planCards(days(n, 5, 0, 1, 9), cap);
        expect(messages(plan)).toBeLessThanOrEqual(cap);
        expect(plan.days.reduce((s, d) => s + d.items.length, 0) + plan.skipped).toBe(n + 15);
      }
    }
  });
});

describe('day messages', () => {
  it('heading with sound and without a button, then silent cards in order, starred ones marked', () => {
    const items = many(3);
    const [heading, ...cards] = cardDayMessages({ dayKey: '2026-12-14', items, total: 3 }, new Set([items[1]!.id]));
    expect(heading).toEqual({ text: '📺 Ponedjeljak, 14. 12. · 3 dokumentarca', keyboard: [], silent: false });
    expect(cards).toEqual([buildCard(items[0]!, false), buildCard(items[1]!, true), buildCard(items[2]!, false)]);
  });

  it('empty day: one line, with the day in the digest and without it in /danas', () => {
    const plan = planCards([{ dayKey: '2026-12-14', items: [] }], 45);
    expect(cardDayMessages(plan.days[0]!, new Set()).map((m) => m.text)).toEqual([
      '📺 Ponedjeljak, 14. 12. · Nema dokumentaraca.',
    ]);
    expect(todayMessages(plan, new Set())).toEqual([{ text: 'Nema dokumentaraca.', keyboard: [], silent: false }]);
  });
});
