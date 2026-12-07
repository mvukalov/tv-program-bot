# Current Feature: TV Documentaries Telegram Bot - Phase 0b

## Status

In Review

## Spec file

context/features/tv-docs-bot-spec.md

## Phase

Phase 0b - verification gate (do first, no bot code)

## Goals

- [x] Add HRT 3 (site_id `276771368111`) to a copy of the channels file and run the grabber for 7 days. Report: does it have data, documentaries (category `Dokumentarni`), descriptions, genres, duration?
- [x] Create a throwaway GitHub Actions workflow (`workflow_dispatch` only) that runs the grabber for ONE day for HRT 1, HRT 2 and HRT 3 on a GitHub-hosted runner, to find out whether the unofficial MaxTV API works from a data-center IP.
- [x] Write the report to `PHASE0B_FINDINGS.md`. If Actions is blocked: stop and propose alternatives (run the grabber on Martin's own computer, or another source).
- [ ] Do not continue to Phase 1 without Martin's decision.

## Notes

- No bot code in this phase. The local prototype in `src/` stays untouched.
- Channels in scope: HRT 1 (`274913832105`), HRT 2 (`276770344331`), HRT 3 (`276771368111`, unverified). HRT 4 is out of scope.
- Be polite to the MaxTV API: one 7-day run for HRT 3 (it can be combined with HRT 1/2 in the same run), one manual dispatch of the Actions workflow. No repeated or parallel runs. The grabber sends up to 25 parallel details requests per channel-day (see `PHASE0_FINDINGS.md`).
- The grabber clone lives in `_scratch/epg` (gitignored). Work there, do not edit it as project code.
- The Actions test needs a GitHub repo with a remote, and the workflow file must be pushed to run. There is no git repo yet: creating the repo, the visibility (public/private) and pushing the workflow need Martin's approval. The spec's open question on public vs private repo affects this phase.
- Do not upload the grabbed EPG data as a public artifact or log it in full (no public redistribution). Log only counts and a few sample lines.
- Branch, if the workflow is committed: `feature/tv-docs-phase-0b` (throwaway, per the spec).
- Reference facts: `PHASE0_FINDINGS.md` (7-day horizon, UTC times, ~17% duplicates, no errors from a home IP).
- Open questions in the spec that touch this phase: "3 HRT programs" = HRT 1/2/3 (HRT 4 excluded)? Public vs private GitHub repo?
- Decisions during start (7 Dec 2026): repo bootstrapped (git init, `chore: initial project setup` on main, private GitHub repo `mvukalov/tv-program-bot`). Grabber run for HRT 1+2+3 (7 days) approved. Workflow got an extra branch-limited `push` trigger (deviation from "workflow_dispatch only", approved) and the branch was pushed once to start run 47897953087.
- Result: Actions works from a GitHub runner (same counts as home, 0 errors). Descriptions endpoint from GitHub not proven directly; Phase 1 should log the description share.
- Open for Martin (see `PHASE0B_FINDINGS.md`): 45-min threshold splits series (Dugi vikendi, Omiljena odredišta); documentary films excluded as films; delete `epg-probe.yml` before or after merge.

## History

<!-- Completed features and phases, oldest first. Append only. -->
