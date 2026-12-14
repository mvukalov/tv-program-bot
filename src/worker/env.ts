import * as z from 'zod/mini';
import botConfigJson from '../../bot.config.json';
import { BotConfigSchema, parseWeekdays } from '../core/config';
import type { DigestSchedule, DigestWindow } from '../core/digest';
import type { IngestRules } from '../core/ingest';

/** Bindings as Wrangler provides them: generated `Env` (D1, vars) plus secrets, which `wrangler types` does not see. */
export type Bindings = Env & {
  INGEST_SECRET?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  TELEGRAM_CHAT_ID?: string;
};

const Weekdays = z.pipe(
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
);

const WorkerEnvSchema = z.object({
  INGEST_SECRET: z
    .string('INGEST_SECRET must be set (wrangler secret put INGEST_SECRET)')
    .check(z.minLength(32, 'INGEST_SECRET must be at least 32 chars')),
  WEEKDAYS: Weekdays,
});

/** Messages name the variable and the rule only, never the value. */
const TelegramEnvSchema = z.object({
  TELEGRAM_BOT_TOKEN: z
    .string('TELEGRAM_BOT_TOKEN must be set (wrangler secret put TELEGRAM_BOT_TOKEN)')
    .check(z.regex(/^\d+:[\w-]{30,}$/, 'TELEGRAM_BOT_TOKEN does not look like a BotFather token')),
  TELEGRAM_WEBHOOK_SECRET: z
    .string('TELEGRAM_WEBHOOK_SECRET must be set (wrangler secret put TELEGRAM_WEBHOOK_SECRET)')
    .check(
      z.minLength(32, 'TELEGRAM_WEBHOOK_SECRET must be at least 32 chars'),
      z.maxLength(256, 'TELEGRAM_WEBHOOK_SECRET must be at most 256 chars (Telegram limit)'),
      z.regex(/^[A-Za-z0-9_-]+$/, 'TELEGRAM_WEBHOOK_SECRET may contain only A-Z, a-z, 0-9, _ and - (Telegram rule)'),
    ),
  TELEGRAM_CHAT_ID: z.pipe(
    z
      .string('TELEGRAM_CHAT_ID must be set (wrangler secret put TELEGRAM_CHAT_ID)')
      .check(z.regex(/^-?\d{1,20}$/, 'TELEGRAM_CHAT_ID must be a numeric chat id')),
    z.transform(Number),
  ),
  WEEKDAYS: Weekdays,
});

export type WorkerEnv = z.infer<typeof WorkerEnvSchema>;
export type TelegramEnv = z.infer<typeof TelegramEnvSchema>;

function parseEnv<T>(schema: z.ZodMiniType<T>, bindings: Bindings): T {
  const parsed = schema.safeParse(bindings);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid Worker environment: ${fields}`);
  }
  return parsed.data;
}

/** Validated secrets and vars for /ingest. Throws with a message naming the bad variable, never its value. */
export const loadWorkerEnv = (bindings: Bindings): WorkerEnv => parseEnv(WorkerEnvSchema, bindings);

/** Validated secrets and vars for the Telegram webhook and the digest cron. Same error rule as loadWorkerEnv. */
export const loadTelegramEnv = (bindings: Bindings): TelegramEnv => parseEnv(TelegramEnvSchema, bindings);

/** Shared config file (channels, window, override lists); the Worker's weekdays come from WEEKDAYS. */
const botConfig = BotConfigSchema.parse(botConfigJson);

/** Zagreb hour of the Sunday digest, readable without parsing the environment (hourly cron). */
export const DIGEST_HOUR = botConfig.digestHour;

export function ingestRules(env: WorkerEnv): IngestRules {
  return {
    channels: botConfig.channels,
    weekdays: env.WEEKDAYS,
    window: { startHour: botConfig.windowStartHour, endHour: botConfig.windowEndHour },
    overrides: { alwaysDoc: botConfig.alwaysDoc, alwaysShow: botConfig.alwaysShow },
  };
}

/** What the digest, /danas and the star toggle need: channels, window, overrides, weekdays and the Sunday hour. */
export interface DigestConfig extends DigestSchedule {
  channels: readonly string[];
  kinds: readonly string[];
  overrides: { alwaysDoc: readonly string[]; alwaysShow: readonly string[] };
  window: DigestWindow;
}

export function digestConfig(env: TelegramEnv): DigestConfig {
  return {
    channels: botConfig.channels,
    kinds: botConfig.kinds,
    overrides: { alwaysDoc: botConfig.alwaysDoc, alwaysShow: botConfig.alwaysShow },
    window: { startHour: botConfig.windowStartHour, endHour: botConfig.windowEndHour },
    weekdays: env.WEEKDAYS,
    digestHour: botConfig.digestHour,
    // The Worker counts included days (Mon-Fri), not calendar days: on Sunday, 5 means Mon-Fri.
    dayCount: botConfig.daysAhead,
  };
}
