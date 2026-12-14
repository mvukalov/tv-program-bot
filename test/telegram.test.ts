import { describe, expect, it } from 'vitest';
import {
  isMessageNotModified,
  isOwner,
  parseCommand,
  quickButtonCommand,
  routeUpdate,
  secretTokenMatches,
  TelegramUpdateSchema,
} from '../src/core/telegram';
import {
  LEGACY_QUICK_BUTTONS_STARRED,
  QUICK_BUTTON_STARRED,
  QUICK_BUTTON_TODAY,
  QUICK_BUTTON_WEEK,
} from '../src/core/messages';
import { OLD_MARKER_PAIRS } from './helpers';

const OWNER = 123456789;

describe('isOwner', () => {
  it('accepts the owner in the private chat (message or callback query)', () => {
    expect(isOwner({ chatId: OWNER, fromId: OWNER }, OWNER)).toBe(true);
  });

  it('rejects another user in their own private chat', () => {
    expect(isOwner({ chatId: 987, fromId: 987 }, OWNER)).toBe(false);
  });

  it('rejects the owner writing in a group, and others in a group with the owner', () => {
    expect(isOwner({ chatId: -100123, fromId: OWNER }, OWNER)).toBe(false);
    expect(isOwner({ chatId: OWNER, fromId: 987 }, OWNER)).toBe(false);
  });

  it('rejects updates without chat or sender (channel posts, inline queries)', () => {
    expect(isOwner({ chatId: undefined, fromId: OWNER }, OWNER)).toBe(false);
    expect(isOwner({ chatId: OWNER, fromId: undefined }, OWNER)).toBe(false);
  });
});

describe('isMessageNotModified', () => {
  it('matches the exact Telegram error, with or without its explanation', () => {
    expect(isMessageNotModified(400, 'Bad Request: message is not modified')).toBe(true);
    expect(
      isMessageNotModified(
        400,
        'Bad Request: message is not modified: specified new message content and reply markup are exactly the same as a current content and reply markup of the message',
      ),
    ).toBe(true);
  });

  it('does not match other errors', () => {
    expect(isMessageNotModified(400, 'Bad Request: message to edit not found')).toBe(false);
    expect(isMessageNotModified(400, 'Bad Request: message is not modifiedX')).toBe(false);
    expect(isMessageNotModified(403, 'Bad Request: message is not modified')).toBe(false);
    expect(isMessageNotModified(429, 'Too Many Requests: retry after 5')).toBe(false);
  });
});

describe('parseCommand', () => {
  it('reads known commands, with @botname or arguments', () => {
    expect(parseCommand('/start')).toBe('start');
    expect(parseCommand('/danas@TvDokuBot')).toBe('danas');
    expect(parseCommand('/tjedan sutra')).toBe('tjedan');
    expect(parseCommand('/digest\n')).toBe('digest');
  });

  it('rejects other text and unknown or misspelled commands', () => {
    expect(parseCommand('danas')).toBeNull();
    expect(parseCommand('/moji')).toBeNull();
    expect(parseCommand('/danasx')).toBeNull();
    expect(parseCommand('/Danas')).toBeNull();
    expect(parseCommand(' /danas')).toBeNull();
  });
});

describe('quickButtonCommand', () => {
  it('maps each label to its command, also with surrounding whitespace', () => {
    expect(quickButtonCommand(QUICK_BUTTON_WEEK)).toBe('digest');
    expect(quickButtonCommand(QUICK_BUTTON_TODAY)).toBe('danas');
    expect(quickButtonCommand(QUICK_BUTTON_STARRED)).toBe('tjedan');
    expect(quickButtonCommand(`  ${QUICK_BUTTON_TODAY}\n`)).toBe('danas');
  });

  it('still accepts the earlier labels "🔔 Favoriti" and "★ Favoriti" from reply keyboards already in the chat', () => {
    expect(QUICK_BUTTON_STARRED).toBe('⭐ Favoriti');
    for (const label of ['🔔 Favoriti', '★ Favoriti']) {
      expect(quickButtonCommand(label)).toBe('tjedan');
      expect(quickButtonCommand(` ${label} `)).toBe('tjedan');
    }
  });

  it('rejects near-miss labels and other text', () => {
    for (const text of ['📅 tjedan', '📆 DANAS', 'Tjedan', 'Danas', 'Favoriti', '★Favoriti', '⭐Favoriti', '✅ Favoriti', '☆ Favoriti', '🔔Favoriti', '🔕 Favoriti', '', 'bok', '/danas']) {
      expect(quickButtonCommand(text)).toBeNull();
    }
  });
});

describe('TelegramUpdateSchema and routeUpdate', () => {
  const ownerChat = { id: OWNER, type: 'private', first_name: 'M' };
  const parse = (u: unknown) => TelegramUpdateSchema.parse(u);

  it('routes an owner command and strips fields the bot does not use', () => {
    const update = parse({
      update_id: 1,
      message: { message_id: 10, date: 1, chat: ownerChat, from: { id: OWNER, is_bot: false }, text: '/danas', entities: [] },
    });
    expect(update.message).toEqual({ message_id: 10, chat: { id: OWNER }, from: { id: OWNER }, text: '/danas' });
    expect(routeUpdate(update, OWNER)).toEqual({ kind: 'command', command: 'danas', chatId: OWNER, messageId: 10 });
  });

  it('answers other owner messages (text or not) with the hint route', () => {
    const text = parse({ update_id: 2, message: { message_id: 11, chat: ownerChat, from: { id: OWNER }, text: 'bok' } });
    const sticker = parse({ update_id: 3, message: { message_id: 12, chat: ownerChat, from: { id: OWNER }, sticker: {} } });
    expect(routeUpdate(text, OWNER)).toEqual({ kind: 'unknown', chatId: OWNER, messageId: 11 });
    expect(routeUpdate(sticker, OWNER)).toEqual({ kind: 'unknown', chatId: OWNER, messageId: 12 });
  });

  it('routes an owner quick button tap like its command; a near miss gets the hint', () => {
    const tap = (text: string, chatId = OWNER, fromId = OWNER) =>
      routeUpdate(parse({ update_id: 7, message: { message_id: 13, chat: { id: chatId }, from: { id: fromId }, text } }), OWNER);
    expect(tap(QUICK_BUTTON_WEEK)).toEqual({ kind: 'command', command: 'digest', chatId: OWNER, messageId: 13 });
    expect(tap(QUICK_BUTTON_TODAY)).toEqual({ kind: 'command', command: 'danas', chatId: OWNER, messageId: 13 });
    expect(tap(QUICK_BUTTON_STARRED)).toEqual({ kind: 'command', command: 'tjedan', chatId: OWNER, messageId: 13 });
    for (const label of LEGACY_QUICK_BUTTONS_STARRED) expect(tap(label)).toEqual({ kind: 'command', command: 'tjedan', chatId: OWNER, messageId: 13 });
    expect(tap('Danas')).toEqual({ kind: 'unknown', chatId: OWNER, messageId: 13 });
    expect(tap(QUICK_BUTTON_TODAY, 987, 987)).toEqual({ kind: 'ignore' });
    expect(tap(QUICK_BUTTON_TODAY, -100, OWNER)).toEqual({ kind: 'ignore' });
  });

  it('ignores strangers, groups and update types the bot does not use', () => {
    const stranger = parse({ update_id: 4, message: { message_id: 1, chat: { id: 987 }, from: { id: 987 }, text: '/start' } });
    const group = parse({ update_id: 5, message: { message_id: 1, chat: { id: -100 }, from: { id: OWNER }, text: '/start' } });
    const edited = parse({ update_id: 6, edited_message: { message_id: 1, chat: ownerChat, text: '/start' } });
    expect(routeUpdate(stranger, OWNER)).toEqual({ kind: 'ignore' });
    expect(routeUpdate(group, OWNER)).toEqual({ kind: 'ignore' });
    expect(routeUpdate(edited, OWNER)).toEqual({ kind: 'ignore' });
  });

  it('routes an owner star tap with the message keyboard', () => {
    const keyboard = [[{ text: `${OLD_MARKER_PAIRS[1].unstarred} 1`, callback_data: 't:274913832105|2026-12-08T19:15:00.000Z' }]];
    const update = parse({
      update_id: 7,
      callback_query: {
        id: 'cq1',
        from: { id: OWNER },
        data: keyboard[0]![0]!.callback_data,
        message: { message_id: 20, chat: ownerChat, reply_markup: { inline_keyboard: keyboard } },
      },
    });
    expect(routeUpdate(update, OWNER)).toEqual({
      kind: 'star',
      callbackQueryId: 'cq1',
      data: 't:274913832105|2026-12-08T19:15:00.000Z',
      message: { chatId: OWNER, messageId: 20, keyboard },
    });
  });

  it('ignores a star tap from someone else or without a chat (inline message)', () => {
    const other = parse({ update_id: 8, callback_query: { id: 'cq2', from: { id: 987 }, data: 't:x', message: { message_id: 1, chat: ownerChat } } });
    const inline = parse({ update_id: 9, callback_query: { id: 'cq3', from: { id: OWNER }, data: 't:x' } });
    expect(routeUpdate(other, OWNER)).toEqual({ kind: 'ignore' });
    expect(routeUpdate(inline, OWNER)).toEqual({ kind: 'ignore' });
  });

  it('keeps an old (inaccessible) message without a keyboard', () => {
    const update = parse({ update_id: 10, callback_query: { id: 'cq4', from: { id: OWNER }, data: 't:x', message: { message_id: 5, chat: ownerChat, date: 0 } } });
    expect(routeUpdate(update, OWNER)).toMatchObject({ kind: 'star', message: { chatId: OWNER, messageId: 5, keyboard: undefined } });
  });

  it('rejects updates with a wrong shape', () => {
    expect(TelegramUpdateSchema.safeParse({ update_id: 'x' }).success).toBe(false);
    expect(TelegramUpdateSchema.safeParse({ update_id: 1, message: { chat: { id: OWNER } } }).success).toBe(false);
  });
});

describe('secretTokenMatches', () => {
  const secret = 'a'.repeat(64);
  it('accepts only the exact secret', async () => {
    expect(await secretTokenMatches(secret, secret)).toBe(true);
    expect(await secretTokenMatches(`${secret}b`, secret)).toBe(false);
    expect(await secretTokenMatches('a'.repeat(63), secret)).toBe(false);
    expect(await secretTokenMatches(`b${'a'.repeat(63)}`, secret)).toBe(false);
  });
  it('rejects a missing or empty header', async () => {
    expect(await secretTokenMatches(undefined, secret)).toBe(false);
    expect(await secretTokenMatches(null, secret)).toBe(false);
    expect(await secretTokenMatches('', secret)).toBe(false);
  });
});
