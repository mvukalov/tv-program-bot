// The generated Worker types (D1Database) are global declarations, not a module, so they cannot be imported.
// oxlint-disable-next-line typescript/triple-slash-reference
/// <reference path="../src/worker/worker-configuration.d.ts" />
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toProgrammeRow } from '../src/core/ingest';
import {
  buildDayMessage,
  LEGACY_QUICK_BUTTONS_STARRED,
  QUICK_BUTTONS,
  STARRED_MARKER,
  TEXT,
  UNSTARRED_MARKER,
} from '../src/core/messages';
import { buildDetailView, buildListView, type ScheduleDay } from '../src/core/schedule';
import type { Programme } from '../src/core/types';
import type { DigestConfig, TelegramEnv } from '../src/worker/env';
import { sendView } from '../src/worker/messageLog';
import { upsertProgrammes } from '../src/worker/store';
import { handleTelegramWebhook } from '../src/worker/telegram';
import {
  quickReplyKeyboard,
  telegramClient,
  TelegramApiError,
  toInlineKeyboard,
  type TelegramClient,
} from '../src/worker/telegramApi';
import { createTestD1 } from './d1Sqlite';
import { asOldNumberedKeyboard, at, OLD_MARKER_PAIRS, prog, RETIRED_MARKERS } from './helpers';

const TOKEN = '123456:FAKE-token-for-tests-only-not-real-xxxx';

describe('telegramClient (fake fetch)', () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const replying = (status: number, body: unknown) => async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  };

  it('posts JSON to the method URL and resolves on ok: true', async () => {
    calls.length = 0;
    const api = telegramClient(TOKEN, replying(200, { ok: true, result: {} }));
    const button = { text: `${UNSTARRED_MARKER} 19:00 Prvi`, callback_data: 't:x' };
    await api.sendMessage(42, 'Bok', { inline_keyboard: [[button]] });
    await api.editMessageText(42, 7, 'Novo');
    await api.answerCallbackQuery('cq', TEXT.starAdded);
    expect(calls.map((c) => c.url)).toEqual([
      `https://api.telegram.org/bot${TOKEN}/sendMessage`,
      `https://api.telegram.org/bot${TOKEN}/editMessageText`,
      `https://api.telegram.org/bot${TOKEN}/answerCallbackQuery`,
    ]);
    expect(calls.map((c) => JSON.parse(String(c.init.body)))).toEqual([
      { chat_id: 42, text: 'Bok', reply_markup: { inline_keyboard: [[button]] } },
      { chat_id: 42, message_id: 7, text: 'Novo' },
      { callback_query_id: 'cq', text: TEXT.starAdded },
    ]);
    expect(calls.every((c) => c.init.method === 'POST')).toBe(true);
  });

  it('sets disable_notification only for silent messages', async () => {
    calls.length = 0;
    const api = telegramClient(TOKEN, replying(200, { ok: true, result: {} }));
    await api.sendMessage(42, 'Kartica', undefined, true);
    await api.sendMessage(42, 'Naslov', undefined, false);
    expect(calls.map((c) => JSON.parse(String(c.init.body)))).toEqual([
      { chat_id: 42, text: 'Kartica', disable_notification: true },
      { chat_id: 42, text: 'Naslov' },
    ]);
  });

  it('sets parse_mode only for HTML messages and HTML edits', async () => {
    calls.length = 0;
    const api = telegramClient(TOKEN, replying(200, { ok: true, result: {} }));
    await api.sendMessage(42, '<b>Naslov</b>', undefined, false, true);
    await api.sendMessage(42, 'Obično', undefined, true);
    await api.editMessageText(42, 7, 'Stari popis');
    await api.editMessageText(42, 7, '<b>Raspored</b>', undefined, true);
    expect(calls.map((c) => JSON.parse(String(c.init.body)))).toEqual([
      { chat_id: 42, text: '<b>Naslov</b>', parse_mode: 'HTML' },
      { chat_id: 42, text: 'Obično', disable_notification: true },
      { chat_id: 42, message_id: 7, text: 'Stari popis' },
      { chat_id: 42, message_id: 7, text: '<b>Raspored</b>', parse_mode: 'HTML' },
    ]);
  });

  it('a schedule view sent through the client: HTML with sound, buttons, labels unescaped, logged as heading', async () => {
    calls.length = 0;
    const api = telegramClient(TOKEN, replying(200, { ok: true, result: { message_id: 77 } }));
    const items = [prog({ start: '2026-12-08T17:00:00Z', title: 'Rock & <Roll>' })];
    const log: Parameters<typeof sendView>[2] = [];
    const view = buildListView([{ dayKey: '2026-12-08', items }], '2026-12-08', new Set(), { startHour: 16, endHour: 24 });
    await sendView(api, 42, log, view, { scope: 'day', forDate: '2026-12-08' });
    const body = JSON.parse(String(calls[0]?.init.body)) as {
      parse_mode?: string;
      disable_notification?: boolean;
      reply_markup: { inline_keyboard: { text: string }[][] };
    };
    expect(body.parse_mode).toBe('HTML');
    expect(body.disable_notification).toBeUndefined();
    expect(body.reply_markup.inline_keyboard[0]?.[0]?.text).toBe('☆ 18:00 Rock & <Roll>');
    expect(log).toEqual([{ chatId: 42, telegramMessageId: 77, kind: 'heading', forDate: '2026-12-08', scope: 'day', keep: false }]);
  });

  it('sends the quick reply keyboard as reply_markup', async () => {
    calls.length = 0;
    const api = telegramClient(TOKEN, replying(200, { ok: true, result: {} }));
    await api.sendMessage(42, 'Bok', quickReplyKeyboard());
    expect(calls.map((c) => JSON.parse(String(c.init.body)))).toEqual([
      {
        chat_id: 42,
        text: 'Bok',
        reply_markup: {
          keyboard: [[{ text: '📅 Tjedan' }, { text: '📆 Danas' }, { text: '⭐ Favoriti' }]],
          is_persistent: true,
          resize_keyboard: true,
        },
      },
    ]);
  });

  it('returns the message id of a sent message, null when the answer has none', async () => {
    expect(await telegramClient(TOKEN, replying(200, { ok: true, result: { message_id: 77 } })).sendMessage(42, 'x')).toBe(77);
    expect(await telegramClient(TOKEN, replying(200, { ok: true, result: {} })).sendMessage(42, 'x')).toBeNull();
    expect(await telegramClient(TOKEN, replying(200, { ok: true })).sendMessage(42, 'x')).toBeNull();
  });

  it('sends reply_parameters and deleteMessages as Telegram expects', async () => {
    calls.length = 0;
    const api = telegramClient(TOKEN, replying(200, { ok: true, result: true }));
    await api.sendMessage(42, 'Gore', undefined, true, false, 7);
    await api.deleteMessages(42, [1, 2]);
    expect(calls[1]?.url).toBe(`https://api.telegram.org/bot${TOKEN}/deleteMessages`);
    expect(calls.map((c) => JSON.parse(String(c.init.body)))).toEqual([
      { chat_id: 42, text: 'Gore', disable_notification: true, reply_parameters: { message_id: 7 } },
      { chat_id: 42, message_ids: [1, 2] },
    ]);
  });

  it('throws TelegramApiError with code and description, never the token', async () => {
    const api = telegramClient(TOKEN, replying(400, { ok: false, error_code: 400, description: 'Bad Request: message is not modified' }));
    const err = await api.editMessageText(1, 2, 'x').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TelegramApiError);
    expect(err).toMatchObject({ method: 'editMessageText', errorCode: 400, description: 'Bad Request: message is not modified' });
    expect(String((err as Error).message)).not.toContain(TOKEN);
  });

  it('reports a non-JSON answer with the HTTP status', async () => {
    const api = telegramClient(TOKEN, replying(502, '<html>bad gateway</html>'));
    await expect(api.sendMessage(1, 'x')).rejects.toMatchObject({ errorCode: 502, description: 'unexpected response' });
  });

  it('hides the URL (and token) when fetch itself fails', async () => {
    const api = telegramClient(TOKEN, async (url) => {
      throw new TypeError(`fetch failed for ${url}`);
    });
    const err = (await api.sendMessage(1, 'x').catch((e: unknown) => e)) as Error;
    expect(err.message).toBe('Telegram sendMessage request failed (TypeError)');
    expect(err.message).not.toContain(TOKEN);
  });
});

describe('handleTelegramWebhook (no schedule data)', () => {
  const OWNER = 5550001;
  const SECRET = 's'.repeat(64);
  const env = { TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_WEBHOOK_SECRET: SECRET, TELEGRAM_CHAT_ID: OWNER, WEEKDAYS: [1, 2, 3, 4, 5] } as TelegramEnv;
  const config = {} as DigestConfig;
  const noDb = createTestD1().db;

  function fakeApi(failSend = false) {
    const sent: string[] = [];
    const markups: unknown[] = [];
    const answered: (string | undefined)[] = [];
    const api: TelegramClient = {
      sendMessage: async (_chat, text, markup) => {
        if (failSend) throw new TelegramApiError('sendMessage', 403, 'Forbidden: bot was blocked by the user');
        sent.push(text);
        markups.push(markup);
        return sent.length;
      },
      editMessageText: async () => {},
      answerCallbackQuery: async (_id, text) => {
        answered.push(text);
      },
      deleteMessages: async () => {},
    };
    return { api, sent, markups, answered };
  }
  const message = (chatId: number, text: string) => ({
    update_id: 1,
    message: { message_id: 1, chat: { id: chatId }, from: { id: chatId }, text },
  });

  it('answers 401 to a wrong or missing secret, without reading the body', async () => {
    const { api, sent } = fakeApi();
    let read = false;
    const body = async () => {
      read = true;
      return message(OWNER, '/start');
    };
    expect(await handleTelegramWebhook('wrong', body, { db: noDb, env, config, api })).toBe(401);
    expect(await handleTelegramWebhook(undefined, body, { db: noDb, env, config, api })).toBe(401);
    expect(read).toBe(false);
    expect(sent).toEqual([]);
  });

  it('/start sends the greeting; unknown text sends the hint', async () => {
    const { api, sent } = fakeApi();
    expect(await handleTelegramWebhook(SECRET, async () => message(OWNER, '/start'), { db: noDb, env, config, api })).toBe(200);
    expect(await handleTelegramWebhook(SECRET, async () => message(OWNER, 'bok'), { db: noDb, env, config, api })).toBe(200);
    expect(sent).toEqual([TEXT.start, TEXT.unknown]);
  });

  it('/start carries the persistent quick reply keyboard; the hint does not', async () => {
    const { api, markups } = fakeApi();
    await handleTelegramWebhook(SECRET, async () => message(OWNER, '/start'), { db: noDb, env, config, api });
    await handleTelegramWebhook(SECRET, async () => message(OWNER, 'Danas'), { db: noDb, env, config, api });
    expect(markups).toEqual([
      { keyboard: [QUICK_BUTTONS.map((text) => ({ text }))], is_persistent: true, resize_keyboard: true },
      undefined,
    ]);
  });

  it('ignores a quick button tap from a stranger silently with 200', async () => {
    const { api, sent } = fakeApi();
    for (const label of QUICK_BUTTONS) {
      expect(await handleTelegramWebhook(SECRET, async () => message(987, label), { db: noDb, env, config, api })).toBe(200);
    }
    expect(sent).toEqual([]);
  });

  it('ignores a stranger silently with 200', async () => {
    const { api, sent } = fakeApi();
    expect(await handleTelegramWebhook(SECRET, async () => message(987, '/start'), { db: noDb, env, config, api })).toBe(200);
    expect(sent).toEqual([]);
  });

  it('answers 200 when a handler fails or the body is not JSON (Telegram must not retry)', async () => {
    const { api } = fakeApi(true);
    expect(await handleTelegramWebhook(SECRET, async () => message(OWNER, '/start'), { db: noDb, env, config, api })).toBe(200);
    const broken = async () => {
      throw new SyntaxError('Unexpected token');
    };
    expect(await handleTelegramWebhook(SECRET, broken, { db: noDb, env, config, api })).toBe(200);
  });

  it('always answers the callback query, also for invalid data', async () => {
    const { api, answered } = fakeApi();
    const update = {
      update_id: 2,
      callback_query: { id: 'cq', from: { id: OWNER }, data: 'nope', message: { message_id: 3, chat: { id: OWNER } } },
    };
    expect(await handleTelegramWebhook(SECRET, async () => update, { db: noDb, env, config, api })).toBe(200);
    expect(answered).toEqual([TEXT.staleMessage]);
  });
});

describe('handleTelegramWebhook (star and view taps, fake D1)', () => {
  const OWNER = 5550001;
  const SECRET = 's'.repeat(64);
  const env = { TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_WEBHOOK_SECRET: SECRET, TELEGRAM_CHAT_ID: OWNER, WEEKDAYS: [1, 2, 3, 4, 5] } as TelegramEnv;
  const config = { window: { startHour: 16, endHour: 24 } } as DigestConfig;
  const longDesc = 'Dugi opis emisije o prirodi i ljudima. '.repeat(10).trim();
  const items = [
    prog({ start: '2026-12-08T17:00:00Z', title: 'Prvi', desc: longDesc }),
    prog({ start: '2026-12-08T18:00:00Z', title: 'Drugi', desc: longDesc }),
  ];

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(at('2026-12-08T12:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Just the statements the tap handlers run: programmes by id, starred among ids, star insert and delete. */
  function fakeDb(programmes: readonly Programme[], starred: Set<string>): D1Database {
    const rows = programmes.map((p) => toProgrammeRow({ programme: p, kind: 'documentary' }, at('2026-12-08T06:00:00Z')));
    const prepare = (sql: string) => ({
      bind: (...args: unknown[]) => ({
        all: async () => {
          if (sql.includes('FROM programmes')) return { results: rows.filter((r) => args.includes(r.id)) };
          if (sql.includes('FROM starred')) return { results: [...starred].filter((id) => args.includes(id)).map((id) => ({ programme_id: id })) };
          throw new Error(`unexpected query ${sql}`);
        },
        run: async () => {
          const id = String(args[0]);
          if (sql.startsWith('INSERT INTO starred')) starred.add(id);
          else if (sql.startsWith('DELETE FROM starred')) starred.delete(id);
          else throw new Error(`unexpected statement ${sql}`);
          return {};
        },
      }),
    });
    return { prepare } as unknown as D1Database;
  }

  function recordingApi() {
    const edits: { text: string; keyboard: { text: string; callback_data?: string }[][] }[] = [];
    const answered: (string | undefined)[] = [];
    const api: TelegramClient = {
      sendMessage: async () => null,
      editMessageText: async (_chat, _msg, text, markup) => {
        edits.push({ text, keyboard: markup?.inline_keyboard ?? [] });
      },
      answerCallbackQuery: async (_id, text) => {
        answered.push(text);
      },
      deleteMessages: async () => {},
    };
    return { api, edits, answered };
  }

  const tap = (data: string, keyboard: unknown) => async () => ({
    update_id: 9,
    callback_query: {
      id: 'cq',
      from: { id: OWNER },
      data,
      message: { message_id: 7, chat: { id: OWNER }, reply_markup: { inline_keyboard: keyboard } },
    },
  });
  const sentKeyboard = (view: 'short' | 'full', starred: ReadonlySet<string>) =>
    toInlineKeyboard(buildDayMessage('2026-12-08', items, starred, config.window, { view }).keyboard).inline_keyboard;

  it('a star tap in the full view keeps the full view', async () => {
    const starred = new Set<string>();
    const { api, edits, answered } = recordingApi();
    const update = tap(`t:${items[0]!.id}`, sentKeyboard('full', starred));
    expect(await handleTelegramWebhook(SECRET, update, { db: fakeDb(items, starred), env, config, api })).toBe(200);
    expect(answered).toEqual([TEXT.starAdded]);
    expect(edits).toHaveLength(1);
    expect(edits[0]?.text).toContain(`\n${STARRED_MARKER} 18:00 · HRT 2 · Prvi (Dokumentarni) – ${longDesc}`);
    expect(edits[0]?.keyboard[1]).toEqual([{ text: `${STARRED_MARKER} 18:00 Prvi`, callback_data: `t:${items[0]!.id}` }]);
    expect(edits[0]?.keyboard[0]).toEqual([{ text: '📄 Kraće', callback_data: 'x:short' }]);
  });

  it('a star tap in the short view keeps the short view', async () => {
    const starred = new Set<string>();
    const { api, edits } = recordingApi();
    await handleTelegramWebhook(SECRET, tap(`t:${items[1]!.id}`, sentKeyboard('short', starred)), {
      db: fakeDb(items, starred),
      env,
      config,
      api,
    });
    expect(edits[0]?.text).not.toContain(longDesc);
    expect(edits[0]?.keyboard[0]).toEqual([{ text: '📖 Cijeli opisi', callback_data: 'x:full' }]);
  });

  it('the view toggle redraws in the other view, keeps the stars, stores nothing and answers with a toast', async () => {
    const starred = new Set([items[1]!.id]);
    const { api, edits, answered } = recordingApi();
    const deps = { db: fakeDb(items, starred), env, config, api };
    await handleTelegramWebhook(SECRET, tap('x:full', sentKeyboard('short', starred)), deps);
    await handleTelegramWebhook(SECRET, tap('x:short', sentKeyboard('full', starred)), deps);
    expect(answered).toEqual([TEXT.viewFull, TEXT.viewShort]);
    expect(answered).toEqual(['Cijeli opisi', 'Kraće']);
    expect(edits[0]?.text).toContain(longDesc);
    expect(edits[0]?.keyboard.flat().map((b) => b.text)).toEqual(['📄 Kraće', `${UNSTARRED_MARKER} 18:00 Prvi`, `${STARRED_MARKER} 19:00 Drugi`]);
    expect(edits[1]?.text).not.toContain(longDesc);
    expect(edits[1]?.keyboard.flat().map((b) => b.text)).toEqual(['📖 Cijeli opisi', `${UNSTARRED_MARKER} 18:00 Prvi`, `${STARRED_MARKER} 19:00 Drugi`]);
    expect([...starred]).toEqual([items[1]!.id]);
  });

  it('old messages with the toggle at the bottom: star and view taps work and redraw with the toggle on top', async () => {
    const starred = new Set<string>();
    const legacy = (view: 'short' | 'full') => {
      const [toggleRow, ...starRows] = sentKeyboard(view, starred);
      return [...starRows, toggleRow!];
    };
    const { api, edits, answered } = recordingApi();
    const deps = { db: fakeDb(items, starred), env, config, api };
    await handleTelegramWebhook(SECRET, tap(`t:${items[0]!.id}`, legacy('full')), deps);
    await handleTelegramWebhook(SECRET, tap('x:full', legacy('short')), deps);
    expect(answered).toEqual([TEXT.starAdded, TEXT.viewFull]);
    for (const edit of edits) {
      expect(edit.text).toContain(longDesc);
      expect(edit.keyboard.flat().map((b) => b.text)).toEqual(['📄 Kraće', `${STARRED_MARKER} 18:00 Prvi`, `${UNSTARRED_MARKER} 19:00 Drugi`]);
    }
  });

  for (const markers of OLD_MARKER_PAIRS) {
    it(`old numbered messages with ${markers.starred} / ${markers.unstarred} buttons: taps work and redraw with one ⭐ / ☆ button each`, async () => {
      const starred = new Set([items[1]!.id]);
      const { api, edits, answered } = recordingApi();
      const deps = { db: fakeDb(items, starred), env, config, api };
      const old = (view: 'short' | 'full') => asOldNumberedKeyboard(sentKeyboard(view, starred), markers);
      expect(old('full').map((r) => r.map((b) => b.text))).toEqual([
        ['📄 Kraće'],
        [`${markers.unstarred} 1`, `${markers.starred} 2`],
      ]);

      await handleTelegramWebhook(SECRET, tap(`t:${items[0]!.id}`, old('full')), deps); // star Prvi
      await handleTelegramWebhook(SECRET, tap(`t:${items[1]!.id}`, old('short')), deps); // unstar Drugi
      await handleTelegramWebhook(SECRET, tap('x:full', old('short')), deps);
      expect(answered).toEqual([TEXT.starAdded, TEXT.starRemoved, TEXT.viewFull]);
      expect([...starred]).toEqual([items[0]!.id]);
      expect(edits.map((e) => e.keyboard.map((r) => r.map((b) => b.text)))).toEqual([
        [['📄 Kraće'], [`${STARRED_MARKER} 18:00 Prvi`], [`${STARRED_MARKER} 19:00 Drugi`]],
        [['📖 Cijeli opisi'], [`${STARRED_MARKER} 18:00 Prvi`], [`${UNSTARRED_MARKER} 19:00 Drugi`]],
        [['📄 Kraće'], [`${STARRED_MARKER} 18:00 Prvi`], [`${UNSTARRED_MARKER} 19:00 Drugi`]],
      ]);
      expect(edits.map((e) => e.keyboard.flat().map((b) => b.callback_data))).toEqual([
        ['x:short', `t:${items[0]!.id}`, `t:${items[1]!.id}`],
        ['x:full', `t:${items[0]!.id}`, `t:${items[1]!.id}`],
        ['x:short', `t:${items[0]!.id}`, `t:${items[1]!.id}`],
      ]);
      expect(edits[0]?.text).toContain(longDesc);
      expect(edits[1]?.text).not.toContain(longDesc);
      for (const edit of edits) {
        expect(edit.text).toContain(`\n${STARRED_MARKER} 18:00 · HRT 2 · Prvi`);
        expect(edit.text).not.toMatch(/^(?:\S+ )?\d+\. /m);
        for (const marker of RETIRED_MARKERS) expect(edit.text).not.toContain(marker);
      }
    });
  }

  it('PR #8 (★) and PR #9 (⭐) lists, also with one programme, stay lists after star and view taps', async () => {
    for (const marker of ['★', '⭐']) {
      for (const listed of [items, items.slice(0, 1)]) {
        const starred = new Set([items[0]!.id]);
        const { api, edits } = recordingApi();
        const deps = { db: fakeDb(items, starred), env, config, api };
        const keyboard = toInlineKeyboard(
          buildDayMessage('2026-12-08', listed, starred, config.window).keyboard,
        ).inline_keyboard.map((r) => r.map((b) => ({ ...b, text: b.text.replace(STARRED_MARKER, marker) })));
        expect(keyboard[1]?.[0]?.text).toBe(`${marker} 18:00 Prvi`);
        await handleTelegramWebhook(SECRET, tap(`t:${items[0]!.id}`, keyboard), deps);
        await handleTelegramWebhook(SECRET, tap('x:full', keyboard), deps);
        expect(edits).toHaveLength(2);
        for (const edit of edits) {
          expect(edit.text).toContain('📺 Utorak, 8. 12. · dokumentarci 16–24 h');
          expect(edit.keyboard).toHaveLength(listed.length + 1);
        }
      }
    }
  });

  it('old lists without a toggle row stay lists, also with a single programme', async () => {
    for (const listed of [items, items.slice(1)]) {
      const { api, edits } = recordingApi();
      const deps = { db: fakeDb(items, new Set()), env, config, api };
      const plain = buildDayMessage('2026-12-08', listed, new Set(), config.window, { toggle: false }).keyboard;
      await handleTelegramWebhook(SECRET, tap(`t:${items[1]!.id}`, toInlineKeyboard(plain).inline_keyboard), deps);
      expect(edits).toHaveLength(1);
      expect(edits[0]?.text).toContain('📺 Utorak, 8. 12. · dokumentarci 16–24 h');
      expect(edits[0]?.text).toContain('\n⭐ 19:00 · HRT 2 · Drugi');
      expect(edits[0]?.keyboard.flat().map((b) => b.callback_data)).toEqual(['x:full', ...listed.map((p) => `t:${p.id}`)]);
    }
  });

  it('a second tap on a stale list button still toggles (unchanged)', async () => {
    const starred = new Set<string>();
    const { api, answered } = recordingApi();
    const deps = { db: fakeDb(items, starred), env, config, api };
    const stale = sentKeyboard('short', new Set());
    await handleTelegramWebhook(SECRET, tap(`t:${items[0]!.id}`, stale), deps);
    await handleTelegramWebhook(SECRET, tap(`t:${items[0]!.id}`, stale), deps);
    expect(answered).toEqual([TEXT.starAdded, TEXT.starRemoved]);
    expect([...starred]).toEqual([]);
  });

  it('the view toggle swallows only "message is not modified" and always answers', async () => {
    const starred = new Set<string>();
    const answered: (string | undefined)[] = [];
    const editFailing = (description: string): TelegramClient => ({
      sendMessage: async () => null,
      editMessageText: async () => {
        throw new TelegramApiError('editMessageText', 400, description);
      },
      answerCallbackQuery: async (_id, text) => {
        answered.push(text);
      },
      deleteMessages: async () => {},
    });
    const db = fakeDb(items, starred);
    const kb = sentKeyboard('short', starred);
    await handleTelegramWebhook(SECRET, tap('x:full', kb), { db, env, config, api: editFailing('Bad Request: message is not modified') });
    await handleTelegramWebhook(SECRET, tap('x:full', kb), { db, env, config, api: editFailing('Bad Request: chat not found') });
    expect(answered).toEqual([TEXT.viewFull, TEXT.error]);
  });

  it('a star tap on an old list swallows only "message is not modified" and always answers', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const answered: (string | undefined)[] = [];
    const editFailing = (description: string): TelegramClient => ({
      sendMessage: async () => null,
      editMessageText: async () => {
        throw new TelegramApiError('editMessageText', 400, description);
      },
      answerCallbackQuery: async (_id, text) => {
        answered.push(text);
      },
      deleteMessages: async () => {},
    });
    const starred = new Set<string>();
    const db = fakeDb(items, starred);
    const kb = sentKeyboard('short', starred);
    await handleTelegramWebhook(SECRET, tap(`t:${items[0]!.id}`, kb), { db, env, config, api: editFailing('Bad Request: message is not modified') });
    expect(errors).not.toHaveBeenCalled();
    await handleTelegramWebhook(SECRET, tap(`t:${items[0]!.id}`, kb), { db, env, config, api: editFailing('Bad Request: chat not found') });
    // The star is written before the redraw, so its toast stays; the failed edit is logged.
    expect(answered).toEqual([TEXT.starAdded, TEXT.starRemoved]);
    expect(errors).toHaveBeenCalledTimes(1);
    errors.mockRestore();
  });

  it('the view toggle on a message without programmes in its keyboard only answers', async () => {
    const { api, edits, answered } = recordingApi();
    await handleTelegramWebhook(SECRET, tap('x:full', [[{ text: '📖 Cijeli opisi', callback_data: 'x:full' }]]), {
      db: fakeDb(items, new Set()),
      env,
      config,
      api,
    });
    expect(edits).toEqual([]);
    expect(answered).toEqual([TEXT.programmeMissing]);
  });
});

describe('handleTelegramWebhook (quick buttons, SQLite D1)', () => {
  const OWNER = 5550001;
  const SECRET = 's'.repeat(64);
  const env = { TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_WEBHOOK_SECRET: SECRET, TELEGRAM_CHAT_ID: OWNER, WEEKDAYS: [1, 2, 3, 4, 5] } as TelegramEnv;
  const config: DigestConfig = {
    channels: ['HRT 1', 'HRT 2', 'HRT 3'],
    kinds: ['documentary'],
    overrides: { alwaysDoc: [], alwaysShow: [] },
    window: { startHour: 16, endHour: 24 },
    weekdays: [1, 2, 3, 4, 5],
    digestHour: 19,
    dayCount: 5,
  };
  const today = [prog({ start: '2026-12-08T17:00:00Z', title: 'Prvi' }), prog({ start: '2026-12-08T18:00:00Z', title: 'Drugi' })];
  const later = prog({ start: '2026-12-10T19:00:00Z', title: 'Četvrtak' });

  beforeEach(() => {
    vi.useFakeTimers();
    // Tuesday 8 Dec 2026, 13:00 in Zagreb.
    vi.setSystemTime(at('2026-12-08T12:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Runs one owner message against a fresh database and records what the bot sent. */
  async function run(text: string) {
    const t = createTestD1();
    await upsertProgrammes(
      t.db,
      [...today, later].map((p) => toProgrammeRow({ programme: p, kind: 'documentary' }, at('2026-12-08T06:00:00Z'))),
    );
    t.sqlite.prepare('INSERT INTO starred (programme_id, created_at) VALUES (?, ?)').run(later.id, '2026-12-08T06:00:00.000Z');
    const sent: { text: string; markup: unknown; silent: boolean }[] = [];
    const api: TelegramClient = {
      sendMessage: async (_chat, msg, markup, silent = false) => {
        sent.push({ text: msg, markup, silent });
        return sent.length + 1;
      },
      editMessageText: async () => {},
      answerCallbackQuery: async () => {},
      deleteMessages: async () => {},
    };
    const body = async () => ({ update_id: 1, message: { message_id: 1, chat: { id: OWNER }, from: { id: OWNER }, text } });
    expect(await handleTelegramWebhook(SECRET, body, { db: t.db, env, config, api })).toBe(200);
    return sent;
  }

  it('/danas sends one HTML schedule message with sound: today selected, tabs for the week', async () => {
    const sent = await run('/danas');
    expect(sent).toEqual([
      {
        text: '<b>UTORAK, 8. 12.</b>\n2 dokumentarca · 16–24 h\n<i>Tapni naslov da ga spremiš u favorite. Opis otvara cijeli opis.</i>',
        markup: {
          inline_keyboard: [
            [
              { text: '☆ 18:00 Prvi', callback_data: `s:${today[0]!.id}` },
              { text: 'Opis', callback_data: `v:${today[0]!.id}` },
            ],
            [
              { text: '☆ 19:00 Drugi', callback_data: `s:${today[1]!.id}` },
              { text: 'Opis', callback_data: `v:${today[1]!.id}` },
            ],
            [
              { text: '• Uto', callback_data: 'd:2026-12-08' },
              { text: 'Čet', callback_data: 'd:2026-12-10' },
            ],
          ],
        },
        silent: false,
      },
    ]);
  });

  it('/danas on a day without programmes keeps the heading and the tabs of the other days', async () => {
    vi.setSystemTime(at('2026-12-09T12:00:00Z'));
    expect(await run('/danas')).toEqual([
      {
        text: '<b>SRIJEDA, 9. 12.</b>\nNema dokumentaraca.',
        markup: {
          inline_keyboard: [
            [
              { text: '• Sri', callback_data: 'd:2026-12-09' },
              { text: 'Čet', callback_data: 'd:2026-12-10' },
            ],
          ],
        },
        silent: false,
      },
    ]);
  });

  it('/danas with no programmes on any day sends the plain line without buttons', async () => {
    vi.setSystemTime(at('2026-12-11T12:00:00Z')); // Friday: the range is Fri to Thu, nothing stored there
    expect(await run('/danas')).toEqual([{ text: 'Nema dokumentaraca.', markup: undefined, silent: false }]);
  });

  // Each command's output names a seeded programme, so an empty or wrong answer cannot pass.
  for (const [label, command, shows] of [
    ['📅 Tjedan', '/digest', 'Prvi'],
    ['📆 Danas', '/danas', 'Prvi'],
    ['⭐ Favoriti', '/tjedan', 'Četvrtak'],
    // Earlier labels on reply keyboards already in the chat (aliases until the next /start).
    [LEGACY_QUICK_BUTTONS_STARRED[0], '/tjedan', 'Četvrtak'],
    [LEGACY_QUICK_BUTTONS_STARRED[1], '/tjedan', 'Četvrtak'],
  ] as const) {
    it(`"${label}" sends exactly what ${command} sends`, async () => {
      const viaCommand = await run(command);
      expect(viaCommand.some((m) => JSON.stringify(m).includes(shows))).toBe(true);
      expect(viaCommand.some((m) => m.text === TEXT.unknown)).toBe(false);
      expect(await run(label)).toEqual(viaCommand);
      expect(await run(`  ${label} `)).toEqual(viaCommand);
    });
  }
});

describe('handleTelegramWebhook (schedule taps, SQLite D1)', () => {
  const OWNER = 5550001;
  const SECRET = 's'.repeat(64);
  const env = { TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_WEBHOOK_SECRET: SECRET, TELEGRAM_CHAT_ID: OWNER, WEEKDAYS: [1, 2, 3, 4, 5] } as TelegramEnv;
  const config: DigestConfig = {
    channels: ['HRT 1', 'HRT 2', 'HRT 3'],
    kinds: ['documentary'],
    overrides: { alwaysDoc: [], alwaysShow: [] },
    window: { startHour: 16, endHour: 24 },
    weekdays: [1, 2, 3, 4, 5],
    digestHour: 19,
    dayCount: 5,
  };
  // Tuesday 8 Dec 2026, 13:00 in Zagreb: the range is Tue 8 to Mon 14 (weekdays only).
  const NOON = at('2026-12-08T12:00:00Z');
  const AFTER_FIRST = at('2026-12-08T17:30:00Z');
  const p1 = prog({ start: '2026-12-08T17:00:00Z', title: 'Prvi', desc: 'Opis prvog.' });
  const p2 = prog({ start: '2026-12-08T18:00:00Z', title: 'Drugi', desc: '' });
  const p3 = prog({ start: '2026-12-10T19:00:00Z', title: 'Četvrtak', desc: 'Opis & više.' });
  const ALL = [p1, p2, p3];
  const RANGE = ['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-14'];
  /** The schedule days as the handler builds them at `now` (started programmes are not listed). */
  const days = (now = NOON): ScheduleDay[] =>
    RANGE.map((dayKey) => ({
      dayKey,
      items: ALL.filter((p) => p.start > now && new Date(p.start + 3600_000).toISOString().startsWith(dayKey)),
    }));
  const asTelegram = (view: { text: string; keyboard: { text: string; data: string }[][] }) => ({
    text: view.text,
    keyboard: toInlineKeyboard(view.keyboard).inline_keyboard,
  });
  const listView = (selected: string, starred: string[] = [], now = NOON) =>
    asTelegram(buildListView(days(now), selected, new Set(starred), config.window));
  const detailView = (p: Programme, starred: boolean) => asTelegram(buildDetailView(p, starred, new Date(p.start + 3600_000).toISOString().slice(0, 10)));
  /** A programme card from before (PR #13): description and star buttons, no "d:" or "b:". */
  const OLD_CARD = [
    [
      { text: '📖 Opis', callback_data: `o:${p1.id}` },
      { text: '☆ Spremi', callback_data: `s:${p1.id}` },
    ],
  ];

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOON);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** `starRow`: p1 is starred and its 2 h reminder was already sent. `editError`: every edit fails with it. */
  async function setup({ starRow = false, editError }: { starRow?: boolean; editError?: string } = {}) {
    const t = createTestD1();
    await upsertProgrammes(t.db, ALL.map((p) => toProgrammeRow({ programme: p, kind: 'documentary' }, NOON)));
    if (starRow) {
      t.sqlite
        .prepare('INSERT INTO starred (programme_id, created_at, reminded_2h_at) VALUES (?, ?, ?)')
        .run(p1.id, '2026-12-07T06:00:00.000Z', '2026-12-08T15:00:00.000Z');
    }
    const edits: { text: string; keyboard: unknown; html: boolean }[] = [];
    const answered: (string | undefined)[] = [];
    const calls = { telegram: 0 };
    const api: TelegramClient = {
      sendMessage: async () => null,
      editMessageText: async (_chat, _msg, text, markup, html = false) => {
        calls.telegram++;
        if (editError) throw new TelegramApiError('editMessageText', 400, editError);
        edits.push({ text, keyboard: markup?.inline_keyboard, html });
      },
      answerCallbackQuery: async (_id, text) => {
        calls.telegram++;
        answered.push(text);
      },
      deleteMessages: async () => {},
    };
    /** One tap on a message with `keyboard` (undefined: Telegram sent no reply_markup). */
    const tap = async (data: string, keyboard: unknown) => {
      const message = { message_id: 7, chat: { id: OWNER }, ...(keyboard === undefined ? {} : { reply_markup: { inline_keyboard: keyboard } }) };
      const body = async () => ({ update_id: 9, callback_query: { id: 'cq', from: { id: OWNER }, data, message } });
      expect(await handleTelegramWebhook(SECRET, body, { db: t.db, env, config, api })).toBe(200);
    };
    const stars = () => t.sqlite.prepare('SELECT * FROM starred').all().map((r) => ({ ...r }));
    /** D1 queries plus Telegram calls since the last reset: the subrequests of the taps. */
    const subrequests = () => t.counter.queries + calls.telegram;
    const reset = () => {
      t.counter.queries = 0;
      calls.telegram = 0;
    };
    return { edits, answered, tap, stars, subrequests, reset };
  }

  describe('star in the list', () => {
    it('saves and removes, redrawing the list as HTML with the toast each time', async () => {
      const t = await setup();
      await t.tap(`s:${p1.id}`, listView('2026-12-08').keyboard);
      expect(t.stars()).toHaveLength(1);
      await t.tap(`u:${p1.id}`, listView('2026-12-08', [p1.id]).keyboard);
      expect(t.stars()).toEqual([]);
      expect(t.edits).toEqual([
        { ...listView('2026-12-08', [p1.id]), html: true },
        { ...listView('2026-12-08'), html: true },
      ]);
      expect(t.answered).toEqual(['⭐ Spremljeno u favorite', 'Uklonjeno iz favorita']);
    });

    it('a programme of another day redraws that day', async () => {
      const t = await setup();
      await t.tap(`s:${p3.id}`, listView('2026-12-10').keyboard);
      expect(t.edits).toEqual([{ ...listView('2026-12-10', [p3.id]), html: true }]);
    });

    it('a repeated save keeps the star row (and its reminder state) untouched', async () => {
      const t = await setup({ starRow: true });
      const before = t.stars();
      await t.tap(`s:${p1.id}`, listView('2026-12-08').keyboard);
      expect(t.stars()).toEqual(before);
      expect(t.edits).toEqual([{ ...listView('2026-12-08', [p1.id]), html: true }]);
      expect(t.answered).toEqual([TEXT.starAdded]);
    });

    it('a removal of an unsaved programme writes nothing and redraws', async () => {
      const t = await setup();
      await t.tap(`u:${p1.id}`, listView('2026-12-08', [p1.id]).keyboard);
      expect(t.stars()).toEqual([]);
      expect(t.edits).toEqual([{ ...listView('2026-12-08'), html: true }]);
      expect(t.answered).toEqual([TEXT.starRemoved]);
    });

    it('started programme: "Već je počelo", no star, the list is redrawn without it', async () => {
      const t = await setup();
      vi.setSystemTime(AFTER_FIRST);
      await t.tap(`s:${p1.id}`, listView('2026-12-08').keyboard);
      expect(t.stars()).toEqual([]);
      expect(t.answered).toEqual([TEXT.programmeStarted]);
      expect(t.edits).toEqual([{ ...listView('2026-12-08', [], AFTER_FIRST), html: true }]);
      expect(JSON.stringify(t.edits)).not.toContain('Prvi');
    });

    it('missing programme: toast, no edit, no write', async () => {
      const t = await setup();
      const gone = prog({ start: '2026-12-08T20:00:00Z', title: 'Nema' });
      await t.tap(`s:${gone.id}`, listView('2026-12-08').keyboard);
      expect(t.answered).toEqual([TEXT.programmeMissing]);
      expect(t.edits).toEqual([]);
      expect(t.stars()).toEqual([]);
    });

    it('uses 4 subrequests: one read batch, one write, one edit, one answer', async () => {
      const t = await setup();
      t.reset();
      await t.tap(`s:${p1.id}`, listView('2026-12-08').keyboard);
      expect(t.subrequests()).toBe(4);
    });
  });

  describe('star in the detail view', () => {
    it('saves and removes, staying in the detail view', async () => {
      const t = await setup();
      await t.tap(`s:${p1.id}`, detailView(p1, false).keyboard);
      await t.tap(`u:${p1.id}`, detailView(p1, true).keyboard);
      expect(t.edits).toEqual([
        { ...detailView(p1, true), html: true },
        { ...detailView(p1, false), html: true },
      ]);
      expect(t.edits[0]?.text).toContain('\nSpremljeno u favorite\n');
      expect(t.answered).toEqual([TEXT.starAdded, TEXT.starRemoved]);
      expect(t.stars()).toEqual([]);
    });

    it('started programme: refused, the detail view is redrawn unsaved', async () => {
      const t = await setup();
      vi.setSystemTime(AFTER_FIRST);
      await t.tap(`s:${p1.id}`, detailView(p1, false).keyboard);
      expect(t.answered).toEqual([TEXT.programmeStarted]);
      expect(t.edits).toEqual([{ ...detailView(p1, false), html: true }]);
    });
  });

  describe('open, back and day tabs (never write)', () => {
    it('"v:" opens the detail view without a toast, also without a description', async () => {
      const t = await setup({ starRow: true });
      const before = t.stars();
      await t.tap(`v:${p1.id}`, listView('2026-12-08', [p1.id]).keyboard);
      await t.tap(`v:${p2.id}`, listView('2026-12-08', [p1.id]).keyboard);
      expect(t.edits).toEqual([
        { ...detailView(p1, true), html: true },
        { ...detailView(p2, false), html: true },
      ]);
      expect(t.edits[1]?.text).toBe('<b>19:00 · HRT 2 · Drugi</b>\nNije u favoritima');
      expect(t.answered).toEqual([undefined, undefined]);
      expect(t.stars()).toEqual(before);
    });

    it('"v:" on a programme that is gone: toast, no edit', async () => {
      const t = await setup();
      await t.tap(`v:${prog({ start: '2026-12-08T20:00:00Z' }).id}`, listView('2026-12-08').keyboard);
      expect(t.answered).toEqual([TEXT.programmeMissing]);
      expect(t.edits).toEqual([]);
    });

    it('"b:" goes back to the programme\'s day, "d:" switches the day, with the stars from D1', async () => {
      const t = await setup({ starRow: true });
      await t.tap('b:2026-12-08', detailView(p1, true).keyboard);
      await t.tap('d:2026-12-10', listView('2026-12-08', [p1.id]).keyboard);
      expect(t.edits).toEqual([
        { ...listView('2026-12-08', [p1.id]), html: true },
        { ...listView('2026-12-10', [p1.id]), html: true },
      ]);
      expect(t.edits[1]?.text.startsWith('<b>ČETVRTAK, 10. 12.</b>')).toBe(true);
      expect(t.answered).toEqual([undefined, undefined]);
    });

    it('a past day (old message) falls back to the first day with programmes', async () => {
      const t = await setup();
      await t.tap('d:2026-12-01', listView('2026-12-08').keyboard);
      expect(t.edits).toEqual([{ ...listView('2026-12-08'), html: true }]);
    });

    it('"v:", "b:" and "d:" use 3 subrequests: one read batch, one edit, one answer', async () => {
      const t = await setup();
      for (const [data, keyboard] of [
        [`v:${p1.id}`, listView('2026-12-08').keyboard],
        ['b:2026-12-08', detailView(p1, false).keyboard],
        ['d:2026-12-10', listView('2026-12-08').keyboard],
      ] as const) {
        t.reset();
        await t.tap(data, keyboard);
        expect(t.subrequests()).toBe(3);
      }
    });
  });

  describe('"message is not modified" (400) is a success on every edit', () => {
    const NOT_MODIFIED = 'Bad Request: message is not modified: specified new message content and reply markup are exactly the same';
    for (const [name, data, keyboard, toast] of [
      ['save in the list', `s:${p1.id}`, () => listView('2026-12-08').keyboard, TEXT.starAdded],
      ['remove in the list', `u:${p1.id}`, () => listView('2026-12-08', [p1.id]).keyboard, TEXT.starRemoved],
      ['save in the detail view', `s:${p1.id}`, () => detailView(p1, false).keyboard, TEXT.starAdded],
      ['remove in the detail view', `u:${p1.id}`, () => detailView(p1, true).keyboard, TEXT.starRemoved],
      ['"v:"', `v:${p1.id}`, () => listView('2026-12-08').keyboard, undefined],
      ['"b:"', 'b:2026-12-08', () => detailView(p1, false).keyboard, undefined],
      ['"d:" (the selected day tapped again)', 'd:2026-12-08', () => listView('2026-12-08').keyboard, undefined],
    ] as const) {
      it(`${name}: the normal answer and nothing logged; another edit error is logged`, async () => {
        const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
        const same = await setup({ editError: NOT_MODIFIED });
        await same.tap(data, keyboard());
        expect(same.answered).toEqual([toast]);
        expect(errors).not.toHaveBeenCalled();
        const failed = await setup({ editError: 'Bad Request: chat not found' });
        await failed.tap(data, keyboard());
        // A star is written before the redraw, so its toast stays; the views have nothing else to say.
        expect(failed.answered).toEqual([toast ?? TEXT.error]);
        expect(errors).toHaveBeenCalledTimes(1);
        errors.mockRestore();
      });
    }
  });

  describe('old messages', () => {
    it('a programme card from before: stale toast, no edit, no write, one subrequest', async () => {
      const t = await setup();
      for (const data of [`s:${p1.id}`, `o:${p1.id}`, `c:${p1.id}`]) {
        t.reset();
        await t.tap(data, OLD_CARD);
        expect(t.subrequests()).toBe(1);
      }
      await t.tap(`u:${p1.id}`, [[{ text: '⭐ Ukloni', callback_data: `u:${p1.id}` }]]);
      expect(t.answered).toEqual(Array(4).fill('Ova poruka je zastarjela, otvori raspored ponovno'));
      expect(t.edits).toEqual([]);
      expect(t.stars()).toEqual([]);
    });

    it('a message without a keyboard is stale too', async () => {
      const t = await setup();
      await t.tap(`s:${p1.id}`, undefined);
      expect(t.answered).toEqual([TEXT.staleMessage]);
      expect(t.stars()).toEqual([]);
    });
  });
});
