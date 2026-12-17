# Single-message schedule (list view with day tabs)

Replaces the per-programme cards (PR #10–#13) for `📆 Danas`, `📅 Tjedan`, `/danas`, `/digest` and the Sunday digest.
A whole day is ONE message that is edited in place. Day tabs switch the day, buttons in the list star a programme or open its description. The favourites view (`⭐ Favoriti`, `t:`/`x:` callbacks) is NOT touched.

## Why

- 31 messages per week digest is too much to scroll; the user wants short entries in one message.
- One message per request also removes the send-cap/subrequest pressure (send queue no longer needed for the digest).
- Message log, nightly cleanup and "navigate instead of resend" (PR #14) stay and are reused.

## Message layout

List view (parse_mode HTML, heading bold, hint italic, all dynamic text escaped):

```
<b>ČETVRTAK, 17. 12.</b>
5 dokumentaraca · 16–24 h
<i>Tapni naslov da ga spremiš u favorite. Opis otvara cijeli opis.</i>
```

Keyboard, in this order:
1. One row per programme, two buttons: `[<marker> HH:MM <title>]` (callback `s:<id>` if not starred, `u:<id>` if starred) and `[Opis]` (callback `v:<id>`). Marker is `⭐` when starred, `☆` otherwise. Title is truncated for the button label (named constant, about 32 chars, ends with `…`).
2. Last row: day tabs `Pon Uto Sri Čet Pet`, only days that have data in the window. The selected day is marked with a dot, e.g. `• Čet`. Callback `d:<YYYY-MM-DD>` (Europe/Zagreb date).

Empty day: plain text `Nema dokumentaraca.` plus day tabs if other days exist (for `/danas` with no programmes at all keep the current plain message without keyboard).

Detail view (edit of the same message, same parse mode):

```
<b>17:05 · HRT 1 · Život oceana</b>
Nije u favoritima            (or: Spremljeno u favorite)

<full description, at most CARD_DESC_MAX_CHARS, escaped>
```

Keyboard: `[⭐ Spremi u favorite]` (or `[☆ Ukloni iz favorita]` when starred; callbacks `s:<id>` / `u:<id>`) and `[← Natrag na popis]` (callback `b:<YYYY-MM-DD>` of the programme's day). If the programme has no description, omit the description part only.

## Behaviour

- **Star tap in the list** edits only the keyboard (marker flips), answers with toast `⭐ Spremljeno u favorite` / `Uklonjeno iz favorita`. Reuse `decideCardTap` and the existing idempotent semantics: `s:` on an already starred programme changes nothing (reminder state preserved), `u:` always unstars, a programme that already started gives toast `Već je počelo` and the view is redrawn without the star.
- **Star tap in the detail view** edits the text status line and the star button, stays in the detail view.
- **`v:<id>`** edits the message into the detail view. **`b:<date>`** and **`d:<date>`** edit it into the list view of that day. These never write to D1.
- Telegram answers `message is not modified` (400) when the content is identical (for example a repeated day-tab tap): treat as success, only answer the callback.
- Missing programme (pruned): toast `Emisija više ne postoji`, no edit.
- A star/open tap on an OLD message that has neither a `d:` nor a `b:` button (legacy card or old list message) answers with a short stale toast (`Ova poruka je zastarjela, otvori raspored ponovno`) and does not edit. Remove the card building code once nothing uses it.
- The current view is derived from the message's own keyboard and the callback data. No view state in D1.

## Entry points

- `📆 Danas` / `/danas`: one message, today selected. `scope = 'day'`.
- `📅 Tjedan` / `/digest`: one message with the week's tabs. Selected day is today if it is in the window, otherwise the next day with data. `scope = 'week'`.
- Sunday digest (cron): one message for the coming week, Monday selected.
- Second tap of Danas/Tjedan (existing PR #14 logic) keeps working: if the logged view message for the same scope and date exists, send the short navigation message as a reply to it instead of resending. Text (HTML, bold line first):

```
<b>↑ ↑ ↑ Raspored je gore ↑ ↑ ↑</b>
Tapni plavi citat iznad i chat skoči na njega.
```

  For the week use `Tjedni raspored je gore` in the bold line. A 400 on the reply (target deleted) falls back to sending the view again, as now.
- Log the view message in `messages` like the old heading messages (reuse the existing kind for the first message of a scope/date). Cards are no longer sent.

## Technical constraints

- Telegram: one inline keyboard allows at most 100 buttons and 8 per row; callback_data at most 64 bytes. Cap the list at 40 programmes per day and add a final line `Prikazano prvih 40.` if exceeded.
- Edits now need `parse_mode: 'HTML'`; escape every dynamic string (`escapeHtml`) and keep the description plain text inside the HTML message.
- Per tap: one D1 read batch (programmes of the day, starred ids), one Telegram edit, one answerCallbackQuery. Per Sunday cron: one send plus the message-log batch. Recount the subrequest budget and keep the pinned worst-case tests; remove `MAX_MESSAGES_*`, `planCards`, the skipped line and the temporary-cap comments if nothing uses them.
- Keep new strings in `src/core/messages.ts` (TEXT) and callback parsing in one place with the existing 64-byte check.
- No new dependencies. Pure view-building functions live in `src/core` and are unit tested; Telegram calls stay in `src/worker`.

## Out of scope

- The `⭐ Favoriti` view and `/tjedan` starred list, reminders, ingest.
- Pinned message, Mini App, weekend window, send queue.
- Changing the nightly cleanup time or rules.

## Testing

- View builder: heading, hint, list rows, marker states, title truncation, day tabs with selected day, empty day, over-40 truncation, 64-byte callbacks.
- Handlers: star in list (set, unset, repeated, started, missing), star in detail, `v:`, `b:`, `d:`, not-modified 400, stale legacy message.
- Entry points: Danas, Tjedan (today in window / not in window), Sunday digest sends exactly one message, second tap navigation and the 400 fallback.
- Subrequest budget tests updated. Lint, typecheck, test, build must pass. Update `README.md` and `context/project-overview.md`.
