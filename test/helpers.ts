import { programmeId, type Programme } from '../src/core/types';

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
