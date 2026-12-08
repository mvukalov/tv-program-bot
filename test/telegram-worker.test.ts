// The generated Worker types (D1Database) are global declarations, not a module, so they cannot be imported.
// oxlint-disable-next-line typescript/triple-slash-reference
/// <reference path="../src/worker/worker-configuration.d.ts" />
import { describe, expect, it } from 'vitest';
import { TEXT } from '../src/core/messages';
import type { DigestConfig, TelegramEnv } from '../src/worker/env';
import { handleTelegramWebhook } from '../src/worker/telegram';
import { telegramClient, TelegramApiError, type TelegramClient } from '../src/worker/telegramApi';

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
    await api.sendMessage(42, 'Bok', { inline_keyboard: [[{ text: '⭐ 1', callback_data: 't:x' }]] });
    await api.editMessageText(42, 7, 'Novo');
    await api.answerCallbackQuery('cq', '⭐ Označeno');
    expect(calls.map((c) => c.url)).toEqual([
      `https://api.telegram.org/bot${TOKEN}/sendMessage`,
      `https://api.telegram.org/bot${TOKEN}/editMessageText`,
      `https://api.telegram.org/bot${TOKEN}/answerCallbackQuery`,
    ]);
    expect(calls.map((c) => JSON.parse(String(c.init.body)))).toEqual([
      { chat_id: 42, text: 'Bok', reply_markup: { inline_keyboard: [[{ text: '⭐ 1', callback_data: 't:x' }]] } },
      { chat_id: 42, message_id: 7, text: 'Novo' },
      { callback_query_id: 'cq', text: '⭐ Označeno' },
    ]);
    expect(calls.every((c) => c.init.method === 'POST')).toBe(true);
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
    const answered: (string | undefined)[] = [];
    const api: TelegramClient = {
      sendMessage: async (_chat, text) => {
        if (failSend) throw new TelegramApiError('sendMessage', 403, 'Forbidden: bot was blocked by the user');
        sent.push(text);
      },
      editMessageText: async () => {},
      answerCallbackQuery: async (_id, text) => {
        answered.push(text);
      },
    };
    return { api, sent, answered };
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
