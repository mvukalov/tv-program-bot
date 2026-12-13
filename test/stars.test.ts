import { describe, expect, it } from 'vitest';
import {
  buildDayMessage,
  idsFromKeyboard,
  itemsForIds,
  STARRED_MARKER,
  TELEGRAM_TEXT_LIMIT,
  UNSTARRED_MARKER,
} from '../src/core/messages';
import { decideCardTap, toggleStar } from '../src/core/stars';
import type { CardAction } from '../src/core/cards';
import { at, prog } from './helpers';

const now = at('2026-12-08T12:00:00Z');
const WINDOW = { startHour: 16, endHour: 24 };

describe('toggleStar', () => {
  const future = { start: at('2026-12-08T19:00:00Z') };
  const past = { start: at('2026-12-08T11:00:00Z') };

  it('adds a star to an upcoming programme', () => {
    expect(toggleStar({ programme: future, isStarred: false, now })).toEqual({ action: 'add' });
  });

  it('removes an existing star, also after the programme started', () => {
    expect(toggleStar({ programme: future, isStarred: true, now })).toEqual({ action: 'remove' });
    expect(toggleStar({ programme: past, isStarred: true, now })).toEqual({ action: 'remove' });
  });

  it('refuses a programme that is no longer stored', () => {
    expect(toggleStar({ programme: null, isStarred: false, now })).toEqual({ action: 'missing' });
  });

  it('refuses a programme that already started (start == now counts as started)', () => {
    expect(toggleStar({ programme: past, isStarred: false, now })).toEqual({ action: 'started' });
    expect(toggleStar({ programme: { start: now }, isStarred: false, now })).toEqual({ action: 'started' });
  });

  it('double tap: two toggles return to the first state', () => {
    let starred = false;
    for (let i = 0; i < 2; i++) {
      const d = toggleStar({ programme: future, isStarred: starred, now });
      starred = d.action === 'add';
    }
    expect(starred).toBe(false);
  });
});

describe('decideCardTap', () => {
  const future = { start: now + 1 };
  const started = { start: now };
  const decide = (action: CardAction, isStarred: boolean, programme: { start: number } | null = future) =>
    decideCardTap({ action, programme, isStarred, now });

  it('does what the button says and writes only when the state changes', () => {
    expect(decide('set', false)).toEqual({ action: 'set', write: true });
    expect(decide('set', true)).toEqual({ action: 'set', write: false });
    expect(decide('unset', true)).toEqual({ action: 'unset', write: true });
    expect(decide('unset', false)).toEqual({ action: 'unset', write: false });
  });

  it('started programme: no new star, but an existing one stays or can be removed', () => {
    expect(decide('set', false, started)).toEqual({ action: 'started' });
    expect(decide('set', true, started)).toEqual({ action: 'set', write: false });
    expect(decide('unset', true, started)).toEqual({ action: 'unset', write: true });
  });

  it('missing programme: only an existing star can still be removed', () => {
    expect(decide('set', false, null)).toEqual({ action: 'missing' });
    expect(decide('set', true, null)).toEqual({ action: 'missing' });
    expect(decide('unset', false, null)).toEqual({ action: 'missing' });
    expect(decide('unset', true, null)).toEqual({ action: 'unset', write: true });
  });

  it('description buttons never write: allowed while the programme exists, also after the start', () => {
    for (const action of ['open', 'close'] as const) {
      for (const isStarred of [true, false]) {
        expect(decide(action, isStarred)).toEqual({ action });
        expect(decide(action, isStarred, started)).toEqual({ action });
        expect(decide(action, isStarred, null)).toEqual({ action: 'missing' });
      }
    }
  });
});

describe('message rebuild after a toggle', () => {
  const items = ['15:10', '17:00', '18:30', '19:15', '20:00', '21:40'].map((t, i) =>
    prog({ start: `2026-12-08T${t}:00Z`, title: `Dokumentarac ${i + 1}` }),
  );
  const toTelegram = (rows: { text: string; data: string }[][]) =>
    rows.map((r) => r.map((b) => ({ text: b.text, callback_data: b.data })));

  it('keeps the order from the keyboard and shows ⭐ on the starred item, line and button', () => {
    const original = buildDayMessage('2026-12-08', items, new Set(), WINDOW);
    const ids = idsFromKeyboard(toTelegram(original.keyboard));
    expect(ids).toEqual(items.map((p) => p.id));

    const starredId = items[3]!.id;
    const rebuilt = buildDayMessage('2026-12-08', itemsForIds(ids, [...items].reverse()), new Set([starredId]), WINDOW);

    expect(rebuilt.ids).toEqual(original.ids);
    const [on, off] = [STARRED_MARKER, UNSTARRED_MARKER];
    expect(rebuilt.text).toContain(`\n${on} 20:15 · HRT 2 · Dokumentarac 4`);
    expect(rebuilt.text.split(on)).toHaveLength(2);
    expect(rebuilt.keyboard.flat().map((b) => b.text)).toEqual([
      '📖 Cijeli opisi',
      `${off} 16:10 Dokumentarac 1`,
      `${off} 18:00 Dokumentarac 2`,
      `${off} 19:30 Dokumentarac 3`,
      `${on} 20:15 Dokumentarac 4`,
      `${off} 21:00 Dokumentarac 5`,
      `${off} 22:40 Dokumentarac 6`,
    ]);
    expect(rebuilt.text.replace(`${on} `, '')).toBe(original.text);
  });

  it('stays under the Telegram limit with many starred items and long descriptions', () => {
    const many = Array.from({ length: 40 }, (_, i) =>
      prog({ start: new Date(at('2026-12-08T15:00:00Z') + i * 6 * 60_000).toISOString(), desc: 'Opis '.repeat(200) }),
    );
    const rebuilt = buildDayMessage('2026-12-08', many, new Set(many.map((p) => p.id)), WINDOW);
    expect(rebuilt.text.length).toBeLessThanOrEqual(TELEGRAM_TEXT_LIMIT);
    const stars = rebuilt.keyboard.flat().filter((b) => b.data.startsWith('t:'));
    expect(stars.length).toBeGreaterThan(0);
    expect(stars.every((b) => b.text.startsWith(STARRED_MARKER))).toBe(true);
  });
});

describe('itemsForIds', () => {
  const a = prog({ start: '2026-12-08T17:00:00Z', title: 'A' });
  const b = prog({ start: '2026-12-08T18:00:00Z', title: 'B' });
  const c = prog({ start: '2026-12-08T19:00:00Z', title: 'C' });

  it('follows the keyboard order, not the order the rows came from D1', () => {
    expect(itemsForIds([c.id, a.id, b.id], [a, b, c]).map((p) => p.title)).toEqual(['C', 'A', 'B']);
  });

  it('drops ids no longer stored (pruned) and keeps the rest in order', () => {
    expect(itemsForIds([a.id, b.id, c.id], [c, a]).map((p) => p.title)).toEqual(['A', 'C']);
    expect(itemsForIds([a.id], [])).toEqual([]);
  });
});
