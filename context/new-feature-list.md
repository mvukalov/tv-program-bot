# New Feature List

Ideas that are not in the v1 scope. Nothing here is planned until it moves into `context/features/` as a spec.

## From the spec's "Future ideas" (Dec 2026)

- **Thematic grouping** of documentaries (nature, history, science, art, crime, people, sport). Phase 0: the data has no theme genre for HRT documentaries, and keyword rules on title/description were only ~70% correct. Better approach: classify per SERIES once (series repeat weekly), store it in a `series_theme` table, and show unknown series as "new" with theme buttons so the bot learns.
- **"Follow series" button:** reminders for all future airings of a series (e.g. every "Nacionalni parkovi iz zraka"), plus unfollow.
- **Films** (add `"film"` to `KINDS`), **other channels** (RTL, Nova TV, Doma TV, RTL 2), **weekends**.
  - Note for films (Phase 2 review): the Worker's SQL already filters by `bot.config.json` `kinds`, but `selectForDay`
    (`src/core/digest.ts`) always keeps documentaries only (`isDocumentary`). Adding `"film"` needs `selectForDay` to
    filter by kind (e.g. the stored `kind` or `classify`) and a decision on how films are shown in the digest.

## Mentioned elsewhere in the spec

- Learn `ALWAYS_SHOW` / `ALWAYS_DOC` overrides via Telegram buttons (Classification rule).

## Planned fixes

- **Reminder marker** (Martin, Dec 2026; separate `fix/reminder-marker` after Phase 3 is merged): a starred programme
  shows 🔔 instead of ✅, both as the line prefix in the message text and on its button; an unstarred programme has 🔕
  on its button and no marker in the text line. `callback_data` does not change. Check every place that uses ✅
  (`buildDayMessage`, `keyboardFor`, `/tjedan`, tests), and make sure no code parses ✅ out of the message text.
- **Ingest retry** (Martin, Dec 2026): in `scripts/ingest.ts`, retry a pair's POST once on a 5xx or Cloudflare error
  1102 (Worker exceeded its resource limits) before giving up. Safe because the upsert is idempotent.
