import type { LoggedMessage, MessageScope } from '../core/messageLog';
import type { ViewMessage } from '../core/schedule';
import { logError } from './log';
import { insertMessages } from './store';
import { toInlineKeyboard, type InlineKeyboardMarkup, type ReplyKeyboardMarkup, type TelegramClient } from './telegramApi';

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

/** Sends one message that belongs to no day and logs it as "other". `html`: the text is Telegram HTML. */
export async function sendOther(
  api: TelegramClient,
  chatId: number,
  log: MessageLog,
  text: string,
  options: {
    markup?: InlineKeyboardMarkup | ReplyKeyboardMarkup;
    silent?: boolean;
    replyTo?: number;
    keep?: boolean;
    html?: boolean;
  } = {},
): Promise<void> {
  const id = await api.sendMessage(chatId, text, options.markup, options.silent, options.html ?? false, options.replyTo);
  if (id === null) return;
  log.push({ chatId, telegramMessageId: id, kind: 'other', forDate: null, scope: null, keep: options.keep ?? false });
}

/**
 * Sends one schedule view message (HTML, with sound) and logs it as the "heading" of its scope and first day, so a
 * repeated command can point to it.
 */
export async function sendView(
  api: TelegramClient,
  chatId: number,
  log: MessageLog,
  view: ViewMessage,
  target: { scope: MessageScope; forDate: string },
): Promise<void> {
  const id = await api.sendMessage(chatId, view.text, toInlineKeyboard(view.keyboard), false, true);
  if (id === null) return;
  log.push({ chatId, telegramMessageId: id, kind: 'heading', forDate: target.forDate, scope: target.scope, keep: false });
}
