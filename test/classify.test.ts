import { describe, expect, it } from 'vitest';
import { classify, isDocumentary, type ClassifyOverrides } from '../src/core/classify';
import { prog } from './helpers';

const none: ClassifyOverrides = { alwaysDoc: [], alwaysShow: [] };
const start = '2026-12-08T19:00:00Z';

describe('isDocumentary', () => {
  it('accepts category Dokumentarni with duration >= 45 min', () => {
    expect(isDocumentary(prog({ start, minutes: 45, title: 'Kraljevstvo' }), none)).toBe(true);
  });

  it('rejects category Dokumentarni under 45 min without a title keyword', () => {
    expect(isDocumentary(prog({ start, minutes: 44, title: 'Plodovi Plodova' }), none)).toBe(false);
  });

  it('accepts short programmes whose title says "dokumentarna serija" or "dokument…"', () => {
    expect(isDocumentary(prog({ start, minutes: 25, title: 'Island, dokumentarna serija' }), none)).toBe(true);
    expect(isDocumentary(prog({ start, minutes: 20, title: 'Gloria Gaynor, glazbeno-DOKUMENTARNI film' }), none)).toBe(
      true,
    );
  });

  it('requires the category: a long programme with "dokument" in the title but no category is rejected', () => {
    expect(isDocumentary(prog({ start, minutes: 90, title: 'Dokumentarac', categories: ['Magazin'] }), none)).toBe(
      false,
    );
  });

  it('matches the category case-insensitively', () => {
    expect(isDocumentary(prog({ start, minutes: 60, categories: ['dokumentarni'] }), none)).toBe(true);
  });

  it('alwaysDoc forces a documentary regardless of category and duration', () => {
    const p = prog({ start, minutes: 10, title: 'Moj album: Karmelo Kursar', categories: [] });
    expect(isDocumentary(p, { alwaysDoc: ['moj album'], alwaysShow: [] })).toBe(true);
  });

  it('alwaysShow excludes even a clear documentary and wins over alwaysDoc', () => {
    const p = prog({ start, minutes: 60, title: 'Plodovi zemlje' });
    expect(classify(p, { alwaysDoc: [], alwaysShow: ['PLODOVI ZEMLJE'] })).toBe('show');
    expect(classify(p, { alwaysDoc: ['plodovi zemlje'], alwaysShow: ['plodovi zemlje'] })).toBe('show');
  });

  it('matches override entries against the full title or the series name before ":", not substrings', () => {
    const episode = prog({ start, minutes: 60, title: 'Skica za portret: Ivan Meštrović' });
    expect(classify(episode, { alwaysDoc: [], alwaysShow: ['skica za portret'] })).toBe('show');
    const other = prog({ start, minutes: 60, title: 'Plodovi zemlje' });
    expect(classify(other, { alwaysDoc: [], alwaysShow: ['Plodovi'] })).toBe('documentary');
  });

  it('classifies films (category Film or title ending ", film") when Dokumentarni is absent', () => {
    expect(classify(prog({ start, minutes: 100, categories: ['Film'] }), none)).toBe('film');
    expect(classify(prog({ start, minutes: 100, title: 'Bosonoga kontesa, film', categories: ['Drama'] }), none)).toBe(
      'film',
    );
  });

  it('lets the documentary win when a programme has both Film and Dokumentarni (documentary film)', () => {
    expect(classify(prog({ start, minutes: 100, categories: ['Film', 'Dokumentarni'] }), none)).toBe('documentary');
    const comizi = prog({ start, minutes: 90, title: "Comizi d'amore, film", categories: ['Dokumentarni', 'Film'] });
    expect(classify(comizi, none)).toBe('documentary');
  });

  it('keeps a programme labelled only Film a film, even if the title or description mentions a documentary', () => {
    const p = prog({ start, minutes: 90, title: 'Filmovi Jeana Eustachea: Broj nula, film', categories: ['Film'] });
    expect(classify(p, none)).toBe('film');
  });

  it('a short documentary-labelled film with ", film" in the title still needs a keyword or 45 min', () => {
    expect(classify(prog({ start, minutes: 30, title: 'Kratki, film', categories: ['Film', 'Dokumentarni'] }), none)).toBe(
      'show',
    );
  });

  it('treats everything else as a show', () => {
    expect(classify(prog({ start, minutes: 60, categories: ['Serija'] }), none)).toBe('show');
  });

  it('ignores empty override entries', () => {
    expect(isDocumentary(prog({ start, minutes: 60 }), { alwaysDoc: [], alwaysShow: ['', '  '] })).toBe(true);
  });
});
