import * as z from 'zod/mini';
import botConfigJson from '../../bot.config.json';
import { BotConfigSchema, parseWeekdays } from '../core/config';
import type { IngestRules } from '../core/ingest';

/** Bindings as Wrangler provides them: generated `Env` (D1, vars) plus secrets, which `wrangler types` does not see. */
export type Bindings = Env & { INGEST_SECRET?: string };

const WorkerEnvSchema = z.object({
  INGEST_SECRET: z
    .string('INGEST_SECRET must be set (wrangler secret put INGEST_SECRET)')
    .check(z.minLength(32, 'INGEST_SECRET must be at least 32 chars')),
  WEEKDAYS: z.pipe(
    z.string(),
    z.transform((raw: string, ctx) => {
      try {
        return parseWeekdays(raw);
      } catch (err) {
        ctx.issues.push({
          code: 'custom',
          message: err instanceof Error ? err.message : 'invalid WEEKDAYS',
          input: raw,
        });
        return z.NEVER;
      }
    }),
  ),
});

export type WorkerEnv = z.infer<typeof WorkerEnvSchema>;

/** Validated secrets and vars. Throws with a message naming the bad variable, never its value. */
export function loadWorkerEnv(bindings: Bindings): WorkerEnv {
  const parsed = WorkerEnvSchema.safeParse(bindings);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid Worker environment: ${fields}`);
  }
  return parsed.data;
}

/** Shared config file (channels, window, override lists); the Worker's weekdays come from WEEKDAYS. */
const botConfig = BotConfigSchema.parse(botConfigJson);

export function ingestRules(env: WorkerEnv): IngestRules {
  return {
    channels: botConfig.channels,
    weekdays: env.WEEKDAYS,
    window: { startHour: botConfig.windowStartHour, endHour: botConfig.windowEndHour },
    overrides: { alwaysDoc: botConfig.alwaysDoc, alwaysShow: botConfig.alwaysShow },
  };
}
