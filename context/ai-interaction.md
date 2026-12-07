# tv-program-bot: AI Interaction

Developer = architect, Claude = executor. Martin decides what is built and why; Claude implements within the constraints.

## Roles

- **Martin:** decisions, requirements, architecture, approval of every change, commit, push and merge. Every decision must be explainable, so Martin reads every PR.
- **Claude Code:** research, implementation, tests, lint/typecheck/build, git (see Git below), review.
- **Claude in chat:** advice, specs, reviews. Does not write to the repo.

## Communication

- Code, comments, commits, docs: English. Bot messages: Croatian. Conversation with Martin: Croatian.
- Be concise. State what changed and why; do not narrate every step.
- If requirements are ambiguous, ask before building.
- Plan first, implement second, for anything non-trivial. Show the plan and wait for approval.

## Workflow

Per feature or phase: `/feature load <spec>`, `/feature start`, manual test (Telegram on my own bot, `wrangler dev`, manual cron trigger), `/feature test`, `/feature review`, fix, `/feature explain` if needed, `/feature complete`. One feature or phase per session; summarise into `current-feature.md`, then `/clear`.

Specs live in `context/features/`; large features are split into phases. The spec is the source of truth.

## Git

- One branch per feature, phase or fix: `feature/<name>`, `fix/<name>` (the spec may prescribe the name, e.g. `feature/tv-docs-phase-1`).
- Conventional commits: `feat:`, `fix:`, `chore:`, `test:`, `docs:`, `refactor:`.
- `feature/` and `fix/` branches: committing, pushing and merging happen only inside `/feature complete`. Approving its step 2 is Martin's approval for the whole sequence. `/feature load` records the spec path as "Spec file"; if that file is still untracked, complete lists it as `Spec (docs): <path>` and commits it with the feature. Any other untracked file is only a warning and is committed only if Martin approves it by name.
- `chore/` and `docs/` branches (changes outside a loaded feature): commit, push and open the PR only after Martin's explicit approval of the diff. The merge runs through `/feature complete`.
- Never commit before the quality gate passes (missing scripts reported as `NOT SET UP YET (skipped)`).
- No "Generated with Claude" or co-author lines in commits or PRs.
- PR description: what, why, how to test, evidence (gate lines, tests, manual Telegram check). Squash merge only, after green CI (or the local gate when no CI exists), then delete the branch.

## Rules for code changes

- Minimal changes. Do not touch unrelated code.
- No refactors or "nice to have" features that are not in the spec.
- Follow existing patterns; consistency beats preference.
- Ask before large refactors, architectural changes or new dependencies.
- Never delete files without asking.
- Keep `src/core` pure.
- Never run the EPG grabber or call the MaxTV API without asking; never call the Telegram API with real secrets from Claude.

## When stuck

After 2-3 failed attempts, stop. Explain the problem, what was tried and why it failed, and ask for a decision. No random fixes.

## Research

For unfamiliar or complex areas: research, then plan, then implement. Use Context7 for current library docs (Hono, grammY, Wrangler, D1); do not assume APIs for recent versions. Check free-tier limits on the official pages. Research tasks write only to `docs/`.

## Review

Periodic review for security, free-tier limits, logic and consistency with patterns (`code-scanner`, `refactor-scanner`). Findings are not automatically true: verify each one before acting. Sub-agents are used only for larger or specialised work.

## Context hygiene

Check `/context` regularly. Do not let it approach the limit mid-fix. Prefer a summary plus `/clear` over `/compact`.
