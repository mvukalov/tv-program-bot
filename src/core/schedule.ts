import type { DigestWindow } from './digest';
import {
  callbackDataOf,
  croatianPlural,
  programmeCallbackData,
  STARRED_MARKER,
  TEXT,
  truncate,
  UNSTARRED_MARKER,
  type KeyboardButton,
} from './messages';
import { formatDayHeader, formatTime, isoWeekday } from './time';
import type { Programme } from './types';

/**
 * The schedule view: one message per request, edited in place. The list view shows one day (a star button and a
 * description button per programme) with day tabs in the last row; the detail view shows one programme with its
 * description. The view of a message is read from its own keyboard (callback_data only), nothing is stored.
 */

/** The detail view shows the description whole up to this many characters ("…" included). */
export const CARD_DESC_MAX_CHARS = 1500;
/** Programmes per day in the list; 40 rows of 2 buttons plus at most 7 tabs stay under Telegram's 100 buttons. */
export const LIST_MAX_PROGRAMMES = 40;
/** Titles in list star buttons are cut to this many characters ("…" included). */
export const LIST_TITLE_MAX_CHARS = 32;
/** Day tab labels by ISO weekday (1 = Monday). */
const TAB_LABELS = ['Pon', 'Uto', 'Sri', 'Čet', 'Pet', 'Sub', 'Ned'];
/** Prefix of the selected day tab. */
const SELECTED_TAB = '• ';

/** A message of the schedule view: Telegram HTML (parse_mode), every inserted value escaped. */
export interface ViewMessage {
  text: string;
  keyboard: KeyboardButton[][];
}

/** One day of the schedule: its programmes to show, in start order. */
export interface ScheduleDay {
  dayKey: string;
  items: readonly Programme[];
}

/** Escapes text for Telegram's HTML parse mode (text between tags, not attribute values). */
export const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * What a schedule button does. "s:" / "u:" set or remove the star (also on cards from before this view), "v:" opens
 * the detail view, "b:" goes back to a day's list, "d:" switches the day.
 */
export type ScheduleCallback =
  | { action: 'set'; id: string }
  | { action: 'unset'; id: string }
  | { action: 'view'; id: string }
  | { action: 'back'; dayKey: string }
  | { action: 'day'; dayKey: string };

const PROGRAMME_PREFIXES = { set: 's:', unset: 'u:', view: 'v:' } as const;
const DAY_PREFIXES = { back: 'b:', day: 'd:' } as const;
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

/** "s:", "u:" or "v:" and the programme id; throws when it would not fit Telegram's 64 bytes. */
export const programmeButtonData = (action: keyof typeof PROGRAMME_PREFIXES, programmeId: string): string =>
  programmeCallbackData(PROGRAMME_PREFIXES[action], programmeId);

/** "b:" or "d:" and the Zagreb day key ("2026-12-17"). */
export const dayButtonData = (action: keyof typeof DAY_PREFIXES, dayKey: string): string =>
  programmeCallbackData(DAY_PREFIXES[action], dayKey);

/** The one parser for schedule buttons; null for anything else (old "t:" / "x:" lists, old "o:" / "c:" cards). */
export function parseScheduleCallback(data: string): ScheduleCallback | null {
  for (const action of ['set', 'unset', 'view'] as const) {
    const prefix = PROGRAMME_PREFIXES[action];
    if (data.startsWith(prefix) && data.length > prefix.length) return { action, id: data.slice(prefix.length) };
  }
  for (const action of ['back', 'day'] as const) {
    const rest = data.slice(DAY_PREFIXES[action].length);
    if (data.startsWith(DAY_PREFIXES[action]) && DAY_KEY.test(rest)) return { action, dayKey: rest };
  }
  return null;
}

/**
 * Which view a message is in, from its buttons' callback_data: a "b:" button means the detail view, a "d:" tab the
 * list view. Neither (a programme card from before, or no keyboard): legacy, which is not edited.
 */
export function keyboardView(keyboard: ReadonlyArray<ReadonlyArray<object>> | undefined): 'list' | 'detail' | 'legacy' {
  const actions = (keyboard ?? []).flat().map((b) => parseScheduleCallback(callbackDataOf(b))?.action);
  if (actions.includes('back')) return 'detail';
  if (actions.includes('day')) return 'list';
  return 'legacy';
}

/** The day shown when none is asked for: today when it has programmes, else the first day that has, else the first. */
export function defaultDay(days: readonly ScheduleDay[], today: string): string | null {
  const withData = days.filter((d) => d.items.length > 0);
  if (withData.some((d) => d.dayKey === today)) return today;
  return withData[0]?.dayKey ?? days[0]?.dayKey ?? null;
}

/** The requested day when it is in the range, otherwise (a past day from an old message) defaultDay. */
export function pickDay(days: readonly ScheduleDay[], requested: string, today: string): string | null {
  return days.some((d) => d.dayKey === requested) ? requested : defaultDay(days, today);
}

/** "⭐ 19:30 Title" or "☆ 19:30 Title", the title cut to LIST_TITLE_MAX_CHARS. */
export function listButtonLabel(p: Programme, starred: boolean): string {
  return `${starred ? STARRED_MARKER : UNSTARRED_MARKER} ${formatTime(p.start)} ${truncate(p.title, LIST_TITLE_MAX_CHARS)}`;
}

/** Day tabs in date order: the days with programmes and the selected day; the selected one is marked. */
function dayTabs(days: readonly ScheduleDay[], selected: string): KeyboardButton[] {
  const keys = new Set(days.filter((d) => d.items.length > 0).map((d) => d.dayKey));
  keys.add(selected);
  return [...keys].sort().map((key) => {
    const label = TAB_LABELS[isoWeekday(key) - 1] ?? key;
    return { text: key === selected ? `${SELECTED_TAB}${label}` : label, data: dayButtonData('day', key) };
  });
}

/**
 * The list view of the selected day: bold heading, the count with the window hours and the hint, then one row per
 * programme (star button, description button) and the day tabs as the last row. An empty day keeps the heading. The
 * tab row is always there (at least the selected day): it is how a tap recognises the list view.
 */
export function buildListView(
  days: readonly ScheduleDay[],
  selected: string,
  starred: ReadonlySet<string>,
  window: DigestWindow,
): ViewMessage {
  const items = days.find((d) => d.dayKey === selected)?.items ?? [];
  const heading = `<b>${escapeHtml(formatDayHeader(selected).toUpperCase())}</b>`;
  const shown = items.slice(0, LIST_MAX_PROGRAMMES);
  let text: string;
  if (items.length === 0) {
    text = `${heading}\n${escapeHtml(TEXT.emptyDay)}`;
  } else {
    const count = `${items.length} ${croatianPlural(items.length, 'dokumentarac', 'dokumentarca', 'dokumentaraca')}`;
    text = `${heading}\n${escapeHtml(`${count} · ${window.startHour}–${window.endHour} h`)}\n<i>${escapeHtml(TEXT.listHint)}</i>`;
    if (items.length > shown.length) text += `\n${escapeHtml(TEXT.listCapped(shown.length))}`;
  }
  const rows = shown.map((p) => {
    const isStarred = starred.has(p.id);
    return [
      { text: listButtonLabel(p, isStarred), data: programmeButtonData(isStarred ? 'unset' : 'set', p.id) },
      { text: TEXT.buttonDescription, data: programmeButtonData('view', p.id) },
    ];
  });
  return { text, keyboard: [...rows, dayTabs(days, selected)] };
}

/**
 * The detail view of one programme: "<b>17:05 · HRT 1 · Title</b>", the star status, then the description (cut to
 * CARD_DESC_MAX_CHARS, left out when empty). Buttons: the star action, then back to the programme's day.
 */
export function buildDetailView(p: Programme, starred: boolean, dayKey: string): ViewMessage {
  const head = `<b>${escapeHtml(`${formatTime(p.start)} · ${p.channel} · ${p.title}`)}</b>`;
  const status = escapeHtml(starred ? TEXT.detailStarred : TEXT.detailUnstarred);
  const desc = truncate(p.desc, CARD_DESC_MAX_CHARS);
  const star = starred
    ? { text: TEXT.buttonRemove, data: programmeButtonData('unset', p.id) }
    : { text: TEXT.buttonSave, data: programmeButtonData('set', p.id) };
  return {
    text: desc ? `${head}\n${status}\n\n${escapeHtml(desc)}` : `${head}\n${status}`,
    keyboard: [[star], [{ text: TEXT.buttonBack, data: dayButtonData('back', dayKey) }]],
  };
}
