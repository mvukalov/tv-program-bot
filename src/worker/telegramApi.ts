import * as z from 'zod/mini';
import { QUICK_BUTTONS, type KeyboardButton } from '../core/messages';

/**
 * Minimal Telegram Bot API client over fetch: the four methods the Worker uses. Replaces grammY in the Worker
 * (Workers Free, 10 ms CPU: grammY made cold starts 22-34 ms). The token appears only in the request URL,
 * never in an error message or a log line.
 */

export interface InlineKeyboardMarkup {
  inline_keyboard: { text: string; callback_data: string }[][];
}

export const toInlineKeyboard = (rows: readonly KeyboardButton[][]): InlineKeyboardMarkup => ({
  inline_keyboard: rows.map((row) => row.map((b) => ({ text: b.text, callback_data: b.data }))),
});

/** Persistent keyboard under the message field. Only sendMessage carries it; edits keep inline keyboards. */
export interface ReplyKeyboardMarkup {
  keyboard: { text: string }[][];
  is_persistent: boolean;
  resize_keyboard: boolean;
}

/** The quick buttons in one row, sent with the /start reply. Telegram keeps it in the chat once sent. */
export const quickReplyKeyboard = (): ReplyKeyboardMarkup => ({
  keyboard: [QUICK_BUTTONS.map((text) => ({ text }))],
  is_persistent: true,
  resize_keyboard: true,
});

/** A Telegram API call that Telegram answered with ok: false. Carries the method, code and description only. */
export class TelegramApiError extends Error {
  override readonly name = 'TelegramApiError';
  constructor(
    readonly method: string,
    readonly errorCode: number,
    readonly description: string,
  ) {
    super(`Telegram ${method} failed (${errorCode}: ${description})`);
  }
}

const ResponseSchema = z.object({
  ok: z.boolean(),
  error_code: z.optional(z.number()),
  description: z.optional(z.string()),
  result: z.optional(z.unknown()),
});

/** The part of a sent Message the bot reads. */
const SentMessageSchema = z.object({ message_id: z.number() });

export interface TelegramClient {
  /**
   * `silent`: delivered without a sound (disable_notification). `html`: the text is Telegram HTML (parse_mode), the
   * caller has escaped it; without it the text is plain. `replyTo`: id of the message this one answers; Telegram
   * answers 400 when it no longer exists. Returns the message id, or null when a successful answer has none.
   */
  sendMessage(
    chatId: number,
    text: string,
    replyMarkup?: InlineKeyboardMarkup | ReplyKeyboardMarkup,
    silent?: boolean,
    html?: boolean,
    replyTo?: number,
  ): Promise<number | null>;
  /** `html`: as for sendMessage (the schedule view is HTML, old list messages are plain). */
  editMessageText(
    chatId: number,
    messageId: number,
    text: string,
    replyMarkup?: InlineKeyboardMarkup,
    html?: boolean,
  ): Promise<void>;
  answerCallbackQuery(callbackQueryId: string, text?: string): Promise<void>;
  /** At most 100 ids. Telegram skips messages it cannot find. */
  deleteMessages(chatId: number, messageIds: readonly number[]): Promise<void>;
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export function telegramClient(token: string, fetchFn: FetchLike = fetch): TelegramClient {
  async function call(method: string, params: Record<string, unknown>): Promise<unknown> {
    let res: Response;
    try {
      res = await fetchFn(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(params),
      });
    } catch (err) {
      // The URL holds the token: report the error type only.
      throw new Error(`Telegram ${method} request failed (${err instanceof Error ? err.name : 'unknown error'})`);
    }
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      // Not JSON: handled below as an unexpected response with the HTTP status.
      json = null;
    }
    const body = ResponseSchema.safeParse(json);
    if (body.success && body.data.ok) return body.data.result;
    throw new TelegramApiError(
      method,
      body.success ? (body.data.error_code ?? res.status) : res.status,
      body.success ? (body.data.description ?? '') : 'unexpected response',
    );
  }

  return {
    sendMessage: async (chatId, text, replyMarkup, silent = false, html = false, replyTo) => {
      const result = await call('sendMessage', {
        chat_id: chatId,
        text,
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
        ...(silent ? { disable_notification: true } : {}),
        ...(html ? { parse_mode: 'HTML' } : {}),
        ...(replyTo === undefined ? {} : { reply_parameters: { message_id: replyTo } }),
      });
      const sent = SentMessageSchema.safeParse(result);
      return sent.success ? sent.data.message_id : null;
    },
    editMessageText: async (chatId, messageId, text, replyMarkup, html = false) => {
      await call('editMessageText', {
        chat_id: chatId,
        message_id: messageId,
        text,
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
        ...(html ? { parse_mode: 'HTML' } : {}),
      });
    },
    answerCallbackQuery: async (callbackQueryId, text) => {
      await call('answerCallbackQuery', { callback_query_id: callbackQueryId, ...(text ? { text } : {}) });
    },
    deleteMessages: async (chatId, messageIds) => {
      await call('deleteMessages', { chat_id: chatId, message_ids: messageIds });
    },
  };
}
