// The generated Worker types (D1Database) are global declarations, not a module, so they cannot be imported.
// oxlint-disable-next-line typescript/triple-slash-reference
/// <reference path="../src/worker/worker-configuration.d.ts" />
import { describe, expect, it } from 'vitest';
import { toProgrammeRow } from '../src/core/ingest';
import type { DigestMode } from '../src/core/digest';
import { TEXT } from '../src/core/messages';
import { buildListView } from '../src/core/schedule';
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

const HINT = '<i>Tapni naslov da ga spremiš u favorite. Opis otvara cijeli opis.</i>';
const tabs = (markup: unknown) =>
  ((markup as { inline_keyboard: { text: string }[][] }).inline_keyboard.at(-1) ?? []).map((b) => b.text);

describe('runDigest: one schedule message', () => {
  for (const mode of ['cron', 'force'] as const) {
    it(`${mode}: one HTML message with sound, the first day with programmes selected, tabs for days with data`, async () => {
      const monday = onDay(14, 2);
      const t = await setup([...monday, ...onDay(17, 1)]);
      await addStar(t.db, monday[1]!.id, now);
      const run = await t.run(mode);
      expect(run).toEqual({ sent: true, days: 5, programmes: 3, heldBack: 0, warned: false });
      expect(t.sent).toHaveLength(1);
      expect(t.sent[0]).toMatchObject({
        text: `<b>PONEDJELJAK, 14. 12.</b>\n2 dokumentarca · 16–24 h\n${HINT}`,
        silent: false,
        html: true,
      });
      expect(t.sent[0]?.markup).toEqual({
        inline_keyboard: [
          [
            { text: '☆ 16:00 D14-1', callback_data: `s:${monday[0]!.id}` },
            { text: 'Opis', callback_data: `v:${monday[0]!.id}` },
          ],
          [
            { text: '⭐ 16:05 D14-2', callback_data: `u:${monday[1]!.id}` },
            { text: 'Opis', callback_data: `v:${monday[1]!.id}` },
          ],
          [
            { text: '• Pon', callback_data: 'd:2026-12-14' },
            { text: 'Čet', callback_data: 'd:2026-12-17' },
          ],
        ],
      });
      expect(await t.marked()).toEqual(mode === 'cron' ? KEYS : []);
      expect(t.logged()).toEqual([{ id: 1, kind: 'heading', for_date: '2026-12-14', scope: 'week' }]);
    });
  }

  it('Monday without programmes: the first day that has them is selected', async () => {
    const t = await setup(onDay(16, 1));
    await t.run('cron');
    expect(t.sent[0]?.text.startsWith('<b>SRIJEDA, 16. 12.</b>')).toBe(true);
    expect(tabs(t.sent[0]?.markup)).toEqual(['• Sri']);
  });

  it('a week without documentaries (fresh data) is one message with Monday empty, and marks every day', async () => {
    const other = prog({ start: '2026-12-14T15:00:00Z', title: 'Nije dokumentarac', channel: 'HRT 4' });
    const t = await setup([other]);
    const run = await t.run('cron');
    expect(run).toMatchObject({ sent: true, days: 5, programmes: 0, warned: false });
    expect(t.sent.map((m) => m.text)).toEqual(['<b>PONEDJELJAK, 14. 12.</b>\nNema dokumentaraca.']);
    expect(await t.marked()).toEqual(KEYS);
  });

  it('the next hourly run sends nothing once the week is marked', async () => {
    const t = await setup(onDay(14, 2));
    await t.run('cron');
    expect(await t.run('cron', now + HOUR)).toMatchObject({ sent: false });
    expect(t.sent).toHaveLength(1);
  });

  it('shows up to 40 programmes of a day in one message, whatever the week holds', async () => {
    const t = await setup([14, 15, 16, 17, 18].flatMap((d) => onDay(d, 45)));
    await t.run('cron');
    expect(t.sent).toHaveLength(1);
    expect(t.sent[0]?.text).toContain('45 dokumentaraca');
    expect(t.sent[0]?.text.endsWith('Prikazano prvih 40.')).toBe(true);
    const keyboard = (t.sent[0]!.markup as { inline_keyboard: unknown[][] }).inline_keyboard;
    expect(keyboard).toHaveLength(41);
    expect(keyboard.flat().length).toBeLessThanOrEqual(100);
  });

  it('equals buildListView of the same week', async () => {
    const days = [14, 15, 16, 17, 18].map((d) => onDay(d, 2));
    const t = await setup(days.flat());
    await t.run('force');
    const view = buildListView(
      days.map((items, i) => ({ dayKey: `2026-12-${14 + i}`, items })),
      '2026-12-14',
      new Set(),
      config.window,
    );
    expect(t.sent[0]?.text).toBe(view.text);
  });
});

describe('runDigest: stale or missing data', () => {
  it('stale data: the warning, then the message; empty days are held back and not marked', async () => {
    const t = await setup([...onDay(14, 1), ...onDay(15, 1)], now - 48 * HOUR);
    const run = await t.run('cron');
    expect(run).toMatchObject({ sent: true, days: 2, heldBack: 3, warned: true });
    expect(t.sent.map((m) => m.text)).toEqual([TEXT.staleData, expect.stringContaining('PONEDJELJAK')]);
    expect(t.sent.map((m) => m.html)).toEqual([false, true]);
    expect(await t.marked()).toEqual([...KEYS.slice(0, 2), 'digest:2026-12-14:warning'].sort());
    // Still stale an hour later: the held-back days stay held back, nothing is sent.
    expect((await t.run('cron', now + HOUR)).sent).toBe(false);
    expect(t.sent).toHaveLength(2);
  });

  it('no data at all: only the warning, nothing marked but the warning', async () => {
    const t = await setup([], now - 48 * HOUR);
    const run = await t.run('cron');
    expect(run).toMatchObject({ sent: false, heldBack: 5, warned: true });
    expect(t.sent.map((m) => m.text)).toEqual([TEXT.staleData]);
    expect(await t.marked()).toEqual(['digest:2026-12-14:warning']);
  });

  it('a failed send marks nothing, so the next hour sends the message again', async () => {
    const t = await setup(onDay(14, 2));
    t.state.failAt = 1;
    await expect(t.run('cron')).rejects.toThrow('429');
    expect(await t.marked()).toEqual([]);
    t.state.failAt = 0;
    expect((await t.run('cron', now + HOUR)).sent).toBe(true);
    expect(t.sent).toHaveLength(1);
    expect(await t.marked()).toEqual(KEYS);
  });

  it('worst case (messages and D1 queries together) uses 7 subrequests for cron, 4 for force', async () => {
    for (const mode of ['cron', 'force'] as const) {
      const t = await setup([14, 15, 16, 17, 18].flatMap((d) => onDay(d, 45)), now - 48 * HOUR);
      t.counter.queries = 0;
      await t.run(mode);
      // cron: sent keys, programmes with stars and last ingest, warning mark, day marks, message log write.
      // force: programmes with stars and last ingest, message log write. The webhook adds 2 (navigation.test.ts).
      expect(t.counter.queries).toBe(mode === 'cron' ? 5 : 2);
      expect(t.sent).toHaveLength(2);
      expect(t.sent.length + t.counter.queries).toBe(mode === 'cron' ? 7 : 4);
    }
  });
});
