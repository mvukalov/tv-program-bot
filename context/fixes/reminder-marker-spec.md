# Fix: Reminder marker (🔔 / 🔕 instead of ✅ / ⭐)

Status: Not Started
Branch: `fix/reminder-marker`, conventional commits (`fix:`), PR + green CI, squash merge only with Martin's approval.
Parent specs: `context/features/tv-docs-bot-phase-2-spec.md` (stars, message rebuild), `context/features/tv-docs-bot-full-descriptions-spec.md` (toggle row), `context/features/tv-docs-bot-phase-3-spec.md` (reminders).

## Summary

A starred programme now gets reminders, so the marker should say that. Today a starred programme shows "✅" (text prefix and
button) and an unstarred one shows "⭐" on its button. Replace the markers: a starred programme is 🔔, an unstarred one is 🔕.
Nothing else changes.

## Goals

- **Day message text:** a starred programme's line starts with "🔔 " (was "✅ "). An unstarred line has no marker, as today.
- **Star buttons:** starred shows "🔔 n", unstarred shows "🔕 n" (was "✅ n" and "⭐ n"). `callback_data` is unchanged (`t:<id>`).
- **One place for the markers.** Define the two markers as named constants in `src/core/messages.ts` and use them everywhere
  (text, buttons, `/tjedan`, tests). No emoji literals for this meaning anywhere else.
- **Other texts that mention the old markers** (`TEXT.start`, star toasts, `/tjedan` list, anything found by searching for "⭐" and
  "✅" in `src` and `test`) are updated to say 🔔 / 🔕 where they mean the star, with the smallest wording change. Reminder lines
  keep "⏰", change notices keep "🔄" and "⚠️".
- **Old messages keep working.** Messages already in the chat still have "✅" and "⭐" buttons. Taps on them must work as before
  (ids and view come from `callback_data`, never from the emoji), and the redrawn message uses the new markers.

## Out of scope (do not build)

- New callbacks, a different toggle row, new reminder offsets, changing the short or full view, or any change to `callback_data`.
- Rewording texts beyond the marker.
- Any change to ingest, cron, reminders or D1.

## Technical notes

- Pure change in `src/core/messages.ts` plus the places that use the markers. `src/worker` should need no logic change.
- No code may parse the emoji out of message text or button text: `idsFromKeyboard` and `modeFromKeyboard` go by `callback_data`.
  Check that this is true after the change.
- No new dependencies, no D1 changes, no schema changes. TypeScript strict, no `any`.
- The Node prototype (`src/app/main.ts`) must still compile.

## Testing

- Vitest, update the existing expectations that contain "✅" or "⭐" (messages, stars, view-toggle, telegram-worker) and add:
  - starred line has the 🔔 prefix, unstarred has none; starred button "🔔 n", unstarred "🔕 n";
  - a keyboard with the OLD buttons ("✅ n" / "⭐ n", same `callback_data`) still gives the same ids and view, and a tap on it
    redraws with the new markers;
  - `/tjedan` and `TEXT.start` use the new markers.
- Manual (Martin, own bot): `/danas` and `/digest`, tap 🔕 to star and 🔔 to unstar, toggle the view, tap a button on an OLD message.
- Before commit: lint, typecheck, tests, build. After deploy, one warm tap check in `wrangler tail` (cpuTime at or below 10 ms);
  no other measurement is needed because no logic changes.

## Constraints (don't)

- Don't commit, push or merge without Martin's approval. Show the plan first.
- Don't print tokens or secrets. Don't deploy to production without Martin's approval.
