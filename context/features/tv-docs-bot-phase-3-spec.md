# Feature: TV Documentaries Telegram Bot - Phase 3 (reminders and change notices)

Status: Not Started
Branch: `feature/tv-docs-phase-3`, conventional commits, PR + green CI, squash merge only with Martin's approval.
Parent specs: `context/features/tv-docs-bot-spec.md`, `context/features/tv-docs-bot-phase-2-spec.md` (stars, Telegram client, `planDigest` pattern).

## Summary

Starred programmes get two reminders: 2 hours and 5 minutes before the start. If MaxTV shifts a starred programme by a few
minutes (it does, 1-6 min between days), the star moves to the shifted twin automatically and Martin is told. If a starred
programme disappears from the schedule, Martin is told and the star is removed. This is the main reason the bot exists.

## Decisions already made (do not reopen)

- A shifted starred programme: the star MOVES to the new programme automatically AND Martin gets a notice (both).
- A programme starred less than 2 hours before its start: the 2-hour reminder is skipped, the 5-minute one still goes out.
- Reminders only for starred programmes, only the two fixed offsets (120 and 5 minutes), Mon-Fri programmes as today.

## Goals

1. **Every-minute cron.** Add a second cron trigger `* * * * *` (Workers Free allows 5). The `scheduled` handler dispatches on
   `controller.cron`: the existing `0 * * * SUN` stays the Sunday digest, the new one runs `runReminders`.
   Check Cloudflare docs for the exact `scheduled` event shape before coding.
2. **Pure planning in `src/core`.** `planReminders({ now, upcomingStarred, notices })` returns what to send and what to mark;
   each upcoming starred programme carries `handled`, the kinds already sent or skipped (`reminded_*_at` not NULL).
   `now` is a parameter. No I/O in core. Worker glue only executes the plan (same split as `planDigest`).
3. **Reminder rules** (`kind` is 120 or 5):
   - due when `now >= start - kind minutes` and `now < start`;
   - grace: a reminder that is more than 15 min (kind 120) or 3 min (kind 5) overdue is marked skipped and NOT sent
     (a missed cron must not produce a stale "in 2 hours" at 5 minutes before);
   - kind 120 is skipped (marked) when the programme was starred after `start - 120 min`; the star time is the existing
     `starred.created_at` (no new column);
   - each (programme_id, kind) is sent at most once, tracked in the existing `starred.reminded_2h_at` / `reminded_5m_at`
     columns (no `reminders` table). Reserve first with `UPDATE starred SET reminded_xx_at = ? WHERE programme_id = ?
     AND reminded_xx_at IS NULL`, send only if `changes = 1`; if the Telegram send throws, set the column back to NULL so
     the next minute retries inside the grace window. A skipped reminder is recorded the same way (time written, nothing sent).
4. **Texts** (Croatian, one line each, `TEXT` in `src/core/messages.ts`):
   - 120: "⏰ Za 2 sata: 21:40 · HRT 3 · Title"
   - 5: "⏰ Za 5 minuta: 21:40 · HRT 3 · Title"
   - moved: "🔄 Termin pomaknut: Title, 21:40 → 21:42 (HRT 3). Zvjezdica je prebačena."
   - vanished: "⚠️ Maknuto iz rasporeda: Title (HRT 3, 21:40). Zvjezdica je uklonjena."
   Times in Europe/Zagreb. Messages go to the owner chat only.
5. **Shift matching during ingest sync** (`src/core/prune.ts` + `/ingest`): when a (channel, Zagreb day) pair is synced, for each
   starred programme of that pair that is NOT in the incoming data:
   - find a twin among the incoming rows: same channel, same normalized title, start within 10 minutes, nearest wins;
   - twin found: move the star to the twin (delete old star, insert new, keep `starred_at`), copy `created_at` and both
     `reminded_*_at` values to the new star row (so an already sent 2-hour reminder is not sent again), delete the stale old programme row,
     record a `moved` notice;
   - no twin AND the pair was synced with data (the 50% guard did not trigger): record a `vanished` notice, remove the star and
     the stale row;
   - the existing protections stay: the 50% guard, DST-safe day ranges, starred rows are never pruned silently.
   Past programmes (already started) are not matched and not announced.
6. **Notices are queued, not sent from `/ingest`.** `/ingest` only writes rows into `notices(id, kind, payload, created_at, sent_at)`
   (cheap, keeps the ingest CPU as it is). `runReminders` sends pending notices first, then reminders, and marks them sent.
7. **Cheap when idle.** The every-minute run must start with one D1 round trip: one `db.batch` with two indexed queries,
   starred upcoming programmes (next 2 h 15 min) and pending notices, and return immediately when there is nothing. No Telegram client is built in that case.
8. **Logging.** One line per run only when something happened: counts and kinds, never titles, tokens or chat ids.

## Trade-offs

- A "vanished" notice is sent only for a (channel, Zagreb day) pair that has at least one row in the payload and passed
  the 50% share guard. A starred programme that is still on air but no longer passes rule 1 or the classification
  (e.g. MaxTV changed its category or moved it out of the 16-24 h window) is not in the payload either, so it looks
  vanished: the star is removed and Martin gets a notice. Accepted: rare, and the notice makes it visible.
- Reminders and notices are sent at most once. The run reserves a step in D1 before sending; if the Worker dies or is
  stopped between the reservation and the send (or the release after a failed send fails too), that reminder or notice
  is recorded as sent and never arrives. Accepted: rare, and the alternative (send first, mark after) risks duplicates.
- A queued notice whose stored payload does not parse (not something `/ingest` writes) is marked skipped (`malformed`)
  and not sent, so it cannot block the queue. Not in the original goals; logged only as a skip count.

## Out of scope (do not build)

- Snooze or dismiss buttons, configurable offsets, reminders for non-starred programmes.
- Notices for programmes that are not starred, weekend programmes, or new programmes appearing.
- Changes to the Sunday digest, the view toggle, the commands or the ingest schedule.
- Retrying notices forever: a notice older than 24 h is marked skipped.

## Technical notes

- Pure logic in `src/core` (`reminders.ts`, extend `prune.ts` for twin matching, texts in `messages.ts`).
  Worker glue in `src/worker/reminders.ts` and the `scheduled` dispatch in `src/worker/index.ts`.
- Reuse the minimal Telegram client; no grammY in the Worker. No new dependencies.
- New migration `0002` with the `notices` table only (reminder state lives in the existing `starred` columns). Idempotent, applied locally and remotely
  with Martin's approval.
- Keep to Workers Free: the every-minute run is 1,440 invocations a day; avoid anything heavier than one query when idle.
- TypeScript strict, no `any`, functions small and typed.

## Testing

- Vitest, pure logic (fixed `now`, no clock reads):
  - 120 reminder due, not due yet, overdue beyond grace (skipped), already sent (not repeated);
  - 5 reminder due, overdue beyond grace;
  - starred less than 2 h before start: 120 skipped, 5 still sent;
  - both reminders for one programme across consecutive minutes, each exactly once;
  - twin matching: within 10 min, nearest of two candidates, different title (no match), other channel (no match);
  - moved: star moves, reminders carried over (no duplicate 120 after the move), `moved` notice recorded;
  - vanished: notice recorded, star and stale row removed; 50% guard case: nothing announced;
  - notice older than 24 h skipped; idle run does one query and sends nothing.
- Worker tests with a D1 over `node:sqlite` (`test/d1Sqlite.ts`) and a fake Telegram client: reserve-then-send
  (`UPDATE ... WHERE ... IS NULL`), release (back to NULL) when the send throws, retry next minute, a lost race sends nothing.
- Manual (Martin, own bot): star a programme about 2 h 5 min ahead and watch both reminders arrive; star one less than 2 h ahead
  and confirm only the 5-minute reminder arrives.
- Before commit: lint, typecheck, tests, build. After deploy, `wrangler tail`: report `cpuTime` for an idle minute, a minute with a
  reminder (cold and warm) and a cold `/ingest` for one pair. Limits: idle at or below 3 ms, others at or below 10 ms.
  Report the result before the PR.

## Constraints (don't)

- Don't commit, push or merge without Martin's approval. Show the plan first.
- Don't print tokens, secrets or the chat id. Log counts and error names only.
- Don't change the Phase 2 behaviour of `/ingest` beyond the twin matching and notice queue.
- No deploy to production without Martin's approval.
