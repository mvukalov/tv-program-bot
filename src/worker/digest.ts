import {
  digestMondayKey,
  isIngestStale,
  nextDigestDays,
  planDigest,
  selectForDay,
  shouldSendDigest,
  type DigestMode,
} from '../core/digest';
import { buildDayMessage, TEXT, type KeyboardButton } from '../core/messages';
import type { DigestConfig } from './env';
import { getMeta, META_LAST_INGEST_AT, metaKeysWithPrefix, programmesInRange, setMeta, starredAmong } from './store';
import { toInlineKeyboard, type TelegramClient } from './telegramApi';

/** Sends one day message; a day without matches is a single line without a keyboard. */
export async function sendDayMessage(
  api: TelegramClient,
  chatId: number,
  message: { text: string; keyboard: KeyboardButton[][] },
): Promise<void> {
  await api.sendMessage(chatId, message.text, message.keyboard.length > 0 ? toInlineKeyboard(message.keyboard) : undefined);
}

export interface DigestRun {
  /** Day messages sent. */
  sent: number;
  /** Empty days held back because the data looked missing or stale (the next hour retries them). */
  heldBack: number;
  warned: boolean;
}

/**
 * Executes planDigest (src/core/digest.ts, where the rules live and are tested): loads the week, sends the
 * warning and the day messages, and marks each sent day right after its send (cron), so a crash later in the
 * loop never repeats the days already sent.
 */
export async function runDigest(
  api: TelegramClient,
  db: D1Database,
  config: DigestConfig,
  chatId: number,
  now: number,
  mode: DigestMode,
): Promise<DigestRun> {
  const run: DigestRun = { sent: 0, heldBack: 0, warned: false };
  const mondayKey = digestMondayKey(now);
  const sentKeys = mode === 'cron' ? await metaKeysWithPrefix(db, `digest:${mondayKey}:`) : new Set<string>();
  // Cheap guard first: outside Sunday >= digestHour, or with every day sent, the cron touches nothing else.
  if (mode === 'cron' && shouldSendDigest(now, sentKeys, config).days.length === 0) return run;

  const days = nextDigestDays(now, config.dayCount, config);
  const first = days[0];
  const last = days[days.length - 1];
  if (first === undefined || last === undefined) return run;
  const weekProgrammes = await programmesInRange(db, first.from, last.to, config.kinds);
  const plan = planDigest({
    now,
    mode,
    schedule: config,
    sentKeys,
    weekProgrammes,
    days: days.map((day) => ({ day, items: selectForDay(weekProgrammes, day, now, config) })),
    stale: isIngestStale(await getMeta(db, META_LAST_INGEST_AT), now),
  });
  run.heldBack = plan.heldBack.length;

  if (plan.warn) {
    await api.sendMessage(chatId, TEXT.staleData);
    run.warned = true;
    if (plan.warningKey) await setMeta(db, plan.warningKey, new Date(now).toISOString());
  }

  const starred = await starredAmong(
    db,
    plan.send.flatMap((s) => s.items.map((p) => p.id)),
  );
  for (const { day, items, markKey } of plan.send) {
    await sendDayMessage(api, chatId, buildDayMessage(day.dayKey, items, starred, config.window));
    run.sent++;
    if (markKey) await setMeta(db, markKey, new Date(now).toISOString());
  }
  return run;
}
