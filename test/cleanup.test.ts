import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOUR_MS } from '../src/core/time';
import { runCleanup } from '../src/worker/cleanup';
import { TelegramApiError, type TelegramClient } from '../src/worker/telegramApi';
import { createTestD1 } from './d1Sqlite';
import { at } from './helpers';

const CHAT = 42;
// Tuesday 15 Dec 2026, 00:00 in Zagreb.
const now = at('2026-12-14T23:00:00Z');

function setup() {
  const t = createTestD1();
  const add = (id: number, hoursAgo: number, { keep = 0, chat = CHAT } = {}) =>
    t.sqlite
      .prepare("INSERT INTO messages (chat_id, telegram_message_id, kind, keep, created_at) VALUES (?, ?, 'other', ?, ?)")
      .run(chat, id, keep, new Date(now - hoursAgo * HOUR_MS).toISOString());
  const left = () =>
    t.sqlite.prepare('SELECT telegram_message_id AS id FROM messages ORDER BY telegram_message_id').all().map((r) => r.id);
  const calls: number[][] = [];
  /** Numbers (1-based) of the deleteMessages calls that fail. */
  const failing = new Set<number>();
  const unused = async () => {
    throw new Error('not used');
  };
  const api: TelegramClient = {
    sendMessage: unused,
    editMessageText: unused,
    answerCallbackQuery: unused,
    deleteMessages: async (chatId, ids) => {
      expect(chatId).toBe(CHAT);
      calls.push([...ids]);
      if (failing.has(calls.length)) throw new TelegramApiError('deleteMessages', 429, 'Too Many Requests');
    },
  };
  return { ...t, add, left, calls, failing, run: () => runCleanup(api, t.db, CHAT, now) };
}

describe('runCleanup', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it('deletes everything but kept messages, oldest first', async () => {
    const t = setup();
    t.add(1, 1);
    t.add(2, 5);
    t.add(3, 100, { keep: 1 });
    expect(await t.run()).toEqual({ deleted: 2, failed: 0, expired: 0 });
    expect(t.calls).toEqual([[2, 1]]);
    expect(t.left()).toEqual([3]);
  });

  it('leaves the rows of another chat alone and never sends their ids', async () => {
    const t = setup();
    t.add(1, 10);
    t.add(2, 10, { chat: CHAT + 1 });
    expect(await t.run()).toEqual({ deleted: 1, failed: 0, expired: 0 });
    expect(t.calls).toEqual([[1]]);
    expect(t.left()).toEqual([2]);
  });

  it('rows older than 48 h are dropped without a Telegram call; exactly 48 h is still deleted', async () => {
    const t = setup();
    t.add(1, 49);
    t.add(2, 48);
    expect(await t.run()).toEqual({ deleted: 1, failed: 0, expired: 1 });
    expect(t.calls).toEqual([[2]]);
    expect(t.left()).toEqual([]);
  });

  it('an empty log makes one query and no Telegram call', async () => {
    const t = setup();
    expect(await t.run()).toEqual({ deleted: 0, failed: 0, expired: 0 });
    expect(t.calls).toEqual([]);
    expect(t.counter.queries).toBe(1);
  });

  it('a failed chunk does not stop the others and waits for the next night', async () => {
    const t = setup();
    for (let id = 1; id <= 250; id++) t.add(id, 10);
    t.failing.add(2);
    expect(await t.run()).toEqual({ deleted: 150, failed: 100, expired: 0 });
    expect(t.calls.map((c) => c.length)).toEqual([100, 100, 50]);
    expect(t.left()).toEqual(Array.from({ length: 100 }, (_, i) => i + 101));

    expect(await t.run()).toEqual({ deleted: 100, failed: 0, expired: 0 });
    expect(t.left()).toEqual([]);
  });

  it('at most 1000 messages a night: 10 calls and 2 queries', async () => {
    const t = setup();
    for (let id = 1; id <= 1001; id++) t.add(id, 10);
    expect(await t.run()).toEqual({ deleted: 1000, failed: 0, expired: 0 });
    expect(t.calls).toHaveLength(10);
    expect(t.counter.queries).toBe(2);
    expect(t.left()).toEqual([1001]);
  });
});
