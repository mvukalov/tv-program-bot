import { Hono } from 'hono';
import { bearerAuth } from 'hono/bearer-auth';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { runDigest } from './digest';
import { digestConfig, ingestRules, loadTelegramEnv, loadWorkerEnv, type Bindings, type WorkerEnv } from './env';
import { ingest } from './ingest';
import { handleTelegramWebhook, logError } from './telegram';
import { telegramClient } from './telegramApi';

/** A real 7-day payload for 3 channels after rule 1 is well under 1 MB. */
const MAX_INGEST_BYTES = 2 * 1024 * 1024;
/** Telegram updates are a few KB (a message is at most 4096 chars). */
const MAX_TELEGRAM_BYTES = 256 * 1024;

type AppEnv = { Bindings: Bindings; Variables: { env: WorkerEnv } };

const app = new Hono<AppEnv>();

app.post(
  '/ingest',
  bodyLimit({ maxSize: MAX_INGEST_BYTES, onError: (c) => c.json({ error: 'payload too large' }, 413) }),
  async (c, next) => {
    const env = loadWorkerEnv(c.env);
    c.set('env', env);
    return bearerAuth<AppEnv>({ token: env.INGEST_SECRET })(c, next);
  },
  async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'body is not valid JSON' }, 400);
    }
    const result = await ingest(c.env.DB, body, ingestRules(c.get('env')), Date.now());
    if (!result.ok) return c.json({ error: result.error, issues: result.issues }, result.status);
    console.log(`ingest: received ${result.received}, stored ${result.stored}, pruned ${result.pruned}`, result.byKind);
    // Channel names and dates only, no EPG content.
    if (result.pruneSkipped.length > 0) console.warn('ingest: prune skipped (share guard):', result.pruneSkipped);
    return c.json(result);
  },
);

app.post(
  '/telegram',
  bodyLimit({ maxSize: MAX_TELEGRAM_BYTES, onError: (c) => c.body(null, 413) }),
  async (c) => {
    // A broken configuration is a 500 (logged by onError), so Telegram retries once it is fixed.
    const env = loadTelegramEnv(c.env);
    const status = await handleTelegramWebhook(c.req.header('X-Telegram-Bot-Api-Secret-Token'), () => c.req.json(), {
      db: c.env.DB,
      env,
      config: digestConfig(env),
      api: telegramClient(env.TELEGRAM_BOT_TOKEN),
    });
    return c.body(null, status);
  },
);

app.notFound((c) => c.json({ error: 'not found' }, 404));

app.onError((err, c) => {
  // 401 from bearerAuth and similar expected rejections.
  if (err instanceof HTTPException) return err.getResponse();
  console.error(`Unhandled error on ${c.req.method} ${c.req.path}:`, err.message);
  return c.json({ error: 'internal error' }, 500);
});

/** Sunday digest: the cron fires hourly on Sundays (UTC); runDigest acts only from digestHour Zagreb time. */
async function scheduledDigest(bindings: Bindings, now: number): Promise<void> {
  try {
    const env = loadTelegramEnv(bindings);
    const run = await runDigest(
      telegramClient(env.TELEGRAM_BOT_TOKEN),
      bindings.DB,
      digestConfig(env),
      env.TELEGRAM_CHAT_ID,
      now,
      'cron',
    );
    console.log(`digest: sent ${run.sent}, held back ${run.heldBack}, warned ${run.warned}`);
  } catch (err) {
    // Not rethrown: the runtime would log the whole error. The next hourly run retries the unsent days.
    logError('digest: failed', err);
  }
}

export default {
  fetch: app.fetch,
  scheduled(_controller, bindings, ctx) {
    ctx.waitUntil(scheduledDigest(bindings, Date.now()));
  },
} satisfies ExportedHandler<Bindings>;
