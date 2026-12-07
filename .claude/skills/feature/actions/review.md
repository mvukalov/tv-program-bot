# Review Action

Do not commit, push, open a PR or merge in this action. Do not ask me about committing. Committing happens only in `/feature complete`.

1. Read current-feature.md (goals, notes) and the linked spec.
2. Review all changes: `git diff main`.
3. Report:
   - ✅ Goals met
   - ❌ Goals missing or incomplete
   - ⚠️ Bugs, code quality issues, deviations from `context/coding-standards.md`
   - 🔒 Security: `/ingest` without Bearer check, webhook without `secret_token` check, updates from a chat id other than the owner's, secrets in code, config or logs, input not validated with Zod, SQL built by string concatenation instead of bound parameters
   - 🕒 Time: times stored as anything but UTC, window or weekday checks done in UTC instead of Europe/Zagreb, DST not handled, real clock used where a passed-in "now" belongs
   - 🔁 Idempotency: digest can be sent twice for a week, a reminder can be sent twice or after the programme started, upserts that duplicate rows
   - 💸 Free tier and politeness: more than 5 cron triggers, unbounded or unindexed D1 queries, per-row queries in loops, more MaxTV requests than one daily run
   - 📏 Telegram limits: messages over 4096 chars, `callback_data` over 64 bytes
   - 🧱 Boundaries: `src/core` imports I/O, grammY, Hono, D1 or `node:*`; hand-written types that duplicate a Zod schema
   - 🧪 Test coverage gaps for new logic
   - 🚫 Scope creep (code beyond the goals, anything from `context/new-feature-list.md`)
4. Run the quality gate (lint, typecheck, test, build) and report each result; a missing script is reported as `NOT SET UP YET (skipped)`.
5. Final verdict: **Ready to complete** or **Needs changes** (numbered list).
6. Set Status to "In Review" if ready.
7. End by telling me the next step: "Next: fix the findings I approve, then `/feature complete`."

Verify each finding against the code before reporting it. Do not fix anything unless asked.
