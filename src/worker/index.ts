import { Hono } from 'hono';
import { bearerAuth } from 'hono/bearer-auth';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { hourlyTask } from '../core/messageLog';
import { runCleanup } from './cleanup';
import { cronTask } from './cron';
import { runDigest } from './digest';
import { DIGEST_HOUR, digestConfig, ingestRules, loadTelegramEnv, loadWorkerEnv, type Bindings, type WorkerEnv } from './env';
import { ingest } from './ingest';
import { logError } from './log';
import { withMessageLog } from './messageLog';
import { formatReminderRun, runReminders } from './reminders';
import { handleTelegramWebhook } from './telegram';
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
    console.log(
      `ingest: received ${result.received}, stored ${result.stored}, pruned ${result.pruned}, ` +
        `moved ${result.moved}, vanished ${result.vanished}`,
      result.byKind,
    );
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

/** Sunday digest: every hour from digestHour Zagreb time (hourlyTask); runDigest sends only the unsent days. */
async function scheduledDigest(bindings: Bindings, now: number): Promise<void> {
  try {
    const env = loadTelegramEnv(bindings);
    const api = telegramClient(env.TELEGRAM_BOT_TOKEN);
    const run = await withMessageLog(bindings.DB, now, (log) =>
      runDigest(api, bindings.DB, digestConfig(env), env.TELEGRAM_CHAT_ID, now, 'cron', log),
    );
    console.log(`digest: sent ${run.sent}, days ${run.days}, programmes ${run.programmes}, held back ${run.heldBack}, warned ${run.warned}`);
  } catch (err) {
    // Not rethrown: the runtime would log the whole error. The next hourly run retries the unsent days.
    logError('digest: failed', err);
  }
}

/** Nightly cleanup, in the hour after midnight Zagreb time. */
async function scheduledCleanup(bindings: Bindings, now: number): Promise<void> {
  try {
    const env = loadTelegramEnv(bindings);
    const run = await runCleanup(telegramClient(env.TELEGRAM_BOT_TOKEN), bindings.DB, env.TELEGRAM_CHAT_ID, now);
    console.log(`cleanup: deleted ${run.deleted}, failed ${run.failed}, expired ${run.expired}`);
  } catch (err) {
    // Not rethrown (see scheduledDigest). Rows still in the log are retried the next night.
    logError('cleanup: failed', err);
  }
}

/** The hourly cron: most hours end here, before any env parsing or D1 query. */
function hourlyJob(bindings: Bindings, scheduledTime: number): Promise<void> | null {
  const task = hourlyTask(scheduledTime, DIGEST_HOUR);
  switch (task) {
    case 'cleanup':
      return scheduledCleanup(bindings, Date.now());
    case 'weekly':
      return scheduledDigest(bindings, Date.now());
    case 'none':
      return null;
    default: {
      const unreachable: never = task;
      return unreachable;
    }
  }
}

/** Every minute: notices and reminders. An idle minute is one D1 round trip and no log line. */
async function scheduledReminders(bindings: Bindings, now: number): Promise<void> {
  try {
    const run = await runReminders(
      bindings.DB,
      () => {
        const env = loadTelegramEnv(bindings);
        return { api: telegramClient(env.TELEGRAM_BOT_TOKEN), chatId: env.TELEGRAM_CHAT_ID };
      },
      now,
    );
    if (run) console.log(formatReminderRun(run));
  } catch (err) {
    // Not rethrown (see scheduledDigest). Unsent steps stay unreserved, so the next minute retries them.
    logError('reminders: failed', err);
  }
}

export default {
  fetch: app.fetch,
  scheduled(controller, bindings, ctx) {
    const task = cronTask(controller.cron);
    switch (task) {
      case 'hourly': {
        const job = hourlyJob(bindings, controller.scheduledTime);
        if (job) ctx.waitUntil(job);
        return;
      }
      case 'reminders':
        ctx.waitUntil(scheduledReminders(bindings, Date.now()));
        return;
      case null:
        console.warn(`scheduled: unknown cron "${controller.cron}"`);
        return;
      default: {
        const unreachable: never = task;
        return unreachable;
      }
    }
  },
} satisfies ExportedHandler<Bindings>;
