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
  escapeHtml,
  parseCardCallback,
  planCards,
  skippedLine,
  todayMessages,
} from '../src/core/cards';
import { parseStarCallback, parseViewCallback } from '../src/core/messages';
import { at, MIN, prog } from './helpers';

const WINDOW = { startHour: 16, endHour: 24 };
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
  const HEAD = '19:30 · HRT 1 · Planet oceana (Dokumentarni, Priroda)';

  it('button labels', () => {
    expect([CARD_BUTTON_OPEN, CARD_BUTTON_CLOSE, CARD_BUTTON_SAVE, CARD_BUTTON_REMOVE]).toEqual([
      '📖 Opis',
      'Sakrij opis',
      '☆ Spremi',
      '⭐ Ukloni',
    ]);
  });

  it('closed (default): the programme line only, with the open and star buttons in one row', () => {
    const closed = {
      text: HEAD,
      keyboard: [
        [
          { text: CARD_BUTTON_OPEN, data: `o:${p.id}` },
          { text: CARD_BUTTON_SAVE, data: `s:${p.id}` },
        ],
      ],
      silent: true,
      html: false,
      kind: 'card',
    };
    expect(buildCard(p, false)).toEqual(closed);
    expect(buildCard(p, false, 'closed')).toEqual(closed);
  });

  it('open: the whole description on the next line, with the close and star buttons in one row', () => {
    expect(buildCard(p, true, 'open')).toEqual({
      text: `⭐ ${HEAD}\nOpis.`,
      keyboard: [
        [
          { text: CARD_BUTTON_CLOSE, data: `c:${p.id}` },
          { text: CARD_BUTTON_REMOVE, data: `u:${p.id}` },
        ],
      ],
      silent: true,
      html: false,
      kind: 'card',
    });
  });

  it('without a description (also whitespace only): one line and only the star button, in both views', () => {
    for (const view of ['closed', 'open'] as const) {
      for (const desc of ['', ' ', ' \n\t ']) {
        const card = buildCard({ ...p, desc, categories: [] }, false, view);
        expect(card.text).toBe('19:30 · HRT 1 · Planet oceana');
        expect(card.keyboard).toEqual([[{ text: CARD_BUTTON_SAVE, data: `s:${p.id}` }]]);
      }
    }
  });

  it('open: keeps a description of exactly the limit whole and cuts a longer one with "…"', () => {
    const descOf = (desc: string) => buildCard({ ...p, desc }, false, 'open').text.split('\n')[1] ?? '';
    const exact = 'a'.repeat(CARD_DESC_MAX_CHARS);
    expect(descOf(exact)).toBe(exact);
    const cut = descOf('riječ '.repeat(400));
    expect(cut.length).toBeLessThanOrEqual(CARD_DESC_MAX_CHARS);
    expect(cut.length).toBeGreaterThan(CARD_DESC_MAX_CHARS - 10);
    expect(cut.endsWith('riječ…')).toBe(true);
  });

  it('is plain text: special characters are not escaped', () => {
    const card = buildCard({ ...p, title: 'Rock & <Roll>', desc: 'a < b & c' }, false, 'open');
    expect(card.html).toBe(false);
    expect(card.text).toContain('Rock & <Roll>');
    expect(card.text.endsWith('\na < b & c')).toBe(true);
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
      expect(cardViewAfter('open', kb)).toBe('open');
      expect(cardViewAfter('close', kb)).toBe('closed');
    }
  });

  it('a star tap keeps the view; one-button cards and messages without a keyboard are closed', () => {
    for (const action of ['set', 'unset'] as const) {
      expect(cardViewAfter(action, row(`c:${p.id}`, `s:${p.id}`))).toBe('open');
      expect(cardViewAfter(action, row(`o:${p.id}`, `s:${p.id}`))).toBe('closed');
      expect(cardViewAfter(action, row(`s:${p.id}`))).toBe('closed');
      expect(cardViewAfter(action, undefined)).toBe('closed');
    }
  });

  it('reads callback_data, never the label', () => {
    expect(cardViewAfter('set', [[{ text: CARD_BUTTON_CLOSE, callback_data: `o:${p.id}` }]])).toBe('closed');
    expect(cardViewAfter('set', [[{ text: CARD_BUTTON_OPEN, callback_data: `c:${p.id}` }]])).toBe('open');
    expect(cardViewAfter('set', [[{ text: CARD_BUTTON_CLOSE }]])).toBe('closed');
  });
});

describe('texts', () => {
  it('heading: bold upper case day and date, then the count with the right plural and the hours', () => {
    const second = (n: number) => dayHeading('2026-12-15', n, WINDOW).split('\n')[1];
    expect(dayHeading('2026-12-15', 5, WINDOW)).toBe('<b>📺 UTORAK, 15. 12.</b>\n5 dokumentaraca · 16–24 h');
    expect([1, 2, 4, 11, 21].map(second)).toEqual([
      '1 dokumentarac · 16–24 h',
      '2 dokumentarca · 16–24 h',
      '4 dokumentarca · 16–24 h',
      '11 dokumentaraca · 16–24 h',
      '21 dokumentarac · 16–24 h',
    ]);
    expect(dayHeading('2026-12-17', 0, WINDOW)).toBe('<b>📺 ČETVRTAK, 17. 12.</b>\nNema dokumentaraca · 16–24 h');
    expect(dayHeading('2026-12-15', 1, { startHour: 18, endHour: 22 })).toContain('\n1 dokumentarac · 18–22 h');
  });

  it('escapes HTML, the ampersand first, and leaves Croatian letters and emoji alone', () => {
    expect(escapeHtml('a & b < c > d')).toBe('a &amp; b &lt; c &gt; d');
    expect(escapeHtml('<b>&lt;</b>')).toBe('&lt;b&gt;&amp;lt;&lt;/b&gt;');
    expect(escapeHtml('📺 ČETVRTAK, 17. 12. · 16–24 h')).toBe('📺 ČETVRTAK, 17. 12. · 16–24 h');
  });

  it('the heading has no markup besides the one bold tag', () => {
    for (let day = 14; day <= 20; day++) {
      const heading = dayHeading(`2026-12-${day}`, day, WINDOW);
      expect(heading.match(/<[^>]*>/g)).toEqual(['<b>', '</b>']);
      expect(heading.replace(/<\/?b>/g, '')).not.toMatch(/[<>&]/);
    }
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
    const [heading, ...cards] = cardDayMessages({ dayKey: '2026-12-14', items, total: 3 }, new Set([items[1]!.id]), WINDOW);
    expect(heading).toEqual({
      text: '<b>📺 PONEDJELJAK, 14. 12.</b>\n3 dokumentarca · 16–24 h',
      keyboard: [],
      silent: false,
      html: true,
      kind: 'heading',
    });
    expect(cards).toEqual([buildCard(items[0]!, false), buildCard(items[1]!, true), buildCard(items[2]!, false)]);
  });

  it('empty day: a heading in the digest, one plain line in /danas', () => {
    const plan = planCards([{ dayKey: '2026-12-14', items: [] }], 45);
    expect(cardDayMessages(plan.days[0]!, new Set(), WINDOW).map((m) => m.text)).toEqual([
      '<b>📺 PONEDJELJAK, 14. 12.</b>\nNema dokumentaraca · 16–24 h',
    ]);
    expect(todayMessages(plan, new Set(), WINDOW)).toEqual([
      { text: 'Nema dokumentaraca.', keyboard: [], silent: false, html: false, kind: 'other' },
    ]);
  });
});
