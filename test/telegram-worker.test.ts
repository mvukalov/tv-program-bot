// The generated Worker types (D1Database) are global declarations, not a module, so they cannot be imported.
// oxlint-disable-next-line typescript/triple-slash-reference
/// <reference path="../src/worker/worker-configuration.d.ts" />
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toProgrammeRow } from '../src/core/ingest';
import { buildCard, cardDayMessages } from '../src/core/cards';
import {
  buildDayMessage,
  LEGACY_QUICK_BUTTONS_STARRED,
  QUICK_BUTTONS,
  STARRED_MARKER,
  TEXT,
  UNSTARRED_MARKER,
} from '../src/core/messages';
import type { Programme } from '../src/core/types';
import type { DigestConfig, TelegramEnv } from '../src/worker/env';
import { upsertProgrammes } from '../src/worker/store';
import { sendDay } from '../src/worker/digest';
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

  it('sets parse_mode only for HTML messages, never for edits', async () => {
    calls.length = 0;
    const api = telegramClient(TOKEN, replying(200, { ok: true, result: {} }));
    await api.sendMessage(42, '<b>Naslov</b>', undefined, false, true);
    await api.sendMessage(42, 'Kartica', undefined, true);
    await api.editMessageText(42, 7, 'Kartica');
    expect(calls.map((c) => JSON.parse(String(c.init.body)))).toEqual([
      { chat_id: 42, text: '<b>Naslov</b>', parse_mode: 'HTML' },
      { chat_id: 42, text: 'Kartica', disable_notification: true },
      { chat_id: 42, message_id: 7, text: 'Kartica' },
    ]);
  });

  it('a day sent through the client: parse_mode with the heading only, card text unescaped', async () => {
    calls.length = 0;
    const api = telegramClient(TOKEN, replying(200, { ok: true, result: {} }));
    const items = [prog({ start: '2026-12-08T17:00:00Z', title: 'Rock & <Roll>' })];
    await sendDay(
      api,
      42,
      [],
      { dayKey: '2026-12-08', scope: 'day' },
      cardDayMessages({ dayKey: '2026-12-08', items, total: 1 }, new Set(), { startHour: 16, endHour: 24 }),
    );
    const bodies = calls.map((c) => JSON.parse(String(c.init.body)) as { text: string; parse_mode?: string });
    expect(bodies.map((b) => b.parse_mode)).toEqual(['HTML', undefined]);
    expect(bodies[1]?.text).toContain('Rock & <Roll>');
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
    expect(answered).toEqual([TEXT.error]);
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

  it('/danas sends a heading with sound and silent cards in start order, no toggle row', async () => {
    const sent = await run('/danas');
    expect(sent).toEqual([
      { text: '<b>📺 UTORAK, 8. 12.</b>\n2 dokumentarca · 16–24 h', markup: undefined, silent: false },
      ...today.map((p) => ({
        text: buildCard(p, false).text,
        markup: {
          inline_keyboard: [
            [
              { text: '📖 Opis', callback_data: `o:${p.id}` },
              { text: '☆ Spremi', callback_data: `s:${p.id}` },
            ],
          ],
        },
        silent: true,
      })),
    ]);
  });

  it('/danas on a day without programmes sends one line', async () => {
    vi.setSystemTime(at('2026-12-09T12:00:00Z'));
    expect(await run('/danas')).toEqual([{ text: 'Nema dokumentaraca.', markup: undefined, silent: false }]);
  });

  // Each command's output names a seeded programme, so an empty or wrong answer cannot pass.
  for (const [label, command, shows] of [
    ['📅 Tjedan', '/digest', 'Četvrtak'],
    ['📆 Danas', '/danas', 'Prvi'],
    ['⭐ Favoriti', '/tjedan', 'Četvrtak'],
    // Earlier labels on reply keyboards already in the chat (aliases until the next /start).
    [LEGACY_QUICK_BUTTONS_STARRED[0], '/tjedan', 'Četvrtak'],
    [LEGACY_QUICK_BUTTONS_STARRED[1], '/tjedan', 'Četvrtak'],
  ] as const) {
    it(`"${label}" sends exactly what ${command} sends`, async () => {
      const viaCommand = await run(command);
      expect(viaCommand.some((m) => m.text.includes(shows))).toBe(true);
      expect(viaCommand.some((m) => m.text === TEXT.unknown)).toBe(false);
      expect(await run(label)).toEqual(viaCommand);
      expect(await run(`  ${label} `)).toEqual(viaCommand);
    });
  }
});

describe('handleTelegramWebhook (card taps, SQLite D1)', () => {
  const OWNER = 5550001;
  const SECRET = 's'.repeat(64);
  const env = { TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_WEBHOOK_SECRET: SECRET, TELEGRAM_CHAT_ID: OWNER, WEEKDAYS: [1, 2, 3, 4, 5] } as TelegramEnv;
  const config = { window: { startHour: 16, endHour: 24 } } as DigestConfig;
  const p = prog({ start: '2026-12-08T17:00:00Z', title: 'Prvi', desc: 'Opis.' });
  const NOON = at('2026-12-08T12:00:00Z');
  const AFTER_START = at('2026-12-08T17:30:00Z');
  const SAVED = {
    text: '⭐ 18:00 · HRT 2 · Prvi (Dokumentarni)',
    keyboard: [
      [
        { text: '📖 Opis', callback_data: `o:${p.id}` },
        { text: '⭐ Ukloni', callback_data: `u:${p.id}` },
      ],
    ],
  };
  const UNSAVED = {
    text: '18:00 · HRT 2 · Prvi (Dokumentarni)',
    keyboard: [
      [
        { text: '📖 Opis', callback_data: `o:${p.id}` },
        { text: '☆ Spremi', callback_data: `s:${p.id}` },
      ],
    ],
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOON);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** `starRow`: an existing star whose 2 h reminder was already sent. */
  async function setup({ stored = true, starRow = false } = {}) {
    const t = createTestD1();
    if (stored) await upsertProgrammes(t.db, [toProgrammeRow({ programme: p, kind: 'documentary' }, NOON)]);
    if (starRow) {
      t.sqlite
        .prepare('INSERT INTO starred (programme_id, created_at, reminded_2h_at) VALUES (?, ?, ?)')
        .run(p.id, '2026-12-07T06:00:00.000Z', '2026-12-08T15:00:00.000Z');
    }
    const edits: unknown[] = [];
    const answered: (string | undefined)[] = [];
    const api: TelegramClient = {
      sendMessage: async () => null,
      editMessageText: async (_chat, _msg, text, markup) => {
        edits.push({ text, keyboard: markup?.inline_keyboard });
      },
      answerCallbackQuery: async (_id, text) => {
        answered.push(text);
      },
      deleteMessages: async () => {},
    };
    const tapCard = async (action: 's' | 'u', withMessage = true) => {
      const keyboard = (action === 's' ? UNSAVED : SAVED).keyboard;
      const message = { message_id: 7, chat: { id: OWNER }, ...(withMessage ? { reply_markup: { inline_keyboard: keyboard } } : {}) };
      const body = async () => ({
        update_id: 9,
        callback_query: { id: 'cq', from: { id: OWNER }, data: `${action}:${p.id}`, message },
      });
      expect(await handleTelegramWebhook(SECRET, body, { db: t.db, env, config, api })).toBe(200);
    };
    const stars = () => t.sqlite.prepare('SELECT * FROM starred').all().map((r) => ({ ...r }));
    return { edits, answered, tapCard, stars };
  }

  it('saves and removes, redrawing the card each time', async () => {
    const t = await setup();
    await t.tapCard('s');
    expect(t.stars()).toHaveLength(1);
    await t.tapCard('u');
    expect(t.stars()).toEqual([]);
    expect(t.edits).toEqual([SAVED, UNSAVED]);
    expect(t.answered).toEqual(['⭐ Spremljeno', 'Uklonjeno']);
  });

  it('stale "Spremi" card of a saved programme keeps the star row untouched and is redrawn as saved', async () => {
    const t = await setup({ starRow: true });
    const before = t.stars();
    await t.tapCard('s');
    await t.tapCard('s');
    expect(t.stars()).toEqual(before);
    expect(before[0]).toMatchObject({ created_at: '2026-12-07T06:00:00.000Z', reminded_2h_at: '2026-12-08T15:00:00.000Z' });
    expect(t.edits).toEqual([SAVED, SAVED]);
    expect(t.answered).toEqual(['⭐ Spremljeno', '⭐ Spremljeno']);
  });

  it('stale "ukloni" card of an unsaved programme stays unsaved and is redrawn', async () => {
    const t = await setup();
    await t.tapCard('u');
    expect(t.stars()).toEqual([]);
    expect(t.edits).toEqual([UNSAVED]);
    expect(t.answered).toEqual(['Uklonjeno']);
  });

  it('started programme: saving is refused, removing still works', async () => {
    vi.setSystemTime(AFTER_START);
    const fresh = await setup();
    await fresh.tapCard('s');
    expect(fresh.stars()).toEqual([]);
    expect(fresh.answered).toEqual(['Već je počelo']);
    expect(fresh.edits).toEqual([UNSAVED]);

    const saved = await setup({ starRow: true });
    await saved.tapCard('u');
    expect(saved.stars()).toEqual([]);
    expect(saved.edits).toEqual([UNSAVED]);
    expect(saved.answered).toEqual(['Uklonjeno']);
  });

  it('programme gone: existing toast, no edit; a leftover star can still be removed', async () => {
    const gone = await setup({ stored: false });
    await gone.tapCard('s');
    await gone.tapCard('u');
    expect(gone.answered).toEqual(['Taj termin više ne postoji', 'Taj termin više ne postoji']);
    expect(gone.edits).toEqual([]);

    const leftover = await setup({ stored: false, starRow: true });
    await leftover.tapCard('u');
    expect(leftover.stars()).toEqual([]);
    expect(leftover.answered).toEqual(['Uklonjeno']);
    expect(leftover.edits).toEqual([]);
  });
});

describe('handleTelegramWebhook (card description views, SQLite D1)', () => {
  const OWNER = 5550001;
  const SECRET = 's'.repeat(64);
  const env = { TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_WEBHOOK_SECRET: SECRET, TELEGRAM_CHAT_ID: OWNER, WEEKDAYS: [1, 2, 3, 4, 5] } as TelegramEnv;
  const config = { window: { startHour: 16, endHour: 24 } } as DigestConfig;
  const long = 'riječ '.repeat(30).trim();
  const p = prog({ start: '2026-12-08T17:00:00Z', title: 'Prvi', desc: long });
  const NOON = at('2026-12-08T12:00:00Z');
  type Keyboard = { text: string; callback_data: string }[][];

  /** The card as Telegram gets it. */
  const card = (starred: boolean, view: 'closed' | 'open') => {
    const { text, keyboard } = buildCard(p, starred, view);
    return { text, keyboard: toInlineKeyboard(keyboard).inline_keyboard };
  };
  const ONE_BUTTON: Keyboard = [[{ text: '☆ Spremi u favorite', callback_data: `s:${p.id}` }]];
  const ONE_BUTTON_SAVED: Keyboard = [[{ text: '⭐ Spremljeno · ukloni', callback_data: `u:${p.id}` }]];

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOON);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function setup({ stored = true, starred = false, editError }: { stored?: boolean; starred?: boolean; editError?: string } = {}) {
    const t = createTestD1();
    if (stored) await upsertProgrammes(t.db, [toProgrammeRow({ programme: p, kind: 'documentary' }, NOON)]);
    if (starred) {
      t.sqlite.prepare('INSERT INTO starred (programme_id, created_at) VALUES (?, ?)').run(p.id, '2026-12-07T06:00:00.000Z');
    }
    const edits: { text: string; keyboard: Keyboard | undefined }[] = [];
    const answered: (string | undefined)[] = [];
    const api: TelegramClient = {
      sendMessage: async () => null,
      editMessageText: async (_chat, _msg, text, markup) => {
        if (editError !== undefined) throw new TelegramApiError('editMessageText', 400, editError);
        edits.push({ text, keyboard: markup?.inline_keyboard });
      },
      answerCallbackQuery: async (_id, text) => {
        answered.push(text);
      },
      deleteMessages: async () => {},
    };
    /** Taps `action` on a message showing `keyboard` (undefined: Telegram no longer gives it). */
    const tap = async (action: 's' | 'u' | 'o' | 'c', keyboard: Keyboard | undefined) => {
      const message = { message_id: 7, chat: { id: OWNER }, ...(keyboard ? { reply_markup: { inline_keyboard: keyboard } } : {}) };
      const body = async () => ({
        update_id: 9,
        callback_query: { id: 'cq', from: { id: OWNER }, data: `${action}:${p.id}`, message },
      });
      expect(await handleTelegramWebhook(SECRET, body, { db: t.db, env, config, api })).toBe(200);
    };
    const stars = () => t.sqlite.prepare('SELECT * FROM starred').all().map((r) => ({ ...r }));
    return { edits, answered, tap, stars };
  }

  it('opens and closes without a toast, keeps the star and writes nothing', async () => {
    for (const starred of [false, true]) {
      const t = await setup({ starred });
      const before = t.stars();
      await t.tap('o', card(starred, 'closed').keyboard);
      await t.tap('c', card(starred, 'open').keyboard);
      expect(t.edits).toEqual([card(starred, 'open'), card(starred, 'closed')]);
      expect(t.answered).toEqual([undefined, undefined]);
      expect(t.stars()).toEqual(before);
    }
  });

  it('a star tap on an open card keeps it open, on a closed card closed', async () => {
    for (const view of ['open', 'closed'] as const) {
      const t = await setup();
      await t.tap('s', card(false, view).keyboard);
      await t.tap('u', card(true, view).keyboard);
      expect(t.edits).toEqual([card(true, view), card(false, view)]);
      expect(t.answered).toEqual(['⭐ Spremljeno', 'Uklonjeno']);
    }
  });

  it('double and stale taps end in the state the button names, with the star from D1', async () => {
    const t = await setup({ starred: true });
    // The message still shows the unsaved closed card.
    const stale = card(false, 'closed').keyboard;
    await t.tap('o', stale);
    await t.tap('o', stale);
    expect(t.edits).toEqual([card(true, 'open'), card(true, 'open')]);
    expect(t.stars()).toHaveLength(1);
  });

  it('without a keyboard a star tap falls back to the closed view; "o:" still opens', async () => {
    const t = await setup();
    await t.tap('s', undefined);
    await t.tap('o', undefined);
    expect(t.edits).toEqual([card(true, 'closed'), card(true, 'open')]);
  });

  it('old one-button cards keep working and are redrawn in the new layout, closed', async () => {
    const t = await setup();
    await t.tap('s', ONE_BUTTON);
    await t.tap('u', ONE_BUTTON_SAVED);
    expect(t.edits).toEqual([card(true, 'closed'), card(false, 'closed')]);
    expect(t.answered).toEqual(['⭐ Spremljeno', 'Uklonjeno']);
  });

  it('started programme: a refused save redraws the unsaved card in its view; the description still opens', async () => {
    vi.setSystemTime(at('2026-12-08T17:30:00Z'));
    const t = await setup();
    await t.tap('s', card(false, 'open').keyboard);
    await t.tap('s', ONE_BUTTON);
    await t.tap('o', card(false, 'closed').keyboard);
    expect(t.edits).toEqual([card(false, 'open'), card(false, 'closed'), card(false, 'open')]);
    expect(t.answered).toEqual(['Već je počelo', 'Već je počelo', undefined]);
    expect(t.stars()).toEqual([]);
  });

  it('programme gone: "o:" and "c:" answer with the toast and do not edit', async () => {
    const t = await setup({ stored: false });
    await t.tap('o', card(false, 'closed').keyboard);
    await t.tap('c', card(false, 'open').keyboard);
    expect(t.answered).toEqual(['Taj termin više ne postoji', 'Taj termin više ne postoji']);
    expect(t.edits).toEqual([]);
  });

  it('"message is not modified" is silent; another edit error gets the error toast', async () => {
    const same = await setup({ editError: 'Bad Request: message is not modified' });
    await same.tap('o', card(false, 'open').keyboard);
    expect(same.answered).toEqual([undefined]);
    const failed = await setup({ editError: 'Bad Request: chat not found' });
    await failed.tap('o', card(false, 'closed').keyboard);
    expect(failed.answered).toEqual([TEXT.error]);
  });

  it('cards from PR #12 (short description, other labels): the "c:" button decides whether a star tap keeps it open', async () => {
    const t = await setup();
    const pr12 = (label: string, data: string): Keyboard => [
      [
        { text: label, callback_data: data },
        { text: '☆ Spremi', callback_data: `s:${p.id}` },
      ],
    ];
    await t.tap('s', pr12('📖 Cijeli opis', `o:${p.id}`));
    await t.tap('s', pr12('Skrati opis', `c:${p.id}`));
    expect(t.edits).toEqual([card(true, 'closed'), card(true, 'open')]);
  });
});
