# Pelenloth as `demo/` Live Verification Baseline & Secret/Publish Guardrails

auto-approve: true ("Oneshot Harness with full autonomy, auto-approval, and get it merged into the project, into the repository")

**Status:** approved (auto-approved)
**Date:** 2026-12-14
**Risk Tier:** T3 (critical — touches npm publish exclusion boundaries and API key secret-leak prevention rules)

## Purpose

Integrate the full-spectrum Pelenloth AI TODO application into `pelen`'s `demo/` directory as the canonical **Live Verification Baseline** for framework development, align the repository's development workflow around live verification against `demo/`, eliminate all automated test suites inside `demo/`, and enforce layered automated guardrails guaranteeing that `demo/` never ships to npm and API keys never leak into git, client bundles, verification evidence, or npm tarballs.

## Constraints

1. **Never in `src/`, never published to npm.** `demo/` stays a private, standalone consumer importing `@pelen/kit` only via public subpath specifiers (`"@pelen/kit": "file:.."`). It must never appear in `package.json#files` or the published npm tarball (`npm pack` / `npm run verify:package`).
2. **Development workflow revolves around `demo/`.** Changes to `pelen`'s UI/design system (`src/ui`, `src/themes`), backend (`src/ai`, `src/chat`, `src/server`, `src/rpc`, `src/eval`, `src/system`), or `demo/` itself are live-verified against `demo/` (screenshots, screen recordings, live SSE/tRPC/EvalLab/UI checks) before review.
3. **Zero tests for the demo app.** No unit, integration, or end-to-end tests, no test runner dependencies, no `test` script in `demo/package.json`, and no CI step running tests inside `demo/`. All existing tests under `demo/` (`demo/tests/`, `demo/server/usage.test.ts`, `demo/vitest.config.ts`) are removed. Root library tests (`tests/`) remain intact and green.
4. **Zero API key leaks.** Hard rules in `AGENTS.md` plus automated static, ESLint, bundle-canary, and tarball guardrails ensure API keys, `.env` files, SQLite databases, and auth files are never committed, bundled into browser output, rendered to UI/screenshots, logged unredacted, or packed into npm tarballs.
5. **Full root CI parity.** `npm run typecheck`, `npm run lint`, `npm run build`, `npm run test`, `npm run docs:check`, `npm run docs:coverage`, `npm run version:check`, `npm run verify:package`, `scripts/build-template.mjs --check`, and all GitHub Actions jobs (`node` 22/24, `bun`, `deno`, `testing-runtimes`, `demo`, `scaffold`) pass cleanly.
6. **Known Model IDs compliance.** Every model ID string in `demo/**/*.{ts,tsx}` matching provider patterns obeys `KNOWN_MODELS` in `src/ai/models.ts` (`npm run docs:check`).

## Approaches Considered

### (a) Integrating Pelenloth into `demo/`

| Approach | Trade-offs |
| --- | --- |
| **A1. Wholesale replace `demo/` with Node-first Pelenloth + dual SQLite adapter (Recommended)** | Single unambiguous Live Verification Baseline; preserves `demo/package.json` (`"name": "pelen-demo"`, `"private": true`, `"@pelen/kit": "file:.."`) and `demo/package-lock.json` contracts with `scripts/sync-version.mjs`, `scripts/build-template.mjs`, and Node 24 CI; runs on Node >= 22.13 (`node:sqlite`) AND Bun (`bun:sqlite`) via a thin runtime adapter. |
| A2. Keep old demo alongside `demo/pelenloth/` | Doubles maintenance and leak surface; makes "the baseline" ambiguous; still requires deleting old demo tests. |
| A3. Verbatim Bun-only port (`bun:sqlite`, `bun.lock`) | Breaks Node 24 `demo` CI job, `npm --prefix demo` scripts, `scripts/sync-version.mjs` (`demo/package-lock.json`), and contributors without Bun. |

### (b) Enforcing npm Exclusion & Secret-Leak Rules

| Approach | Trade-offs |
| --- | --- |
| B1. Documentation rules in `AGENTS.md` only | Zero maintenance, but cannot prevent regressions on "super critical" publish/secret boundaries. |
| **B2. Layered enforcement: `AGENTS.md` rules + `scripts/guardrails.mjs` + ESLint + `verify-package.mjs` V1/V2 + CI canary build + root policy tests (Recommended)** | Machine-checks every failure mode (tracked secrets/DBs, demo tests, npm exclusion, client exposure, bundle canary, tarball content sentinel) with zero new third-party dependencies. |
| B3. External scanner action (gitleaks + git hooks) | Does not understand Vite `define`/`VITE_*`, demo test bans, or npm tarball sentinel checks; adds external workflow dependency. |

**Chosen design:** **A1 + B2** (`auto-approved`).

## Architecture & Design (auto-approved)

### 1. Directory Layout (`demo/`)

Replace the existing `demo/` sources and delete `demo/tests/`, `demo/server/usage.test.ts`, and `demo/vitest.config.ts`. Port Pelenloth into `demo/` with clean server/client separation:

```text
demo/
  package.json               # "name": "pelen-demo", "private": true, "@pelen/kit": "file:..", zero test scripts/deps
  package-lock.json          # npm lockfile synced with root version via scripts/sync-version.mjs
  tsconfig.json
  vite.config.ts             # @hono/vite-dev-server + tailwindcss + solid + THEME_INLINE_SCRIPT prepaint; NO define/envPrefix
  index.html                 # Pelenloth title + <!--pelen-prepaint-->
  .env.example               # Empty variable names only (no secret values)
  README.md                  # Live verification workflow, Offline/Live mode, zero-test policy, Tailscale/env guide
  prompts/
    todo-assistant.md
    magic-capture.md
    triage-planner.md
    task-breakdown.md
    daily-briefing.md
  shared/
    types.ts                 # Zod v4 domain & AI action schemas
    sentinel.ts              # Demo Sentinel constant imported by server/app.ts and src/main.tsx (tarball leak tripwire)
  server/
    db/
      sqlite.ts              # Dual Node (node:sqlite) / Bun (bun:sqlite) adapter
      database.ts            # Schema (15 tables) + rich initial seed data
      todo-repo.ts           # CRUD, activity, analytics, DB stats
      pelen-stores.ts        # All 6 Pelen SQLite persistence seams
    security/
      redact.ts              # Secret-aware redactor + redacted server logger
      origin-guard.ts        # Loopback + env allowlist (DEMO_ALLOWED_HOSTS / DEMO_ALLOWED_ORIGINS), zero hardcoded tailnet hosts
    ai/
      router.ts              # Quota-aware multi-provider ladder + SQLite cooldown/usage + local demo fallback
      local-provider.ts      # Zero-key deterministic Transport (Web-standard setTimeout, no Bun.sleep)
      local-planner.ts       # Heuristic structured planning/triage/breakdown/judge helpers
      tools.ts               # 7 Zod chat tools emitting CustomPart & MediaPart
      agent.ts               # defineAgent + all 6 built-in Pelen guardrails
      actions.ts             # Structured completeObject actions
    eval/
      setup.ts               # SQLite EvalEngine, 2 EvalTargets, sqlite-todos EvalIngestionAdapter, EvalCopilotAgent, baseline seed
    artifacts/
      velocity-png.ts        # Pure-TS PNG bar chart generator (node:zlib)
    trpc.ts                  # Typed tRPC v11 AppRouter sharing runtime Pelen services + domain routers
    app.ts                   # Unified createPelenServer + tRPC + velocity PNG + Origin Guard + redactor
    dev.ts                   # Vite dev server Hono wrapper
    dev-env.ts               # Server-only dotenv sync for Vite dev server
    main.ts                  # Production server (default HOST=127.0.0.1, PORT=4173, Node + Bun + Deno)
  src/                       # Browser-only SolidJS workspace (zero server/host/node imports)
    main.tsx
    app.tsx
    styles.css
    lib/trpc.ts
    components/{Capture,ChatRenderers,TaskDetails,TaskEditor}.tsx
    views/{Tasks,Chat,Insights,Eval,Settings,System}View.tsx
  data/                      # Gitignored: SQLite DB + managed fileAttachmentStore directory
  .verify/                   # Gitignored: local screenshots and screen recordings
```

### 2. `demo/package.json` & Template/Version Contracts

- Preserve `"name": "pelen-demo"`, `"private": true`, `"type": "module"`, `"@pelen/kit": "file:.."`, and `"dev"`, `"build"`, `"typecheck"` scripts (add `"start": "node --env-file-if-exists=.env server/main.ts"` or Bun/Node runner, and `"engines": { "node": ">=22.13.0" }`).
- Remove `"test"` script and `vitest` dependency completely.
- Keep existing dependency ranges (`hono: "^4.0.0"`, `@hono/vite-dev-server: "^0.20.0"`, `solid-js`, `@kobalte/core`, `clsx`, `tailwind-merge`, `class-variance-authority`, `zod`, `@trpc/client`, `@trpc/server`, `vite`, `vite-plugin-solid`, `tailwindcss`, `@tailwindcss/vite`, `typescript`, `@types/node`) unchanged so `node scripts/build-template.mjs --check` passes. Add `"@hono/node-server": "^1.19.0"` (matching `PINNED_RANGES` in `scripts/build-template.mjs`) so `demo/server/main.ts` runs standalone on Node as well as Bun.
- Regenerate `demo/package-lock.json` via `npm --prefix demo install --package-lock-only` (after `npm run build`) so `npm run version:check` passes cleanly.
- Keep `demo/env.example` replaced by `demo/.env.example` (matching `.gitignore` negation `!demo/.env.example` and standard dotfiles convention; remove old `demo/env.example`).

### 3. Dual Runtime SQLite Adapter (`demo/server/db/sqlite.ts`)

```ts
export type SqlValue = string | number | bigint | null | Uint8Array;
export interface SqliteStatement {
  run(...params: SqlValue[]): { changes: number; lastInsertRowid: number | bigint };
  get<T = Record<string, unknown>>(...params: SqlValue[]): T | undefined;
  all<T = Record<string, unknown>>(...params: SqlValue[]): T[];
}
export interface SqliteDatabase {
  readonly filename: string;
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
  transaction<T>(fn: () => T): T;
  close(): void;
}
export async function openSqlite(dbPath: string): Promise<SqliteDatabase>;
```

- Runtime selection: uses `bun:sqlite` when `globalThis.Bun` is present (imported via variable specifier with `/* @vite-ignore */` and structural typing so `tsc` never requires `@types/bun`), otherwise dynamically imports `node:sqlite` (`DatabaseSync`, typed by `@types/node`).
- Version gate on Node < 22.13: throws an explicit actionable error (`"Pelenloth demo requires Node >= 22.13 (node:sqlite) or Bun"`).
- Normalizes differences: `get()` always returns `undefined` (never `null`) on no row; positional `?` parameters; explicit `0`/`1` integers for booleans; `transaction()` executes `BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK` identically across runtimes; `mkdirSync(dirname(dbPath), { recursive: true })` for file paths before setting `PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;`.
- All `server/db/*`, `server/ai/*`, and `server/eval/*` files use `SqliteDatabase` — zero direct `bun:sqlite` imports or `Bun.sleep` calls anywhere in `demo/`.

### 4. Runtime Secret Hygiene & Origin Guard (`demo/server/security/`)

- **No key-entry UI, no keys in SQLite:** API keys come exclusively from server environment variables (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_API_KEY`, `OPENCODE_API_KEY`, `OPENCODE_GO_API_KEY`, `LMSTUDIO_BASE_URL`) or `openCodeAuthFile()`. Settings and System endpoints expose boolean `configured` / provider availability metadata only — never raw keys, prefixes, or `process.env` dumps.
- **`createRedactor(env)` (`demo/server/security/redact.ts`):** Scrubs both active secret-named env values (length >= 8) and known key shapes (`sk-...`, `sk-ant-...`, `AIza...`, `ghp_...`, `github_pat_...`, `xoxb-...`, private key headers) into `[redacted]`. Applied in Hono `onError`, Pelen `onError`, tRPC `errorFormatter`, server logging, and before persisting chat/activity/eval text rows.
- **`buildOriginGuardConfig(env)` (`demo/server/security/origin-guard.ts`):** Defaults strictly to loopback (`localhost`, `127.0.0.1`) with zero hardcoded personal hostnames or IPs. Reads optional `DEMO_ALLOWED_HOSTS` / `DEMO_ALLOWED_ORIGINS` env vars (also feeding Vite `server.allowedHosts`). Rejects disallowed hosts/origins with `403`. Default bind host in `server/main.ts` and `vite.config.ts` is `127.0.0.1` (`DEMO_HOST` / `HOST` env override for LAN/Tailscale dev).

### 5. Automated Guardrails (`scripts/guardrails.mjs`, `scripts/verify-package.mjs`, `eslint.config.mjs`, `.github/workflows/ci.yml`)

Create `scripts/guardrails.mjs` (exported functions for root policy tests + CLI) with two npm scripts in root `package.json`:
- `npm run guard` — static repo & policy checks (G1–G6)
- `npm run guard:bundle -- --bundle <dir>` — built client bundle & canary leak check (G7)
- Hook `"prepack": "npm run guard"` in root `package.json` (skips git-tracked file check cleanly if `.git` is absent) so every `npm pack` or publish runs static guardrails automatically.

| Rule | Check | Enforcement Point |
| --- | --- | --- |
| **G1** | No git-tracked `.env` or `.env.*` (except `.env.example`), `*.db`, `*.sqlite*`, `*-wal`, `*-shm`, `*-journal`, `auth.json`, or files under `demo/data/`, `demo/attachments/`, `demo/.verify/` | `npm run guard` (`git ls-files`) |
| **G2** | All `.env.example` / `env.example` files have empty values for any variable name matching `KEY`, `TOKEN`, `SECRET`, `PASSWORD`, `CREDENTIAL`, `AUTH` | `npm run guard` |
| **G3** | Zero tests in `demo/`: no `*.test.*`, `*.spec.*`, `tests/`, `__tests__/`, `e2e/`, `vitest.config.*`, `jest.config.*`, `playwright.config.*` under `demo/`; no `test*` script or test-runner/testing-library dep in `demo/package.json` | `npm run guard` |
| **G4** | npm publish exclusion: root `package.json#files` contains no `demo`, `site`, dotfile, or wildcard entry; `demo/package.json` has `"private": true`, no `publishConfig`, no `bin` | `npm run guard` |
| **G5** | Secret key-shape scan across tracked text files in `demo/` and `site/` (`sk-[A-Za-z0-9_-]{16,}`, `sk-ant-[A-Za-z0-9_-]{16,}`, `AIza[0-9A-Za-z_-]{20,}`, `ghp_[A-Za-z0-9]{20,}`, `github_pat_[A-Za-z0-9_]{20,}`, `-----BEGIN [A-Z ]*PRIVATE KEY-----`) | `npm run guard` |
| **G6** | Client exposure scan in `demo/` and `site/`: forbids `VITE_*KEY`, `VITE_*TOKEN`, `VITE_*SECRET`, `VITE_*PASSWORD` in source/env files, and forbids `define:` or `envPrefix:` in `demo/vite.config.ts` / `site/vite.config.ts` | `npm run guard` |
| **G7** | Built bundle scan (`demo/dist`, `site/dist`): forbids key shapes, `PELEN_CANARY_SECRET` / any `pelen-canary-*` marker, any set secret-named process env value (length >= 12), and `node:sqlite` / `bun:sqlite` strings | `npm run guard:bundle` |
| **V1** | Add `"demo/"` and `"site/"` to `FORBIDDEN_PREFIXES` and `.db`/`.sqlite`/`.sqlite3`/`-wal`/`-shm`/`-journal` to `isForbiddenPath` in `scripts/verify-package.mjs` | `npm run verify:package` |
| **V2** | Scan unpacked npm tarball text entries in `scripts/verify-package.mjs` for key shapes and the Demo Sentinel constant (`demo/shared/sentinel.ts`) so demo code can never sneak into `dist/` | `npm run verify:package` |

**ESLint additions (`eslint.config.mjs`):**
- Ignore `demo/data/**`, `demo/attachments/**`, `demo/.verify/**`.
- For `demo/src/**/*.{ts,tsx}`: forbid runtime imports of `**/server/**` (allow `import type`), `node:*`, `bun:*`, `@pelen/kit/*/fs`, `@pelen/kit/system/native`, and `@pelen/kit/*/server`; forbid `process`, `Bun`, `Deno` globals.
- For `demo/**/*.{ts,tsx}`: forbid imports of `vitest`, `node:test`, `bun:test`, `@playwright/test`, `@testing-library/*`.
- For `demo/server/**/*.{ts,tsx}` (except `demo/server/security/redact.ts` and `demo/server/main.ts` startup banner): `no-console` so runtime logging routes through the redacting logger.

**`.gitignore` additions:**
- `demo/.env.*`, `!demo/.env.example`, `demo/data/`, `demo/*.db*`, `demo/**/*.sqlite*`, `demo/attachments/`, `demo/.verify/`, `demo/bun.lock*`.

**CI updates (`.github/workflows/ci.yml`):**
- `node` job: run `npm run guard` alongside `lint`/`typecheck`; after `Build docs site`, run `npm run guard:bundle -- --bundle site/dist`.
- `demo` job:
  1. `npm ci` (root)
  2. `npm run build`
  3. `npm pack`
  4. `npm run guard`
  5. `npm ci` (`working-directory: demo`)
  6. `npm install --no-save ../pelen-kit-*.tgz` (`working-directory: demo`)
  7. `npm run typecheck` (`working-directory: demo`)
  8. `npm run build` (`working-directory: demo`) with non-secret canary env vars (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_API_KEY`, `OPENCODE_API_KEY` set to `pelen-canary-...` values, plus temporary `demo/.env` containing the canary values removed immediately after build)
  9. `npm run guard:bundle -- --bundle demo/dist --canary pelen-canary-demo-secret-v1`
  - Explicitly **NO** `npm test` step in the `demo` job!

### 6. Workflow Rules & Documentation Updates

- **`AGENTS.md`:**
  - Expand **Rule 4 (Zero secret leaks)** with explicit bans on `.env`/DB commits, `VITE_*KEY|TOKEN|SECRET|PASSWORD`, Vite `define`/`envPrefix`, client `process.env`, key rendering/logging/persistence, and secret leakage in Verification Evidence (screenshots, screen recordings, PR text, agent logs).
  - Update **Rule 5** to describe `demo/` as the Pelenloth Demo App and Live Verification Baseline.
  - Add **Rule 9 (`demo/` is the Live Verification Baseline)**: changes to `src/ui`, `src/themes`, `src/chat`, `src/rpc`, `src/server`, `src/ai`, `src/eval`, `src/system`, or `demo/` require live verification with `npm run demo` (exercising UI + themes in light & dark, streaming SSE chat + tools, tRPC task CRUD, EvalLab, and telemetry; saving local evidence under gitignored `demo/.verify/`; recording a `## Live verification` section in the PR or `not applicable: <reason>`). Default to Offline Mode.
  - Add **Rule 10 (`demo/` has zero tests)**: no unit, integration, or E2E tests, test runners, or test scripts in `demo/`, and no CI test step for `demo/`. Library behavior is tested in root `tests/`.
  - Add **Rule 11 (`demo/` never ships)**: `demo/` remains `private`, excluded from `package.json#files`, and blocked by `npm run guard` and `npm run verify:package`. Never import `demo/` from `src/`, `templates/`, or `skills/`.
  - Add `npm run guard` and `npm run guard:bundle` to `## Key Commands` and update `npm run demo` description.
- **`demo/README.md`:** Complete guide to Pelenloth, quick start (`npm run demo` with zero keys), Offline vs Live Mode + `.env.example`, Node >= 22.13 & Bun support, per-surface live verification checklist (design system/themes, chat/tools/attachments, tRPC/SQLite, EvalLab, telemetry, screenshots/recordings), zero-tests-by-design note, secret hygiene, Tailscale/LAN access via `DEMO_HOST`/`DEMO_ALLOWED_HOSTS`, and resetting SQLite via `rm -rf demo/data`.
- **`README.md`:** Update the Local Demo / Developing section to explain the `demo/` Live Verification Baseline workflow (unpublished, zero demo tests, live verification), preserving all strings asserted by `tests/workflows.test.ts` and containing only current `KNOWN_MODELS` IDs and no Demo Sentinel literal.
- **`GLOSSARY.md` & `docs/adr/0024-demo-live-verification-baseline.md`:** Add domain terms (`Live Verification Baseline`, `Live Verification`, `Verification Evidence`, `Demo Sentinel`, `Canary Key`) and ADR-0024 documenting the zero-demo-tests, unpublished, live-verification-baseline decision.

## Verification Strategy

- **Demo (`demo/`):** Zero test files or test runners. Verified via `npm --prefix demo run typecheck`, `npm --prefix demo run build`, `npm run guard`, `npm run guard:bundle -- --bundle demo/dist`, and **live runtime verification** (booting `demo/` on Node and checking HTML, built assets, `/api/health`, `/api/trpc/*`, `/api/chat` SSE + custom/media parts, `/api/eval/*`, `/api/system`, `/api/artifacts/velocity.png`, Settings returning boolean `configured` only, and `403` from a disallowed `Origin`).
- **Root library & guardrails (`tests/`):**
  - Update `tests/workflows.test.ts` (assert `demo` job has NO `npm test`/`vitest`, has `npm run guard`, canary `demo` build, and `npm run guard:bundle`).
  - Update `tests/dogfood.test.ts` (assert `demo` has > 0 source files so the check cannot silently pass empty).
  - Add `tests/scripts/guardrails.test.ts` testing G1–G7 and `verify-package.mjs` V1/V2 (`isForbiddenPath`, `demo/` exclusion, sentinel detection, key-shape scanning) using isolated temp fixtures and the real repo (never importing or booting `demo/`).
  - Run full root verification suite: `npm run typecheck`, `npm run lint`, `npm run build`, `npm run test`, `npm run guard`, `npm run docs:check`, `npm run docs:coverage -- --strict`, `npm run version:check`, `npm run verify:package`, `npm run site:build`, `npm run guard:bundle -- --bundle site/dist`, `npm pack --dry-run`.

## Assumptions (Derived under auto-approve)

1. "Zero tests for the demo app" strictly prohibits any unit, integration, or E2E test files, test runners, or test scripts inside `demo/` or CI steps that boot/test `demo/`. Static repository policy checks in root `tests/` (such as `tests/dogfood.test.ts`, `tests/workflows.test.ts`, and `tests/scripts/guardrails.test.ts`) remain part of `@pelen/kit`'s own root test suite.
2. The existing `demo/` application is replaced wholesale with Pelenloth; no migration of old in-memory demo files is needed.
3. Node >= 22.13 (`node:sqlite`) is the canonical runtime for `demo/` (matching `pelen` CI and `npm run demo`), with `bun:sqlite` supported seamlessly when invoked under Bun.
4. API keys are server-env / `openCodeAuthFile()` only; no key-input UI or database storage of secrets exists.
5. `demo/` uses `"pelenloth-smart-v1"` / `"pelenloth-fast-v1"` for its custom local provider (not matching any vendor `KNOWN_MODEL_PATTERNS` prefix) and strictly current `KNOWN_MODELS` IDs (`gpt-6-luna`, `gpt-6.2-sol`, `claude-sonnet-5-5`, `gemini-3.8-flash`) for all real provider configurations so `npm run docs:check` passes cleanly.
