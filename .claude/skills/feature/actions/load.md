# Load Action

Do not commit, push, open a PR or merge in this action. Do not ask me about committing. Committing happens only in `/feature complete`.

1. Check the argument after "load":
   - Single word (no spaces): a spec name such as `tv-docs-bot` or a prefix such as `tv-docs`. The file is `context/features/{name}-spec.md` (also look in `context/fixes/`). A prefix matches by prefix. If more than one file matches, list them and ask which one.
   - Multiple words: treat it as an inline feature description and derive goals from it.
   - Empty: error — "load requires a spec name or a feature description".
2. If the spec is split into phases (`### Phase ...` headings): propose the first phase that is not yet in History, and ask me to confirm before loading it. Load only that phase's goals, plus the spec-wide sections that constrain it (scope, architecture, constraints, testing).
3. If `current-feature.md` already has an active feature (Status is In Progress or In Review), stop and ask before overwriting it.
4. Update current-feature.md:
   - H1: `# Current Feature: <Feature Name>`, using the spec's own title, plus the phase if any (`# Current Feature: TV Docs Bot - Phase 1`)
   - Spec file: the repo-relative path of the loaded spec (`context/features/tv-docs-bot-spec.md`), or `none (inline description)`. `/feature complete` uses this exact path.
   - Phase: the loaded phase heading, or `none`
   - Goals: the phase's (or spec's) requirements as checkable bullets
   - Notes: technical constraints, out-of-scope items, the branch name if the spec prescribes one, linked research docs, open questions from the spec that affect this phase
   - Status: Not Started
5. Show a short summary of the loaded feature and any open questions in the spec that block this phase.
6. End by telling me the next step: "Next: `/feature start`."
