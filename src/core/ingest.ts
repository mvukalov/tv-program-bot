import * as z from 'zod/mini';
import { classify, type ClassifyOverrides, type Kind } from './classify';
import { KIND_VALUES } from './config';
import { dedupe } from './dedupe';
import { isInWindow, windowFilter, type DigestWindow } from './digest';
import { dayKeyOf, MINUTE_MS } from './time';
import { compareProgrammes, programmeId, type Programme } from './types';

/** Upper bounds that keep a bad or hostile payload small (a real 7-day run for 3 channels is ~1,000 entries). */
export const MAX_INGEST_PROGRAMMES = 3000;
const MAX_TITLE_CHARS = 500;
const MAX_DESC_CHARS = 5000;

/** One programme in the POST /ingest body. Times are UTC ISO strings ("2026-12-08T19:15:00.000Z"). zod/mini: Worker path. */
export const IngestProgrammeSchema = z
  .object({
    channelId: z.string().check(z.minLength(1), z.maxLength(32)),
    channel: z.string().check(z.minLength(1), z.maxLength(64)),
    title: z.string().check(z.maxLength(MAX_TITLE_CHARS)),
    desc: z.string().check(z.maxLength(MAX_DESC_CHARS)),
    categories: z.array(z.string().check(z.maxLength(64))).check(z.maxLength(20)),
    start: z.iso.datetime(),
    stop: z.iso.datetime(),
  })
  .check(z.refine((p) => Date.parse(p.stop) >= Date.parse(p.start), 'stop must not be before start'));

export const IngestPayloadSchema = z.object({
  programmes: z.array(IngestProgrammeSchema).check(z.maxLength(MAX_INGEST_PROGRAMMES)),
});

export type IngestProgramme = z.infer<typeof IngestProgrammeSchema>;
export type IngestPayload = z.infer<typeof IngestPayloadSchema>;

export function toIngestProgramme(p: Programme): IngestProgramme {
  return {
    channelId: p.channelId,
    channel: p.channel,
    title: p.title,
    desc: p.desc,
    categories: p.categories,
    start: new Date(p.start).toISOString(),
    stop: new Date(p.stop).toISOString(),
  };
}

export function fromIngestProgramme(item: IngestProgramme): Programme {
  const start = Date.parse(item.start);
  return {
    id: programmeId(item.channelId, start),
    channelId: item.channelId,
    channel: item.channel,
    title: item.title,
    desc: item.desc,
    categories: item.categories,
    start,
    stop: Date.parse(item.stop),
  };
}

export interface IngestRules {
  /** Channel display names, e.g. ["HRT 1", "HRT 2", "HRT 3"]. */
  channels: readonly string[];
  /** ISO weekdays, 1 = Monday ... 7 = Sunday. */
  weekdays: readonly number[];
  window: DigestWindow;
  overrides: ClassifyOverrides;
}

export interface ClassifiedProgramme {
  programme: Programme;
  kind: Kind;
}

/** Rule 1 in full: a configured channel and a start inside the weekday window. */
export const passesRule1 = (p: Programme, rules: IngestRules): boolean =>
  rules.channels.includes(p.channel) && isInWindow(p.start, rules.weekdays, rules.window);

/** Dedupe, drop everything that fails rule 1, classify the rest (rules 2-6). All kinds are kept. */
export function selectForIngest(programmes: readonly Programme[], rules: IngestRules): ClassifiedProgramme[] {
  // Same as passesRule1, with one Intl call per UTC hour instead of per programme (Worker cold-start CPU).
  const inWindow = windowFilter(rules.weekdays, rules.window);
  return dedupe(programmes)
    .filter((p) => rules.channels.includes(p.channel) && inWindow(p.start))
    .map((programme) => ({ programme, kind: classify(programme, rules.overrides) }));
}

export interface IngestDay {
  /** Europe/Zagreb calendar day, "YYYY-MM-DD". */
  dayKey: string;
  /** Programmes starting on that local day, in start order. */
  items: ClassifiedProgramme[];
}

/**
 * Groups programmes by the Europe/Zagreb day they start on, days ascending, programmes in start order.
 * Days without programmes are absent. The ingest script sends one POST per day to stay under the Worker CPU limit.
 */
export function groupByLocalDay(selected: readonly ClassifiedProgramme[]): IngestDay[] {
  const byDay = new Map<string, ClassifiedProgramme[]>();
  for (const s of selected) {
    const key = dayKeyOf(s.programme.start);
    const items = byDay.get(key);
    if (items) items.push(s);
    else byDay.set(key, [s]);
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([dayKey, items]) => ({ dayKey, items: items.sort((a, b) => compareProgrammes(a.programme, b.programme)) }));
}

export interface IngestBatch {
  /** Europe/Zagreb calendar day, "YYYY-MM-DD". */
  dayKey: string;
  /** Channel display name, e.g. "HRT 1". */
  channel: string;
  /** Programmes of that channel starting on that local day, in start order. */
  items: ClassifiedProgramme[];
}

/**
 * One batch per (channel, Zagreb day), ordered by day, then channel. The ingest script sends one POST per batch:
 * a third of a day per request keeps the Worker's cold start under the 10 ms CPU limit. The Worker prunes by the
 * same (channel, day) pairs, so a batch never touches another channel's rows.
 */
export function groupByChannelDay(selected: readonly ClassifiedProgramme[]): IngestBatch[] {
  return groupByLocalDay(selected).flatMap(({ dayKey, items }) => {
    const byChannel = new Map<string, ClassifiedProgramme[]>();
    for (const s of items) {
      const list = byChannel.get(s.programme.channel);
      if (list) list.push(s);
      else byChannel.set(s.programme.channel, [s]);
    }
    return [...byChannel.entries()]
      .sort(([a], [b]) => a.localeCompare(b, 'hr'))
      .map(([channel, list]) => ({ dayKey, channel, items: list }));
  });
}

/** A row of the D1 `programmes` table, validated when read back (zod/mini: Worker path). */
export const ProgrammeRowSchema = z.object({
  id: z.string(),
  channel: z.string(),
  start_utc: z.string(),
  end_utc: z.string(),
  title: z.string(),
  description: z.string(),
  /** JSON array of category names. */
  genres: z.string(),
  duration_min: z.number(),
  kind: z.enum(KIND_VALUES),
  updated_at: z.string(),
});

export type ProgrammeRow = z.infer<typeof ProgrammeRowSchema>;

const GenresSchema = z.array(z.string());

/** D1 row back to the domain type. channelId is the id's prefix ("<channelId>|<startUtc>"); bad genres JSON gives []. */
export function rowToProgramme(row: ProgrammeRow): Programme {
  let genres: unknown = [];
  try {
    genres = JSON.parse(row.genres);
  } catch {
    // Written by toProgrammeRow, so this should not happen; an empty category list only drops the "(Dokumentarni)" label.
    genres = [];
  }
  const categories = GenresSchema.safeParse(genres);
  return {
    id: row.id,
    channelId: row.id.slice(0, Math.max(0, row.id.indexOf('|'))),
    channel: row.channel,
    title: row.title,
    desc: row.description,
    categories: categories.success ? categories.data : [],
    start: Date.parse(row.start_utc),
    stop: Date.parse(row.end_utc),
  };
}

export function toProgrammeRow({ programme: p, kind }: ClassifiedProgramme, now: number): ProgrammeRow {
  return {
    id: p.id,
    channel: p.channel,
    start_utc: new Date(p.start).toISOString(),
    end_utc: new Date(p.stop).toISOString(),
    title: p.title,
    description: p.desc,
    genres: JSON.stringify(p.categories),
    duration_min: Math.round((p.stop - p.start) / MINUTE_MS),
    kind,
    updated_at: new Date(now).toISOString(),
  };
}

export interface DescriptionShare {
  channel: string;
  total: number;
  withDesc: number;
  /** withDesc / total, 0 when total is 0. */
  share: number;
}

/** Per channel: how many deduplicated programmes carry a description. Numbers only, no EPG content. */
export function descriptionShares(programmes: readonly Programme[]): DescriptionShare[] {
  const counts = new Map<string, { total: number; withDesc: number }>();
  for (const p of dedupe(programmes)) {
    const c = counts.get(p.channel) ?? { total: 0, withDesc: 0 };
    c.total++;
    if (p.desc.trim() !== '') c.withDesc++;
    counts.set(p.channel, c);
  }
  return [...counts.entries()]
    .map(([channel, c]) => ({ channel, ...c, share: c.total === 0 ? 0 : c.withDesc / c.total }))
    .sort((a, b) => a.channel.localeCompare(b.channel, 'hr'));
}
