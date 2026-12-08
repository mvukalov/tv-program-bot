# Feature: TV Documentaries Telegram Bot (personal)

Status: Not Started
Location in repo: `context/features/tv-docs-bot-spec.md` (split into phases below)

## Summary

A personal Telegram bot that, every Sunday evening, shows me the documentaries on HRT channels for the coming
weekdays (Mon-Fri, starting 16:00-23:59 Europe/Zagreb). I tap "star" on the ones I want, and the bot sends me two
reminders for each starred documentary: 2 hours before and 5 minutes before it starts.

Personal use only, single user, not a public product. Everything must run for free and unattended.
Portfolio value is a bonus, not the goal: keep it lean, no over-engineering.

## Scope (v1)

- Channels: HRT 1, HRT 2, HRT 3. (HRT 4 is out. HRT 3 was verified in Phase 0b, see `PHASE0B_FINDINGS.md`.)
- Kinds: documentaries only. Films and "emisije" (magazines, news, culture shows) are excluded in v1.
  The set of kinds must be a config value (`KINDS = ["documentary"]`) so adding `"film"` later is a one-line change.
- Days: Monday to Friday only. Time window: programme START time between 16:00 and 23:59 Europe/Zagreb.
  (Shows starting after midnight are ignored.)
- Digest: Sunday evening, default 19:00 Europe/Zagreb (config value).
- Reminders: 2 hours before start and 5 minutes before start (config value `REMINDER_OFFSETS_MIN = [120, 5]`).
- No thematic grouping (nature/history/science...) in v1. The digest is grouped by day only.
- Language of bot messages: Croatian. Code, comments, repo docs: English.

## Data source (already verified in Phase 0)

- iptv-org/epg grabber for site `mojmaxtv.hrvatskitelekom.hr` (Hrvatski Telekom MaxTV). Unofficial API, be polite:
  one fetch per day, no mass or repeated runs, no public redistribution of the data.
- Channel site_ids: HRT 1 = 274913832105, HRT 2 = 276770344331, HRT 3 = 276771368111, HRT 4 = 276770344339 (out of scope).
- Verified facts (Phase 0, run on 2026-12-07 from a home IP):
  - The grabber fetches one date per run; descriptions need extra requests per programme (~1,600 requests for 6 channels x 7 days).
  - API returns real data for today + next 6 days. From day +7 only empty "Opis nije dostupan" blocks.
  - Times in the XML are UTC; convert to Europe/Zagreb (handle DST).
  - ~17% of entries are duplicates (programme crossing a 3-hour block boundary). Dedupe by (channel, start).
  - Category `Dokumentarni` exists only on HRT 1/HRT 2 and is used for ALL non-fiction, including domestic shows
    (agriculture, construction, wine, minorities, sport magazines).
  - Only 11 of 61 documentary entries carry an explicit type suffix in the title ("dokumentarna serija", "dokument").
  - Descriptions: 36/36 of the films+documentaries in the weekday evening window had one.

## Classification rule (documentary vs show)

Evaluate in this order, per deduped programme:

1. Not on a configured channel, or start not in the window (Mon-Fri 16:00-23:59 Zagreb) -> ignore.
2. Title (normalized, case-insensitive, text before ":" for series names) in `ALWAYS_SHOW` -> kind `show` (ignored in v1).
3. Title in `ALWAYS_DOC` -> kind `documentary`.
4. Category `Film` or title ends with ", film", AND category `Dokumentarni` is absent -> kind `film` (ignored in v1).
   A programme labelled both `Film` and `Dokumentarni` is a documentary film: the documentary wins and it goes to rule 5
   (Phase 0b: "Comizi d'amore, film" on HRT 3 has both labels; films labelled only `Film` stay films).
5. Category `Dokumentarni` AND (title contains "dokumentarna serija" or "dokument" OR duration >= 45 min) -> kind `documentary`.
6. Everything else -> kind `show` (ignored in v1).

Initial `ALWAYS_SHOW` seed (Martin to review): Plodovi Plodova, Koordinacija, Fino i vino, Manjinski mozaik,
Sportsko srce, Mlade nade, Moj album, Skica za portret.
Initial `ALWAYS_DOC` seed (Martin to review): Zov divljine, Dugi vikendi s Michaelom Portillom.
(Phase 0b: Portillo episodes run 41-46 min, so the 45-min threshold alone would split the series. The threshold stays 45 min.)
Both lists live in a plain config file and are easy to edit. Future idea (NOT v1): learn overrides via Telegram buttons.

Reruns (same title shown twice, e.g. HRT 2 evening + HRT 1 late night) are shown as separate entries; the star applies to one specific airing.

## Architecture

```
GitHub Actions (cron, daily + manual)
  -> runs iptv-org/epg grabber for my channels, 7 days (day-by-day, polite)
  -> converts XMLTV to JSON (dedupe, rule 1, classification already applied)
  -> POST /ingest (Bearer secret) to the Worker, one request per (channel, Europe/Zagreb day), sent one after another

Cloudflare Worker (free plan)
  - POST /ingest            validate with Zod, dedupe, classify, upsert into D1
  - POST /telegram          Telegram webhook (minimal fetch client, see below), secret-token header check, only my chat id
  - scheduled (cron)        a) Sunday digest  b) reminder check every minute
D1 (SQLite): programmes, starred, meta
```

Stack: TypeScript (strict), Cloudflare Workers + Wrangler, Hono (routing), a minimal fetch-based Telegram client in the Worker
(grammY only in the local Node prototype), D1 with plain SQL (no ORM), fast-xml-parser, Zod, Vitest.
Phase 2 decision: grammY in the Worker made cold Telegram requests 22-34 ms CPU (Workers Free allows 10 ms), so the
Worker calls the Bot API (sendMessage, editMessageText, answerCallbackQuery) with fetch; setWebhook is a one-off script.

Free-plan facts to respect (verified 2026-12): Workers Free 100k requests/day, 5 cron triggers per account,
cron expressions are evaluated in UTC (no time zone setting), D1 free tier has daily row read/write limits
(queries fail when exceeded). Keep queries small and indexed.
Workers Free allows 10 ms CPU per request (Phase 1, measured 2026-12-08): one POST with the whole week (173 programmes)
used 15-22 ms, so the ingest is split into one POST per day (8 ms cold, 3-4 ms warm). Phase 2 (prune, then the larger
Telegram bundle) raised the cold start to 11-12 ms, so since Phase 2 the script sends one POST per (channel, day):
15 POSTs a day for 5 days and 3 channels.

### Time handling (important)

- Store all times as UTC ISO strings in D1.
- Cron runs in UTC, but "Sunday 19:00 Zagreb" moves between 17:00 and 18:00 UTC with DST.
  Solution: cron fires hourly on Sundays (and every minute for reminders); the handler computes the current
  Europe/Zagreb local time and acts only when it matches the configured digest hour and has not been sent yet
  (guard with a row in `meta`: `last_digest_week`).
- Window and weekday checks are done in Europe/Zagreb local time, not UTC.

### Data model (D1)

- `programmes(id TEXT PK /* channel|start_utc */, channel TEXT, start_utc TEXT, end_utc TEXT, title TEXT,
  description TEXT, genres TEXT /* json */, duration_min INT, kind TEXT, updated_at TEXT)`
- `starred(programme_id TEXT PK, created_at TEXT, reminded_2h_at TEXT NULL, reminded_5m_at TEXT NULL)`
- `meta(key TEXT PK, value TEXT)`  // last_digest_week, telegram chat id (if not in secrets), etc.

Index on `programmes(start_utc)`.

### Telegram UX

- One-time setup: create bot with @BotFather, press Start, store chat id as a secret. The bot ignores every other chat id.
- Webhook secured with Telegram's `secret_token` header.
- Sunday digest = ONE message per day (Mon-Fri), max 5 messages. Each message lists the day's documentaries
  (time, channel, title, genres, ~100-char description) numbered 1..N, with an inline keyboard of buttons
  "⭐ 1", "⭐ 2", ... Tapping a button stores the star and EDITS the message (button becomes "✅ 1").
  Tapping a starred one again removes the star.
- Days with no matches: one short line ("Utorak: nema dokumentaraca u terminu").
- Reminder messages: "in 2 hours" and "in 5 minutes" variants, each with title, channel, start time, description snippet.
  The 2-hour reminder is skipped if I starred the programme less than 2 hours before it starts (the 5-minute one still goes out).
- Commands: `/start`, `/tjedan` (what I starred this week), `/danas` (today's documentaries).
- `callback_data` carries only the programme id (max 64 bytes) - keep ids short (use a short hash if needed).
- Message limits: 4096 chars per message, keep digest per day well below it.

### Daily refresh

The Actions workflow runs daily and re-ingests days +0..+6. Upsert by id; if a starred programme's start time changed
or it disappeared, send me a short notice. Reminders always use the latest stored start time.

## Phases

### Phase 0b - verification gate (do first, no bot code)

Goals:
1. Add HRT 3 (site_id 276771368111) to a copy of the channels file; run the grabber for 7 days. Report: does it have
   data, does it have documentaries, descriptions, genres, duration?
2. Create a throwaway GitHub Actions workflow (`workflow_dispatch`) that runs the grabber for ONE day for the 3 channels on a
   GitHub-hosted runner. Goal: find out whether the unofficial MaxTV API works from a data-center IP (it may block it).
3. Report in `PHASE0B_FINDINGS.md`. If Actions is blocked: stop and propose alternatives (run the grabber on my own computer,
   or another source). Do not continue to Phase 1 without my decision.

### Phase 1 - ingest and storage

Goals:
- Worker + D1 project skeleton (Wrangler config, migrations, secrets documented, no secrets in repo).
- XMLTV/JSON parsing, Zod validation, dedupe, time conversion, classification (rules above, config-driven).
- `POST /ingest` with Bearer auth. GitHub Actions workflow posts the converted data daily.
- The workflow logs, per channel, the share of programmes that have a description (numbers only, no EPG data) and emits a
  warning (GitHub Actions `::warning::` annotation) when the share falls below a configurable threshold (default 90%).
  Reason (Phase 0b): the grabber silently ignores failed description requests, so a block of the details endpoint would
  only show up as missing descriptions.
- Unit tests: dedupe, classification (incl. title suffix, duration threshold, overrides), window/weekday logic in
  Europe/Zagreb including a DST boundary, UTC conversion.

### Phase 2 - Telegram digest and stars

Goals:
- Webhook, owner-only check, `/start`, `/danas`, `/tjedan`.
- Sunday digest (per-day messages with star buttons), star toggle with message edit.
- Idempotent digest (never sends twice for the same week).
- Tests for message building (numbering, length limit) and star toggle logic.

### Phase 3 - reminders and refresh notices

Goals:
- Cron every minute: for each offset (120 and 5 min) select starred programmes whose remaining time to start is <= offset
  (and > 0), whose reminder for that offset has not been sent, and (for the 2-hour offset) that were starred at least 2 hours
  before start. Send the reminder and set `reminded_2h_at` / `reminded_5m_at`. Never send a reminder for a programme that has
  already started.
  (If the free plan makes every-minute cron a problem, fall back to every 5 minutes and say so.)
- Daily refresh change notice for starred programmes (time changed / removed). Changed start time -> reset the reminder flags
  that are still in the future.
- Tests for reminder selection (boundaries at exactly 120:00, 119:59, 5:00, 4:59; already reminded; starred late; start time changed;
  programme already started).

## Constraints (don't)

- Don't build a public or multi-user bot. Single owner chat id.
- Don't expose or redistribute the EPG data publicly; the `/ingest` endpoint must be authenticated.
- Don't add films, shows, TMDB ratings, keyword search, weekend support, thematic categories, series-following or an admin UI
  in v1 (put ideas in `context/new-feature-list.md`, see "Future ideas" below).
- Don't hammer the MaxTV API: one daily run, grabber's default cache, no parallel manual re-runs.
- No ORM, no frontend. Keep dependencies minimal.
- No secrets (bot token, ingest secret, chat id) in the repo. Use Wrangler secrets and GitHub Actions secrets.
- Don't commit, push or merge without my approval; branch per phase (`feature/tv-docs-phase-1`, ...), conventional commits.

## Testing

- Vitest unit tests for pure logic (classification, dedupe, time/window, reminder selection, message building).
- No E2E. Manual test of the Telegram flow on my own bot after Phase 2 and 3.
- Before commit: lint, typecheck, tests, build.

## Future ideas (NOT v1, copy to `context/new-feature-list.md`)

- Thematic grouping of documentaries (nature, history, science, art, crime, people, sport). Findings from Phase 0: the data has no
  theme genre for HRT documentaries; keyword rules on title/description were only ~70% correct. Better approach: classify per
  SERIES once (series repeat weekly), store in a `series_theme` table, show unknown series as "new" with theme buttons so the bot learns.
- "Follow series" button: reminders for all future airings of a series (e.g. every "Nacionalni parkovi iz zraka"), plus unfollow.
- Films (set `KINDS` to include "film"), other channels (RTL, Nova TV, Doma TV, RTL 2), weekends.

## Open questions for Martin

- Confirm: "3 HRT programs" = HRT 1, HRT 2, HRT 3 (HRT 4 excluded)?
- Digest time: default Sunday 19:00 Zagreb. OK?
- Review the seed lists `ALWAYS_SHOW` / `ALWAYS_DOC`.
- Public vs private GitHub repo (affects Actions free minutes; private has a monthly allowance, public is free for standard runners).

## Notes

- Show the plan first, then implement, one phase at a time.
- Research first for any library newer than your training data (Hono, grammY, Wrangler config format) - use Context7.
