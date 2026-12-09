# Feature: Full descriptions toggle (small follow-up to Phase 2)

Status: Not Started
Do after Phase 2 is merged. Branch: `feature/tv-docs-full-descriptions`, conventional commits, PR + green CI, squash merge only with Martin's approval.
Parent specs: `context/features/tv-docs-bot-spec.md`, `context/features/tv-docs-bot-phase-2-spec.md` (Telegram UX, star toggle, message rebuild).

## Summary

Digest and `/danas` messages show each programme's description cut to about 100 characters ("..."). Add ONE button at the bottom of every
day message that switches the whole message between the short view and a full-description view, and back. No new state is stored:
the message is simply redrawn, the same way it is already redrawn after a star toggle.

## Goals

- **Toggle button:** every day message that has programmes gets one extra keyboard row after the star rows, with one button.
  Short view shows "📖 Cijeli opisi", full view shows "📄 Kraće". Days without programmes have no keyboard and no toggle.
- **Callback data:** `x:full` (switch to the full view) and `x:short` (switch back), `x:` prefix next to the existing `t:` star prefix.
  Well under Telegram's 64-byte limit. The programme ids still come from the star buttons of the same message (`idsFromKeyboard`).
- **Mode lives in the keyboard:** the current view is read from the toggle button itself (`x:short` present means the message is in full view).
  The star toggle handler must keep the current view when it redraws the message (a star must not reset full to short, and the reverse).
- **Full view building (`buildDayMessage`):** show the whole description, no 100-character cut. If the text would exceed Telegram's 4096 limit,
  shorten the descriptions evenly to a computed per-item budget BEFORE any item is dropped; keep the existing fallbacks (drop descriptions,
  drop items with a footer) only as the last resort. Numbering and star buttons are unchanged.
- **Same behaviour for `/danas` and `/digest`.** The Sunday cron digest sends the short view.
- **Callback rules (already in Phase 2):** owner-only, `answerCallbackQuery` always (toast text "Cijeli opisi" / "Kraće"),
  swallow only the exact "message is not modified" error, other errors are rethrown and logged without the token.

## Out of scope (do not build)

- Per-item "info" buttons or separate messages per programme.
- Remembering the view as a user preference, or a config value for the description length.
- Changing the short view, the digest schedule, reminders or anything in the ingest.

## Technical notes

- Pure logic in `src/core/messages.ts` (view mode parameter on `buildDayMessage`, keyboard with the toggle row, `modeFromKeyboard`,
  `toggleCallbackData`). Worker glue only in `src/worker/telegram.ts` (new callback branch for the `x:` prefix).
- No new dependencies. No D1 changes. No schema changes.
- Keep functions small and typed (TypeScript strict). No `any`.

## Testing

- Vitest, pure logic:
  - full view contains the complete description; short view is unchanged from today;
  - over-limit day: descriptions are evenly shortened first, no item is dropped while a budget exists, the text stays within 4096;
  - toggle button text and callback data for both views; no toggle on an empty day;
  - `modeFromKeyboard` and `idsFromKeyboard` still return the programme ids in order when the toggle row is present;
  - star toggle keeps the view (short stays short, full stays full), and view toggle keeps the stars.
- Manual (Martin, own bot): `/danas` and `/digest`, tap the toggle both ways, tap a star in the full view, check a long day (Wednesday-sized).
- Before commit: lint, typecheck, tests, build. After deploy, `wrangler tail` for the toggle request: `cpuTime` must stay at or below 10 ms
  (report cold and warm values).

## Constraints (don't)

- Don't commit, push or merge without Martin's approval. Show the plan first.
- Don't print tokens or secrets. Log counts and error names only.
