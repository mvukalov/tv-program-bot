# tv-program-bot

Personal Telegram bot: every Sunday evening it lists the documentaries on HRT 1/2/3 for the coming weekdays
(Mon-Fri, start 16:00-23:59 Europe/Zagreb), and reminds me 2 hours and 5 minutes before the ones I star.
Single user, free tier only. Spec: `context/features/tv-docs-bot-spec.md`.

Status: Phase 3 (reminders 2 h and 5 min before starred programmes, notices when a starred programme moves or leaves
the schedule) on top of Phase 2 (sync by day, Telegram commands, Sunday digest, stars).

## How it fits together

```
GitHub Actions (.github/workflows/ingest.yml, daily 03:30 UTC + manual)
  -> iptv-org/epg grabber (pinned commit), HRT 1/2/3, 7 days
  -> scripts/ingest.ts: XMLTV -> dedupe, rule 1, classify -> JSON (+ description share per channel)
  -> POST /ingest (Bearer INGEST_SECRET), one request per (channel, Zagreb day), 15 a day (Worker CPU limit)

Cloudflare Worker (src/worker)
  POST /ingest    Zod validation, dedupe, rule 1, classification, idempotent upsert into D1,
                  then sync by day: stale rows of each (channel, Zagreb day) in the payload are deleted, never starred ones;
                  a starred programme shifted by up to 10 min moves its star to the twin, one that left the schedule
                  loses its star; both queue a notice
  POST /telegram  webhook (secret_token header, fetch-based Bot API client), owner chat only: /start, /danas, /tjedan, /digest, stars
  scheduled       "0 * * * *": Sunday digest from digestHour, chat cleanup after midnight (both Zagreb time)
                  "* * * * *": queued notices, then reminders 2 h and 5 min before starred programmes
                  (an idle minute is one D1 round trip and no log line)
D1: programmes, starred (with reminder state), meta, notices, messages (migrations/)
```

Pure logic lives in `src/core` and is shared by the Worker, the ingest script and the local Node prototype (`src/app`).

## Configuration

| What | Where |
|---|---|
| Channels, time window, `kinds`, `alwaysShow` / `alwaysDoc` | `bot.config.json` |
| Sunday digest hour (Zagreb, default 19) and days per digest (`daysAhead`, weekdays) | `bot.config.json` → `digestHour`, `daysAhead` |
| Weekdays kept by the Worker (Mon-Fri) | `wrangler.jsonc` → `vars.WEEKDAYS` |
| Weekdays kept by the ingest script | `.github/workflows/ingest.yml` → `WEEKDAYS` |
| Description-share warning threshold | GitHub Actions variable `DESC_SHARE_MIN` (optional, default `0.9`) |
| Channels to grab | `epg/channels.xml` |

`bot.config.json` `weekdays` is used only by the Node prototype (1-7 on purpose); the Worker uses `vars.WEEKDAYS`.

`bot.config.json` is bundled into the Worker at build time: after changing it (e.g. `alwaysShow` / `alwaysDoc`),
run `npm run deploy`. The ingest workflow reads the file from the repo on every run, so it picks up changes after merge.

## Secrets (never in the repo)

| Name | Where | Value |
|---|---|---|
| `INGEST_SECRET` | Worker secret (`wrangler secret put INGEST_SECRET`) and GitHub Actions secret | random, at least 32 chars (`openssl rand -hex 32`) |
| `INGEST_URL` | GitHub Actions secret | `https://<worker>.<subdomain>.workers.dev/ingest` |
| `TELEGRAM_BOT_TOKEN` | Worker secret | from @BotFather |
| `TELEGRAM_WEBHOOK_SECRET` | Worker secret | random, 32+ chars of `A-Z a-z 0-9 _ -` (`openssl rand -hex 32`) |
| `TELEGRAM_CHAT_ID` | Worker secret | your private chat id with the bot (numeric) |

Locally: copy `.dev.vars.example` to `.dev.vars` (gitignored) for `npm run worker:dev`.

## One-time setup (Cloudflare and GitHub)

1. `npx wrangler login`
2. `npx wrangler d1 create tv-program-bot` and put the printed `database_id` into `wrangler.jsonc` (not a secret).
3. `npm run db:migrate:remote`
4. `npm run deploy` (prints the `workers.dev` URL)
5. `openssl rand -hex 32`, then `npx wrangler secret put INGEST_SECRET` with that value.
6. GitHub → Settings → Secrets and variables → Actions: add `INGEST_SECRET` (same value) and `INGEST_URL`.
7. Run the "EPG ingest" workflow once by hand (Actions → EPG ingest → Run workflow), then check the log and
   `npx wrangler tail` for the `ingest: received …, stored …` line. Do not start it again while it runs.

## Crons

Two cron triggers in `wrangler.jsonc` (Workers Free allows 5 per account): the hourly `0 * * * *` and the
every-minute `* * * * *` for notices and reminders. The strings must match `src/worker/cron.ts`; `scheduled()` dispatches
on them. Locally: `npx wrangler dev --test-scheduled`, then open `/__scheduled?cron=*+*+*+*+*` (with an empty local D1
nothing is sent).

The hourly cron reads the Zagreb clock (`hourlyTask` in `src/core/messageLog.ts`): on Sunday from `digestHour` it sends
the digest, in the hour after midnight it cleans the chat, otherwise it stops before any D1 query.

## Message log and cleanup

Every message in the chat (the bot's and yours) is logged in `messages` after sending: ids, kind and day, no text. The
nightly cleanup deletes them from the chat, except the newest `/start` reply, which carries the quick buttons. Telegram
does not delete messages older than 48 hours, so older rows are only dropped from the log. The Sunday digest therefore
disappears on Monday at 00:00; stars and reminders stay.

A second `/danas` or `/digest` does not send the schedule again: while its schedule message is logged, the bot replies to
it with a short link. Messages sent before migration `0003` are not logged, so delete those by hand once.

## Schedule message

`/danas`, `/digest` and the Sunday digest each send ONE message (`src/core/schedule.ts`), edited in place on every tap:

- List view: one day, a row per programme (`☆` / `⭐ HH:MM title` saves or removes the star, `Opis` opens the
  description) and day tabs (`Pon` to `Pet`, only days with programmes, the selected one marked `•`) as the last row.
- Detail view: one programme with its description, a save or remove button and `← Natrag na popis`.
- `callback_data`: `s:<id>` / `u:<id>` set or remove the star (idempotent), `v:<id>` opens the detail view,
  `b:<YYYY-MM-DD>` and `d:<YYYY-MM-DD>` show a day's list; the last three never write to D1. The view is read from the
  message's own keyboard (a `d:` tab means list, a `b:` button detail), nothing is stored.
- Programme cards from before this view (no `d:` or `b:` button) only answer "Ova poruka je zastarjela"; old list
  messages (`t:`, `x:`) still work.
- Subrequests (Workers Free: 50): a star tap 4, other taps 3, `/digest` at most 6, the Sunday cron at most 7.

## CPU limit (Workers Free: 10 ms per request)

Measured in Phase 2: Telegram commands 5-9 ms, a star tap on a cold isolate 14 ms (accepted, rare), cold ingest 10 ms
per (channel, day) POST. Phase 3: idle minute 0-3 ms, a reminder run 4 ms; single spikes over 10 ms (cold star tap
21 ms, cold ingest 36 ms) with every run ok, accepted with monitoring. Check Cloudflare dashboard → Workers → tv-program-bot → Metrics → Errors →
"Exceeded CPU Time Limits" now and then. Keep grammY and full `zod` out of the Worker.

## Telegram setup (once, by hand)

Never paste the token, the webhook secret or `getUpdates` output anywhere public.

1. Create the bot with @BotFather (`/newbot`) and keep the token private.
2. Open the chat with the new bot and press Start.
3. Read your chat id once, BEFORE the webhook exists (`getUpdates` stops working while a webhook is set):
   `curl -s "https://api.telegram.org/bot<TOKEN>/getUpdates"` and take `result[0].message.chat.id`.
4. Set the Worker secrets (each prompts for the value):
   `npx wrangler secret put TELEGRAM_BOT_TOKEN`, `npx wrangler secret put TELEGRAM_WEBHOOK_SECRET`,
   `npx wrangler secret put TELEGRAM_CHAT_ID`.
5. `npm run deploy`.
6. Put `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` (same value as the secret) and
   `WEBHOOK_URL=https://<worker>.<subdomain>.workers.dev/telegram` into `.env`, then run `npm run webhook:set` once.
   It prints `ok` or Telegram's error description.
7. Send `/start` to the bot. Messages from any other chat get no answer.

## Commands

```
npm run typecheck          # Node code + Worker (separate tsconfig in src/worker)
npm run lint
npm test
npm run build              # wrangler deploy --dry-run --outdir dist
npm run worker:dev         # local Worker with local D1 (run db:migrate:local first)
npm run db:migrate:local
npm run db:migrate:remote
npm run deploy
npm run types:worker       # regenerate src/worker/worker-configuration.d.ts (gitignored; typecheck runs it)
DRY_RUN=1 npm run ingest -- <guide.xml>   # parse and report locally, no POST
npm run webhook:set        # one-off: register the Telegram webhook (reads .env)
npm run dev                # local Node prototype (long polling, see .env.example)
```
