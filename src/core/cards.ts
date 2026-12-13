import {
  callbackDataOf,
  croatianPlural,
  DESC_MAX_CHARS,
  programmeCallbackData,
  STARRED_MARKER,
  truncate,
  UNSTARRED_MARKER,
  type DayView,
  type KeyboardButton,
} from './messages';
import { formatDayHeader, formatTime } from './time';
import type { Programme } from './types';

/**
 * Programme cards: every programme is its own message with a star button and, when the short view cuts the description,
 * a button that opens or closes it. A day is a heading message followed by its
 * cards. List messages (buildDayMessage) are no longer sent, only redrawn when an old one is tapped.
 */

/** The open view shows descriptions whole up to this many characters ("…" included); the short view DESC_MAX_CHARS. */
export const CARD_DESC_MAX_CHARS = 1500;
/** Card button of an unstarred programme. */
export const CARD_BUTTON_SAVE = `${UNSTARRED_MARKER} Spremi`;
/** Card button of a starred programme. */
export const CARD_BUTTON_REMOVE = `${STARRED_MARKER} Ukloni`;
/** Card button that opens the whole description. */
export const CARD_BUTTON_OPEN = '📖 Cijeli opis';
/** Card button that goes back to the short description. */
export const CARD_BUTTON_CLOSE = 'Skrati opis';
/** Cards arrive without a sound (disable_notification); day headings keep it. */
export const CARD_SILENT = true;

/**
 * Most messages one run sends, headings, warning and the "skipped" line included. Workers Free allows 50 subrequests
 * per invocation and D1 queries count too: a command makes at most 3, a cron run at most 10
 * (5 of them mark days), so the worst cron run uses exactly 50. Interim values: the send queue (Phase 2) removes the cap.
 */
export const MAX_MESSAGES_COMMAND = 45;
export const MAX_MESSAGES_CRON = 40;

const NO_PROGRAMMES = 'Nema dokumentaraca.';

export interface OutgoingMessage {
  text: string;
  /** Empty: no keyboard. */
  keyboard: KeyboardButton[][];
  silent: boolean;
}

/**
 * "[⭐ ]19:30 · HRT 1 · Title (genres)" and the description on the next line. One row of buttons: the description
 * button, only when the short view cuts the description, then the star button.
 */
export function buildCard(p: Programme, starred: boolean, view: DayView = 'short'): OutgoingMessage {
  const genres = p.categories.length > 0 ? ` (${p.categories.join(', ')})` : '';
  const head = `${starred ? `${STARRED_MARKER} ` : ''}${formatTime(p.start)} · ${p.channel} · ${p.title}${genres}`;
  const full = truncate(p.desc, CARD_DESC_MAX_CHARS);
  const short = truncate(p.desc, DESC_MAX_CHARS);
  const desc = view === 'full' ? full : short;
  const starButton = starred
    ? { text: CARD_BUTTON_REMOVE, data: cardCallbackData('unset', p.id) }
    : { text: CARD_BUTTON_SAVE, data: cardCallbackData('set', p.id) };
  const descButton =
    view === 'full'
      ? { text: CARD_BUTTON_CLOSE, data: cardCallbackData('close', p.id) }
      : { text: CARD_BUTTON_OPEN, data: cardCallbackData('open', p.id) };
  return {
    text: desc ? `${head}\n${desc}` : head,
    keyboard: [full === short ? [starButton] : [descButton, starButton]],
    silent: CARD_SILENT,
  };
}

/**
 * What a card button does: set the star or remove it, open the description or close it. Explicit, so a stale card
 * never does the opposite.
 */
export type CardAction = 'set' | 'unset' | 'open' | 'close';
const ACTION_PREFIX: Readonly<Record<CardAction, string>> = { set: 's:', unset: 'u:', open: 'o:', close: 'c:' };

/** "s:", "u:", "o:" or "c:" and the programme id. */
export const cardCallbackData = (action: CardAction, programmeId: string): string =>
  programmeCallbackData(ACTION_PREFIX[action], programmeId);

/** The action and programme id of a card button; null for anything else (list buttons "t:", view toggles "x:"). */
export function parseCardCallback(data: string): { action: CardAction; id: string } | null {
  for (const action of ['set', 'unset', 'open', 'close'] as const) {
    const prefix = ACTION_PREFIX[action];
    if (data.startsWith(prefix) && data.length > prefix.length) return { action, id: data.slice(prefix.length) };
  }
  return null;
}

/**
 * The view a card is redrawn in after a tap. The description buttons name it; a star tap keeps the current one: open
 * when the message has a "close" button (read from callback_data, never from labels), short otherwise (also for cards
 * from before the description button and for messages without a keyboard).
 */
export function cardViewAfter(
  action: CardAction,
  keyboard: ReadonlyArray<ReadonlyArray<object>> | undefined,
): DayView {
  switch (action) {
    case 'open':
      return 'full';
    case 'close':
      return 'short';
    case 'set':
    case 'unset':
      return (keyboard ?? []).flat().some((b) => parseCardCallback(callbackDataOf(b))?.action === 'close')
        ? 'full'
        : 'short';
    default: {
      const unreachable: never = action;
      throw new Error(`unknown card action ${String(unreachable)}`);
    }
  }
}

/** "📺 Utorak, 15. 12. · 3 dokumentarca", or "… · Nema dokumentaraca." for an empty day. */
export function dayHeading(dayKey: string, count: number): string {
  const rest =
    count === 0 ? NO_PROGRAMMES : `${count} ${croatianPlural(count, 'dokumentarac', 'dokumentarca', 'dokumentaraca')}`;
  return `📺 ${formatDayHeader(dayKey)} · ${rest}`;
}

/** The last message of a run that hit its cap. The digest adds when /danas helps; inside /danas that says nothing. */
export function skippedLine(count: number, where: 'digest' | 'danas'): string {
  const what = croatianPlural(count, 'emisija nije prikazana', 'emisije nisu prikazane', 'emisija nije prikazano');
  const hint = where === 'digest' ? ' Naredba /danas prikazuje dokumentarce za taj dan kad on dođe.' : '';
  return `Još ${count} ${what}.${hint}`;
}

export interface CardDay {
  dayKey: string;
  items: readonly Programme[];
}

export interface PlannedCardDay extends CardDay {
  /** Programmes of the day, shown or not: the number in the heading. */
  total: number;
}

export interface CardPlan {
  /** Every requested day, with the items that fit. */
  days: PlannedCardDay[];
  /** Programmes left out because of the cap. */
  skipped: number;
}

/**
 * Fits the days into `maxMessages`. Every day keeps its heading. If not everything fits, one message is reserved for
 * the "skipped" line and the cards are cut from the end: later programmes and later days go first.
 */
export function planCards(days: readonly CardDay[], maxMessages: number): CardPlan {
  const total = days.reduce((n, d) => n + d.items.length, 0);
  const room = maxMessages - days.length;
  let left = total <= room ? total : Math.max(0, room - 1);
  const skipped = total - left;
  return {
    days: days.map(({ dayKey, items }) => {
      const shown = items.slice(0, left);
      left -= shown.length;
      return { dayKey, items: shown, total: items.length };
    }),
    skipped,
  };
}

/** The messages of one planned day: heading, then its cards in start order. */
export function cardDayMessages(day: PlannedCardDay, starred: ReadonlySet<string>): OutgoingMessage[] {
  return [
    { text: dayHeading(day.dayKey, day.total), keyboard: [], silent: false },
    ...day.items.map((p) => buildCard(p, starred.has(p.id))),
  ];
}

/** /danas: like a digest day, but an empty day is just "Nema dokumentaraca." (the day is obvious). */
export function todayMessages(plan: CardPlan, starred: ReadonlySet<string>): OutgoingMessage[] {
  return plan.days.flatMap((day) =>
    day.total === 0 ? [{ text: NO_PROGRAMMES, keyboard: [], silent: false }] : cardDayMessages(day, starred),
  );
}
