import { DIGEST_WEEKDAY } from './digest';
import { HOUR_MS, isoWeekdayOf, localParts } from './time';

/**
 * Message log rules: what is logged about a message, what the hourly cron does, which logged heading a repeated
 * command points to. The Worker does the I/O (src/worker/messageLog.ts, cleanup.ts, telegram.ts).
 */

/** Telegram deletes a bot's messages only up to this age. */
export const DELETABLE_FOR_MS = 48 * HOUR_MS;
/** Telegram's limit of message ids per deleteMessages call. */
export const DELETE_CHUNK_SIZE = 100;
/** Most messages one cleanup deletes (10 Telegram calls); the rest waits for the next night. */
export const CLEANUP_MAX_MESSAGES = 1000;

/** heading and card: a day's schedule; other: every other bot message; user: the owner's own message. */
export type MessageKind = 'heading' | 'card' | 'other' | 'user';
/** Which command a day's messages answer: day = /danas, week = /digest and the Sunday digest. */
export type MessageScope = 'day' | 'week';

export interface LoggedMessage {
  chatId: number;
  telegramMessageId: number;
  kind: MessageKind;
  /** Zagreb day key of a heading or card, otherwise null. */
  forDate: string | null;
  /** Null: never a navigation target (also a day whose sending was interrupted). */
  scope: MessageScope | null;
  /** The nightly cleanup leaves the message in the chat. */
  keep: boolean;
}

export type HourlyTask = 'cleanup' | 'weekly' | 'none';

/**
 * What the hourly cron does, by the Zagreb wall clock: cleanup in the hour after midnight on every day, the weekly
 * digest on Sunday from digestHour (>=, so later hours retry). Clock changes happen at 02:00-03:00, so every day has
 * exactly one hour 0.
 */
export function hourlyTask(scheduledTime: number, digestHour: number): HourlyTask {
  const local = localParts(scheduledTime);
  if (local.hour === 0) return 'cleanup';
  const weekday = isoWeekdayOf(local.year, local.month, local.day);
  return weekday === DIGEST_WEEKDAY && local.hour >= digestHour ? 'weekly' : 'none';
}

export interface LoggedHeading {
  forDate: string;
  telegramMessageId: number;
}

/**
 * The message a repeated command replies to: the first day's heading, but only when every day has one. The newest
 * heading of a day wins (Telegram message ids grow within a chat). Null: send the schedule.
 */
export function navigationTarget(headings: readonly LoggedHeading[], dayKeys: readonly string[]): number | null {
  const newest = new Map<string, number>();
  for (const { forDate, telegramMessageId } of headings) {
    newest.set(forDate, Math.max(telegramMessageId, newest.get(forDate) ?? telegramMessageId));
  }
  const [first] = dayKeys;
  if (first === undefined || !dayKeys.every((key) => newest.has(key))) return null;
  return newest.get(first) ?? null;
}

/** Splits a list into parts of at most `size` items, in order. */
export function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
