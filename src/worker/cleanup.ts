import { chunks, DELETE_CHUNK_SIZE } from '../core/messageLog';
import { logError } from './log';
import { deleteMessageRows, takeCleanupRows } from './store';
import type { TelegramClient } from './telegramApi';

export interface CleanupRun {
  /** Messages removed from the chat (or already gone) and from the log. */
  deleted: number;
  /** Messages whose deleteMessages call failed; their rows wait for the next night. */
  failed: number;
  /** Rows older than 48 h dropped without a call: Telegram no longer deletes those messages. */
  expired: number;
}

/**
 * Nightly cleanup: removes every logged message from the chat except those marked keep. Rows go only after their
 * deleteMessages call succeeded; a failed call does not stop the others. At most 2 D1 batches and 10 Telegram calls.
 */
export async function runCleanup(api: TelegramClient, db: D1Database, chatId: number, now: number): Promise<CleanupRun> {
  const { rows, expired } = await takeCleanupRows(db, chatId, now);
  const done: number[][] = [];
  let failed = 0;
  for (const chunk of chunks(rows, DELETE_CHUNK_SIZE)) {
    try {
      await api.deleteMessages(
        chatId,
        chunk.map((r) => r.telegramMessageId),
      );
      done.push(chunk.map((r) => r.id));
    } catch (err) {
      logError('cleanup: deleteMessages failed', err);
      failed += chunk.length;
    }
  }
  await deleteMessageRows(db, done);
  return { deleted: rows.length - failed, failed, expired };
}
