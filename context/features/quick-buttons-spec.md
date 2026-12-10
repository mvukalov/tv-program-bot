# Feature: Quick buttons (persistent keyboard)

Status: Not Started
Branch: `feature/quick-buttons`, conventional commits (`feat:`), PR + green CI, squash merge only with Martin's approval.
Parent specs: `context/features/tv-docs-bot-phase-2-spec.md` (commands, day message), `context/features/tv-docs-bot-phase-3-spec.md` (starred list).
Start only after `fix/reminder-marker` is merged and deployed.

## Summary

Martin does not want to type commands or scroll up to find them. Add a persistent reply keyboard under the message field with
three buttons that run the existing commands:

| Button | Runs | Existing behaviour |
|---|---|---|
| `📅 Tjedan` | `/digest` | overview of the next 5 workdays |
| `📆 Danas` | `/danas` | today's programmes that have not started yet (16:00-23:59) |
| `🔔 Favoriti` | `/tjedan` | starred programmes that have not ended yet, all dates in D1 |

No new views, no new queries. Commands keep working as a fallback.

## Goals

- **Reply keyboard**: `ReplyKeyboardMarkup` with one row of three buttons, `is_persistent: true`, `resize_keyboard: true`,
  `input_field_placeholder` optional. Labels are named constants in `src/core/messages.ts` (like the 🔔/🔕 markers).
- **When it is sent**: with the `/start` reply (that message has no inline keyboard, so it can carry the reply keyboard).
  A message can have only one `reply_markup`, so the day messages (inline stars) and the Sunday digest do NOT carry it. Once
  sent, Telegram keeps the keyboard in the chat until it is removed.
- **Routing**: a text message from the owner that exactly equals one of the three labels (after `trim`) is routed to the same
  handler as the matching command. Any other text keeps today's behaviour (the "unknown" reply).
- **Owner only**: same owner check as for commands; other chats are ignored as today.
- **Pure routing**: the label to command mapping lives in `src/core` (pure, unit tested); the Worker only sends the keyboard.
- **Texts**: `TEXT.start` gets one short line saying the buttons are below the field; wording change limited to that.

## Out of scope (do not build)

- New views, a day picker, a favourites list with inline buttons, `setMyCommands` menu, removing or hiding the keyboard.
- Any change to `callback_data`, stars, reminders, ingest, cron or D1.
- Sending the keyboard with the cron digest or reminders.

## Technical notes

- Telegram sends a tap on a reply-keyboard button as a plain text message equal to the button label. Match the constant, not
  a copy of the string. Do not parse emoji out of text for anything else.
- `allowed_updates` already includes `message`; check, do not change unless needed.
- CPU: the label check is one string comparison before command routing. The idle cron path must not change. Verify warm tap
  and message handling stay at or below 10 ms in `wrangler tail`.
- TypeScript strict, no `any`, no new dependencies, no D1 or schema changes.
- The Node prototype (`src/app/main.ts`) must still compile; it may ignore the keyboard.

## Testing

- Vitest: label to command mapping for all three labels, with surrounding whitespace; other text and near-miss labels
  (different case, missing emoji) fall through to "unknown"; the `/start` reply includes the reply keyboard with the three
  labels in order; `reply_markup` shape (`is_persistent`, `resize_keyboard`); non-owner taps are ignored; existing command
  tests unchanged.
- Manual (Martin, own bot): send `/start`, see three buttons under the field, tap each one, confirm output equals the matching
  command; confirm star taps on day messages still work.
- Before commit: lint, typecheck, tests, build. After deploy: one warm button tap in `wrangler tail`, cpuTime at or below 10 ms.

## Open points for Martin

- The label `📅 Tjedan` runs `/digest`, while the command `/tjedan` shows favourites. Confusing names; leave as is, or rename
  the commands in a later fix.

## Constraints (don't)

- Don't commit, push or merge without Martin's approval. Show the plan first.
- Don't print tokens or secrets. Don't deploy to production without Martin's approval.
