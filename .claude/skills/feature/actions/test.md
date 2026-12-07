# Test Action

If start already wrote tests for every goal that needs them, say so and only report gaps.

Do not commit, push, open a PR or merge in this action. Do not ask me about committing. Committing happens only in `/feature complete`.

1. Read current-feature.md to understand what was implemented.
2. Run `git diff main --name-only` to see what changed.
3. Decide what is worth testing — logic and behaviour, not lines of code:
   - **Unit (Vitest):** pure functions in `src/core` (classification, dedupe, time/window, reminder selection, message building, parsing). Happy path, edge cases, error cases.
   - **Time:** every date rule gets a Europe/Zagreb case and, where relevant, a DST boundary case. Use fixed instants, never the real clock.
   - **Boundaries:** inputs validated with Zod get a test with invalid data (rejected, not crashed).
   - **Idempotency:** anything that must happen once (digest per week, each reminder) gets a "second run does nothing" test.
   - No E2E and no live Telegram, D1 or MaxTV calls in tests. The Telegram flow is tested manually on my own bot.
4. Check which tests already exist in `test/`; extend them instead of duplicating. Shared fixtures go in `test/helpers.ts`.
5. Write the missing tests as `test/<topic>.test.ts`.
6. Run `npm test`. All must pass.
7. Only if coverage is configured: run the coverage script and report coverage for the files touched by this feature. Flag anything in `src/core` below 80%.
8. Do not write tests just to raise coverage. Explain briefly what is intentionally not tested, and list the manual checks that replace it.
9. End by telling me the next step: "Next: `/feature complete`. Optional: `/feature explain`, `/feature review`."
