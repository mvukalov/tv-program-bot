/** What a schedule star button says: set the star ("s:") or remove it ("u:"). */
export type StarAction = 'set' | 'unset';

/** Outcome of a tap on a list button. */
export type StarDecision =
  | { action: 'add' }
  | { action: 'remove' }
  /** The programme is no longer stored (pruned after a time change). */
  | { action: 'missing' }
  /** Not starred and already started: starring it would be pointless. */
  | { action: 'started' };

/**
 * Toggle (old list messages): a starred programme is unstarred (also after it started, so a stale star can always be removed);
 * an unstarred one is starred only if it still exists and has not started. Idempotent per state:
 * a double tap toggles twice, the last tap wins.
 */
export function toggleStar(input: { programme: { start: number } | null; isStarred: boolean; now: number }): StarDecision {
  if (input.isStarred) return { action: 'remove' };
  if (input.programme === null) return { action: 'missing' };
  if (input.programme.start <= input.now) return { action: 'started' };
  return { action: 'add' };
}

/** Outcome of a tap on a schedule star button. `write`: false when D1 already is in the requested state. */
export type CardDecision =
  | { action: 'set'; write: boolean }
  | { action: 'unset'; write: boolean }
  | { action: 'missing' }
  | { action: 'started' };

/**
 * Star tap in the schedule view: does what the button says, whatever the message looked like. Idempotent: an
 * existing star is not written again (its reminder state stays). Removing is always allowed, also after the start or
 * when the programme is gone.
 */
export function decideCardTap(input: {
  action: StarAction;
  programme: { start: number } | null;
  isStarred: boolean;
  now: number;
}): CardDecision {
  const { action, programme, isStarred, now } = input;
  if (action === 'unset' && isStarred) return { action: 'unset', write: true };
  if (programme === null) return { action: 'missing' };
  if (action === 'unset') return { action: 'unset', write: false };
  if (isStarred) return { action: 'set', write: false };
  return programme.start <= now ? { action: 'started' } : { action: 'set', write: true };
}
