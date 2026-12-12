import {
  callbackDataOf,
  croatianPlural,
  parseStarCallback,
  parseViewCallback,
  STARRED_MARKER,
  starCallbackData,
  truncate,
  UNSTARRED_MARKER,
  type KeyboardButton,
} from './messages';
import { formatDayHeader, formatTime } from './time';
import type { Programme } from './types';

/**
 * Programme cards: every programme is its own message with one button. A day is a heading message followed by its
 * cards. List messages (buildDayMessage) are no longer sent, only redrawn when an old one is tapped.
 */

/** Descriptions on cards are whole up to this many characters ("…" included). */
export const CARD_DESC_MAX_CHARS = 1500;
/** Card button of an unstarred programme. */
export const CARD_BUTTON_SAVE = `${UNSTARRED_MARKER} Spremi u favorite`;
/** Card button of a starred programme. */
export const CARD_BUTTON_REMOVE = `${STARRED_MARKER} Spremljeno · ukloni`;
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

/** "[⭐ ]19:30 · HRT 1 · Title (genres)" and the description on the next line, with exactly one button. */
export function buildCard(p: Programme, starred: boolean): OutgoingMessage {
  const genres = p.categories.length > 0 ? ` (${p.categories.join(', ')})` : '';
  const head = `${starred ? `${STARRED_MARKER} ` : ''}${formatTime(p.start)} · ${p.channel} · ${p.title}${genres}`;
  const desc = truncate(p.desc, CARD_DESC_MAX_CHARS);
  return {
    text: desc ? `${head}\n${desc}` : head,
    keyboard: [[{ text: starred ? CARD_BUTTON_REMOVE : CARD_BUTTON_SAVE, data: starCallbackData(p.id) }]],
    silent: CARD_SILENT,
  };
}

/**
 * True for a card: exactly one row with exactly one star button. Anything else (several buttons, a view toggle row)
 * is an old list message. Decided by keyboard shape and callback_data only, never by labels or text.
 */
export function isCardKeyboard(rows: ReadonlyArray<ReadonlyArray<object>>): boolean {
  const button = rows.length === 1 && rows[0]?.length === 1 ? rows[0][0] : undefined;
  if (button === undefined) return false;
  const data = callbackDataOf(button);
  return parseViewCallback(data) === null && parseStarCallback(data) !== null;
}

/** "📺 Utorak, 15. 12. · 3 dokumentarca", or "… · Nema dokumentaraca." for an empty day. */
export function dayHeading(dayKey: string, count: number): string {
  const rest =
    count === 0 ? NO_PROGRAMMES : `${count} ${croatianPlural(count, 'dokumentarac', 'dokumentarca', 'dokumentaraca')}`;
  return `📺 ${formatDayHeader(dayKey)} · ${rest}`;
}

/** The last message of a run that hit its cap. /danas only ever shows the current day, so it says so. */
export function skippedLine(count: number): string {
  const what = croatianPlural(count, 'emisija nije prikazana', 'emisije nisu prikazane', 'emisija nije prikazano');
  return `Još ${count} ${what}. Naredba /danas prikazuje dokumentarce za taj dan kad on dođe.`;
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
