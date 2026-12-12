import { describe, expect, it } from 'vitest';
import {
  buildCard,
  CARD_DESC_MAX_CHARS,
  cardDayMessages,
  dayHeading,
  isCardKeyboard,
  planCards,
  skippedLine,
  todayMessages,
} from '../src/core/cards';
import { buildDayMessage, type KeyboardButton } from '../src/core/messages';
import { asOldNumberedKeyboard, at, MIN, OLD_MARKER_PAIRS, prog } from './helpers';

const window = { startHour: 16, endHour: 24 };
const toTelegram = (rows: KeyboardButton[][]) => rows.map((r) => r.map((b) => ({ text: b.text, callback_data: b.data })));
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
  it('has the programme line, the description on the next line and exactly one button', () => {
    expect(buildCard(p, false)).toEqual({
      text: '19:30 · HRT 1 · Planet oceana (Dokumentarni, Priroda)\nOpis.',
      keyboard: [[{ text: '☆ Spremi u favorite', data: `t:${p.id}` }]],
      silent: true,
    });
    expect(buildCard(p, true)).toEqual({
      text: '⭐ 19:30 · HRT 1 · Planet oceana (Dokumentarni, Priroda)\nOpis.',
      keyboard: [[{ text: '⭐ Spremljeno · ukloni', data: `t:${p.id}` }]],
      silent: true,
    });
  });

  it('is a single line without a description', () => {
    expect(buildCard({ ...p, desc: ' ', categories: [] }, false).text).toBe('19:30 · HRT 1 · Planet oceana');
  });

  it('keeps a description of exactly the limit whole and cuts a longer one with "…"', () => {
    const descOf = (desc: string) => buildCard({ ...p, desc }, false).text.split('\n')[1] ?? '';
    const exact = 'a'.repeat(CARD_DESC_MAX_CHARS);
    expect(descOf(exact)).toBe(exact);
    const cut = descOf('riječ '.repeat(400));
    expect(cut.length).toBeLessThanOrEqual(CARD_DESC_MAX_CHARS);
    expect(cut.length).toBeGreaterThan(CARD_DESC_MAX_CHARS - 10);
    expect(cut.endsWith('riječ…')).toBe(true);
  });
});

describe('isCardKeyboard', () => {
  it('recognises cards, whatever their label says', () => {
    expect(isCardKeyboard(toTelegram(buildCard(p, false).keyboard))).toBe(true);
    expect(isCardKeyboard(toTelegram(buildCard(p, true).keyboard))).toBe(true);
    expect(isCardKeyboard([[{ text: '🔔 1', callback_data: `t:${p.id}` }]])).toBe(true);
  });

  it('treats every old list as a list, also with one programme', () => {
    for (const n of [1, 2, 7]) {
      for (const view of ['short', 'full'] as const) {
        const list = toTelegram(buildDayMessage('2026-12-14', many(n), new Set(), window, { view }).keyboard);
        expect(isCardKeyboard(list)).toBe(false);
        for (const markers of OLD_MARKER_PAIRS) expect(isCardKeyboard(asOldNumberedKeyboard(list, markers))).toBe(false);
      }
    }
    const plain = toTelegram(buildDayMessage('2026-12-14', many(2), new Set(), window, { toggle: false }).keyboard);
    expect(isCardKeyboard(plain)).toBe(false);
    for (const markers of OLD_MARKER_PAIRS) expect(isCardKeyboard(asOldNumberedKeyboard(plain, markers))).toBe(false);
  });

  it('rejects empty keyboards, a lone toggle and other buttons, even with a card label', () => {
    const label = '☆ Spremi u favorite';
    expect(isCardKeyboard([])).toBe(false);
    expect(isCardKeyboard([[]])).toBe(false);
    expect(isCardKeyboard([[{ text: label }]])).toBe(false);
    expect(isCardKeyboard([[{ text: label, callback_data: 'x:full' }]])).toBe(false);
    expect(isCardKeyboard([[{ text: label, callback_data: 't:a' }], [{ text: label, callback_data: 'x:full' }]])).toBe(false);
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

  it('skipped line: count with the right form and the /danas hint', () => {
    const hint = 'Naredba /danas prikazuje dokumentarce za taj dan kad on dođe.';
    expect(skippedLine(1)).toBe(`Još 1 emisija nije prikazana. ${hint}`);
    expect(skippedLine(3)).toBe(`Još 3 emisije nisu prikazane. ${hint}`);
    expect(skippedLine(6)).toBe(`Još 6 emisija nije prikazano. ${hint}`);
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
