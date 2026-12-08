# tv-program-bot

Personal, single-user Telegram bot: every Sunday evening it lists the documentaries on HRT 1/2/3 for the coming weekdays, I star the ones I want, and it reminds me 2 hours and 5 minutes before each starts. Free tier only. Developer = architect (Martin), Claude = executor.

## Read before working

@context/project-overview.md
@context/coding-standards.md
@context/ai-interaction.md
@context/current-feature.md

Also relevant when the task touches them:

- `context/features/tv-docs-bot-spec.md`: the spec and source of truth (scope, classification rule, architecture, phases)
- `PHASE0_FINDINGS.md`: verified facts about the EPG data source (horizon, UTC times, duplicates, request volume)
- `context/new-feature-list.md`: ideas that are NOT in scope
- `context/features/`, `context/fixes/`, `context/research/`: specs and research tasks

## Repo layout

```
src/core        pure TypeScript: parsing, dedupe, classification, time/window, digest, reminders, messages
src/app         local Node prototype runtime (long polling, JSON state file), replaced by the Worker in Phase 1-3
src/worker      Cloudflare Worker (Hono, D1), own tsconfig with generated Worker types
scripts/        Node scripts run by GitHub Actions (ingest.ts)
migrations/     D1 migrations (Wrangler)
epg/            grabber channel list for the ingest workflow
test/           Vitest unit tests (*.test.ts) and shared helpers
context/        project knowledge and specs
_scratch/       gitignored: cloned iptv-org/epg grabber and its output, never edited as project code
.claude/        skills and agents
```

## Commands

Package manager is npm. Run from the repo root.

```
npm run dev        # local Node prototype (needs .env, see .env.example)
npm run typecheck  # tsc --noEmit
npm test           # vitest run
npm run lint       # oxlint (.oxlintrc.json)
npm run build      # wrangler deploy --dry-run --outdir dist
```

Quality gate before every commit: lint, typecheck, test, build. A script that does not exist yet is reported as `NOT SET UP YET (skipped)` and does not block; a script that exists must pass.

## Critical rules

- English for code, comments, commits, docs. Bot messages to the user: Croatian. Conversation with Martin: Croatian.
- No commit, push or merge without Martin's approval. `feature/` and `fix/` branches: only inside `/feature complete`; approving its step 2 covers the whole sequence (commit, push, PR, merge), including the loaded spec if it is still untracked. Any other untracked file is committed only if Martin approves it by name.
- `chore/` and `docs/` branches: commit, push and PR only after Martin approves the diff; the merge runs through `/feature complete`.
- All work goes through PRs. Squash merge only, after green CI (or the local gate when no CI exists).
- Conventional commits. **No** "Generated with Claude" and **no** Co-Authored-By lines; PR descriptions without a Claude footer.
- One branch per feature, phase or fix (`feature/tv-docs-phase-1`, `fix/<name>`).
- Never delete files without Martin's explicit approval.
- Minimal changes. Nothing outside the spec; ideas go to `context/new-feature-list.md`.
- Single owner chat id. No public or multi-user features. `/ingest` is always authenticated; EPG data is never exposed publicly.
- Free tier only: Workers Free, D1 free limits, max 5 cron triggers per account. Ask before anything that could cost money.
- Be polite to the MaxTV API: one daily run, never repeated or parallel manual runs.
- No secrets in the repo: bot token, ingest secret, chat id and webhook secret live in Wrangler and GitHub Actions secrets (locally in `.env`, gitignored; `.dev.vars` must be added to `.gitignore` when Wrangler arrives in Phase 1).
- `src/core` stays pure: no I/O, no runtime imports, "now" is a parameter.
- Ask before adding a dependency not named in the spec. No ORM, no frontend.
- Docs for libraries newer than your training (Hono, grammY, Wrangler, D1): use Context7, do not guess APIs.
- After 2-3 failed attempts at the same problem, STOP. Explain what was tried and ask for a decision.

## Skills and agents

- `/feature load|start|test|review|explain|export|complete`: the feature cycle (`.claude/skills/feature`, one action file each in `actions/`). Phased specs are loaded one phase at a time. `export` writes a private learning doc to `process-notes/` (gitignored, never committed)
- `/research <name>`: writes only to `docs/` (`.claude/skills/research`)
- `/cleanup check|run`: code health scan (`.claude/skills/cleanup`)
- Agents (`.claude/agents`): `code-scanner`, `refactor-scanner`. Findings are not automatically true; verify each before acting.

## Context hygiene

One feature or phase per session. At the end, summarise into `context/current-feature.md` History, then `/clear`. Prefer that over `/compact`.
