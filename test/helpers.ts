import { STARRED_MARKER } from '../src/core/messages';
import { programmeId, type Programme } from '../src/core/types';

/**
 * Marker pairs of the numbered layouts still in the chat: 🔔 / 🔕 (fix/reminder-marker) and ✅ / ⭐ (before it).
 * Those messages have star buttons "<marker> n", five per row.
 */
export const OLD_MARKER_PAIRS = [
  { starred: '🔔', unstarred: '🔕' },
  { starred: '✅', unstarred: '⭐' },
] as const;
/** Markers no longer drawn. ⭐ is not here: it meant "unstarred" in the oldest messages and means "starred" now. */
export const RETIRED_MARKERS = ['🔔', '🔕', '✅', '★'] as const;
export type OldMarkers = (typeof OLD_MARKER_PAIRS)[number];
const OLD_BUTTONS_PER_ROW = 5;

interface TelegramButton {
  text: string;
  callback_data: string;
}

/**
 * A keyboard as an old numbered message shows it: the same callback_data in the same order, star buttons labelled
 * "<marker> n" and grouped five per row; other rows (the toggle) stay in place. Starred state comes from the new label.
 */
export function asOldNumberedKeyboard(rows: readonly (readonly TelegramButton[])[], markers: OldMarkers): TelegramButton[][] {
  const out: TelegramButton[][] = [];
  let group: TelegramButton[] | null = null;
  let n = 0;
  for (const row of rows) {
    for (const b of row) {
      if (!b.callback_data.startsWith('t:')) {
        group = null;
        out.push([b]);
        continue;
      }
      if (!group || group.length === OLD_BUTTONS_PER_ROW) {
        group = [];
        out.push(group);
      }
      n++;
      const marker = b.text.startsWith(STARRED_MARKER) ? markers.starred : markers.unstarred;
      group.push({ text: `${marker} ${n}`, callback_data: b.callback_data });
    }
  }
  return out;
}

export const MIN = 60_000;
export const at = (iso: string): number => {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) throw new Error(`bad test date ${iso}`);
  return ms;
};

/** Programme factory: start as ISO string, duration in minutes. */
export function prog(
  overrides: Partial<Omit<Programme, 'id' | 'start' | 'stop'>> & { start: string; minutes?: number } = {
    start: '2026-12-08T19:15:00Z',
  },
): Programme {
  const { start: startIso, minutes = 50, ...rest } = overrides;
  const start = at(startIso);
  const channelId = rest.channelId ?? '276770344331';
  return {
    channel: 'HRT 2',
    title: 'Nacionalni parkovi iz zraka',
    desc: 'Opis emisije.',
    categories: ['Dokumentarni'],
    ...rest,
    channelId,
    id: programmeId(channelId, start),
    start,
    stop: start + minutes * MIN,
  };
}
