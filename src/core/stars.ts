/** Outcome of a tap on a star button. */
export type StarDecision =
  | { action: 'add' }
  | { action: 'remove' }
  /** The programme is no longer stored (pruned after a time change). */
  | { action: 'missing' }
  /** Not starred and already started: starring it would be pointless. */
  | { action: 'started' };

/**
 * Toggle: a starred programme is unstarred (also after it started, so a stale star can always be removed);
 * an unstarred one is starred only if it still exists and has not started. Idempotent per state:
 * a double tap toggles twice, the last tap wins.
 */
export function toggleStar(input: { programme: { start: number } | null; isStarred: boolean; now: number }): StarDecision {
  if (input.isStarred) return { action: 'remove' };
  if (input.programme === null) return { action: 'missing' };
  if (input.programme.start <= input.now) return { action: 'started' };
  return { action: 'add' };
}
