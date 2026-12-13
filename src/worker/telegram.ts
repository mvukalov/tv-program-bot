import {
  buildCard,
  cardViewAfter,
  MAX_MESSAGES_COMMAND,
  parseCardCallback,
  planCards,
  skippedLine,
  todayMessages,
  type CardAction,
} from '../core/cards';
import { nextDigestDays, selectForDay } from '../core/digest';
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
import { runDigest, sendMessages } from './digest';
import type { DigestConfig, TelegramEnv } from './env';
import { addStar, programmesByIds, programmesInRange, removeStar, starredAmong, starredNotEnded } from './store';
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
      console.log('telegram: unknown message');
      await deps.api.sendMessage(route.chatId, TEXT.unknown);
      return;
    case 'command':
      await handleCommand(route.command, route.chatId, deps);
      return;
    case 'star': {
      const card = parseCardCallback(route.data);
      if (card !== null) {
        await onCardTap(route, card, deps);
        return;
      }
      const view = parseViewCallback(route.data);
      await (view === null ? onStarTap(route, deps) : onViewTap(route, view, deps));
      return;
    }
    default: {
      const unreachable: never = route;
      throw new Error(`unknown route ${JSON.stringify(unreachable)}`);
    }
  }
}

async function handleCommand(command: Command, chatId: number, { db, config, api }: TelegramDeps): Promise<void> {
  const now = Date.now();
  switch (command) {
    case 'start':
      console.log('telegram: /start');
      await api.sendMessage(chatId, TEXT.start, quickReplyKeyboard());
      return;
    case 'danas': {
      if (!config.weekdays.includes(isoWeekday(dayKeyOf(now)))) {
        console.log('telegram: /danas weekend');
        await api.sendMessage(chatId, TEXT.weekend);
        return;
      }
      const [today] = nextDigestDays(now, 1, config);
      if (today === undefined) return;
      const items = selectForDay(await programmesInRange(db, today.from, today.to, config.kinds), today, now, config);
      const plan = planCards([{ dayKey: today.dayKey, items }], MAX_MESSAGES_COMMAND);
      const starred = await starredAmong(
        db,
        plan.days.flatMap((d) => d.items.map((p) => p.id)),
      );
      console.log(`telegram: /danas items=${items.length} skipped=${plan.skipped}`);
      await sendMessages(api, chatId, todayMessages(plan, starred, config.window));
      if (plan.skipped > 0) await api.sendMessage(chatId, skippedLine(plan.skipped, 'danas'));
      return;
    }
    case 'tjedan': {
      const starred = await starredNotEnded(db, now);
      console.log(`telegram: /tjedan items=${starred.length}`);
      await api.sendMessage(chatId, buildStarredList(starred, now));
      return;
    }
    case 'digest': {
      const run = await runDigest(api, db, config, chatId, now, 'force');
      console.log(`telegram: /digest sent=${run.sent} cards=${run.cards} skipped=${run.skipped} heldBack=${run.heldBack} warned=${run.warned}`);
      return;
    }
    default: {
      const unreachable: never = command;
      throw new Error(`unknown command ${String(unreachable)}`);
    }
  }
}

/**
 * Card button: sets or removes the star ("s:" / "u:") or opens or closes the description ("o:" / "c:") as the button
 * says, then redraws the card to the star state in D1, so a stale card corrects itself (also when saving is refused
 * because the programme started). The callback query is always answered, even on errors; "o:" / "c:" without a toast.
 */
async function onCardTap(
  route: Extract<Route, { kind: 'star' }>,
  { action, id }: { action: CardAction; id: string },
  { db, api }: TelegramDeps,
): Promise<void> {
  let toast: string | undefined = TEXT.error;
  let outcome = 'error';
  try {
    const now = Date.now();
    const [programmes, starred] = await Promise.all([programmesByIds(db, [id]), starredAmong(db, [id])]);
    const programme = programmes[0] ?? null;
    let isStarred = starred.has(id);
    const decision = decideCardTap({ action, programme, isStarred, now });
    switch (decision.action) {
      case 'missing':
        outcome = 'missing';
        toast = TEXT.programmeMissing;
        return;
      case 'started':
        toast = TEXT.programmeStarted;
        break;
      case 'set':
        if (decision.write) await addStar(db, id, now);
        isStarred = true;
        toast = TEXT.starAdded;
        break;
      case 'unset':
        if (decision.write) await removeStar(db, id);
        isStarred = false;
        toast = TEXT.starRemoved;
        break;
      case 'open':
      case 'close':
        // The redraw below is the whole effect: the error toast stays until it succeeds.
        break;
      default: {
        const unreachable: never = decision;
        throw new Error(`unknown card decision ${JSON.stringify(unreachable)}`);
      }
    }
    outcome = `${decision.action}${'write' in decision && !decision.write ? ' (no change)' : ''}`;
    if (programme !== null && route.message !== null) {
      await editMessage(api, route.message, buildCard(programme, isStarred, cardViewAfter(action, route.message.keyboard)));
    }
    if (decision.action === 'open' || decision.action === 'close') toast = undefined;
  } finally {
    console.log(`telegram: card ${outcome}`);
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

/** Edits a card or a list message in place. Only Telegram's exact "message is not modified" answer (double tap) is swallowed. */
async function editMessage(
  api: TelegramClient,
  message: { chatId: number; messageId: number },
  rebuilt: { text: string; keyboard: KeyboardButton[][] },
): Promise<void> {
  try {
    await api.editMessageText(message.chatId, message.messageId, rebuilt.text, toInlineKeyboard(rebuilt.keyboard));
  } catch (err) {
    if (!(err instanceof TelegramApiError && isMessageNotModified(err.errorCode, err.description))) throw err;
    notModifiedCount++;
    console.log(`telegram: edit skipped, message not modified (${notModifiedCount} in this isolate)`);
  }
}

/** Logs an error as name and message only, never the object (request details could carry the token). */
export function logError(where: string, err: unknown): void {
  if (err instanceof Error) console.error(`${where}: ${err.name}: ${err.message}`);
  else console.error(`${where}: non-Error thrown (${typeof err})`);
}
