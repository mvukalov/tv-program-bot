import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { parseOffsets } from '../core/reminders';

const emptyToUndefined = (v: unknown): unknown => (v === '' ? undefined : v);

const EnvSchema = z.object({
  TELEGRAM_BOT_TOKEN: z.string().min(1, 'TELEGRAM_BOT_TOKEN is missing: copy .env.example to .env and set it'),
  GUIDE_PATH: z.preprocess(emptyToUndefined, z.string().default('_scratch/out/guide-7d.xml')),
  STATE_PATH: z.preprocess(emptyToUndefined, z.string().default('data/state.json')),
  BOT_CONFIG_PATH: z.preprocess(emptyToUndefined, z.string().default('bot.config.json')),
  FAKE_NOW: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .refine((v) => !Number.isNaN(Date.parse(v)), 'FAKE_NOW must be an ISO date-time, e.g. 2026-12-08T20:05:00+01:00')
      .optional(),
  ),
  REMINDER_OFFSETS_MIN: z.preprocess(emptyToUndefined, z.string().default('120,5')),
});

export type Env = z.infer<typeof EnvSchema> & { offsetsMin: number[] };

export function loadEnv(source: NodeJS.ProcessEnv): Env {
  const env = EnvSchema.parse(source);
  return { ...env, offsetsMin: parseOffsets(env.REMINDER_OFFSETS_MIN) };
}

const BotConfigSchema = z
  .object({
    daysAhead: z.number().int().min(1).max(14).default(5),
    windowStartHour: z.number().int().min(0).max(23).default(16),
    windowEndHour: z.number().int().min(1).max(24).default(24),
    /** ISO weekdays, 1 = Monday ... 7 = Sunday. */
    weekdays: z.array(z.number().int().min(1).max(7)).default([1, 2, 3, 4, 5, 6, 7]),
    /** Channel display names as they appear in the guide. */
    channels: z.array(z.string().min(1)).min(1).default(['HRT 1', 'HRT 2', 'HRT 3']),
    alwaysDoc: z.array(z.string()).default([]),
    alwaysShow: z.array(z.string()).default([]),
    checkIntervalSec: z.number().int().min(5).default(30),
  })
  .refine((c) => c.windowEndHour > c.windowStartHour, 'windowEndHour must be after windowStartHour');

export type BotConfig = z.infer<typeof BotConfigSchema>;

export function loadBotConfig(path: string): BotConfig {
  return BotConfigSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
}
