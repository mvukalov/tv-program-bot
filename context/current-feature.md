# Current Feature: Message log, nightly cleanup and navigation instead of duplicates

## Status

In Review

## Spec file

<!-- Repo-relative path of the loaded spec. Filled by /feature load, used by /feature complete. -->

none (inline description)

## Phase

<!-- Loaded phase of a phased spec, or none. Filled by /feature load. -->

none

## Goals

<!-- Goals of the loaded feature or phase as checkable bullets. Filled by /feature load. -->

Message log (D1)

- [x] Migration `0003_messages.sql`: table `messages` (`id` autoincrement, `chat_id`, `telegram_message_id`, `kind` `heading` / `card` / `other` / `user`, `for_date` Zagreb `YYYY-MM-DD` or null, `scope` `day` / `week` or null, `keep` 0/1 default 0, `created_at`), `CHECK` on `kind`, `scope`, `keep`, `UNIQUE (chat_id, telegram_message_id)`; no message text stored, no extra index
- [x] `sendMessage` in the Worker client returns the `message_id` (null when the response has none: the send still counts as ok, the message is just not logged)
- [x] Every message the bot sends is logged after sending: headings, cards, command replies, warning and skipped lines, reminders and notices (`other`); every owner message is logged as `user`, also one the bot does not understand
- [x] One `db.batch` per invocation (`INSERT OR IGNORE`), written at the end also when sending fails midway; a log error is only logged and never breaks sending
- [x] Messages of a day whose sending was interrupted get `scope = null`: cleaned at night, never a navigation target
- [x] The `/start` reply has `keep = 1`; only the newest one is kept: the same batch sets earlier ones to `keep = 0`

Nightly cleanup (00:00 Europe/Zagreb)

- [x] Cron `0 * * * SUN` becomes `0 * * * *` (`wrangler.jsonc` and `src/worker/cron.ts`); still 2 triggers
- [x] Pure decision from the Zagreb weekday and hour of `controller.scheduledTime`: hour 0 -> `cleanup` (every day), Sunday from `digestHour` (`>=`, hourly retries stay) -> `weekly`, else `none` (returns before env parsing and D1)
- [x] The Sunday digest at 19:00 behaves as before
- [x] Cleanup: one batch deletes `keep = 0` rows older than 48 h (no Telegram call) and reads at most 1000 other `keep = 0` rows, oldest first; `deleteMessages` in chunks of at most 100; one batch deletes the rows of the successful chunks only
- [x] A failed chunk does not stop the others; its rows wait for the next night

Navigation on the second tap

- [x] `📆 Danas` / `/danas`: if a heading for (`day`, today) is logged, send only `Današnji raspored ↑`, silent, as a reply to it (`reply_parameters.message_id`)
- [x] `📅 Tjedan` / `/digest`: if headings (`week`) are logged for all days `/digest` would send now, send only `Tjedni raspored ↑`, silent, as a reply to the first day's heading
- [x] Several headings for one day: the newest wins
- [x] No log entry, or Telegram answers the reply with 400: send the cards as before and log them; on 429 or a network error do not send the cards; a failed log read counts as no entry
- [x] Star tap idempotency and card layout unchanged

Budget and tests

- [x] `runDigest` reads the week's programmes and `last_ingest_at` in one `db.batch`; caps stay 40 (cron) and 45 (command); comment in `src/core/cards.ts` updated
- [x] Tests: cron decision incl. both DST changes; cleanup (chunks of 100, > 48 h, `keep = 1`, partial failure); navigation (exists, missing, reply fails with 400, 429); log in one batch, log error, interrupted send, repeated `/start`; worst case at most 50 subrequests for cron, `/digest`, `/danas`
- [x] `README.md` and `context/project-overview.md` updated (cron, `messages` table)
- [x] lint, typecheck, test and build pass

## Notes

<!-- Constraints, branch name, does-not-include items, open questions. Filled by /feature load. -->

- Branch: `feature/message-cleanup`, one PR. Plan approved by Martin on 2026-12-14.
- Replaces Phase 3 of `context/features/daily-digest-and-cleanup-spec.md`; where they differ, this file wins (rows are deleted only after a successful `deleteMessages` or after 48 h, `kind` has four values). Phase 2 of that spec (daily digest at 16:00) is not implemented and not part of this feature.
- Decisions: (1) the Sunday digest is deleted on Monday at 00:00, about 5 hours after it is sent; stars and reminders stay. (2) Only the newest `/start` reply is kept. (3) Budget option A: merge two reads into one batch, caps unchanged.
- Subrequest budget, worst case (Workers Free: 50 per invocation, a `db.batch` counts as one D1 query; Cloudflare docs checked 2026-12-14):
  - Sunday cron: 40 sends + 10 (meta keys, reads batch, starred, warning mark, 5 day marks, log) = 50
  - `/digest`: 45 sends + 5 (log lookup, failed reply, reads batch, starred, log) = 50
  - `/danas`: 45 sends + 5 (log lookup, failed reply, programmes, starred, log) = 50
  - cleanup: 2 batches + at most 10 `deleteMessages` = 12
  - No spare room in the first three: an extra query needs a new budget decision.
- Reminder cron: the log adds one batch only in a minute that sent something; an idle minute stays one D1 batch.
- CPU (Free: 10 ms), estimates: idle hour 0-1 ms, cleanup 2-5 ms, log about +1 ms. `/digest` measured 13-34 ms before cards, cards not measured. Risk: if Cloudflare kills a run, its messages stay unlogged and are never cleaned. Measure `/digest`, a second tap and the cleanup after deploy.
- Telegram: `deleteMessages` skips messages it cannot find; messages older than 48 h cannot be deleted; bots can delete incoming messages in private chats.
- Accepted limits: a second tap does not show schedule changes until midnight; two very fast taps can still send duplicates; with stale data and a held-back empty day `/digest` sends again; a message sent shortly before midnight is deleted soon after.
- Messages sent before this feature are not logged, so the bot cannot delete them or navigate to them. Rollout order: apply the migration to the remote D1, deploy the Worker, Martin clears the chat history by hand once (without blocking the bot), then sends `/start`.
- Manual check after deploy: delete a heading only on Martin's side and tap again; Telegram may not return an error, so the reply could point to a message he cannot see.
- PR #13 checked by Martin in Telegram on 2026-12-14: headings, cards, Opis / Sakrij opis and star all ok.
- Not included: daily digest at 16:00, send queue, change of the reminder offsets, card layout or star logic, new dependencies.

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
- **Compact programme cards** - Cards show the description cut to `DESC_MAX_CHARS` (100) with one row of two buttons: `📖 Cijeli opis` / `Skrati opis` and `☆ Spremi` / `⭐ Ukloni`; no description button when the short view cuts nothing; explicit `o:<id>` opens and `c:<id>` closes (up to `CARD_DESC_MAX_CHARS`), never writing to D1 and without a toast on success; pure `cardViewAfter` reads the view from the `c:` button's `callback_data`, so star taps keep an open description open, no keyboard means short; a refused save ("Već je počelo") also redraws the card from D1; old one-button cards are redrawn in the new layout (short view), old lists (`t:`, `x:`) unchanged; `/start` names the new label; no D1 schema, cron, reminders, ingest or message cap change; manual Telegram check and card tap CPU check pending deploy (PR #12)
- **Title-only cards and a bolder day heading** - A closed card (default) is only the programme line, an open one adds the whole description (up to `CARD_DESC_MAX_CHARS`); buttons `📖 Opis` / `Sakrij opis` and `☆ Spremi` / `⭐ Ukloni`, the description button only with a non-empty description; own `CardView` (`closed` / `open`), cards no longer use `DESC_MAX_CHARS` (old lists do); `callback_data` and tap rules unchanged, cards from PR #10-#12 are redrawn in the new layout (open only with a `c:` button); day heading in two lines, bold upper case `📺 PONEDJELJAK, 14. 12.` and `5 dokumentaraca · 16–24 h` (hours from `config.window`), empty digest day `Nema dokumentaraca · 16–24 h`, empty /danas unchanged; `parse_mode` HTML only for the heading, inserted text through `escapeHtml`; no D1 schema, cron, reminders, ingest or message cap change; not deployed yet (deploy only after the Sunday digest of 2026-12-13), manual Telegram check pending deploy (PR #13)
