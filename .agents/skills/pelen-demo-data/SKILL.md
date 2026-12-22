---
name: pelen-demo-data
description: Use when changing demo SQLite schemas, migrations, stores, Seed Scenarios, or kit store seams verified by Verification Matrix row V5. Maintainer-only; never shipped to package consumers.
---

# Demo database, stores, and Seed Scenarios (V5)

All database and store integration tests live in root `tests/integration/`. Keep zero test files, test dependencies, and `test` scripts inside `demo/` (`AGENTS.md` rule 10, ADR 0025).

## Command

Build `@pelen/kit` first so the `integration` project resolves `@pelen/kit/*` against `dist/`:

```sh
npm run build && npx vitest run --project integration
```

## What every V5 change must prove

1. **Round trip:** Write records through the repository or store and read back every field accurately.
2. **Reopen:** Close the SQLite database and open the same file path again with `openDatabase(path)` (each call is one server lifetime) to confirm data persists on disk.
3. **Upgrade:** Open every historical database fixture in `tests/integration/database-upgrade.test.ts` twice (proving idempotent migrations), confirm legacy rows survive and new writes work, and confirm the upgraded schema matches a fresh `openDatabase` (tables, columns, and indexes).

## Schema upgrade rules

- `CREATE TABLE IF NOT EXISTS` never adds a column to an existing table.
- Inside the `db.transaction(() => { ... })` block in `openDatabase` (`demo/server/db/database.ts`), query `PRAGMA table_info(<table>)` and run `ALTER TABLE <table> ADD COLUMN ...` when a column is missing.
- Do not reuse `PRAGMA user_version = 0`: `0` means "seed on first open if `projects` is empty", and `1` means "already seeded". Preserving `1` keeps an intentionally emptied workspace empty and powers the `empty` Seed Scenario.

## Frozen schema fixtures

Files under `tests/integration/fixtures/database-v<n>.ts` (starting with `database-v1.ts` for `0.3.1`) are frozen snapshots. Never edit an existing fixture to match a new schema; write the migration in `openDatabase` instead. When a new schema ships, add a new `database-v<n>.ts` fixture and register it in `HISTORY` in `tests/integration/database-upgrade.test.ts`.

## Adding a Seed Scenario

1. Add the scenario name to `SCENARIOS` in `scripts/lib/demo-server.mjs`, add it to the `Scenario` union in `scripts/lib/demo-server.d.mts`, and handle its setup in `startDemoServer`.
2. Create scenario data through the demo's public API (as `stress` does via `POST /api/trpc/todos.create`), not raw SQL, so the scenario survives schema changes.
3. Add a test in `tests/integration/demo-server.test.ts`.
4. Update the `Seed Scenario` entry in `GLOSSARY.md`.

## Store boundary

Keep all `@pelen/kit` store seams (`CooldownStore`, `UsageLedger`, `ChatSessionStore`, `ChatAttachmentStore`, `AiLadderStore`, `EvalStore`, and override callbacks) database-agnostic (`AGENTS.md` rule 3). All SQL and `node:sqlite` / `bun:sqlite` code stays in `demo/`.
