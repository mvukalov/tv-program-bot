import type { DigestWindow } from './digest';
import { formatDayHeader, formatShortDate, formatTime } from './time';
import { compareProgrammes, type Programme } from './types';

/** Telegram text limit (UTF-16 code units, which is what String.length counts). */
export const TELEGRAM_TEXT_LIMIT = 4096;
export const DESC_MAX_CHARS = 100;
/** Telegram allows at most 100 buttons per inline keyboard; the toggle row counts too. */
export const MAX_BUTTONS = 100;
/** Titles in star button labels are cut to this many characters ("…" included). */
export const BUTTON_TITLE_MAX_CHARS = 28;
/** Marker of a starred programme (it gets reminders): line prefix and star button. */
export const STARRED_MARKER = '⭐';
/** Marker of an unstarred programme: star button only, no prefix in the text line. */
export const UNSTARRED_MARKER = '☆';
/** Persistent reply keyboard (sent with /start): a tap arrives as a text message equal to the label. */
export const QUICK_BUTTON_WEEK = '📅 Tjedan';
export const QUICK_BUTTON_TODAY = '📆 Danas';
export const QUICK_BUTTON_STARRED = `${STARRED_MARKER} Favoriti`;
/** Earlier labels of the starred quick button; a reply keyboard already in the chat sends its label until /start. */
export const LEGACY_QUICK_BUTTONS_STARRED = ['🔔 Favoriti', '★ Favoriti'] as const;
/** One row, in this order. */
export const QUICK_BUTTONS = [QUICK_BUTTON_WEEK, QUICK_BUTTON_TODAY, QUICK_BUTTON_STARRED] as const;

export interface KeyboardButton {
  text: string;
  data: string;
}

/** How a day message shows descriptions: cut to DESC_MAX_CHARS, or whole (shortened evenly only to fit Telegram). */
export type DayView = 'short' | 'full';

export interface DayMessageOptions {
  view?: DayView;
  /** The "📖 Cijeli opisi" / "📄 Kraće" row above the star buttons. The Node prototype turns it off. */
  toggle?: boolean;
  limit?: number;
}

export interface BuiltDayMessage {
  text: string;
  keyboard: KeyboardButton[][];
  /** Programme ids in the order of their lines and star buttons. */
  ids: string[];
}

/** Telegram limit for callback_data, in bytes. */
export const CALLBACK_DATA_MAX_BYTES = 64;
const STAR_PREFIX = 't:';
const VIEW_PREFIX = 'x:';
/** Below this many characters a shortened description says nothing; descriptions are dropped instead. */
const MIN_DESC_BUDGET = 20;

/** "<prefix><programme id>" (~39 bytes); throws when it would not fit Telegram's limit. */
export function programmeCallbackData(prefix: string, programmeId: string): string {
  const data = `${prefix}${programmeId}`;
  if (new TextEncoder().encode(data).length > CALLBACK_DATA_MAX_BYTES) {
    throw new Error(`callback_data too long for Telegram: ${data}`);
  }
  return data;
}

/** List button: "t:<channelId>|<startUtcIso>" toggles the star. Only old list messages use it; the schedule view see schedule.ts. */
export const starCallbackData = (programmeId: string): string => programmeCallbackData(STAR_PREFIX, programmeId);

export function parseStarCallback(data: string): string | null {
  return data.startsWith(STAR_PREFIX) && data.length > STAR_PREFIX.length ? data.slice(STAR_PREFIX.length) : null;
}

/** callback_data of the view toggle: "x:full" switches to the full view, "x:short" back. */
export function toggleCallbackData(target: DayView): string {
  return `${VIEW_PREFIX}${target}`;
}

export function parseViewCallback(data: string): DayView | null {
  switch (data) {
    case toggleCallbackData('full'):
      return 'full';
    case toggleCallbackData('short'):
      return 'short';
    default:
      return null;
  }
}

/** callback_data of an inline button as Telegram sends it back; "" when it has none. */
export const callbackDataOf = (b: object): string =>
  'callback_data' in b && typeof b.callback_data === 'string' ? b.callback_data : '';

/**
 * The view a message is in, read from its own toggle button: a button that switches back to short ("x:short")
 * means the message shows full descriptions. No toggle button (old message, prototype) means short.
 */
export function modeFromKeyboard(rows: ReadonlyArray<ReadonlyArray<object>>): DayView {
  return rows.flat().some((b) => callbackDataOf(b) === toggleCallbackData('short')) ? 'full' : 'short';
}

/**
 * Recovers the programme ids of a digest message from its own inline keyboard, in button order.
 * Keeps the order stable when the message is edited, without storing anything per message. Works for any layout
 * (old numbered buttons too): only callback_data is read, never the label.
 */
export function idsFromKeyboard(rows: ReadonlyArray<ReadonlyArray<object>>): string[] {
  return rows.flat().flatMap((b) => {
    const id = parseStarCallback(callbackDataOf(b));
    return id ? [id] : [];
  });
}

/**
 * The programmes of a message in its keyboard's order (ids from idsFromKeyboard). Ids no longer stored are dropped,
 * so a rebuilt message keeps the order of what still exists.
 */
export function itemsForIds(ids: readonly string[], programmes: readonly Programme[]): Programme[] {
  const byId = new Map(programmes.map((p) => [p.id, p]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

/** Shortens text to at most `max` characters at a word boundary, ending with "…". */
export function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(' ');
  const base = lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut;
  return `${base.replace(/[\s,.;:–-]+$/u, '')}…`;
}

/**
 * Largest per-item length B such that the descriptions, each cut to min(length, B), fit into `available` characters
 * (water filling: short descriptions stay whole and leave their unused share to the long ones).
 */
export function evenBudget(lengths: readonly number[], available: number): number {
  const sorted = [...lengths].sort((a, b) => a - b);
  let remaining = available;
  for (let i = 0; i < sorted.length; i++) {
    const share = Math.floor(remaining / (sorted.length - i));
    const len = sorted[i] ?? 0;
    if (len > share) return share;
    remaining -= len;
  }
  return Number.POSITIVE_INFINITY;
}

const DESC_SEPARATOR = ' – ';

/**
 * "19:22 · HRT 2 · Title (Dokumentarni) – description…"; starred lines get a STARRED_MARKER prefix.
 * `descMax`: maximum description length (Infinity for the whole text), or null for no description.
 */
export function programmeLine(p: Programme, starred: boolean, descMax: number | null): string {
  const genres = p.categories.length > 0 ? ` (${p.categories.join(', ')})` : '';
  const desc = descMax !== null && p.desc ? `${DESC_SEPARATOR}${truncate(p.desc, descMax)}` : '';
  return `${starred ? `${STARRED_MARKER} ` : ''}${formatTime(p.start)} · ${p.channel} · ${p.title}${genres}${desc}`;
}

/** Star button label: "☆ 19:22 Title", the title cut to BUTTON_TITLE_MAX_CHARS. */
export function starButtonLabel(p: Programme, starred: boolean): string {
  return `${starred ? STARRED_MARKER : UNSTARRED_MARKER} ${formatTime(p.start)} ${truncate(p.title, BUTTON_TITLE_MAX_CHARS)}`;
}

/** One row per programme, in message order. */
function keyboardFor(items: readonly Programme[], starred: ReadonlySet<string>): KeyboardButton[][] {
  return items.map((p) => [{ text: starButtonLabel(p, starred.has(p.id)), data: starCallbackData(p.id) }]);
}

/** The toggle row (first row of the keyboard): switches to the other view. */
function toggleRow(view: DayView): KeyboardButton[] {
  return view === 'short'
    ? [{ text: TEXT.viewFullButton, data: toggleCallbackData('full') }]
    : [{ text: TEXT.viewShortButton, data: toggleCallbackData('short') }];
}

/**
 * One list message for one day. The Worker no longer sends it (see schedule.ts) and only redraws old ones with it; the
 * Node prototype still sends it. Short view: descriptions cut to DESC_MAX_CHARS. Full view: whole descriptions; if
 * the text would exceed the limit, all descriptions are first cut evenly to one computed budget. Last resort for
 * both views: descriptions are dropped, then items are cut from the end and a footer says how many. Items beyond
 * MAX_BUTTONS (toggle row included) are cut the same way, so the keyboard never exceeds Telegram's button limit.
 */
export function buildDayMessage(
  dayKey: string,
  items: readonly Programme[],
  starred: ReadonlySet<string>,
  window: DigestWindow,
  { view = 'short', toggle = true, limit = TELEGRAM_TEXT_LIMIT }: DayMessageOptions = {},
): BuiltDayMessage {
  const range = `${window.startHour}–${window.endHour} h`;
  if (items.length === 0) {
    return { text: `📺 ${formatDayHeader(dayKey)}: nema dokumentaraca u terminu ${range}.`, keyboard: [], ids: [] };
  }

  const header = `📺 ${formatDayHeader(dayKey)} · dokumentarci ${range}`;
  const render = (count: number, descMax: number | null): string => {
    const lines = items.slice(0, count).map((p) => programmeLine(p, starred.has(p.id), descMax));
    const rest = items.length - count;
    const footer = rest > 0 ? `\n\n… i još ${rest} (poruka bi bila preduga za Telegram)` : '';
    return `${header}\n\n${lines.join('\n\n')}${footer}`;
  };

  let count = Math.min(items.length, MAX_BUTTONS - (toggle ? 1 : 0));
  let text = render(count, view === 'full' ? Number.POSITIVE_INFINITY : DESC_MAX_CHARS);
  if (text.length > limit && view === 'full') {
    const budget = fullViewBudget(items, render(count, null).length, limit);
    if (budget >= MIN_DESC_BUDGET) text = render(count, budget);
  }
  if (text.length > limit) text = render(count, null);
  while (text.length > limit && count > 1) {
    count--;
    text = render(count, null);
  }
  if (text.length > limit) text = `${text.slice(0, limit - 1)}…`;

  const shown = items.slice(0, count);
  const keyboard = keyboardFor(shown, starred);
  // Toggle on top, above the star rows. Readers go by callback_data, never by row position.
  if (toggle) keyboard.unshift(toggleRow(view));
  return { text, keyboard, ids: shown.map((p) => p.id) };
}

/** Per-item description budget for the full view, given the length of the same text without descriptions. */
function fullViewBudget(items: readonly Programme[], withoutDescLength: number, limit: number): number {
  const lengths = items.flatMap((p) => (p.desc ? [p.desc.replace(/\s+/g, ' ').trim().length] : []));
  return evenBudget(lengths, limit - withoutDescLength - lengths.length * DESC_SEPARATOR.length);
}

/** /tjedan (Worker) and /moji (prototype): starred programmes that have not ended yet, with start times. */
export function buildStarredList(programmes: readonly Programme[], now: number, limit = TELEGRAM_TEXT_LIMIT): string {
  const upcoming = programmes.filter((p) => p.stop > now).sort(compareProgrammes);
  if (upcoming.length === 0) return `Nemaš označenih emisija koje tek dolaze. Pošalji /danas ili /digest i spremi emisiju u favorite.`;

  const header = `${STARRED_MARKER} Označene emisije:`;
  const lines = upcoming.map(
    (p) =>
      `• ${formatShortDate(p.start)} ${formatTime(p.start)} · ${p.channel} · ${p.title}${p.start <= now ? ' (u tijeku)' : ''}`,
  );
  let count = lines.length;
  const render = (): string => {
    const rest = lines.length - count;
    return `${header}\n\n${lines.slice(0, count).join('\n')}${rest > 0 ? `\n… i još ${rest}` : ''}`;
  };
  let text = render();
  while (text.length > limit && count > 1) {
    count--;
    text = render();
  }
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

/** Croatian plural: 1, 21 → one; 2-4, 22-24 → few; otherwise (incl. 11-14) → many. */
export function croatianPlural(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

/** 120 → "2 sata", 60 → "1 sat", 5 → "5 minuta", 3 → "3 minute", 1 → "1 minutu". */
export function formatOffset(minutes: number): string {
  if (minutes >= 60 && minutes % 60 === 0) {
    const h = minutes / 60;
    return `${h} ${croatianPlural(h, 'sat', 'sata', 'sati')}`;
  }
  return `${minutes} ${croatianPlural(minutes, 'minutu', 'minute', 'minuta')}`;
}

/** "⏰ Za 2 sata: 20:15 · HRT 1 · Title" plus a description snippet on the next line. */
export function formatReminder(p: Programme, offsetMin: number): string {
  const head = `⏰ Za ${formatOffset(offsetMin)}: ${formatTime(p.start)} · ${p.channel} · ${p.title}`;
  return p.desc ? `${head}\n${truncate(p.desc, DESC_MAX_CHARS)}` : head;
}

/** What a reminder or change notice names: start (epoch ms), channel display name and title. */
export interface ScheduleRef {
  title: string;
  channel: string;
  start: number;
}

/** Bot texts (Croatian). */
export const TEXT = {
  /** One line: "⏰ Za 2 sata: 21:40 · HRT 3 · Title" (Zagreb time). */
  reminder: (offsetMin: number, p: ScheduleRef): string =>
    `⏰ Za ${formatOffset(offsetMin)}: ${formatTime(p.start)} · ${p.channel} · ${p.title}`,
  moved: (p: ScheduleRef, newStart: number): string =>
    `🔄 Termin pomaknut: ${p.title}, ${formatTime(p.start)} → ${formatTime(newStart)} (${p.channel}). Zvjezdica je prebačena.`,
  vanished: (p: ScheduleRef): string =>
    `⚠️ Maknuto iz rasporeda: ${p.title} (${p.channel}, ${formatTime(p.start)}). Zvjezdica je uklonjena.`,
  start:
    'Bok! Svake nedjelje u 19 h šaljem dokumentarce s HRT 1, 2 i 3 za radne dane (16–24 h). ' +
    'Tapni naslov emisije da je spremiš u favorite.\n\n' +
    '/danas – današnji dokumentarci koji tek dolaze\n' +
    '/tjedan – tvoje označene emisije koje tek dolaze\n' +
    '/digest – pregled za sljedećih 5 radnih dana, odmah\n\n' +
    'Ili koristi gumbe ispod polja za poruku.',
  unknown: 'Ne razumijem. Naredbe: /danas, /tjedan, /digest, /start.',
  weekend: 'Danas je vikend, bot prati samo radne dane.',
  /** Sent as a reply to a schedule that is already in the chat. Telegram HTML (no inserted values). */
  navigateToday: '<b>↑ ↑ ↑ Raspored je gore ↑ ↑ ↑</b>\nTapni plavi citat iznad i chat skoči na njega.',
  navigateWeek: '<b>↑ ↑ ↑ Tjedni raspored je gore ↑ ↑ ↑</b>\nTapni plavi citat iznad i chat skoči na njega.',
  staleData: 'Raspored nije svježe učitan, pa pregled može biti nepotpun. Provjeri dnevni ingest u GitHub Actions.',
  starAdded: `${STARRED_MARKER} Spremljeno u favorite`,
  starRemoved: 'Uklonjeno iz favorita',
  programmeMissing: 'Emisija više ne postoji',
  /** A tap on a message from before the schedule view (programme cards). */
  staleMessage: 'Ova poruka je zastarjela, otvori raspored ponovno',
  /** Schedule view (src/core/schedule.ts). */
  listHint: 'Tapni naslov da ga spremiš u favorite. Opis otvara cijeli opis.',
  emptyDay: 'Nema dokumentaraca.',
  listCapped: (shown: number): string => `Prikazano prvih ${shown}.`,
  detailStarred: 'Spremljeno u favorite',
  detailUnstarred: 'Nije u favoritima',
  buttonDescription: 'Opis',
  buttonSave: `${STARRED_MARKER} Spremi u favorite`,
  buttonRemove: `${UNSTARRED_MARKER} Ukloni iz favorita`,
  buttonBack: '← Natrag na popis',
  programmeStarted: 'Već je počelo',
  error: 'Nešto nije uspjelo, pokušaj ponovno.',
  viewFullButton: '📖 Cijeli opisi',
  viewShortButton: '📄 Kraće',
  viewFull: 'Cijeli opisi',
  viewShort: 'Kraće',
} as const;
