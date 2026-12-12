// The generated Worker types (D1Database) are global declarations, not a module, so they cannot be imported.
// oxlint-disable-next-line typescript/triple-slash-reference
/// <reference path="../src/worker/worker-configuration.d.ts" />
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toProgrammeRow } from '../src/core/ingest';
import { buildCard } from '../src/core/cards';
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

describe('handleTelegramWebhook (no D1 paths)', () => {
  const OWNER = 5550001;
  const SECRET = 's'.repeat(64);
  const env = { TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_WEBHOOK_SECRET: SECRET, TELEGRAM_CHAT_ID: OWNER, WEEKDAYS: [1, 2, 3, 4, 5] } as TelegramEnv;
  const config = {} as DigestConfig;
  const noDb = {} as D1Database;

  function fakeApi(failSend = false) {
    const sent: string[] = [];
    const markups: unknown[] = [];
    const answered: (string | undefined)[] = [];
    const api: TelegramClient = {
      sendMessage: async (_chat, text, markup) => {
        if (failSend) throw new TelegramApiError('sendMessage', 403, 'Forbidden: bot was blocked by the user');
        sent.push(text);
        markups.push(markup);
      },
      editMessageText: async () => {},
      answerCallbackQuery: async (_id, text) => {
        answered.push(text);
      },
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
      sendMessage: async () => {},
      editMessageText: async (_chat, _msg, text, markup) => {
        edits.push({ text, keyboard: markup?.inline_keyboard ?? [] });
      },
      answerCallbackQuery: async (_id, text) => {
        answered.push(text);
      },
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

  const cardKeyboard = (p: Programme, isStarred: boolean) => toInlineKeyboard(buildCard(p, isStarred).keyboard).inline_keyboard;

  it('a tap on a card edits only that card: prefix and button, both ways, with a toast', async () => {
    const starred = new Set<string>();
    const { api, edits, answered } = recordingApi();
    const deps = { db: fakeDb(items, starred), env, config, api };
    await handleTelegramWebhook(SECRET, tap(`t:${items[0]!.id}`, cardKeyboard(items[0]!, false)), deps);
    expect([...starred]).toEqual([items[0]!.id]);
    await handleTelegramWebhook(SECRET, tap(`t:${items[0]!.id}`, cardKeyboard(items[0]!, true)), deps);
    expect([...starred]).toEqual([]);
    expect(answered).toEqual(['⭐ Spremljeno', 'Uklonjeno']);
    expect(edits).toEqual([
      {
        text: `⭐ 18:00 · HRT 2 · Prvi (Dokumentarni)\n${longDesc}`,
        keyboard: [[{ text: '⭐ Spremljeno · ukloni', callback_data: `t:${items[0]!.id}` }]],
      },
      {
        text: `18:00 · HRT 2 · Prvi (Dokumentarni)\n${longDesc}`,
        keyboard: [[{ text: '☆ Spremi u favorite', callback_data: `t:${items[0]!.id}` }]],
      },
    ]);
  });

  it('a tap on a card whose programme is gone answers with the existing toast and edits nothing', async () => {
    const { api, edits, answered } = recordingApi();
    const deps = { db: fakeDb([], new Set()), env, config, api };
    await handleTelegramWebhook(SECRET, tap(`t:${items[0]!.id}`, cardKeyboard(items[0]!, false)), deps);
    expect(answered).toEqual(['Taj termin više ne postoji']);
    expect(edits).toEqual([]);
  });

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

  it('old lists without a toggle row stay lists; with a single programme they become a card (accepted)', async () => {
    const plain = (listed: readonly Programme[]) =>
      toInlineKeyboard(buildDayMessage('2026-12-08', listed, new Set(), config.window, { toggle: false }).keyboard)
        .inline_keyboard;
    const { api, edits } = recordingApi();
    const deps = { db: fakeDb(items, new Set()), env, config, api };
    await handleTelegramWebhook(SECRET, tap(`t:${items[0]!.id}`, plain(items)), deps);
    await handleTelegramWebhook(SECRET, tap(`t:${items[1]!.id}`, plain(items.slice(1))), deps);
    expect(edits[0]?.text).toContain('dokumentarci 16–24 h');
    expect(edits[1]?.text).toBe(`⭐ 19:00 · HRT 2 · Drugi (Dokumentarni)\n${longDesc}`);
  });

  it('the view toggle swallows only "message is not modified" and always answers', async () => {
    const starred = new Set<string>();
    const answered: (string | undefined)[] = [];
    const editFailing = (description: string): TelegramClient => ({
      sendMessage: async () => {},
      editMessageText: async () => {
        throw new TelegramApiError('editMessageText', 400, description);
      },
      answerCallbackQuery: async (_id, text) => {
        answered.push(text);
      },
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
      },
      editMessageText: async () => {},
      answerCallbackQuery: async () => {},
    };
    const body = async () => ({ update_id: 1, message: { message_id: 1, chat: { id: OWNER }, from: { id: OWNER }, text } });
    expect(await handleTelegramWebhook(SECRET, body, { db: t.db, env, config, api })).toBe(200);
    return sent;
  }

  it('/danas sends a heading with sound and silent cards in start order, no toggle row', async () => {
    const sent = await run('/danas');
    expect(sent).toEqual([
      { text: '📺 Utorak, 8. 12. · 2 dokumentarca', markup: undefined, silent: false },
      ...today.map((p) => ({
        text: buildCard(p, false).text,
        markup: { inline_keyboard: [[{ text: '☆ Spremi u favorite', callback_data: `t:${p.id}` }]] },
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
