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

## To check

- **Duplicate "Izvanzemaljci: Ponovno otvoreni dosjei"** (found in the full-descriptions review, Dec 2026): the D1 backup
  of 2026-12-08 08:44 had it twice on HRT 3 on 2026-12-10, at 21:40 and 21:42 Zagreb (same title and description).
  The backup predates the Phase 2 sync cleanup (31 stale rows), so it is probably a stale row. After the next daily
  ingest, check D1 for programmes with the same channel and title starting within a few minutes; if it is still there,
  look at dedupe (`src/core/dedupe.ts`) and the sync by (channel, Zagreb day).
