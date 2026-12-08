# Feature: TV Documentaries Telegram Bot - Phase 2 (sync, digest and stars)

Status: Not Started
Parent spec: `context/features/tv-docs-bot-spec.md` (Phase 2 section, Telegram UX, Time handling). This file refines it; where they differ, this file wins for Phase 2.
Branch: `feature/tv-docs-phase-2`, conventional commits, PR + green CI, squash merge only with Martin's approval.

## Summary

Phase 1 stores the week's programmes in D1. Phase 2 makes the bot talk: every Sunday evening it sends one message per weekday (Mon-Fri)
listing that day's documentaries, Martin taps "star" on the ones he wants, and the stars are stored. Reminders are Phase 3.

Before that, the stored data must stay correct: MaxTV moves start times by 1-6 minutes between days. A new start time is a new id
(`channelId|start_utc`), so the old row would stay in D1 and the digest would list the same documentary twice.
Measured 2026-12-08: 31 of 207 rows were such stale twins one day after the first ingest. Fix this first (Goal 1).

## Scope

In:
- Sync by day in `POST /ingest` (prune stale rows, protect starred ones).
- Telegram webhook (owner only), `/start`, `/danas`, `/tjedan`, `/digest`.
- Sunday digest from cron, idempotent per day.
- Star toggle with message edit.
- A warning message to the owner when the schedule data is missing or stale.

Out (do not build):
- Reminders and the every-minute cron (Phase 3). Matching a starred programme to its shifted twin and change notices (Phase 3).
- Thematic grouping, series following, films, other channels, weekends (see `context/new-feature-list.md`).
- Multi-user support. One owner chat id.

## Goals

### Goal 1 - Sync by day in `/ingest`

The payload is one Zagreb day per request (Phase 1 script; since Phase 2 one (channel, day) pair per request), but the Worker must not rely on it: handle any payload.

- Group the selected programmes by (channel, Zagreb day). For each (channel, day) pair PRESENT in the payload, delete the stored rows of that
  channel and that day (`start_utc` in the day's UTC range, computed from the Zagreb day, DST-safe) whose id is NOT in the payload
  AND is NOT in `starred`.
- Never delete for a (channel, day) pair that has no programmes in the payload (a failed grab of one channel must not wipe that channel).
- Safety guard per (channel, day): if the payload has fewer than 50% of the existing rows (and at least 6 exist), skip the delete for that pair
  and report it in the response (`pruneSkipped: ["<channel> <day>"]`) and in the log. Reason: a half-failed grab must not delete good data.
- Upserts first, deletes after, in D1 batches (each batch is a transaction). Idempotent: sending the same payload twice changes nothing.
- Response adds `pruned` (number of deleted rows) and `pruneSkipped`. Log counts only, no EPG content.
- The ingest writes `meta.last_ingest_at` (ISO UTC) after a successful payload.
- Starred rows are never deleted here. A starred programme whose time moved keeps both rows until Phase 3 handles it.
- The next real ingest cleans the 31 stale rows by itself. No manual SQL on production.
- Pure, unit-tested planning function in `src/core` (what to delete given existing ids, payload ids, starred ids); SQL stays thin in `src/worker`.

### Goal 2 - Telegram webhook and owner-only commands

- `POST /telegram` in the existing Hono app, grammY `webhookCallback` with `secretToken` (Telegram's `X-Telegram-Bot-Api-Secret-Token`).
  Research the current grammY adapter for Hono/Workers first (grammY docs); do not guess the API.
  DECIDED during Phase 2 (Goal 5): grammY was replaced in the Worker by a minimal fetch client (`src/worker/telegramApi.ts`),
  update parsing and routing in `src/core/telegram.ts` (zod/mini), secret header compared in constant time (SHA-256 digests).
- Owner-only: ignore (do not answer) every update whose chat id is not `TELEGRAM_CHAT_ID`. Pure `isOwner` function, tested.
- Secrets (Wrangler secrets, validated in `src/worker/env.ts` with `zod/mini`, error messages name the variable, never the value):
  `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` (min 32 chars), `TELEGRAM_CHAT_ID`. Add placeholders to `.dev.vars.example`
  (obviously fake values, e.g. `change-me`).
- Webhook registration is a one-off script, not runtime code: `scripts/set-webhook.ts` reads the token and the secret from the environment,
  calls `setWebhook` with the Worker URL and `secret_token`, prints only `ok` or the Telegram error description, never the token.
  Add `drop_pending_updates: true` and `allowed_updates: ["message", "callback_query"]`.
- Commands (replies in Croatian):
  - `/start`: short greeting and the list of commands.
  - `/danas`: today's documentaries that have not started yet, same format and star buttons as a digest message.
  - `/tjedan`: what Martin starred, for the coming days, with start times (stars on programmes that already ended are omitted).
  - `/digest`: sends the digest now (same content as Sunday, see Goal 3), ignores the Sunday and hour guard, does not set any sent flag.
    Purpose: manual testing and ad-hoc use.
- Unknown text or commands: one short Croatian hint, owner only.

### Goal 3 - Sunday digest

- Content: the next 5 weekdays counting from today (on Sunday: Mon-Fri). One message per day, max 5. Per day: documentaries on the configured
  channels, starting in the window (16:00-23:59 Zagreb), not started yet, in start order, numbered 1..N, with the inline keyboard of star buttons.
  Reuse and adapt the existing pure code in `src/core` (`digest.ts`, `messages.ts`, `types.ts`): `buildDayMessage`, `selectForDay`,
  `starCallbackData`. Add a mapper from D1 rows to `Programme`. Do not touch `src/app` (the Node prototype).
- A day without matches is one short line (already in `buildDayMessage`).
- Cron: one trigger, `0 * * * 0` (UTC, Sundays hourly). The handler computes the Zagreb local time and acts only when the local
  weekday is Sunday and the local hour is >= `digestHour` (default 19, new config value in `bot.config.json` and `BotConfigSchema`).
  `>=` instead of `==` gives retries on the following hours if a send failed. Never send before `digestHour`. DST-safe by construction.
- Idempotency per message: after a day's message is sent, write `meta` key `digest:<mondayDate>:<dayKey>` (ISO date of the coming Monday).
  A rerun skips the days already sent, so a crash halfway never duplicates messages. Pure function `shouldSendDigest(now, sentKeys, config)`
  returns which days to send; unit-tested.
- Data guard: if there are no documentary rows at all for the coming week, or `meta.last_ingest_at` is older than 36 hours, send ONE warning
  message to the owner ("Raspored nije svježe učitan..."), still send the digest for whatever exists, and do not mark the days as sent
  when there was nothing to send, so the next hour can retry.
- Free plan: one cron trigger used here; Phase 3 adds one more (5 per account allowed).

### Goal 4 - Star toggle

- Button callback `t:<programmeId>` (existing `starCallbackData`/`parseStarCallback`, id 37 bytes, limit 64).
- Owner-only. Toggle: insert into `starred` (`created_at` = now) or delete the row. Pure `toggleStar` decision function, tested.
- Programme not in D1 any more (pruned by Goal 1): `answerCallbackQuery` with "Taj termin više ne postoji", no star.
  Programme already started: "Već je počelo", no star.
- After a toggle, EDIT the message in place (`editMessageText` with the rebuilt text and keyboard): ✅ replaces ⭐ on starred items.
  Recover the programme ids from the message's own keyboard (`idsFromKeyboard`), load them from D1, rebuild with `buildDayMessage`.
  Nothing is stored per Telegram message.
- Always answer the callback query (toast: "⭐ Označeno" / "Uklonjeno"), even on errors, so the button does not spin.
- Idempotent under double taps; the last tap wins.

### Goal 5 - Telegram webhook CPU gate (Workers Free: 10 ms CPU per request)

Phase 1 showed the limit is real (one big POST used 15-22 ms). Telegram requests are small, but grammY adds bundle size.

- After deploy, measure with `wrangler tail`: `/start`, a star toggle, and the first request after a fresh deploy (cold). Report `cpuTime`
  per request. Network waits (Telegram API, D1) do not count.
- Keep the bundle small: import only what is needed, no Node polyfills, `zod/mini` only. Run `npm run build` and report the bundle size before/after.
- If the cold start is above 10 ms: stop and report options before changing the architecture (provide `botInfo` to skip the `getMe` call,
  trim imports, or replace grammY with a minimal `fetch` client for the 4 Telegram methods used). Do not decide alone.
- The scheduled (cron) handler has a much higher CPU limit, but keep it lean too.
- RESULT (2026-12-08): with grammY, cold Telegram requests used 22-34 ms CPU and /digest 21 ms. Martin chose the minimal fetch
  client; the Worker no longer imports grammY (bundle 193 -> 77 KiB). grammY stays in package.json for the Node prototype.
- MEASURED without grammY: /start 6 ms (cold), /danas 5, /digest 9, star tap 14 ms on a cold isolate and 2-4 ms warm, cold ingest
  (largest pair) 10 ms. ACCEPTED (Martin): the cold star tap above 10 ms is rare. Monitor Workers Metrics > Errors > Exceeded CPU
  Time Limits after one week. Fallbacks: Intl-free Zagreb time formatting by the EU DST rule (needs Martin's explicit decision,
  it departs from the coding standards) or the paid plan.

## Technical notes

- Code layout: pure logic in `src/core` (prune planning, digest scheduling, toggle, owner check, row mapper). Worker glue in `src/worker`
  (`telegram.ts` for the bot, `digest.ts` for the scheduled handler, `store.ts` for D1 queries). Keep functions small and typed (TypeScript strict).
- D1: plain SQL, prepared statements, batches. No new tables expected (`programmes`, `starred`, `meta` exist). If a migration is needed,
  `migrations/0002_*.sql`, and run `db:migrate:local` before `db:migrate:remote`.
- Time: store UTC, compute Zagreb day and weekday with the existing `time.ts` helpers (one module-level `Intl.DateTimeFormat`, no new formatters per call).
- Logging: counts and ids only. Never log the bot token, the webhook secret, the ingest secret, or message text with EPG descriptions.
- wrangler.jsonc: add `triggers.crons`. Keep `minify: true` and `observability`.

## Testing

- Vitest, pure logic only (no E2E):
  - prune planning: removes stale rows, keeps starred, keeps pairs absent from the payload, skips below the 50% guard, idempotent re-run;
  - Zagreb day range for prune across both DST changes (2026-03-29, 2026-10-25);
  - `shouldSendDigest`: Sunday 18:59 vs 19:00 local in winter (UTC+1) and summer (UTC+2), hour 20 retry, other weekdays, already-sent day keys, week key;
  - `toggleStar`: add, remove, programme missing, programme started;
  - `isOwner`; message rebuilding after a toggle (numbering stays, ✅ appears, length limit holds);
  - ingest response with `pruned` and `pruneSkipped`.
- Manual (Martin, on his own bot, after deploy): `/start`, `/danas`, `/digest`, star and unstar a few items, check the edited message,
  check that a stranger's message gets no answer (second Telegram account or a group), let the Sunday cron fire once (or temporarily set `digestHour`).
- Before commit: lint, typecheck, tests, build.

## Setup Martin does by hand (document in README, no secrets in the repo)

1. Create the bot with @BotFather, keep the token private.
2. Press Start in the new chat, read the chat id once via `getUpdates` BEFORE registering the webhook (curl from the terminal, do not paste the output anywhere public).
3. `npx wrangler secret put TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` (random, 32+ chars), `TELEGRAM_CHAT_ID`.
4. Deploy, then run `scripts/set-webhook.ts` once.

## Constraints (don't)

- Don't commit, push or merge without Martin's approval. Show the plan first, one goal at a time.
- Don't print or log any secret. Don't read `.dev.vars` values into the conversation.
- Don't add reminders, change notices or twin matching (Phase 3).
- Don't delete starred rows, don't change the `starred` table.
- Don't add dependencies other than grammY (already installed). Research first for any API newer than your training data (grammY, Hono, Wrangler config):
  use the official docs.
- Cleanup (small, same PR): `.dev.vars.example` currently holds a random-looking value; replace it with an obvious placeholder.

## Open questions for Martin

- Command names: the parent spec defines `/tjedan` as "what I starred" and the prototype uses `/moji` for that and `/tjedan` for the digest.
  This spec follows the parent spec (`/tjedan` = starred, `/digest` = digest). OK?
- Digest hour: default Sunday 19:00 Zagreb. OK?
- Should the digest start with a one-line intro ("Dokumentarci za tjedan 14.-18. 12.")? Default: no, one message per day only.
