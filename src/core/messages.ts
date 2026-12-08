import type { DigestWindow } from './digest';
import { formatDayHeader, formatShortDate, formatTime } from './time';
import { compareProgrammes, type Programme } from './types';

/** Telegram text limit (UTF-16 code units, which is what String.length counts). */
export const TELEGRAM_TEXT_LIMIT = 4096;
export const DESC_MAX_CHARS = 100;
export const BUTTONS_PER_ROW = 5;

export interface KeyboardButton {
  text: string;
  data: string;
}

export interface BuiltDayMessage {
  text: string;
  keyboard: KeyboardButton[][];
  /** Programme ids in the order of their numbers (number n = ids[n - 1]). */
  ids: string[];
}

/** Telegram limit for callback_data, in bytes. */
export const CALLBACK_DATA_MAX_BYTES = 64;
const STAR_PREFIX = 't:';

/** callback_data carries only the programme id: "t:<channelId>|<startUtcIso>" (~39 bytes). */
export function starCallbackData(programmeId: string): string {
  const data = `${STAR_PREFIX}${programmeId}`;
  if (new TextEncoder().encode(data).length > CALLBACK_DATA_MAX_BYTES) {
    throw new Error(`callback_data too long for Telegram: ${data}`);
  }
  return data;
}

export function parseStarCallback(data: string): string | null {
  return data.startsWith(STAR_PREFIX) && data.length > STAR_PREFIX.length ? data.slice(STAR_PREFIX.length) : null;
}

/**
 * Recovers the programme ids of a digest message from its own inline keyboard, in number order.
 * Keeps numbering stable when the message is edited, without storing anything per message.
 */
export function idsFromKeyboard(rows: ReadonlyArray<ReadonlyArray<object>>): string[] {
  return rows.flat().flatMap((b) => {
    const data = 'callback_data' in b && typeof b.callback_data === 'string' ? b.callback_data : '';
    const id = parseStarCallback(data);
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

/** "1. 19:22 · HRT 2 · Title (Dokumentarni) – description…"; starred lines get a ✅ prefix. */
export function programmeLine(n: number, p: Programme, starred: boolean, withDesc: boolean): string {
  const genres = p.categories.length > 0 ? ` (${p.categories.join(', ')})` : '';
  const desc = withDesc && p.desc ? ` – ${truncate(p.desc, DESC_MAX_CHARS)}` : '';
  return `${starred ? '✅ ' : ''}${n}. ${formatTime(p.start)} · ${p.channel} · ${p.title}${genres}${desc}`;
}

function keyboardFor(items: readonly Programme[], starred: ReadonlySet<string>): KeyboardButton[][] {
  const rows: KeyboardButton[][] = [];
  items.forEach((p, i) => {
    if (i % BUTTONS_PER_ROW === 0) rows.push([]);
    const n = i + 1;
    rows[rows.length - 1]?.push({ text: `${starred.has(p.id) ? '✅' : '⭐'} ${n}`, data: starCallbackData(p.id) });
  });
  return rows;
}

/**
 * One digest message for one day. If the text would exceed the limit, descriptions are
 * dropped first; if still too long, items are cut from the end and a footer says how many.
 */
export function buildDayMessage(
  dayKey: string,
  items: readonly Programme[],
  starred: ReadonlySet<string>,
  window: DigestWindow,
  limit = TELEGRAM_TEXT_LIMIT,
): BuiltDayMessage {
  const range = `${window.startHour}–${window.endHour} h`;
  if (items.length === 0) {
    return { text: `📺 ${formatDayHeader(dayKey)}: nema dokumentaraca u terminu ${range}.`, keyboard: [], ids: [] };
  }

  const header = `📺 ${formatDayHeader(dayKey)} · dokumentarci ${range}`;
  const render = (count: number, withDesc: boolean): string => {
    const lines = items.slice(0, count).map((p, i) => programmeLine(i + 1, p, starred.has(p.id), withDesc));
    const rest = items.length - count;
    const footer = rest > 0 ? `\n\n… i još ${rest} (poruka bi bila preduga za Telegram)` : '';
    return `${header}\n\n${lines.join('\n\n')}${footer}`;
  };

  let count = items.length;
  let text = render(count, true);
  if (text.length > limit) text = render(count, false);
  while (text.length > limit && count > 1) {
    count--;
    text = render(count, false);
  }
  if (text.length > limit) text = `${text.slice(0, limit - 1)}…`;

  const shown = items.slice(0, count);
  return { text, keyboard: keyboardFor(shown, starred), ids: shown.map((p) => p.id) };
}

/** /tjedan (Worker) and /moji (prototype): starred programmes that have not ended yet, with start times. */
export function buildStarredList(programmes: readonly Programme[], now: number, limit = TELEGRAM_TEXT_LIMIT): string {
  const upcoming = programmes.filter((p) => p.stop > now).sort(compareProgrammes);
  if (upcoming.length === 0) return 'Nemaš označenih emisija koje tek dolaze. Pošalji /danas ili /digest i označi ⭐.';

  const header = '⭐ Označene emisije:';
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

/** Bot texts (Croatian). */
export const TEXT = {
  start:
    'Bok! Svake nedjelje u 19 h šaljem dokumentarce s HRT 1, 2 i 3 za radne dane (16–24 h). ' +
    'Označi ⭐ one koje želiš gledati.\n\n' +
    '/danas – današnji dokumentarci koji tek dolaze\n' +
    '/tjedan – tvoje označene emisije koje tek dolaze\n' +
    '/digest – pregled za sljedećih 5 radnih dana, odmah',
  unknown: 'Ne razumijem. Naredbe: /danas, /tjedan, /digest, /start.',
  weekend: 'Danas je vikend, bot prati samo radne dane.',
  staleData: 'Raspored nije svježe učitan, pa pregled može biti nepotpun. Provjeri dnevni ingest u GitHub Actions.',
  starAdded: '⭐ Označeno',
  starRemoved: 'Uklonjeno',
  programmeMissing: 'Taj termin više ne postoji',
  programmeStarted: 'Već je počelo',
  error: 'Nešto nije uspjelo, pokušaj ponovno.',
} as const;
