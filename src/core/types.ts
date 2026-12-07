/** One broadcast. Times are epoch milliseconds (absolute instants, UTC). */
export interface Programme {
  /** Stable id: `${channelId}@${start}`. Also the dedupe key (channel, start). */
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

export const programmeId = (channelId: string, start: number): string => `${channelId}@${start}`;

export const compareProgrammes = (a: Programme, b: Programme): number =>
  a.start - b.start || a.channel.localeCompare(b.channel, 'hr');
