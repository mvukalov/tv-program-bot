/**
 * One-off: registers the Worker's /telegram endpoint as the bot's webhook.
 * Env: TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET (same values as the Worker secrets),
 *      WEBHOOK_URL (https://<worker>.<subdomain>.workers.dev/telegram).
 * Run: npm run webhook:set (reads .env). Prints only "ok" or Telegram's error description, never the token.
 */
import { z } from 'zod';

const EnvSchema = z.object({
  TELEGRAM_BOT_TOKEN: z.string().regex(/^\d+:[\w-]{30,}$/, 'TELEGRAM_BOT_TOKEN must be the BotFather token'),
  TELEGRAM_WEBHOOK_SECRET: z
    .string()
    .min(32, 'TELEGRAM_WEBHOOK_SECRET must be at least 32 chars')
    .max(256)
    .regex(/^[A-Za-z0-9_-]+$/, 'TELEGRAM_WEBHOOK_SECRET may contain only A-Z, a-z, 0-9, _ and -'),
  WEBHOOK_URL: z.url().refine((u) => u.startsWith('https://') && u.endsWith('/telegram'), 'WEBHOOK_URL must be https://…/telegram'),
});

const TelegramResponseSchema = z.object({ ok: z.boolean(), description: z.string().optional() });

async function main(): Promise<void> {
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    // Names and rules only, never values.
    throw new Error(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  }
  const env = parsed.data;

  let res: Response;
  try {
    res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/setWebhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        url: env.WEBHOOK_URL,
        secret_token: env.TELEGRAM_WEBHOOK_SECRET,
        drop_pending_updates: true,
        allowed_updates: ['message', 'callback_query'],
      }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (err) {
    // The request URL contains the token: report the error type only.
    throw new Error(`setWebhook request failed (${err instanceof Error ? err.name : 'unknown error'})`);
  }

  const body = TelegramResponseSchema.safeParse(await res.json().catch(() => null));
  if (body.success && body.data.ok) {
    console.log('ok');
    return;
  }
  throw new Error(`setWebhook failed: HTTP ${res.status} ${body.success ? (body.data.description ?? '') : 'unexpected response'}`);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : 'setWebhook failed');
  process.exitCode = 1;
});
