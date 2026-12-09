# Current Feature: TV Documentaries Telegram Bot - Phase 3 (reminders and change notices)

## Status

In Progress

## Spec file

context/features/tv-docs-bot-phase-3-spec.md

## Phase

Phase 3 (reminders and change notices)

## Goals

- [x] Second cron trigger `* * * * *` in `wrangler.jsonc`; `scheduled` dispatches on `controller.cron` (`0 * * * SUN` = digest, `* * * * *` = `runReminders`); check Cloudflare docs for the event shape first
- [x] Pure `planReminders({ now, upcomingStarred, notices })` in `src/core/reminders.ts` (already handled kinds in `upcomingStarred[].handled`); Worker glue in `src/worker/reminders.ts` only executes the plan
- [x] Reminder rules: kind 120 and 5; due when `start - kind <= now < start`; grace 15 min (120) / 3 min (5), beyond it marked skipped and not sent; 120 skipped when starred (`starred.created_at`) after `start - 120`
- [x] Once per (programme, kind) via `starred.reminded_2h_at` / `reminded_5m_at`: `UPDATE ... WHERE reminded_xx_at IS NULL`, send only if `changes = 1`, set back to NULL if the send throws; a skipped reminder writes the time without sending
- [x] Texts in `TEXT` (`src/core/messages.ts`), Zagreb time: "⏰ Za 2 sata: …", "⏰ Za 5 minuta: …", "🔄 Termin pomaknut: … Zvjezdica je prebačena.", "⚠️ Maknuto iz rasporeda: … Zvjezdica je uklonjena."; owner chat only
- [x] Shift matching in `src/core/prune.ts` + `/ingest`: missing starred row -> twin (same channel, same normalized title, start within 10 min, nearest wins) -> move star (copy `created_at` and both `reminded_*_at`), delete stale row, queue `moved`; no twin and guard not triggered -> queue `vanished`, remove star and stale row; already started programmes ignored; 50% guard, DST-safe ranges and starred protection stay
- [x] Notices queued in `notices(id, kind, payload, created_at, sent_at)` by `/ingest`; `runReminders` sends pending notices first, then reminders; notices older than 24 h marked skipped
- [x] Idle run: one D1 round trip (`db.batch` with two indexed queries: starred upcoming within 2 h 15 min + pending notices), return immediately, no Telegram client built
- [x] Logging: one line per run only when something happened (counts and kinds; no titles, tokens, chat ids)
- [x] Migration `0002` with the `notices` table only, idempotent; applied locally and remotely with Martin's approval (remote applied 2026-12-09 17:00 UTC, before the deploy)
- [x] Vitest: reminder due / not yet / overdue / already sent (120 and 5), starred < 2 h, both reminders once across minutes, twin matching cases, moved carry-over, vanished, 50% guard, 24 h notice skip, idle run; Worker tests with `test/d1Sqlite.ts` + fake Telegram (reserve-then-send, release on throw, retry next minute, lost race)
- [ ] After deploy (with approval), `wrangler tail` cpuTime: idle minute <= 3 ms; reminder minute (cold, warm) and cold `/ingest` for one pair <= 10 ms; reported before the PR

## Notes

- Branch: `feature/tv-docs-phase-3`. Parent specs: `tv-docs-bot-spec.md`, `tv-docs-bot-phase-2-spec.md` (`planDigest` pattern, minimal Telegram client).
- Decided, do not reopen: shifted star moves automatically AND a notice is sent; starred < 2 h before start: 120 skipped, 5 sent; only starred programmes, only 120 and 5, Mon-Fri as today.
- Out of scope: snooze/dismiss, configurable offsets, reminders for non-starred, notices for non-starred/weekend/new programmes, changes to digest, view toggle, commands or ingest schedule, retrying notices forever.
- No new dependencies, no grammY in the Worker, no full `zod` in Worker-reachable code. Free tier: 1,440 runs a day, idle must stay at one query.
- Do not change Phase 2 `/ingest` behaviour beyond twin matching and the notice queue. No production deploy and no remote migration without Martin's approval.
- Deviation from the original spec (Martin, 2026-12-09; spec text updated): star time = `starred.created_at` (no `starred_at` column); no `reminders` table, reminder state in the existing `starred.reminded_2h_at` / `reminded_5m_at` (atomic reserve via `UPDATE ... WHERE ... IS NULL`, `changes = 1` means send, NULL again on send failure, skipped = time written without send); a moved star copies `created_at` and both `reminded_*_at`; migration `0002` holds only `notices`.
- Martin, 2026-12-09 (start): `vanished` only when the pair has at least one payload row and passed the 50% guard (tested). Trade-off, recorded in the spec: a programme that no longer passes rule 1 or the classification looks vanished (star removed, notice sent).
- Martin, 2026-12-09: worker tests use `test/d1Sqlite.ts` (D1 over `node:sqlite`, test-only, migrations applied). Local cron test sends no real Telegram messages and reads nothing from `.dev.vars` (fake token via `--var` or empty runs only). CPU: warm idle <= 3 ms; cold idle is only reported, limit <= 10 ms.
- Twin matching lives in a new `planStarChanges` next to the unchanged `planPrune` (its reference-equivalence tests stay as they were); notice types and payload parsing in `src/core/notices.ts`.
- CPU (Martin, 2026-12-09, after deploy 1fc27cb2 from the branch): production `wrangler tail` showed warm idle cron 0-3 ms and the 2-hour reminder run 4 ms; ⭐ tap 21 ms cold and twice 11 ms warm (others 5-9 ms), toggle 2-4 ms (first 10 ms), `/ingest` 36 ms cold and once 16 ms warm (others 5-10 ms); every run outcome ok; cold idle cron not captured. Local comparison of the real bundles (main vs branch, same one-pair payload, fake D1, Node): +3% cold (52.3 -> 54.0 ms median), +0.1 ms warm (0.86 -> 0.97 ms median), so Phase 3 code does not explain the production spikes. Decision: accepted with monitoring, check Workers Metrics → Errors → Exceeded CPU Time Limits around 2026-12-15; if errors show up, the first step is Ingest retry (one repeated POST per pair, safe because the upsert is idempotent).
- Live test passed (Martin, 2026-12-09): the 2-hour and the 5-minute reminder arrived in Telegram for the 20:15 Zagreb programme on HRT 1 (19:15 UTC).
- Pending from memory: remove the "Duplicate Izvanzemaljci" item from `context/new-feature-list.md` in this phase's docs commit; after 2026-12-10 03:30 UTC check `gh run list --workflow ingest.yml` (scheduled ingest did not run on 2026-12-09); investigate before merge if it still has not run.

## History

<!-- Completed features and phases, oldest first. Append only. -->

- **TV Documentaries Telegram Bot - Phase 0b** - HRT 3 verified (7 days, full descriptions); MaxTV API works from a GitHub-hosted runner; spec updated (documentary beats film, Portillo in ALWAYS_DOC, description-share warning in Phase 1) (PR #1)
- **TV Documentaries Telegram Bot - Phase 1** - Worker `POST /ingest` (Bearer, Zod, rule 1, classification, idempotent D1 upsert), D1 schema, daily ingest workflow with description-share warning and one POST per Zagreb day (Workers Free CPU: 8 ms cold, 3-4 ms warm after minify, zod/mini, faster isInWindow), oxlint and CI (PR #2)
- **TV Documentaries Telegram Bot - Phase 2** - Sync by (channel, Zagreb day) in `/ingest` (50% guard, starred protected, 31 stale rows cleaned), ingest script sends one POST per (channel, day); `/telegram` with a minimal fetch client instead of grammY (owner only, constant-time secret), `/start` `/danas` `/tjedan` `/digest`, star toggle with in-place edit; Sunday digest cron `0 * * * SUN` via pure `planDigest`; Workers Free CPU: Telegram 5-9 ms, cold star tap 14 ms accepted (monitor ~2026-12-15), cold ingest 10 ms (PR #3)
- **Full descriptions toggle** - One toggle row at the top of every day message (`x:full` / `x:short`, view read from the keyboard, nothing stored); star taps keep the view; full view over 4096 shortens descriptions evenly (water filling, MIN_DESC_BUDGET 20) before the old fallbacks; cron digest sends the short view, prototype without toggle; Workers Free CPU: toggles 3-6 ms, cold /danas 9 ms (cold toggle and full-view star not captured, accepted); duplicate "Izvanzemaljci" noted for a post-ingest check (PR #4)
