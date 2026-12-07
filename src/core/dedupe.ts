import { compareProgrammes, type Programme } from './types';

/**
 * The MaxTV API returns a programme once per 3-hour block it touches, so the same
 * broadcast can appear 2-3 times. Duplicates share (channel, start) = Programme.id.
 * The longer entry wins; a missing description or category is filled from the other copy.
 */
export function mergeDuplicates(a: Programme, b: Programme): Programme {
  const [base, other] = b.stop > a.stop ? [b, a] : [a, b];
  return {
    ...base,
    desc: base.desc || other.desc,
    categories: [...new Set([...base.categories, ...other.categories])],
  };
}

/** Removes duplicates by (channel, start) and sorts by start time, then channel. */
export function dedupe(programmes: readonly Programme[]): Programme[] {
  const byId = new Map<string, Programme>();
  for (const p of programmes) {
    const prev = byId.get(p.id);
    byId.set(p.id, prev ? mergeDuplicates(prev, p) : p);
  }
  return [...byId.values()].sort(compareProgrammes);
}
