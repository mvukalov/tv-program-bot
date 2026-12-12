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

- **Ingest retry** (Martin, Dec 2026): in `scripts/ingest.ts`, retry a pair's POST once on a 5xx or Cloudflare error
  1102 (Worker exceeded its resource limits) before giving up. Safe because the upsert is idempotent.
- **Flaky timeout in `test/prune.test.ts`** (Martin, Dec 2026, found in `feature/button-per-programme`): "matches every
  15 minutes through 2026, one programme per payload, with neighbours stored" sometimes exceeds Vitest's default
  5000 ms timeout in a full parallel run. No assertion fails. Likely remedy: an explicit timeout for this test, or fewer
  steps that still cover both DST changes.
- **Idempotent card taps** (Martin, Dec 2026, branch `fix/idempotent-card-taps`, right after `feature/programme-cards`):
  when the same programme is on two cards (e.g. from `/danas` and `/digest`), a tap on the stale "☆ Spremi u favorite"
  card removes the star, because the tap toggles. Fix: cards carry explicit set / unset actions in `callback_data`, so a
  tap always does what its button says.
  - In the same fix, align the wording (replaces the earlier marker wording follow-up): `TEXT.start` says "Označi ⭐"
    while the card button says "Spremi u favorite".
- **Skipped line inside `/danas`** (Martin, Dec 2026): the line about left-out programmes ("Još N emisija nije
  prikazano …") mentions `/danas` even when it is shown inside `/danas`.
