import * as z from 'zod/mini';

/** Every kind the classifier can return. */
export const KIND_VALUES = ['documentary', 'film', 'show'] as const;

/** ISO weekday: 1 = Monday ... 7 = Sunday. */
const Weekday = z.int().check(z.gte(1), z.lte(7));

/**
 * Shape of bot.config.json, shared by the Node prototype, the Worker and the ingest script.
 * zod/mini (not zod) keeps the Worker bundle and its cold start small; see src/worker.
 */
export const BotConfigSchema = z
  .object({
    daysAhead: z._default(z.int().check(z.gte(1), z.lte(14)), 5),
    windowStartHour: z._default(z.int().check(z.gte(0), z.lte(23)), 16),
    windowEndHour: z._default(z.int().check(z.gte(1), z.lte(24)), 24),
    weekdays: z._default(z.array(Weekday), [1, 2, 3, 4, 5, 6, 7]),
    /** Channel display names as they appear in the guide. */
    channels: z._default(z.array(z.string().check(z.minLength(1))).check(z.minLength(1)), ['HRT 1', 'HRT 2', 'HRT 3']),
    /** Kinds shown to the user (digest, Phase 2). Adding "film" later is a one-line change. */
    kinds: z._default(z.array(z.enum(KIND_VALUES)).check(z.minLength(1)), ['documentary']),
    alwaysDoc: z._default(z.array(z.string()), []),
    alwaysShow: z._default(z.array(z.string()), []),
    checkIntervalSec: z._default(z.int().check(z.gte(5)), 30),
    /** Local hour (Europe/Zagreb) on Sunday from which the Worker sends the weekly digest. */
    digestHour: z._default(z.int().check(z.gte(0), z.lte(23)), 19),
  })
  .check(z.refine((c) => c.windowEndHour > c.windowStartHour, 'windowEndHour must be after windowStartHour'));

export type BotConfig = z.infer<typeof BotConfigSchema>;

/** "1,2,3,4,5" → [1, 2, 3, 4, 5] (unique, ascending). Throws on anything that is not a weekday 1-7. */
export function parseWeekdays(raw: string): number[] {
  const values = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map(Number);
  const parsed = z.array(Weekday).check(z.minLength(1)).safeParse(values);
  if (!parsed.success) throw new Error(`WEEKDAYS must be ISO weekdays 1-7, e.g. "1,2,3,4,5" (got "${raw}")`);
  return [...new Set(parsed.data)].sort((a, b) => a - b);
}
