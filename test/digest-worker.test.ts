// The generated Worker types (D1Database) are global declarations, not a module, so they cannot be imported.
// oxlint-disable-next-line typescript/triple-slash-reference
/// <reference path="../src/worker/worker-configuration.d.ts" />
import { describe, expect, it } from 'vitest';
import { toProgrammeRow } from '../src/core/ingest';
import { DESC_MAX_CHARS } from '../src/core/messages';
import { runDigest } from '../src/worker/digest';
import type { DigestConfig } from '../src/worker/env';
import type { InlineKeyboardMarkup, ReplyKeyboardMarkup, TelegramClient } from '../src/worker/telegramApi';
import { at, prog } from './helpers';

const config: DigestConfig = {
  channels: ['HRT 1', 'HRT 2', 'HRT 3'],
  kinds: ['documentary'],
  overrides: { alwaysDoc: [], alwaysShow: [] },
  window: { startHour: 16, endHour: 24 },
  weekdays: [1, 2, 3, 4, 5],
  digestHour: 19,
  dayCount: 5,
};
// Sunday 13 Dec 2026, 19:05 in Zagreb (CET, UTC+1): digest hour.
const now = at('2026-12-13T18:05:00Z');
const longDesc = 'Dugi opis emisije o prirodi i ljudima. '.repeat(10).trim();
const monday = prog({ start: '2026-12-14T18:00:00Z', title: 'Ponedjeljak', desc: longDesc });

/** Just the statements runDigest runs: meta reads and writes, the week's programmes, starred ids. */
function fakeDb(): D1Database {
  const meta = new Map([['last_ingest_at', new Date(now - 3_600_000).toISOString()]]);
  const rows = [toProgrammeRow({ programme: monday, kind: 'documentary' }, now)];
  const prepare = (sql: string) => ({
    bind: (...args: unknown[]) => ({
      first: async () => (sql.startsWith('SELECT value FROM meta') ? { value: meta.get(String(args[0])) ?? null } : null),
      all: async () => {
        if (sql.includes('FROM programmes')) return { results: rows };
        if (sql.includes('FROM starred') || sql.includes('FROM meta')) return { results: [] };
        throw new Error(`unexpected query ${sql}`);
      },
      run: async () => {
        if (!sql.startsWith('INSERT INTO meta')) throw new Error(`unexpected statement ${sql}`);
        meta.set(String(args[0]), String(args[1]));
        return {};
      },
    }),
  });
  return { prepare } as unknown as D1Database;
}

describe('runDigest view', () => {
  for (const mode of ['cron', 'force'] as const) {
    it(`${mode}: day messages go out in the short view with the "📖 Cijeli opisi" toggle`, async () => {
      const sent: { text: string; markup: InlineKeyboardMarkup | ReplyKeyboardMarkup | undefined }[] = [];
      const api: TelegramClient = {
        sendMessage: async (_chat, text, markup) => {
          sent.push({ text, markup });
        },
        editMessageText: async () => {},
        answerCallbackQuery: async () => {},
      };
      const run = await runDigest(api, fakeDb(), config, 42, now, mode);
      expect(run.sent).toBe(5);
      const withItems = sent.filter((m) => m.text.includes('Ponedjeljak'));
      expect(withItems).toHaveLength(1);
      const msg = withItems[0]!;
      expect(msg.markup && 'inline_keyboard' in msg.markup ? msg.markup.inline_keyboard[0] : undefined).toEqual([{ text: '📖 Cijeli opisi', callback_data: 'x:full' }]);
      const desc = msg.text.split(' – ')[1] ?? '';
      expect(desc.length).toBeLessThanOrEqual(DESC_MAX_CHARS);
      expect(desc.endsWith('…')).toBe(true);
      // Empty days: one line, no keyboard, no toggle.
      expect(sent.filter((m) => m !== msg).every((m) => m.markup === undefined)).toBe(true);
    });
  }
});
