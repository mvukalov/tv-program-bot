---
name: feature
description: Manage the current feature lifecycle - load a spec (or one phase of it), start a branch, test, review, explain, or complete via pull request
argument-hint: load <spec>|start|test|review|explain|export|complete
disable-model-invocation: true
---

# Feature Workflow

Manages a feature (or one phase of a phased spec) from spec to merged pull request.

## Working File

@context/current-feature.md

### File Structure

- `# Current Feature` — H1 with the feature name when active (`# Current Feature: TV Docs Bot - Phase 1`)
- `## Status` — Not Started | In Progress | In Review | Complete
- `## Spec file` — repo-relative path of the loaded spec, or `none (inline description)`. Set by `load`, used by `complete`
- `## Phase` — the loaded phase of a phased spec, or `none`. Set by `load`
- `## Goals` — checkable bullet points of what success looks like
- `## Notes` — constraints, decisions, links to specs and research docs
- `## History` — completed features and phases, oldest first (append only)

## Quality gate

`npm run lint`, `npm run typecheck`, `npm test`, `npm run build`. A script missing from `package.json` is reported on its own line as `<script>: NOT SET UP YET (skipped)` and does not block the gate. A script that exists and fails blocks it. Never present a skipped script as passed.

## Task

Execute the requested action: $ARGUMENTS

| Action     | Description                                                                                  |
| ---------- | -------------------------------------------------------------------------------------------- |
| `load`     | Load a spec (or one phase of it) or an inline description into current-feature.md            |
| `start`    | Create the branch and implement the goals                                                    |
| `test`     | Optional. Write and run Vitest unit tests for the feature                                    |
| `review`   | Optional. Check goals, quality, scope and tests against `git diff main`                      |
| `explain`  | Optional. Explain what changed and how it fits together                                      |
| `export`   | Write a private learning doc to `process-notes/` (never committed)                           |
| `complete` | Commit (plus the spec if still untracked), push, open a PR, merge after approval, clean up   |

Order: `load` -> `start` -> `complete`. Between `start` and `complete`, `test` (optional), `explain` (optional) and `review` (optional) can run in any order.

See [actions/](actions/) for detailed instructions.

If no action is provided, explain the available options.
