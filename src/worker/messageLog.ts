import type { LoggedMessage } from '../core/messageLog';
import { logError } from './log';
import { insertMessages } from './store';
import type { InlineKeyboardMarkup, ReplyKeyboardMarkup, TelegramClient } from './telegramApi';

/** The messages of one invocation, collected while sending and written once at the end. */
export type MessageLog = LoggedMessage[];

/**
 * Runs `fn` with an empty log and writes what it collected in one D1 batch, also when `fn` throws midway. A failed
 * write is only logged: those messages stay in the chat, and the result or error of `fn` is unchanged.
 */
export async function withMessageLog<T>(db: D1Database, now: number, fn: (log: MessageLog) => Promise<T>): Promise<T> {
  const log: MessageLog = [];
  try {
    return await fn(log);
  } finally {
    if (log.length > 0) {
      try {
        await insertMessages(db, log, now);
      } catch (err) {
        logError('messages: log failed', err);
      }
    }
  }
}

/** Sends one plain message that belongs to no day and logs it as "other". */
export async function sendOther(
  api: TelegramClient,
  chatId: number,
  log: MessageLog,
  text: string,
  options: { markup?: InlineKeyboardMarkup | ReplyKeyboardMarkup; silent?: boolean; replyTo?: number; keep?: boolean } = {},
): Promise<void> {
  const id = await api.sendMessage(chatId, text, options.markup, options.silent, false, options.replyTo);
  if (id === null) return;
  log.push({ chatId, telegramMessageId: id, kind: 'other', forDate: null, scope: null, keep: options.keep ?? false });
}
