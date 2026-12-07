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
| Telegram | grammY (webhook) |
| Storage | D1 (SQLite), plain SQL, no ORM |
| Validation | Zod |
| XMLTV parsing | fast-xml-parser |
| Tests | Vitest (unit only, no E2E) |
| Data fetch | GitHub Actions cron running the iptv-org/epg grabber for `mojmaxtv.hrvatskitelekom.hr` |

## 3. Architecture

```
GitHub Actions (daily cron + manual)
  -> iptv-org/epg grabber, 7 days, polite
  -> XMLTV -> JSON
  -> POST /ingest (Bearer secret)

Cloudflare Worker
  POST /ingest     Zod validation, dedupe, classify, upsert into D1
  POST /telegram   grammY webhook, secret_token header check, owner chat id only
  scheduled        Sunday digest (hourly on Sundays, acts at the configured Zagreb hour) + reminder check every minute

D1: programmes, starred, meta
```

Time: all times are stored as UTC ISO strings. Cron runs in UTC, so the handler computes Europe/Zagreb local time and acts on that; `meta.last_digest_week` keeps the digest idempotent. Data model, classification rule and Telegram UX: see the spec.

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

- Phase 0 done. No git repository yet, no CI, no Worker.
- A local Node prototype exists: pure logic in `src/core` with Vitest tests in `test/`, and a Node runtime in `src/app` (grammY long polling, JSON state file, `bot.config.json`). The core is meant to carry over to the Worker; `src/app` is replaced.
- Intentional prototype settings: `bot.config.json` has `weekdays` 1-7 for testing; Phase 2 sets it to 1-5 (Mon-Fri). Do not flag or change it before then.
- `lint` and `build` scripts do not exist yet; they arrive with Phase 1.
