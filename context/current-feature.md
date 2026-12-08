# Current Feature

## Status

Not Started

## Spec file

<!-- Repo-relative path of the loaded spec. Filled by /feature load, used by /feature complete. -->

## Phase

<!-- Loaded phase of a phased spec, or none. Filled by /feature load. -->

## Goals

<!-- Goals of the loaded feature or phase as checkable bullets. Filled by /feature load. -->

## Notes

<!-- Constraints, branch name, does-not-include items, open questions. Filled by /feature load. -->

## History

<!-- Completed features and phases, oldest first. Append only. -->

- **TV Documentaries Telegram Bot - Phase 0b** - HRT 3 verified (7 days, full descriptions); MaxTV API works from a GitHub-hosted runner; spec updated (documentary beats film, Portillo in ALWAYS_DOC, description-share warning in Phase 1) (PR #1)
- **TV Documentaries Telegram Bot - Phase 1** - Worker `POST /ingest` (Bearer, Zod, rule 1, classification, idempotent D1 upsert), D1 schema, daily ingest workflow with description-share warning and one POST per Zagreb day (Workers Free CPU: 8 ms cold, 3-4 ms warm after minify, zod/mini, faster isInWindow), oxlint and CI (PR #2)
- **TV Documentaries Telegram Bot - Phase 2** - Sync by (channel, Zagreb day) in `/ingest` (50% guard, starred protected, 31 stale rows cleaned), ingest script sends one POST per (channel, day); `/telegram` with a minimal fetch client instead of grammY (owner only, constant-time secret), `/start` `/danas` `/tjedan` `/digest`, star toggle with in-place edit; Sunday digest cron `0 * * * SUN` via pure `planDigest`; Workers Free CPU: Telegram 5-9 ms, cold star tap 14 ms accepted (monitor ~2026-12-15), cold ingest 10 ms (PR #3)
