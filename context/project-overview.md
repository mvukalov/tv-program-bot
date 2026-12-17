# tv-program-bot: Project Overview

> Summary of what the bot is and how it is built. The spec `context/features/tv-docs-bot-spec.md` is the source of truth; if this file and the spec disagree, the spec wins and this file gets updated.

## 1. Purpose

A personal Telegram bot for one user (Martin). Every Sunday evening it lists the documentaries on HRT 1, HRT 2 and HRT 3 for Monday to Friday (start 16:00-23:59 Europe/Zagreb). Martin stars the ones he wants; the bot reminds him 2 hours and 5 minutes before each starts.

Not a public product. Everything runs for free and unattended. Portfolio value is a bonus, so keep it lean.

## 2. Stack

| Area | Choice |
|---|---|
| Language | TypeScript, strict |
| Runtime | Cloudflare Workers (free plan) + Wrangler |
| Routing | Hono |
| Telegram | Worker: minimal fetch client for the Bot API (webhook); grammY only in the Node prototype |
| Storage | D1 (SQLite), plain SQL, no ORM |
| Validation | Zod |
| XMLTV parsing | fast-xml-parser |
| Tests | Vitest (unit only, no E2E) |
| Data fetch | GitHub Actions cron running the iptv-org/epg grabber for `mojmaxtv.hrvatskitelekom.hr` |

## 3. Architecture

```
GitHub Actions (daily cron + manual)
  -> iptv-org/epg grabber, 7 days, polite
  -> XMLTV -> JSON (dedupe, rule 1, classify)
  -> POST /ingest (Bearer secret), one request per (channel, Zagreb day)

Cloudflare Worker
  POST /ingest     Zod validation, dedupe, classify, upsert into D1, sync by day; moves or removes stars of shifted
                   or vanished starred programmes and queues a notice
  POST /telegram   webhook (fetch client), secret_token header check, owner chat id only
  scheduled        "0 * * * *": Sunday digest from the configured hour, chat cleanup after midnight (Zagreb time)
                   "* * * * *": queued notices, then reminders 2 h and 5 min before starred programmes

D1: programmes, starred (created_at, reminded_2h_at, reminded_5m_at), meta, notices, messages
```

Time: all times are stored as UTC ISO strings. Cron runs in UTC, so the handler computes Europe/Zagreb local time and acts on that; `meta` keys `digest:<monday>:<day>` keep the digest idempotent, `starred.reminded_*_at` and `notices.sent_at` the reminders and notices. Data model, classification rule and Telegram UX: see the spec.

## 4. Data source facts (from `PHASE0_FINDINGS.md`)

- Real data for today + 6 days only. Times are UTC.
- About 17% duplicates (programmes crossing a 3-hour block). Dedupe is required.
- Category `Dokumentarni` covers all non-fiction on HRT, so classification needs the rule and override lists from the spec.
- Unofficial API: one daily run, low volume, no redistribution.

## 5. Phases

| Phase | Content |
|---|---|
| 0 | Data source verification (done, `PHASE0_FINDINGS.md`) |
| 0b | Verification gate: HRT 3 data, grabber from a GitHub-hosted runner (`PHASE0B_FINDINGS.md`) |
| 1 | Worker + D1 skeleton, parsing, Zod, dedupe, classification, `POST /ingest`, daily Actions workflow |
| 2 | Telegram webhook, commands, Sunday digest with star buttons |
| 3 | Reminders and refresh notices for starred programmes |

Out of scope for v1: see the spec's Constraints and `context/new-feature-list.md`.

## 6. Current state (Dec 2026)

- Phases 0 and 0b done (PR #1). Phase 1 done (PR #2): ingest and storage. Phase 2 done (PR #3): sync by day, Telegram
  commands, Sunday digest, stars; full descriptions toggle (PR #4). Phase 3 (reminders and change notices) in its PR.
- Phase 3: the every-minute cron reads starred programmes starting within 2 h 15 min plus pending notices in one D1
  batch and stops there when nothing is due. Reminders are reserved in `starred.reminded_2h_at` / `reminded_5m_at`
  (`UPDATE ... WHERE ... IS NULL`) and released if the send fails: at most once, a crash between reserve and send loses
  that reminder (accepted). `/ingest` only queues notices (`notices` table, migration `0002`); the cron sends them,
  skipped after 24 h. Pure planning in `src/core/reminders.ts` and `planStarChanges` in `src/core/prune.ts`.
- Message log (`messages`, migration `0003`): ids, kind and day of every message in the chat, written in one batch per
  run. The nightly cleanup deletes the chat except the newest `/start` reply; a second `/danas` or `/digest` replies to
  the logged schedule message instead of sending it again. Rules in `src/core/messageLog.ts`.
- Single-message schedule (`src/core/schedule.ts`, replaces the programme cards): `/danas`, `/digest` and the Sunday
  digest send one HTML message with a list view (star and `Opis` button per programme, day tabs) that taps edit in place
  (`s:`/`u:` star, `v:` detail, `b:`/`d:` day; view read from the keyboard). Cards from before get a stale toast; old
  lists (`t:`/`x:`) still work. Worst cases: star tap 4, other taps 3, `/digest` 6, Sunday cron 7 subrequests (tested).
- Git repository on GitHub (private), CI in `.github/workflows/ci.yml` (typecheck, lint, test, build), daily ingest in `.github/workflows/ingest.yml`.
- Cloudflare Worker in `src/worker` (Hono, `POST /ingest`, D1 via `migrations/`); the ingest script in `scripts/ingest.ts` runs in Actions. Shared pure logic in `src/core`, tests in `test/`.
- Worker CPU (Free: 10 ms per request): the Worker uses `zod/mini` and `minify`, does not use grammY (a minimal fetch client instead; grammY measured 22-34 ms cold), and the script sends one POST per (channel, Zagreb day), 15 a day (Phase 2; one POST per day measured 11-12 ms cold). Keep Worker-reachable code free of full `zod`. Measured Phase 2: Telegram 5-9 ms, cold star tap 14 ms (accepted, rare), cold ingest 10 ms. Phase 3: idle minute 0-3 ms, reminder run 4 ms; spikes over 10 ms (cold star tap 21 ms, cold ingest 36 ms) with every run ok, while a local main-vs-branch comparison showed +3% cold and +0.1 ms warm, so accepted with monitoring; check Workers Metrics > Errors > Exceeded CPU Time Limits around 2026-12-15, first remedy Ingest retry (`context/new-feature-list.md`).
- The local Node prototype in `src/app` (grammY long polling, JSON state file) still exists; the Worker replaced it in Phases 2-3. Its `selectReminders` stays in `src/core/reminders.ts` next to the Worker's `planReminders`.
- Intentional prototype setting: `bot.config.json` has `weekdays` 1-7 for the prototype and stays that way (decided in Phase 2); the Worker uses Mon-Fri from `wrangler.jsonc` `vars.WEEKDAYS`. Do not flag or change it.
- All quality gate scripts exist: `lint` (oxlint), `typecheck`, `test`, `build` (`wrangler deploy --dry-run`).
