import {
  digestMondayKey,
  isIngestStale,
  nextDigestDays,
  planDigest,
  selectForDay,
  shouldSendDigest,
  type DigestMode,
} from '../core/digest';
import { TEXT } from '../core/messages';
import { buildListView, defaultDay } from '../core/schedule';
import { dayKeyOf } from '../core/time';
import type { DigestConfig } from './env';
import { sendOther, sendView, type MessageLog } from './messageLog';
import { digestData, metaKeysWithPrefix, setMeta, setMetas } from './store';
import type { TelegramClient } from './telegramApi';

export interface DigestRun {
  /** The schedule message was sent. */
  sent: boolean;
  /** Days it marked as sent (cron) or covered (force). */
  days: number;
  /** Programmes in the range, shown in the day tabs. */
  programmes: number;
  /** Empty days held back because the data looked missing or stale (the next hour retries them). */
  heldBack: number;
  warned: boolean;
}

/**
 * Executes planDigest (src/core/digest.ts, where the rules live and are tested): loads the week, sends the warning
 * and ONE schedule message (list view with a tab per day that has programmes, today or the first such day selected),
 * then marks every planned day in one batch (cron). A failure before the marks leaves the days unmarked, so the next
 * hourly run sends the message again. Sent messages are added to `log`; the caller writes it (withMessageLog).
 */
export async function runDigest(
  api: TelegramClient,
  db: D1Database,
  config: DigestConfig,
  chatId: number,
  now: number,
  mode: DigestMode,
  log: MessageLog,
): Promise<DigestRun> {
  const run: DigestRun = { sent: false, days: 0, programmes: 0, heldBack: 0, warned: false };
  const mondayKey = digestMondayKey(now);
  const sentKeys = mode === 'cron' ? await metaKeysWithPrefix(db, `digest:${mondayKey}:`) : new Set<string>();
  // Cheap guard first: outside Sunday >= digestHour, or with every day sent, the cron touches nothing else.
  if (mode === 'cron' && shouldSendDigest(now, sentKeys, config).days.length === 0) return run;

  const days = nextDigestDays(now, config.dayCount, config);
  const first = days[0];
  const last = days[days.length - 1];
  if (first === undefined || last === undefined) return run;
  const { programmes: weekProgrammes, starred, lastIngestAt } = await digestData(db, first.from, last.to, config.kinds);
  const scheduleDays = days.map((day) => ({ day, items: selectForDay(weekProgrammes, day, now, config) }));
  const plan = planDigest({
    now,
    mode,
    schedule: config,
    sentKeys,
    weekProgrammes,
    days: scheduleDays,
    stale: isIngestStale(lastIngestAt, now),
  });
  run.heldBack = plan.heldBack.length;

  if (plan.warn) {
    await sendOther(api, chatId, log, TEXT.staleData);
    run.warned = true;
    if (plan.warningKey) await setMeta(db, plan.warningKey, new Date(now).toISOString());
  }
  if (plan.send.length === 0) return run;

  const viewDays = scheduleDays.map(({ day, items }) => ({ dayKey: day.dayKey, items }));
  const selected = defaultDay(viewDays, dayKeyOf(now)) ?? first.dayKey;
  await sendView(api, chatId, log, buildListView(viewDays, selected, starred, config.window), {
    scope: 'week',
    forDate: first.dayKey,
  });
  run.sent = true;
  run.days = plan.send.length;
  run.programmes = viewDays.reduce((n, d) => n + d.items.length, 0);
  await setMetas(
    db,
    plan.send.flatMap((d) => (d.markKey ? [d.markKey] : [])),
    new Date(now).toISOString(),
  );
  return run;
}
