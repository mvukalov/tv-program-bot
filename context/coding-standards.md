# tv-program-bot: Coding Standards

## TypeScript

- `strict: true`, `noUncheckedIndexedAccess`, `noImplicitOverride`. No `any`; use `unknown` and narrow. `@ts-expect-error` only with a reason comment.
- External data (ingest payload, Telegram updates we read, env/secrets, config files, D1 rows) is validated with Zod; its type is `z.infer` of that schema. Never hand-write a type that duplicates a schema. Internal domain types (`Programme`) may be plain interfaces.
- Prefer discriminated unions over optional flags (e.g. programme `kind`, reminder offset).
- Exhaustive `switch` with a `never` check on unions.

## Structure and boundaries

- `src/core`: pure TypeScript. No I/O, no `node:*`, no grammY, Hono or D1 imports, no `console`. Never reads the real clock: "now" is a parameter. Deterministic and unit tested.
- Runtime layers (`src/app` Node prototype now, Worker handlers from Phase 1) do I/O and call `src/core`. Core never imports from a runtime layer.
- Handlers stay thin: validate, call core, persist, send.
- Config values from the spec (`KINDS`, `REMINDER_OFFSETS_MIN`, digest hour, `ALWAYS_SHOW`, `ALWAYS_DOC`, channels) live in config, not inline in logic.

## Time

- Store and compare instants in UTC. Convert to Europe/Zagreb only for window, weekday, digest-hour checks and display.
- Use `Intl`/IANA zone `Europe/Zagreb`; never a fixed +01:00 offset. DST is a test case, not an afterthought.
- XMLTV times (`YYYYMMDDhhmmss +0000`) are UTC; never treat them as local.

## Storage (D1)

- Plain SQL with bound parameters (`prepare(...).bind(...)`). Never build SQL by string concatenation.
- Schema changes only through Wrangler migrations. Keep queries small, indexed and bounded; batch instead of querying per row in a loop.
- Upserts are idempotent by primary key (`channel|start_utc`).

## Telegram

- Accept updates only with a valid `secret_token` header and only from the owner chat id; ignore everything else silently.
- Messages: Croatian, under 4096 chars. `callback_data` under 64 bytes (programme id or a short hash only).
- Sending is idempotent: record what was sent (`last_digest_week`, `reminded_*_at`) before or atomically with the send, so a retry does not duplicate it.

## Errors and logging

- Validate at the boundary; invalid input gets a 4xx, not a crash.
- Expected failures are values; unexpected ones are logged once with context and no secrets.
- No silent catches.

## Naming and files

- Files `camelCase.ts` (existing core files are single-word), constants `UPPER_SNAKE_CASE`.
- Named exports only. Relative imports without extensions (bundler resolution).
- Imports ordered: external, then relative.

## Testing

- Vitest, tests in `test/<topic>.test.ts`, shared fixtures in `test/helpers.ts`.
- Test where there is logic: classification, dedupe, time/window incl. DST, reminder selection boundaries, message building and limits, idempotency.
- Fixed instants only; no real clock, no network, no live Telegram, D1 or MaxTV.
- No E2E. The Telegram flow is checked manually on Martin's bot after Phases 2 and 3.

## Quality gate (before every commit)

`npm run lint`, `npm run typecheck`, `npm test`, `npm run build`. A missing script is reported as `NOT SET UP YET (skipped)`; an existing one must pass.
