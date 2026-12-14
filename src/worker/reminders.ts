import { isEmptyPlan, planReminders, REMINDER_LOOKAHEAD_MIN, type ReminderPlan } from '../core/reminders';
import { MINUTE_MS } from '../core/time';
import { logError } from './log';
import { sendOther, withMessageLog, type MessageLog } from './messageLog';
import { pendingWork, releaseNotice, releaseReminder, reserveNotice, reserveReminder } from './store';
import type { TelegramClient } from './telegramApi';

/** Built only when there is something to send, so an idle minute parses no env and creates no client. */
export type TelegramTarget = () => { api: TelegramClient; chatId: number };

export interface ReminderRun {
  noticesSent: number;
  noticesSkipped: number;
  reminders120: number;
  reminders5: number;
  remindersSkipped: number;
  /** Sends that threw: the reservation was released, the next minute retries. */
  failed: number;
}

/**
 * Executes planReminders (src/core/reminders.ts, where the rules live and are tested). Every step is reserved in D1
 * first (UPDATE ... WHERE ... IS NULL); only the run that reserved it sends it, and a failed send releases it.
 * Notices go first, then reminders. Returns null for an idle minute: one D1 round trip, nothing else.
 */
export async function runReminders(db: D1Database, target: TelegramTarget, now: number): Promise<ReminderRun | null> {
  const work = await pendingWork(db, now, REMINDER_LOOKAHEAD_MIN * MINUTE_MS);
  if (work.upcomingStarred.length === 0 && work.notices.length === 0) return null;
  const plan = planReminders({ now, ...work });
  if (isEmptyPlan(plan)) return null;
  return withMessageLog(db, now, (log) => executePlan(db, target, plan, now, log));
}

async function executePlan(
  db: D1Database,
  target: TelegramTarget,
  plan: ReminderPlan,
  now: number,
  log: MessageLog,
): Promise<ReminderRun> {
  const at = new Date(now).toISOString();
  const run: ReminderRun = {
    noticesSent: 0,
    noticesSkipped: 0,
    reminders120: 0,
    reminders5: 0,
    remindersSkipped: 0,
    failed: 0,
  };
  let telegram: ReturnType<TelegramTarget> | null = null;
  // Building the client (env parsing) is inside the try: if it throws, the step counts as a failed send and its
  // reservation is released, so the next minute retries once the configuration is fixed.
  const send = async (text: string): Promise<boolean> => {
    try {
      telegram ??= target();
      await sendOther(telegram.api, telegram.chatId, log, text);
      return true;
    } catch (err) {
      logError('reminders: send failed', err);
      run.failed++;
      return false;
    }
  };

  for (const step of plan.notices) {
    if (!(await reserveNotice(db, step.id, at))) continue;
    if (step.action === 'skip') {
      run.noticesSkipped++;
    } else if (await send(step.text)) {
      run.noticesSent++;
    } else {
      await releaseNotice(db, step.id, at);
    }
  }

  for (const step of plan.reminders) {
    if (!(await reserveReminder(db, step.programmeId, step.kind, at))) continue;
    if (step.action === 'skip') {
      run.remindersSkipped++;
    } else if (await send(step.text)) {
      if (step.kind === 120) run.reminders120++;
      else run.reminders5++;
    } else {
      await releaseReminder(db, step.programmeId, step.kind, at);
    }
  }
  return run;
}

/** One log line, counts only (no titles, chat ids or tokens). */
export const formatReminderRun = (r: ReminderRun): string =>
  `reminders: notices sent ${r.noticesSent}, skipped ${r.noticesSkipped}; ` +
  `reminders sent 120:${r.reminders120} 5:${r.reminders5}, skipped ${r.remindersSkipped}; failed ${r.failed}`;
