import {
  cardDayMessages,
  MAX_MESSAGES_COMMAND,
  MAX_MESSAGES_CRON,
  planCards,
  plainMessage,
  skippedLine,
  type OutgoingMessage,
} from '../core/cards';
import {
  digestMondayKey,
  isIngestStale,
  nextDigestDays,
  planDigest,
  selectForDay,
  shouldSendDigest,
  type DigestMode,
} from '../core/digest';
import type { MessageScope } from '../core/messageLog';
import { TEXT } from '../core/messages';
import type { DigestConfig } from './env';
import { sendOther, type MessageLog } from './messageLog';
import { digestData, metaKeysWithPrefix, setMeta, starredAmong } from './store';
import { toInlineKeyboard, type TelegramClient } from './telegramApi';

/**
 * Sends the messages of one day one after the other, so they arrive in order, and logs each. The first failure stops
 * the rest and is thrown. Headings and cards get the day's scope only once all are sent, so an interrupted day is
 * never a navigation target.
 */
export async function sendDay(
  api: TelegramClient,
  chatId: number,
  log: MessageLog,
  day: { dayKey: string; scope: MessageScope },
  messages: readonly OutgoingMessage[],
): Promise<void> {
  const ofDay: MessageLog = [];
  for (const { text, keyboard, silent, html, kind } of messages) {
    const markup = keyboard.length > 0 ? toInlineKeyboard(keyboard) : undefined;
    const id = await api.sendMessage(chatId, text, markup, silent, html);
    if (id === null) continue;
    const forDate = kind === 'other' ? null : day.dayKey;
    const entry = { chatId, telegramMessageId: id, kind, forDate, scope: null, keep: false };
    log.push(entry);
    if (kind !== 'other') ofDay.push(entry);
  }
  for (const entry of ofDay) entry.scope = day.scope;
}

export interface DigestRun {
  /** Days sent (heading and cards). */
  sent: number;
  /** Programme cards sent. */
  cards: number;
  /** Programmes left out because of the message cap. */
  skipped: number;
  /** Empty days held back because the data looked missing or stale (the next hour retries them). */
  heldBack: number;
  warned: boolean;
}

/**
 * Executes planDigest (src/core/digest.ts, where the rules live and are tested): loads the week, sends the
 * warning and the days as cards, and marks each day right after its last message (cron), so a failure later in the
 * loop never repeats the days already sent; the day it interrupts is sent again whole by the next hourly run.
 * Programmes over the message cap are left out for good: their day is marked too, and the last message says so.
 * Sent messages are added to `log`; the caller writes it (withMessageLog).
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
  const run: DigestRun = { sent: 0, cards: 0, skipped: 0, heldBack: 0, warned: false };
  const mondayKey = digestMondayKey(now);
  const sentKeys = mode === 'cron' ? await metaKeysWithPrefix(db, `digest:${mondayKey}:`) : new Set<string>();
  // Cheap guard first: outside Sunday >= digestHour, or with every day sent, the cron touches nothing else.
  if (mode === 'cron' && shouldSendDigest(now, sentKeys, config).days.length === 0) return run;

  const days = nextDigestDays(now, config.dayCount, config);
  const first = days[0];
  const last = days[days.length - 1];
  if (first === undefined || last === undefined) return run;
  const { programmes: weekProgrammes, lastIngestAt } = await digestData(db, first.from, last.to, config.kinds);
  const plan = planDigest({
    now,
    mode,
    schedule: config,
    sentKeys,
    weekProgrammes,
    days: days.map((day) => ({ day, items: selectForDay(weekProgrammes, day, now, config) })),
    stale: isIngestStale(lastIngestAt, now),
  });
  run.heldBack = plan.heldBack.length;

  if (plan.warn) {
    await sendOther(api, chatId, log, TEXT.staleData);
    run.warned = true;
    if (plan.warningKey) await setMeta(db, plan.warningKey, new Date(now).toISOString());
  }

  const maxMessages = (mode === 'cron' ? MAX_MESSAGES_CRON : MAX_MESSAGES_COMMAND) - (plan.warn ? 1 : 0);
  const cards = planCards(
    plan.send.map(({ day, items }) => ({ dayKey: day.dayKey, items })),
    maxMessages,
  );
  const starred = await starredAmong(
    db,
    cards.days.flatMap((d) => d.items.map((p) => p.id)),
  );
  for (const [i, day] of cards.days.entries()) {
    const messages = cardDayMessages(day, starred, config.window);
    // Part of the last day: if this line fails, that day stays unmarked and the next hourly run sends it again.
    const withSkipped = i === cards.days.length - 1 && cards.skipped > 0;
    if (withSkipped) messages.push(plainMessage(skippedLine(cards.skipped, 'digest')));
    await sendDay(api, chatId, log, { dayKey: day.dayKey, scope: 'week' }, messages);
    if (withSkipped) run.skipped = cards.skipped;
    run.sent++;
    run.cards += day.items.length;
    const markKey = plan.send[i]?.markKey;
    if (markKey) await setMeta(db, markKey, new Date(now).toISOString());
  }
  return run;
}
