import * as z from 'zod/mini';
import { LEGACY_QUICK_BUTTONS_STARRED, QUICK_BUTTON_STARRED, QUICK_BUTTON_TODAY, QUICK_BUTTON_WEEK } from './messages';

/**
 * Telegram webhook logic without a library: which updates the bot accepts, how they are routed, and which API
 * errors are expected. The Worker (src/worker/telegram.ts) does the I/O. zod/mini keeps the Worker bundle small.
 */

/**
 * Only the owner's private chat counts: the chat AND the sender must both be the owner (in a private chat the
 * chat id equals the user id). Works for messages and callback queries alike. Anything else is ignored silently.
 */
export function isOwner(ids: { chatId: number | undefined; fromId: number | undefined }, ownerChatId: number): boolean {
  return ids.chatId === ownerChatId && ids.fromId === ownerChatId;
}

/**
 * Telegram answers editMessageText with this 400 when the new text and keyboard equal the current ones
 * (e.g. a double tap that ends in the same state). Only this exact error is expected; everything else is rethrown.
 */
export const MESSAGE_NOT_MODIFIED = 'Bad Request: message is not modified';

export function isMessageNotModified(errorCode: number, description: string): boolean {
  return errorCode === 400 && (description === MESSAGE_NOT_MODIFIED || description.startsWith(`${MESSAGE_NOT_MODIFIED}:`));
}

const ChatSchema = z.object({ id: z.number() });
const UserSchema = z.object({ id: z.number() });
const ButtonSchema = z.object({ text: z.string(), callback_data: z.optional(z.string()) });

/** The fields of a Telegram Update the bot reads; everything else is stripped. */
export const TelegramUpdateSchema = z.object({
  update_id: z.number(),
  message: z.optional(
    z.object({
      message_id: z.number(),
      chat: ChatSchema,
      from: z.optional(UserSchema),
      text: z.optional(z.string()),
    }),
  ),
  callback_query: z.optional(
    z.object({
      id: z.string(),
      from: UserSchema,
      data: z.optional(z.string()),
      /** Absent for inline messages; an inaccessible (old) message has no reply_markup. */
      message: z.optional(
        z.object({
          message_id: z.number(),
          chat: ChatSchema,
          reply_markup: z.optional(z.object({ inline_keyboard: z.array(z.array(ButtonSchema)) })),
        }),
      ),
    }),
  ),
});

export type TelegramUpdate = z.infer<typeof TelegramUpdateSchema>;
export type InlineButton = z.infer<typeof ButtonSchema>;

export const COMMANDS = ['start', 'danas', 'tjedan', 'digest'] as const;
export type Command = (typeof COMMANDS)[number];

export type Route =
  | { kind: 'command'; command: Command; chatId: number; messageId: number }
  | { kind: 'unknown'; chatId: number; messageId: number }
  | {
      kind: 'star';
      callbackQueryId: string;
      data: string;
      /** The tapped message, when Telegram still provides it. */
      message: { chatId: number; messageId: number; keyboard: InlineButton[][] | undefined } | null;
    }
  | { kind: 'ignore' };

/** "/danas", "/danas@SomeBot", "/danas extra" -> "danas"; anything else -> null. Case-sensitive like Telegram. */
export function parseCommand(text: string): Command | null {
  const match = /^\/([a-z]+)(?:@\w+)?(?:\s|$)/.exec(text);
  const name = match?.[1];
  return COMMANDS.find((c) => c === name) ?? null;
}

/** Quick button label -> the command it runs. The labels and commands differ on purpose (spec: names stay as is). */
const QUICK_BUTTON_COMMANDS: ReadonlyArray<readonly [string, Command]> = [
  [QUICK_BUTTON_WEEK, 'digest'],
  [QUICK_BUTTON_TODAY, 'danas'],
  [QUICK_BUTTON_STARRED, 'tjedan'],
  // Reply keyboards already in the chat show an earlier label until the next /start.
  ...LEGACY_QUICK_BUTTONS_STARRED.map((label) => [label, 'tjedan'] as const),
];

/** A tap on a reply-keyboard button arrives as text equal to its label; exact match after trim, else null. */
export function quickButtonCommand(text: string): Command | null {
  const trimmed = text.trim();
  return QUICK_BUTTON_COMMANDS.find(([label]) => label === trimmed)?.[1] ?? null;
}

/**
 * What to do with an update. Non-owner updates and update types the bot does not use are ignored without an answer.
 * A quick button tap is routed like its command. Every owner message that is not a known command gets the hint
 * (also stickers, photos and other non-text messages).
 */
export function routeUpdate(update: TelegramUpdate, ownerChatId: number): Route {
  const { message, callback_query: query } = update;
  if (message) {
    if (!isOwner({ chatId: message.chat.id, fromId: message.from?.id }, ownerChatId)) return { kind: 'ignore' };
    const command = message.text === undefined ? null : (parseCommand(message.text) ?? quickButtonCommand(message.text));
    const ids = { chatId: message.chat.id, messageId: message.message_id };
    return command ? { kind: 'command', command, ...ids } : { kind: 'unknown', ...ids };
  }
  if (query) {
    if (!isOwner({ chatId: query.message?.chat.id, fromId: query.from.id }, ownerChatId)) return { kind: 'ignore' };
    return {
      kind: 'star',
      callbackQueryId: query.id,
      data: query.data ?? '',
      message: query.message
        ? { chatId: query.message.chat.id, messageId: query.message.message_id, keyboard: query.message.reply_markup?.inline_keyboard }
        : null,
    };
  }
  return { kind: 'ignore' };
}

const sha256 = async (s: string): Promise<Uint8Array> =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));

/**
 * Compares the X-Telegram-Bot-Api-Secret-Token header with the expected secret in constant time: both are hashed
 * (fixed 32 bytes, so neither length nor content leaks through timing) and the digests are compared without an
 * early exit. Pure computation (Web Crypto, available in Workers and Node).
 */
export async function secretTokenMatches(header: string | null | undefined, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([sha256(header ?? ''), sha256(expected)]);
  let diff = header == null ? 1 : 0;
  for (let i = 0; i < a.length; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}
