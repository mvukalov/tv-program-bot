// The generated Worker types (D1Database) are global declarations, not a module, so they cannot be imported.
// oxlint-disable-next-line typescript/triple-slash-reference
/// <reference path="../src/worker/worker-configuration.d.ts" />
import { describe, expect, it } from 'vitest';
import { buildCard, MAX_MESSAGES_COMMAND, MAX_MESSAGES_CRON } from '../src/core/cards';
import { toProgrammeRow } from '../src/core/ingest';
import type { DigestMode } from '../src/core/digest';
import { TEXT } from '../src/core/messages';
import type { Programme } from '../src/core/types';
import { runDigest } from '../src/worker/digest';
import type { DigestConfig } from '../src/worker/env';
import { withMessageLog } from '../src/worker/messageLog';
import { addStar, META_LAST_INGEST_AT, metaKeysWithPrefix, setMeta, upsertProgrammes } from '../src/worker/store';
import type { TelegramClient } from '../src/worker/telegramApi';
import { createTestD1 } from './d1Sqlite';
import { at, MIN, prog } from './helpers';

const config: DigestConfig = {
  channels: ['HRT 1', 'HRT 2', 'HRT 3'],
  kinds: ['documentary'],
  overrides: { alwaysDoc: [], alwaysShow: [] },
  window: { startHour: 16, endHour: 24 },
  weekdays: [1, 2, 3, 4, 5],
  digestHour: 19,
  dayCount: 5,
};
// Sunday 13 Dec 2026, 19:05 in Zagreb (CET, UTC+1): digest hour.
const now = at('2026-12-13T18:05:00Z');
const HOUR = 60 * MIN;
const KEYS = ['14', '15', '16', '17', '18'].map((d) => `digest:2026-12-14:2026-12-${d}`);

/** n programmes on one December day, 5 minutes apart from 16:00 Zagreb. */
const onDay = (day: number, n: number): Programme[] =>
  Array.from({ length: n }, (_, i) =>
    prog({ start: new Date(at(`2026-12-${day}T15:00:00Z`) + i * 5 * MIN).toISOString(), title: `D${day}-${i + 1}` }),
  );

interface Sent {
  text: string;
  markup: unknown;
  silent: boolean;
  html: boolean;
}

/** SQLite D1 with the programmes and a fresh ingest, plus an API that can fail at the n-th message (1-based). */
async function setup(programmes: readonly Programme[], ingestAt = now - HOUR) {
  const { db, sqlite, counter } = createTestD1();
  await upsertProgrammes(db, programmes.map((p) => toProgrammeRow({ programme: p, kind: 'documentary' }, now - HOUR)));
  await setMeta(db, META_LAST_INGEST_AT, new Date(ingestAt).toISOString());
  const sent: Sent[] = [];
  const state = { failAt: 0 };
  const api: TelegramClient = {
    sendMessage: async (_chat, text, markup, silent = false, html = false) => {
      if (state.failAt === sent.length + 1) throw new Error('429');
      sent.push({ text, markup, silent, html });
      return sent.length;
    },
    editMessageText: async () => {},
    answerCallbackQuery: async () => {},
    deleteMessages: async () => {},
  };
  const marked = async () => [...(await metaKeysWithPrefix(db, 'digest:2026-12-14:'))].sort();
  /** One run as the Worker does it: the message log is written at the end, also after a failure. */
  const run = (mode: DigestMode, when = now) =>
    withMessageLog(db, when, (log) => runDigest(api, db, config, 42, when, mode, log));
  const logged = () =>
    sqlite.prepare('SELECT telegram_message_id AS id, kind, for_date, scope FROM messages ORDER BY id').all();
  return { db, api, sent, state, marked, run, logged, counter };
}

describe('runDigest cards', () => {
  for (const mode of ['cron', 'force'] as const) {
    it(`${mode}: each day is a heading and silent cards; an empty day is only a heading`, async () => {
      const monday = onDay(14, 2);
      const t = await setup(monday);
      await addStar(t.db, monday[1]!.id, now);
      const run = await t.run(mode);
      expect(run).toEqual({ sent: 5, cards: 2, skipped: 0, heldBack: 0, warned: false });
      expect(t.sent.map((m) => m.text)).toEqual([
        '<b>📺 PONEDJELJAK, 14. 12.</b>\n2 dokumentarca · 16–24 h',
        buildCard(monday[0]!, false).text,
        buildCard(monday[1]!, true).text,
        '<b>📺 UTORAK, 15. 12.</b>\nNema dokumentaraca · 16–24 h',
        '<b>📺 SRIJEDA, 16. 12.</b>\nNema dokumentaraca · 16–24 h',
        '<b>📺 ČETVRTAK, 17. 12.</b>\nNema dokumentaraca · 16–24 h',
        '<b>📺 PETAK, 18. 12.</b>\nNema dokumentaraca · 16–24 h',
      ]);
      expect(t.sent.map((m) => m.silent)).toEqual([false, true, true, false, false, false, false]);
      expect(t.sent.map((m) => m.html)).toEqual([true, false, false, true, true, true, true]);
      expect(t.sent[1]?.markup).toEqual({
        inline_keyboard: [
          [
            { text: '📖 Opis', callback_data: `o:${monday[0]!.id}` },
            { text: '☆ Spremi', callback_data: `s:${monday[0]!.id}` },
          ],
        ],
      });
      expect(t.sent[2]?.markup).toEqual({
        inline_keyboard: [
          [
            { text: '📖 Opis', callback_data: `o:${monday[1]!.id}` },
            { text: '⭐ Ukloni', callback_data: `u:${monday[1]!.id}` },
          ],
        ],
      });
      expect(await t.marked()).toEqual(mode === 'cron' ? KEYS : []);
    });
  }

  for (const [mode, cap] of [['cron', MAX_MESSAGES_CRON], ['force', MAX_MESSAGES_COMMAND]] as const) {
    it(`${mode}: at most ${cap} messages, the last one says how many programmes were skipped`, async () => {
      const t = await setup([14, 15, 16, 17, 18].flatMap((d) => onDay(d, 10)));
      const run = await t.run(mode);
      expect(t.sent).toHaveLength(cap);
      expect(run).toMatchObject({ sent: 5, cards: cap - 6, skipped: 50 - (cap - 6) });
      expect(t.sent.at(-1)?.html).toBe(false);
      expect(t.sent.at(-1)?.text).toMatch(new RegExp(`^Još ${run.skipped} emisij.*/danas`));
      expect(t.sent.filter((m) => m.html)).toHaveLength(5);
      // The cut is final: every day is marked, so the next hour sends nothing.
      if (mode === 'cron') {
        expect(await t.marked()).toEqual(KEYS);
        expect((await t.run('cron', now + HOUR)).sent).toBe(0);
        expect(t.sent).toHaveLength(cap);
      }
    });
  }

  it('the data warning counts towards the cap', async () => {
    const t = await setup([14, 15, 16, 17, 18].flatMap((d) => onDay(d, 10)), now - 48 * HOUR);
    const run = await t.run('cron');
    expect(run.warned).toBe(true);
    expect(t.sent[0]).toMatchObject({ text: TEXT.staleData, html: false });
    expect(t.sent).toHaveLength(MAX_MESSAGES_CRON);
  });

  it('worst case (messages and D1 queries together) stays at or below the 50 subrequests of Workers Free', async () => {
    const FREE_SUBREQUESTS = 50;
    for (const mode of ['cron', 'force'] as const) {
      const t = await setup([14, 15, 16, 17, 18].flatMap((d) => onDay(d, 10)), now - 48 * HOUR);
      t.counter.queries = 0;
      await t.run(mode);
      // The webhook adds 2 to force: the log lookup and a navigation reply that fails (see navigation.test.ts).
      expect(t.counter.queries).toBe(mode === 'cron' ? 10 : 3);
      expect(t.sent.length + t.counter.queries + (mode === 'cron' ? 0 : 2)).toBe(FREE_SUBREQUESTS);
    }
  });

  it('interrupted in the middle of a day: that day is not marked and the next run sends it whole', async () => {
    const t = await setup([...onDay(14, 2), ...onDay(15, 3), ...onDay(16, 1)]);
    t.state.failAt = 6; // Monday: 3 messages; Tuesday: heading, first card, then the failure.
    await expect(t.run('cron')).rejects.toThrow('429');
    expect(t.sent).toHaveLength(5);
    expect(await t.marked()).toEqual(KEYS.slice(0, 1));
    // What was sent is logged; only the complete day can be navigated to.
    expect(t.logged()).toEqual([
      { id: 1, kind: 'heading', for_date: '2026-12-14', scope: 'week' },
      { id: 2, kind: 'card', for_date: '2026-12-14', scope: 'week' },
      { id: 3, kind: 'card', for_date: '2026-12-14', scope: 'week' },
      { id: 4, kind: 'heading', for_date: '2026-12-15', scope: null },
      { id: 5, kind: 'card', for_date: '2026-12-15', scope: null },
    ]);

    t.state.failAt = 0;
    t.sent.length = 0;
    const run = await t.run('cron', now + HOUR);
    expect(run).toMatchObject({ sent: 4, cards: 4 });
    expect(t.sent[0]?.text).toBe('<b>📺 UTORAK, 15. 12.</b>\n3 dokumentarca · 16–24 h');
    expect(t.sent.some((m) => m.text.includes('D14-'))).toBe(false);
    expect(await t.marked()).toEqual(KEYS);
  });

  it('a failed skipped line leaves the last day unmarked', async () => {
    const t = await setup([14, 15, 16, 17, 18].flatMap((d) => onDay(d, 10)));
    t.state.failAt = MAX_MESSAGES_CRON;
    await expect(t.run('cron')).rejects.toThrow('429');
    expect(await t.marked()).toEqual(KEYS.slice(0, 4));
  });
});
