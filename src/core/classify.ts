import type { Programme } from './types';

export type Kind = 'documentary' | 'film' | 'show';

export interface ClassifyOverrides {
  /** Titles or series names always treated as documentaries. */
  alwaysDoc: readonly string[];
  /** Titles or series names always treated as ordinary shows (never documentaries). Checked first. */
  alwaysShow: readonly string[];
}

export const DOC_CATEGORY = 'dokumentarni';
export const FILM_CATEGORY = 'film';
export const DOC_TITLE_KEYWORDS = ['dokumentarna serija', 'dokument'] as const;
export const MIN_DOC_DURATION_MIN = 45;

export const normaliseTitle = (title: string): string =>
  title.normalize('NFC').toLocaleLowerCase('hr').replace(/\s+/g, ' ').trim();

/** "Nacionalni parkovi iz zraka: Island" → "nacionalni parkovi iz zraka". */
export const seriesName = (title: string): string => normaliseTitle(title.split(':')[0] ?? title);

/** A list entry matches the whole title or the series name (text before ":"), case-insensitively. */
export function titleInList(title: string, list: readonly string[]): boolean {
  const full = normaliseTitle(title);
  const series = seriesName(title);
  return list.some((entry) => {
    const e = normaliseTitle(entry);
    return e !== '' && (e === full || e === series);
  });
}

const hasCategory = (p: Programme, name: string): boolean =>
  p.categories.some((c) => normaliseTitle(c) === name);

/**
 * Classification order (spec): ALWAYS_SHOW → show; ALWAYS_DOC → documentary;
 * category Film or title ending ", film", without category Dokumentarni → film
 * (both labels = documentary film, which counts as documentary); category Dokumentarni AND
 * (title mentions "dokumentarna serija"/"dokument" OR duration >= 45 min) → documentary; else show.
 * Channel and time-window filtering (rule 1) happen before this, see isInWindow.
 */
export function classify(p: Programme, overrides: ClassifyOverrides): Kind {
  if (titleInList(p.title, overrides.alwaysShow)) return 'show';
  if (titleInList(p.title, overrides.alwaysDoc)) return 'documentary';

  const title = normaliseTitle(p.title);
  const isDocCategory = hasCategory(p, DOC_CATEGORY);
  if (!isDocCategory && (hasCategory(p, FILM_CATEGORY) || title.endsWith(', film'))) return 'film';

  if (isDocCategory) {
    if (DOC_TITLE_KEYWORDS.some((k) => title.includes(k))) return 'documentary';
    if (p.stop - p.start >= MIN_DOC_DURATION_MIN * 60_000) return 'documentary';
  }
  return 'show';
}

export const isDocumentary = (p: Programme, overrides: ClassifyOverrides): boolean =>
  classify(p, overrides) === 'documentary';
