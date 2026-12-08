/** One broadcast. Times are epoch milliseconds (absolute instants, UTC). */
export interface Programme {
  /** Stable id: `${channelId}|${startUtcIso}`. Also the dedupe key (channel, start) and the D1 primary key. */
  id: string;
  channelId: string;
  /** Display name, e.g. "HRT 1". */
  channel: string;
  title: string;
  /** Empty string when the guide has no description. */
  desc: string;
  categories: string[];
  start: number;
  stop: number;
}

/** "274913832105|2026-12-08T19:15:00.000Z" (37 bytes, fits Telegram callback_data). */
export const programmeId = (channelId: string, start: number): string =>
  `${channelId}|${new Date(start).toISOString()}`;

export const compareProgrammes = (a: Programme, b: Programme): number =>
  a.start - b.start || a.channel.localeCompare(b.channel, 'hr');
