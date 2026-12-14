# Feature: Daily digest, one button per programme, nightly cleanup

Status: Not Started
Branches (one per phase): `feature/button-per-programme`, `feature/daily-digest`, `feature/message-cleanup`; conventional commits, PR + green CI per phase, squash merge only with Martin's approval, deploy only with his approval.
Parent specs: `context/features/tv-docs-bot-phase-2-spec.md` (day message, stars), `context/features/tv-docs-bot-phase-3-spec.md` (reminders, notices), `context/features/tv-docs-bot-full-descriptions-spec.md` (toggle row), `context/features/quick-buttons-spec.md` (reply keyboard).
Start only after `feature/quick-buttons` is merged and deployed (this work touches `/start`, `telegram.ts` and `messages.ts`).

## Summary

Martin wants the bot to work with no typing and no scrolling:

1. A new day message layout: one button per programme, no numbers, new star icons (replaces the 🔔 / 🔕 row of numbered buttons).
2. An automatic message with today's programmes every workday at 16:00 (Europe/Zagreb), in the same format as the Sunday week digest, with the same star buttons.
3. Every night at 00:00 the bot deletes its old messages (and Martin's own commands and button taps), keeping only the first message with the commands.

Commands stay as a fallback. Nothing here changes ingest, reminder offsets (2 h and 5 min) or the owner-only rule.

## Phase 1: One button per programme (`feature/button-per-programme`)

Day message sketch (example programmes are invented):

```
Danas, 12. 12. · 3 dokumentarca
18:05 · HRT 2 · Tajne starog Rima
★ 19:30 · HRT 1 · Planet oceana
21:00 · HRT 3 · Otok Vis

[ 📖 Cijeli opisi ]
[ ☆ 18:05 Tajne starog Rima ]
[ ★ 19:30 Planet oceana ]
[ ☆ 21:00 Otok Vis ]
```

### Goals

- **Markers:** `STARRED_MARKER = '★'`, `UNSTARRED_MARKER = '☆'` (constants in `src/core/messages.ts`, the only place for them). A starred line starts with "★ ", an unstarred line has no prefix.
- **Text lines have no numbers.** Format: `HH:MM · channel · title (genres) – description`, as today minus the "n. ".
- **Buttons:** one row per programme, label `<marker> HH:MM <title>`, title cut to a named constant (start with 28 characters, `…` when cut). `callback_data` stays `t:<id>`. The toggle row (`x:full` / `x:short`) stays the first row.
- **Same everywhere the day message is built:** `/danas`, `/digest`, the Sunday digest, tap redraws.
- **Other texts that mention the markers** (`TEXT.start`, star toast, `/tjedan` list and its header, empty-list text) say ★ / ☆ with the smallest wording change. "⏰", "🔄", "⚠️" stay.
- **Old messages keep working.** Messages already in the chat have numbered 🔔 / 🔕 (or ✅ / ⭐) buttons. Ids and view come only from `callback_data`; a tap redraws the message in the new layout. No code parses emoji or numbers from text or button labels.
- **Limits:** the 4096-character text limit logic stays; at most 100 buttons per message (a day never gets close; add a guard test).

### Out of scope
New callbacks, other button types, grouping by channel, any change to stars, reminders, D1 or cron.

## Phase 2: Daily digest at 16:00 (`feature/daily-digest`)

### Goals

- **Schedule:** Monday to Friday at 16:00 Europe/Zagreb the Worker sends one message with that day's programmes (same builder and buttons as Phase 1, short view with the toggle row). Weekends: nothing. DST must work (cron is UTC, so check the Zagreb hour, as the Sunday digest does).
- **Cron budget:** the account has 5 cron triggers and uses 2 (`0 * * * SUN`, `* * * * *`). Do NOT add a third: change `0 * * * SUN` to `0 * * * *` (hourly) and decide in code: Sunday 19:00 Zagreb weekly digest, Mon-Fri 16:00 daily digest, hour 0 cleanup (Phase 3), everything else returns immediately with no env or Telegram client.
- **Idempotent:** a retry or a second invocation in the same hour must not send twice. Reuse the weekly digest's mechanism; if it keeps state in D1, add a kind for the daily digest.
- **Empty day:** if there are no programmes, send one short line ("Danas nema dokumentaraca.") so Martin knows the bot is alive (open point, see below).
- **Stale data:** if ingest is not fresh, show the existing stale warning, as the weekly digest does.
- **The Sunday digest stays** and already has star buttons; it gets the Phase 1 layout automatically.

### Out of scope
Sending more than once a day, other times, per-day reminders (reminders are unchanged).

## Phase 3: Message tracking and nightly cleanup (`feature/message-cleanup`)

> Superseded by the feature on branch `feature/message-cleanup` (see `context/current-feature.md`): do not load this phase.

### Goals

- **Track message ids.** New migration `0003_messages.sql`, table with `message_id` (primary key), `kind` (`bot` or `user`), `sent_at`, `keep` (0 or 1). Store only ids and times, never message text. Record the id of every message the bot sends (`sendMessage` must return `result.message_id`) and every message the owner sends (webhook update). Edits (view toggle, star tap) keep the same id and need no write.
- **Kept message:** the reply to `/start` (the message with the commands and the reply keyboard) is stored with `keep = 1`. If Martin sends `/start` again, the newest `/start` reply becomes the kept one and the previous one becomes deletable.
- **Cleanup at 00:00 Europe/Zagreb** (hourly cron, hour 0): select all rows with `keep = 0`, delete them with `deleteMessages` (Bot API, up to 100 ids per call), then remove their rows. Free plan allows 50 subrequests per invocation: process at most a fixed number of chunks per run and leave the rest for the next night.
- **Best effort:** Telegram refuses to delete messages older than 48 hours and ones that are already gone. Such errors are ignored and the rows are removed anyway; rows older than 48 hours are dropped without a call. A failed call must not stop the next chunk, and a Telegram error never throws out of the cron handler.
- **Stars survive.** Deleting a day message does not unstar anything (stars live in D1). Reminders and notices keep working; the next 16:00 message and `/tjedan` show the current state.
- **Messages from before this deploy are unknown** (Telegram has no history listing). They stay until Martin clears the chat once by hand; the kept `/start` reply must then be sent again with `/start`.
- **Idle path:** the minute cron and the hourly non-matching hours stay as cheap as today (no new query on the idle minute run).

### Out of scope
Deleting stars or programmes, other retention times, deleting messages other than the owner's chat.

## Technical notes

- Pure logic (which job runs at a given Zagreb time, chunking ids, keep rule, button label building) in `src/core`; the Worker only does I/O. TypeScript strict, no `any`, no new dependencies.
- Migrations are additive; never edit an applied migration. Tests run on the Node SQLite adapter with the real migrations.
- Never log tokens, secrets or message text. Never touch `.env` and `.dev.vars`.
- CPU on the free plan is 10 ms per request: measure the warm tap, the 16:00 digest run and the cleanup run in `wrangler tail` after each deploy and report cold and warm numbers. A run above 10 ms is a finding to report, not a reason to deploy anything else.

## Testing

- Phase 1: starred line has the ★ prefix and no numbers; one button per programme with label `<marker> HH:MM <title>`, long titles cut with `…`; `callback_data` unchanged; a keyboard with the OLD numbered buttons (🔔 / 🔕 and ✅ / ⭐) still gives the same ids and view and the tap redraws in the new layout; `/tjedan`, `TEXT.start` and the toast use ★.
- Phase 2: the job decision at Mon-Fri 16:00, Sunday 19:00, hour 0 and any other hour, around the DST change; the daily digest is not sent on weekends and not sent twice; empty-day line; idle hours return early.
- Phase 3: ids recorded for bot and user messages; the newest `/start` reply is the only kept one; cleanup deletes everything else in chunks of at most 100; errors from Telegram are ignored and rows removed; rows older than 48 hours dropped without a call; the chunk limit is respected; stars unchanged after cleanup.
- Manual (Martin, own bot) per phase; before commit: lint, typecheck, tests, build.

## Open points for Martin

- Empty day: short "no documentaries" line (default here) or no message at all.
- Delete Martin's own commands and taps too (default here: yes), or only the bot's messages.
- Icons ☆ / ★ (default) or another pair.

## Constraints (don't)

- Don't commit, push, merge or deploy without Martin's approval. Show the plan first, one phase at a time.
- Don't print tokens or secrets. Don't deploy to production without Martin's approval.
