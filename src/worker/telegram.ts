import { nextDigestDays, selectForDay } from '../core/digest';
import { navigationTarget, type MessageScope } from '../core/messageLog';
import {
  buildDayMessage,
  buildStarredList,
  idsFromKeyboard,
  itemsForIds,
  modeFromKeyboard,
  parseStarCallback,
  parseViewCallback,
  TEXT,
  type DayView,
  type KeyboardButton,
} from '../core/messages';
import {
  buildDetailView,
  buildListView,
  keyboardView,
  parseScheduleCallback,
  pickDay,
  type ScheduleCallback,
  type ScheduleDay,
} from '../core/schedule';
import { decideCardTap, toggleStar } from '../core/stars';
import {
  isMessageNotModified,
  routeUpdate,
  secretTokenMatches,
  TelegramUpdateSchema,
  type Command,
  type Route,
} from '../core/telegram';
import { dayKeyOf, isoWeekday } from '../core/time';
import type { Programme } from '../core/types';
import { runDigest } from './digest';
import type { DigestConfig, TelegramEnv } from './env';
import { logError } from './log';
import { sendOther, sendView, withMessageLog, type MessageLog } from './messageLog';
import {
  addStar,
  loggedHeadings,
  programmesByIds,
  removeStar,
  scheduleData,
  starredAmong,
  starredNotEnded,
} from './store';
import { quickReplyKeyboard, TelegramApiError, toInlineKeyboard, type TelegramClient } from './telegramApi';

export interface TelegramDeps {
  db: D1Database;
  env: TelegramEnv;
  config: DigestConfig;
  api: TelegramClient;
}

/** editMessageText calls that Telegram answered with "message is not modified" in this isolate (double taps). */
let notModifiedCount = 0;

/**
 * POST /telegram. 401 on a wrong secret header (checked in constant time); 200 for everything else, also when a
 * handler fails, so Telegram never retries an update. Logs: the command name and counts only, never message text,
 * user ids, tokens or whole error objects.
 */
export async function handleTelegramWebhook(
  secretHeader: string | undefined,
  readBody: () => Promise<unknown>,
  deps: TelegramDeps,
): Promise<200 | 401> {
  if (!(await secretTokenMatches(secretHeader, deps.env.TELEGRAM_WEBHOOK_SECRET))) return 401;
  try {
    const parsed = TelegramUpdateSchema.safeParse(await readBody());
    if (!parsed.success) {
      console.log('telegram: ignored an update with an unexpected shape');
      return 200;
    }
    await handleRoute(routeUpdate(parsed.data, deps.env.TELEGRAM_CHAT_ID), deps);
  } catch (err) {
    logError('telegram: update failed', err);
  }
  return 200;
}

async function handleRoute(route: Route, deps: TelegramDeps): Promise<void> {
  switch (route.kind) {
    case 'ignore':
      console.log('telegram: ignored an update (not the owner or not used)');
      return;
    case 'unknown':
    case 'command':
      await withMessageLog(deps.db, Date.now(), async (log) => {
        const { chatId, messageId } = route;
        log.push({ chatId, telegramMessageId: messageId, kind: 'user', forDate: null, scope: null, keep: false });
        if (route.kind === 'command') {
          await handleCommand(route.command, chatId, log, deps);
          return;
        }
        console.log('telegram: unknown message');
        await sendOther(deps.api, chatId, log, TEXT.unknown);
      });
      return;
    case 'star': {
      // Old list messages ("t:", "x:") keep their own handlers; everything else is the schedule view.
      const view = parseViewCallback(route.data);
      if (view !== null) await onViewTap(route, view, deps);
      else if (parseStarCallback(route.data) !== null) await onStarTap(route, deps);
      else await onScheduleTap(route, parseScheduleCallback(route.data), deps);
      return;
    }
    default: {
      const unreachable: never = route;
      throw new Error(`unknown route ${JSON.stringify(unreachable)}`);
    }
  }
}

/**
 * Second tap on "Danas" or "Tjedan": when the schedule message of this scope and first day is in the chat, answers
 * with a short silent reply to it instead of sending it again. False: send it (nothing logged, the log cannot be
 * read, or Telegram refuses the reply with 400 because the message is gone). Other failures (429, network) are
 * thrown.
 */
async function navigate(
  { db, api }: TelegramDeps,
  chatId: number,
  log: MessageLog,
  { scope, dayKeys, text }: { scope: MessageScope; dayKeys: readonly string[]; text: string },
): Promise<boolean> {
  let target: number | null = null;
  try {
    target = navigationTarget(await loggedHeadings(db, chatId, scope, dayKeys), dayKeys);
  } catch (err) {
    logError('telegram: message log not read', err);
  }
  if (target === null) return false;
  try {
    await sendOther(api, chatId, log, text, { silent: true, replyTo: target, html: true });
    return true;
  } catch (err) {
    if (!(err instanceof TelegramApiError && err.errorCode === 400)) throw err;
    console.log('telegram: navigation target is gone, sending the schedule');
    return false;
  }
}

async function handleCommand(command: Command, chatId: number, log: MessageLog, deps: TelegramDeps): Promise<void> {
  const { db, config, api } = deps;
  const now = Date.now();
  switch (command) {
    case 'start':
      console.log('telegram: /start');
      await sendOther(api, chatId, log, TEXT.start, { markup: quickReplyKeyboard(), keep: true });
      return;
    case 'danas': {
      const today = dayKeyOf(now);
      if (!config.weekdays.includes(isoWeekday(today))) {
        console.log('telegram: /danas weekend');
        await sendOther(api, chatId, log, TEXT.weekend);
        return;
      }
      if (await navigate(deps, chatId, log, { scope: 'day', dayKeys: [today], text: TEXT.navigateToday })) {
        console.log('telegram: /danas navigated');
        return;
      }
      const { days, starred } = await loadWeek(deps, now, null);
      const items = days.find((d) => d.dayKey === today)?.items.length ?? 0;
      console.log(`telegram: /danas items=${items}`);
      // Nothing on any day: the plain line, never a navigation target.
      if (days.every((d) => d.items.length === 0)) {
        await sendOther(api, chatId, log, TEXT.emptyDay);
        return;
      }
      await sendView(api, chatId, log, buildListView(days, today, starred, config.window), { scope: 'day', forDate: today });
      return;
    }
    case 'tjedan': {
      const starred = await starredNotEnded(db, now);
      console.log(`telegram: /tjedan items=${starred.length}`);
      await sendOther(api, chatId, log, buildStarredList(starred, now));
      return;
    }
    case 'digest': {
      const first = nextDigestDays(now, config.dayCount, config)[0];
      const dayKeys = first ? [first.dayKey] : [];
      if (await navigate(deps, chatId, log, { scope: 'week', dayKeys, text: TEXT.navigateWeek })) {
        console.log('telegram: /digest navigated');
        return;
      }
      const run = await runDigest(api, db, config, chatId, now, 'force', log);
      console.log(`telegram: /digest sent=${run.sent} days=${run.days} programmes=${run.programmes} heldBack=${run.heldBack} warned=${run.warned}`);
      return;
    }
    default: {
      const unreachable: never = command;
      throw new Error(`unknown command ${String(unreachable)}`);
    }
  }
}

/**
 * The days of the schedule range (from today, as the Sunday digest and /digest), with the programmes each shows and
 * the stars, plus programme `id` when asked for. One D1 batch.
 */
async function loadWeek(
  { db, config }: TelegramDeps,
  now: number,
  id: string | null,
): Promise<{ days: ScheduleDay[]; starred: Set<string>; programme: Programme | null }> {
  const range = nextDigestDays(now, config.dayCount, config);
  const first = range[0];
  const last = range[range.length - 1];
  const data = await scheduleData(db, {
    id,
    range: first && last ? { from: first.from, to: last.to } : null,
    kinds: config.kinds,
  });
  return {
    days: range.map((day) => ({ dayKey: day.dayKey, items: selectForDay(data.programmes, day, now, config) })),
    starred: data.starred,
    programme: data.programme,
  };
}

/**
 * A button of the schedule view. "d:" / "b:" show a day's list, "v:" a programme's detail view: they never write.
 * "s:" / "u:" set or remove the star as the button says (decideCardTap, idempotent) and redraw the view the message
 * is in, read from its own keyboard. A message without "d:" or "b:" buttons (a card from before, or no keyboard) only
 * gets the stale toast: no edit, no write. The callback query is always answered, even on errors.
 */
async function onScheduleTap(
  route: Extract<Route, { kind: 'star' }>,
  tapped: ScheduleCallback | null,
  deps: TelegramDeps,
): Promise<void> {
  const { db, config, api } = deps;
  let toast: string | undefined = TEXT.error;
  let outcome = 'error';
  try {
    const message = route.message;
    const view = keyboardView(message?.keyboard);
    if (tapped === null || message === null || view === 'legacy') {
      outcome = 'stale';
      toast = TEXT.staleMessage;
      return;
    }
    const now = Date.now();
    const today = dayKeyOf(now);
    switch (tapped.action) {
      case 'day':
      case 'back': {
        const { days, starred } = await loadWeek(deps, now, null);
        const selected = pickDay(days, tapped.dayKey, today);
        if (selected !== null) await editMessage(api, message, buildListView(days, selected, starred, config.window), true);
        outcome = `${tapped.action} ${selected ?? 'none'}`;
        toast = undefined;
        return;
      }
      case 'view': {
        const { programme, starred } = await scheduleData(db, { id: tapped.id, range: null, kinds: config.kinds });
        if (programme === null) {
          outcome = 'view missing';
          toast = TEXT.programmeMissing;
          return;
        }
        await editMessage(api, message, buildDetailView(programme, starred.has(programme.id), dayKeyOf(programme.start)), true);
        outcome = 'view';
        toast = undefined;
        return;
      }
      case 'set':
      case 'unset': {
        const { id } = tapped;
        // The detail view needs only the programme; the list view also the week.
        const data =
          view === 'list'
            ? await loadWeek(deps, now, id)
            : { ...(await scheduleData(db, { id, range: null, kinds: config.kinds })), days: [] };
        const { programme, starred } = data;
        const decision = decideCardTap({ action: tapped.action, programme, isStarred: starred.has(id), now });
        outcome = `${view} ${decision.action}${'write' in decision && !decision.write ? ' (no change)' : ''}`;
        switch (decision.action) {
          case 'missing':
            toast = TEXT.programmeMissing;
            return;
          case 'started':
            toast = TEXT.programmeStarted;
            break;
          case 'set':
            if (decision.write) await addStar(db, id, now);
            starred.add(id);
            toast = TEXT.starAdded;
            break;
          case 'unset':
            if (decision.write) await removeStar(db, id);
            starred.delete(id);
            toast = TEXT.starRemoved;
            break;
          default: {
            const unreachable: never = decision;
            throw new Error(`unknown star decision ${JSON.stringify(unreachable)}`);
          }
        }
        // A removed star of a programme that is gone: nothing to draw.
        if (programme === null) return;
        const dayKey = dayKeyOf(programme.start);
        if (view === 'detail') {
          await editMessage(api, message, buildDetailView(programme, starred.has(id), dayKey), true);
          return;
        }
        const selected = pickDay(data.days, dayKey, today);
        if (selected !== null) await editMessage(api, message, buildListView(data.days, selected, starred, config.window), true);
        return;
      }
      default: {
        const unreachable: never = tapped;
        throw new Error(`unknown schedule button ${JSON.stringify(unreachable)}`);
      }
    }
  } finally {
    console.log(`telegram: schedule ${outcome}`);
    await api.answerCallbackQuery(route.callbackQueryId, toast);
  }
}

/**
 * Star toggle on an old list message ("t:"). The message's own keyboard holds the programme ids in message order, so
 * the edited list keeps its order and nothing is stored per message. The callback query is always answered, even on
 * errors.
 */
async function onStarTap(route: Extract<Route, { kind: 'star' }>, { db, config, api }: TelegramDeps): Promise<void> {
  let toast: string = TEXT.error;
  let outcome = 'error';
  try {
    const id = parseStarCallback(route.data);
    if (id === null) {
      outcome = 'invalid';
      return;
    }
    const now = Date.now();
    const ids = route.message?.keyboard ? idsFromKeyboard(route.message.keyboard) : [];
    const lookupIds = ids.includes(id) ? ids : [...ids, id];
    const [programmes, starred] = await Promise.all([programmesByIds(db, lookupIds), starredAmong(db, lookupIds)]);
    const programme = programmes.find((p) => p.id === id) ?? null;

    const decision = toggleStar({ programme, isStarred: starred.has(id), now });
    outcome = decision.action;
    switch (decision.action) {
      case 'missing':
        toast = TEXT.programmeMissing;
        return;
      case 'started':
        toast = TEXT.programmeStarted;
        return;
      case 'add':
        await addStar(db, id, now);
        starred.add(id);
        toast = TEXT.starAdded;
        break;
      case 'remove':
        await removeStar(db, id);
        starred.delete(id);
        toast = TEXT.starRemoved;
        break;
      default: {
        const unreachable: never = decision;
        throw new Error(`unknown star decision ${JSON.stringify(unreachable)}`);
      }
    }

    // Rebuild in the keyboard's order. No keyboard (message too old for Telegram to show): the star is saved, no edit.
    const items = itemsForIds(ids, programmes);
    const firstItem = items[0];
    if (firstItem === undefined || route.message === null) return;
    // The star keeps the message's current view (full stays full, short stays short).
    const view = route.message.keyboard ? modeFromKeyboard(route.message.keyboard) : 'short';
    const rebuilt = buildDayMessage(dayKeyOf(firstItem.start), items, starred, config.window, { view });
    await editMessage(api, route.message, rebuilt);
  } finally {
    console.log(`telegram: star ${outcome}`);
    await api.answerCallbackQuery(route.callbackQueryId, toast);
  }
}

/**
 * View toggle ("x:full" / "x:short"): redraws the same programmes, in the keyboard's order and with their current
 * stars, in the other view. Only old list messages have this button. Nothing is stored. The callback query is always answered, even on errors.
 */
async function onViewTap(
  route: Extract<Route, { kind: 'star' }>,
  view: DayView,
  { db, config, api }: TelegramDeps,
): Promise<void> {
  let toast: string = TEXT.error;
  let outcome = 'error';
  try {
    const ids = route.message?.keyboard ? idsFromKeyboard(route.message.keyboard) : [];
    const [programmes, starred] = await Promise.all([programmesByIds(db, ids), starredAmong(db, ids)]);
    const items = itemsForIds(ids, programmes);
    const firstItem = items[0];
    if (firstItem === undefined || route.message === null) {
      outcome = 'missing';
      toast = TEXT.programmeMissing;
      return;
    }
    const rebuilt = buildDayMessage(dayKeyOf(firstItem.start), items, starred, config.window, { view });
    await editMessage(api, route.message, rebuilt);
    outcome = `${view} items=${items.length}`;
    toast = view === 'full' ? TEXT.viewFull : TEXT.viewShort;
  } finally {
    console.log(`telegram: view ${outcome}`);
    await api.answerCallbackQuery(route.callbackQueryId, toast);
  }
}

/**
 * Edits a message in place: every edit of the bot goes through here. Telegram's exact "message is not modified"
 * answer (a double tap, a tap on the selected day) counts as success; every other error is thrown. `html`: the
 * schedule view; old list messages are plain.
 */
async function editMessage(
  api: TelegramClient,
  message: { chatId: number; messageId: number },
  rebuilt: { text: string; keyboard: KeyboardButton[][] },
  html = false,
): Promise<void> {
  try {
    await api.editMessageText(message.chatId, message.messageId, rebuilt.text, toInlineKeyboard(rebuilt.keyboard), html);
  } catch (err) {
    if (!(err instanceof TelegramApiError && isMessageNotModified(err.errorCode, err.description))) throw err;
    notModifiedCount++;
    console.log(`telegram: edit skipped, message not modified (${notModifiedCount} in this isolate)`);
  }
}
