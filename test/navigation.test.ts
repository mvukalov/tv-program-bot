// The generated Worker types (D1Database) are global declarations, not a module, so they cannot be imported.
// oxlint-disable-next-line typescript/triple-slash-reference
/// <reference path="../src/worker/worker-configuration.d.ts" />
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_MESSAGES_COMMAND } from '../src/core/cards';
import { toProgrammeRow } from '../src/core/ingest';
import { TEXT } from '../src/core/messages';
import type { Programme } from '../src/core/types';
import type { DigestConfig, TelegramEnv } from '../src/worker/env';
import { META_LAST_INGEST_AT, setMeta, upsertProgrammes } from '../src/worker/store';
import { handleTelegramWebhook } from '../src/worker/telegram';
import { TelegramApiError, type TelegramClient } from '../src/worker/telegramApi';
import { createTestD1 } from './d1Sqlite';
import { at, MIN, prog } from './helpers';

/** The message log and navigation through the webhook: owner message in, sent messages and log rows out. */

const OWNER = 5550001;
const SECRET = 's'.repeat(64);
const env = { TELEGRAM_WEBHOOK_SECRET: SECRET, TELEGRAM_CHAT_ID: OWNER } as TelegramEnv;
const config: DigestConfig = {
  channels: ['HRT 1', 'HRT 2', 'HRT 3'],
  kinds: ['documentary'],
  overrides: { alwaysDoc: [], alwaysShow: [] },
  window: { startHour: 16, endHour: 24 },
  weekdays: [1, 2, 3, 4, 5],
  digestHour: 19,
  dayCount: 5,
};
// Monday 14 Dec 2026, 13:00 in Zagreb.
const now = at('2026-12-14T12:00:00Z');
const onDay = (day: number, n: number): Programme[] =>
  Array.from({ length: n }, (_, i) =>
    prog({ start: new Date(at(`2026-12-${day}T15:00:00Z`) + i * 5 * MIN).toISOString(), title: `D${day}-${i + 1}` }),
  );
const tooOld = () => new TelegramApiError('sendMessage', 400, 'Bad Request: message to be replied not found');

async function setup(programmes: readonly Programme[], ingestAt = now - 60 * MIN) {
  const t = createTestD1();
  await upsertProgrammes(t.db, programmes.map((p) => toProgrammeRow({ programme: p, kind: 'documentary' }, now)));
  await setMeta(t.db, META_LAST_INGEST_AT, new Date(ingestAt).toISOString());
  const sent: { id: number; text: string; silent: boolean; replyTo: number | undefined }[] = [];
  let nextId = 100;
  const state: {
    /** sendMessage attempts, failed ones included. */
    attempts: number;
    replyError: Error | null;
    failAtAttempt: number;
    /** D1 fails on statements on the messages table. */
    brokenLog: boolean;
  } = { attempts: 0, replyError: null, failAtAttempt: 0, brokenLog: false };
  const api: TelegramClient = {
    sendMessage: async (_chat, text, _markup, silent = false, _html = false, replyTo = undefined) => {
      state.attempts++;
      if (state.attempts === state.failAtAttempt) throw new TelegramApiError('sendMessage', 429, 'Too Many Requests');
      if (replyTo !== undefined && state.replyError) throw state.replyError;
      const id = nextId++;
      sent.push({ id, text, silent, replyTo });
      return id;
    },
    editMessageText: async () => {},
    answerCallbackQuery: async () => {},
    deleteMessages: async () => {},
  };
  const db = {
    prepare: (sql: string) => {
      if (state.brokenLog && /\bmessages\b/.test(sql)) throw new Error('D1 down');
      return t.db.prepare(sql);
    },
    batch: (statements: D1PreparedStatement[]) => t.db.batch(statements),
  } as unknown as D1Database;
  /** Sends one owner message and returns what the bot sent for it. */
  const say = async (text: string | undefined) => {
    sent.length = 0;
    state.attempts = 0;
    t.counter.queries = 0;
    const message = { message_id: nextId++, chat: { id: OWNER }, from: { id: OWNER }, ...(text ? { text } : {}) };
    expect(await handleTelegramWebhook(SECRET, async () => ({ update_id: 1, message }), { db, env, config, api })).toBe(200);
    return [...sent];
  };
  const rows = (where = '1 = 1') =>
    t.sqlite
      .prepare(`SELECT telegram_message_id AS id, kind, for_date, scope, keep FROM messages WHERE ${where} ORDER BY id`)
      .all();
  return { ...t, say, rows, state };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('message log', () => {
  it('logs the owner message and every sent message with its kind, day and scope', async () => {
    const t = await setup(onDay(14, 1));
    await t.say('/danas');
    expect(t.rows()).toEqual([
      { id: 100, kind: 'user', for_date: null, scope: null, keep: 0 },
      { id: 101, kind: 'heading', for_date: '2026-12-14', scope: 'day', keep: 0 },
      { id: 102, kind: 'card', for_date: '2026-12-14', scope: 'day', keep: 0 },
    ]);
  });

  it('logs messages the bot does not understand, also without text', async () => {
    const t = await setup([]);
    await t.say('bok');
    await t.say(undefined);
    expect(t.rows().map((r) => r.kind)).toEqual(['user', 'other', 'user', 'other']);
  });

  it('keeps only the newest /start reply', async () => {
    const t = await setup([]);
    await t.say('/start');
    expect(t.rows('keep = 1').map((r) => r.id)).toEqual([101]);
    await t.say('/start');
    expect(t.rows('keep = 1').map((r) => r.id)).toEqual([103]);
    expect(t.rows()).toHaveLength(4);
  });

  it('an update delivered twice logs the owner message once', async () => {
    const t = await setup([]);
    const insert = "INSERT INTO messages (chat_id, telegram_message_id, kind, created_at) VALUES (?, 100, 'user', 'x')";
    t.sqlite.prepare(insert).run(OWNER);
    await t.say('/start');
    expect(t.rows().map((r) => r.id)).toEqual([100, 101]);
  });

  it('a broken log changes nothing about sending', async () => {
    const t = await setup(onDay(14, 2));
    t.state.brokenLog = true;
    expect(await t.say('/danas')).toHaveLength(3);
    expect(await t.say('/danas')).toHaveLength(3);
    expect(console.error).toHaveBeenCalledWith('messages: log failed: Error: D1 down');
    expect(console.error).toHaveBeenCalledWith('telegram: message log not read: Error: D1 down');
  });

  it('an interrupted day is logged without scope and is sent again by the next tap', async () => {
    const t = await setup(onDay(14, 2));
    t.state.failAtAttempt = 3;
    expect(await t.say('/danas')).toHaveLength(2);
    expect(t.rows("kind IN ('heading', 'card')").map((r) => r.scope)).toEqual([null, null]);
    t.state.failAtAttempt = 0;
    expect(await t.say('/danas')).toHaveLength(3);
  });
});

describe('navigation on the second tap', () => {
  for (const [command, button, text] of [
    ['/danas', '📆 Danas', 'Današnji raspored ↑'],
    ['/digest', '📅 Tjedan', 'Tjedni raspored ↑'],
  ] as const) {
    it(`${command}: the second tap only replies, silently, to the first heading`, async () => {
      const t = await setup([...onDay(14, 2), ...onDay(16, 1)]);
      const first = await t.say(command);
      expect(first.length).toBeGreaterThan(1);
      for (const again of [command, button]) {
        expect(await t.say(again)).toEqual([{ id: expect.any(Number), text, silent: true, replyTo: first[0]!.id }]);
      }
      expect(t.rows().at(-1)).toMatchObject({ kind: 'other', scope: null });
    });

    it(`${command}: 400 on the reply sends the schedule again, and the next tap points to the new one`, async () => {
      const t = await setup([...onDay(14, 2), ...onDay(16, 1)]);
      const first = await t.say(command);
      t.state.replyError = tooOld();
      const second = await t.say(command);
      expect(second.map((m) => m.text)).toEqual(first.map((m) => m.text));
      t.state.replyError = null;
      expect((await t.say(command))[0]?.replyTo).toBe(second[0]!.id);
    });

    it(`${command}: 429 or a network error on the reply sends nothing more`, async () => {
      const t = await setup(onDay(14, 2));
      await t.say(command);
      for (const error of [
        new TelegramApiError('sendMessage', 429, 'Too Many Requests'),
        new Error('Telegram sendMessage request failed (TypeError)'),
      ]) {
        t.state.replyError = error;
        expect(await t.say(command)).toEqual([]);
        expect(t.state.attempts).toBe(1);
        expect(t.rows().at(-1)?.kind).toBe('user');
      }
    });
  }

  it('/danas and /digest do not navigate to each other', async () => {
    const t = await setup(onDay(14, 1));
    await t.say('/digest');
    expect(await t.say('/danas')).toHaveLength(2);
  });

  it('/digest needs a heading for every day it would send', async () => {
    const t = await setup(onDay(16, 1));
    await t.say('/digest');
    // Tuesday: the range is now Tuesday to the next Monday, which is not in the chat.
    vi.setSystemTime(now + 24 * 60 * MIN);
    const sent = await t.say('/digest');
    expect(sent.some((m) => m.text.includes('D16-1'))).toBe(true);
    expect(sent.some((m) => m.text === TEXT.navigateWeek)).toBe(false);
  });

  it('an empty /danas is not a target: the next tap reads the schedule again', async () => {
    const t = await setup([]);
    await t.say('/danas');
    expect((await t.say('/danas')).map((m) => m.text)).toEqual(['Nema dokumentaraca.']);
  });

  for (const command of ['/danas', '/digest'] as const) {
    it(`${command} worst case, with a failed navigation reply, uses exactly the 50 subrequests of Workers Free`, async () => {
      const days = command === '/danas' ? onDay(14, 60) : [14, 15, 16, 17, 18].flatMap((d) => onDay(d, 12));
      const t = await setup(days, now - 48 * 60 * MIN); // stale data: /digest also sends the warning
      await t.say(command);
      t.state.replyError = tooOld();
      const sent = await t.say(command);
      expect(sent).toHaveLength(MAX_MESSAGES_COMMAND);
      expect(sent.some((m) => m.text === TEXT.staleData)).toBe(command === '/digest');
      expect(t.state.attempts + t.counter.queries).toBe(50);
    });
  }
});
