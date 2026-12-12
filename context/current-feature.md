# Current Feature

## Status

Not Started

## Spec file

<!-- Repo-relative path of the loaded spec. Filled by /feature load, used by /feature complete. -->

## Phase

<!-- Loaded phase of a phased spec, or none. Filled by /feature load. -->

## Goals

<!-- Goals of the loaded feature or phase as checkable bullets. Filled by /feature load. -->

## Notes

<!-- Constraints, branch name, does-not-include items, open questions. Filled by /feature load. -->

## History

<!-- Completed features and phases, oldest first. Append only. -->

- **TV Documentaries Telegram Bot - Phase 0b** - HRT 3 verified (7 days, full descriptions); MaxTV API works from a GitHub-hosted runner; spec updated (documentary beats film, Portillo in ALWAYS_DOC, description-share warning in Phase 1) (PR #1)
- **TV Documentaries Telegram Bot - Phase 1** - Worker `POST /ingest` (Bearer, Zod, rule 1, classification, idempotent D1 upsert), D1 schema, daily ingest workflow with description-share warning and one POST per Zagreb day (Workers Free CPU: 8 ms cold, 3-4 ms warm after minify, zod/mini, faster isInWindow), oxlint and CI (PR #2)
- **TV Documentaries Telegram Bot - Phase 2** - Sync by (channel, Zagreb day) in `/ingest` (50% guard, starred protected, 31 stale rows cleaned), ingest script sends one POST per (channel, day); `/telegram` with a minimal fetch client instead of grammY (owner only, constant-time secret), `/start` `/danas` `/tjedan` `/digest`, star toggle with in-place edit; Sunday digest cron `0 * * * SUN` via pure `planDigest`; Workers Free CPU: Telegram 5-9 ms, cold star tap 14 ms accepted (monitor ~2026-12-15), cold ingest 10 ms (PR #3)
- **Full descriptions toggle** - One toggle row at the top of every day message (`x:full` / `x:short`, view read from the keyboard, nothing stored); star taps keep the view; full view over 4096 shortens descriptions evenly (water filling, MIN_DESC_BUDGET 20) before the old fallbacks; cron digest sends the short view, prototype without toggle; Workers Free CPU: toggles 3-6 ms, cold /danas 9 ms (cold toggle and full-view star not captured, accepted); duplicate "Izvanzemaljci" noted for a post-ingest check (PR #4)
- **TV Documentaries Telegram Bot - Phase 3** - Every-minute cron `* * * * *` dispatched by `controller.cron`; pure `planReminders` (120 and 5 min, grace 15/3 min, 120 skipped when starred late); reminder state in `starred.reminded_*_at` reserved with `UPDATE ... IS NULL` and released on a failed send (at most once); `/ingest` moves a star to a shifted twin (same title, within 10 min) or removes a vanished one and queues a notice (`notices`, migration 0002), only for pairs in the payload that passed the guard; idle minute is one D1 batch; Workers Free CPU: idle 0-3 ms, reminder run 4 ms, spikes (cold star tap 21 ms, cold ingest 36 ms, all ok) accepted with monitoring ~2026-12-15 after a local main-vs-branch comparison (+3% cold, +0.1 ms warm); live 2 h and 5 min reminders verified (PR #5)
- **Fix: Reminder marker** - Starred programme shows 🔔 (line prefix and button), unstarred 🔕 (button only) instead of ✅ / ⭐; `STARRED_MARKER` / `UNSTARRED_MARKER` constants in `src/core/messages.ts`; `callback_data` unchanged, so old ✅ / ⭐ buttons keep working and redraw with the new markers (tested in core and Worker); no Worker logic, D1 or cron change; wording follow-up ("Zvjezdica" in `TEXT.moved` / `TEXT.vanished`, `TEXT.start` "Označi 🔔" vs 🔕 button) in `new-feature-list.md`; deployed and verified (Worker version ea95de52, manual Telegram check ok, warm taps 2-7 ms, cold 10-11 ms) (PR #6)
- **Quick buttons (persistent keyboard)** - Persistent reply keyboard (`is_persistent`, `resize_keyboard`) sent only with `/start`: `📅 Tjedan` -> `/digest`, `📆 Danas` -> `/danas`, `🔔 Favoriti` -> `/tjedan`; labels are `QUICK_BUTTON_*` constants in `src/core/messages.ts`, pure `quickButtonCommand` (trim + exact match) routed after the owner check into the existing command handlers; `TEXT.start` gets one line; no D1, cron or `callback_data` change; tested in core and on SQLite D1 (button output equals command output); manual Telegram check and warm-tap CPU check pending deploy (PR #7)
- **Daily digest, one button per programme, nightly cleanup - Phase 1** - Day message without numbers, one star button per row (`★` / `☆` `HH:MM <title>`, title cut to 28 characters at a word boundary), toggle row stays first; `callback_data` unchanged, so old numbered 🔔 / 🔕 and ✅ / ⭐ messages keep working and redraw in the new layout (tested in core and Worker); at most 100 buttons including the toggle; quick button is now `★ Favoriti`, old `🔔 Favoriti` still accepted; no D1, cron, reminders or ingest change; flaky `test/prune.test.ts` timeout noted in `new-feature-list.md`; manual Telegram check and cold / warm tap CPU check pending deploy (PR #8)
- **Fix: Golden star marker** - Starred programme shows ⭐ instead of ★ (line prefix and button), unstarred stays ☆; quick button is now `⭐ Favoriti`, earlier labels `★ Favoriti` and `🔔 Favoriti` still accepted; `callback_data` unchanged; deployed (Worker version 7508af9e, after PR #8 as 1ee3a68d), star taps 5 ms, `/digest` 13 ms (PR #8 version: star taps 6-9 ms, full descriptions 14 ms, `/digest` 15 ms and 34 ms, all ok but over 10 ms) (PR #9)
- **Programme cards - Phase 1** - Every programme is its own message with the whole description (cut at 1500) and one button (`☆ Spremi u favorite` / `⭐ Spremljeno · ukloni`), after a day heading with the count; sent by `/danas`, `/digest` and the Sunday digest; cards silent (`disable_notification`), headings with sound; pure logic in `src/core/cards.ts`; card vs old list decided by keyboard shape and `callback_data` only, old lists keep redrawing as lists; caps 45 messages per command and 40 per cron run (interim until the send queue, worst cron run uses exactly 50 subrequests), the rest reported in a last line and not sent later; a day is marked sent after its last message, an interrupted day is resent whole by the hourly cron; no D1, cron schedule, reminders or ingest change; CPU and Telegram 429 with ~40 messages not measured, manual check pending deploy (PR #10)
- **Fix: Idempotent card taps** - Card buttons carry an explicit action in `callback_data`: `s:<id>` sets the star, `u:<id>` removes it (was a `t:` toggle, so a stale "Spremi" card removed the star); the card is redrawn to the state in D1, an existing star row is not written again (reminder state stays), removing is always allowed; pure `decideCardTap` in `src/core/stars.ts`; `t:` now always means an old list message and still toggles, `isCardKeyboard` deleted; `/start` and the empty favourites text match the card button, the skipped line drops the `/danas` hint inside `/danas`; no D1 schema, cron, reminders or ingest change; not deployed yet (together with PR #10), manual Telegram check pending deploy (PR #11)
