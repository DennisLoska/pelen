# ADR-0024: `demo/` as the Untested, Unpublished Live Verification Baseline

`pelen` replaces the legacy reference demo in `demo/` with the full-spectrum Pelenloth AI TODO application (backed by SQLite via a Node `node:sqlite` / Bun `bun:sqlite` adapter) as the mandatory **Live Verification Baseline** for framework development, removes all automated test suites from `demo/`, and enforces npm-publish exclusion and API key leak prevention through layered static, ESLint, bundle-canary, and tarball guardrails.

**Status:** accepted, amended by [ADR-0025](0025-verification-matrix.md)

**Considered Options:**
- **Keep `demo/` tested with Vitest and treat it as a secondary showcase:** Duplicates behavioral testing already owned by root `tests/`, adds demo-test maintenance drag whenever UI or UX iterates, and leaves framework developers without a mandatory live-verification workflow across themes, streaming chat, EvalLab, and hardware telemetry.
- **Maintain a separate repository for Pelenloth:** Avoids demo files inside the monorepo, but lets the demo drift behind `@pelen/kit` changes, prevents catching public-specifier/type/CSS regressions during development, and splits maintainer rules from the codebase.
- **Keep Pelenloth in `demo/` with zero demo tests, mandatory live verification, and automated publish/secret guardrails (chosen):** Centers framework development and visual/runtime verification (screenshots, recordings, live SSE/tRPC/EvalLab checks) on one realistic full-stack consumer of all public `@pelen/kit/*` Entry Points while keeping root `tests/` as the sole automated test suite and enforcing npm exclusion (`package.json#files`, `scripts/guardrails.mjs`, `scripts/verify-package.mjs` path + Demo Sentinel scans) and zero secret leaks mechanically.

**Consequences:**
- `demo/` contains zero unit, integration, or end-to-end tests, zero test runner dependencies, and no CI test step; CI runs `npm run guard`, `demo` typecheck, canary-injected `demo` build, and `npm run guard:bundle` only.
- Runtime regressions inside `demo/` are caught by mandatory live verification (`npm run demo` + `## Live verification` PR evidence) rather than demo test suites; library behavioral correctness remains covered by root `tests/`.
- `demo/` never ships to npm: `demo/` and `site/` are explicitly forbidden in `scripts/verify-package.mjs`, and a Demo Sentinel constant fails tarball verification if demo source is ever compiled into `dist/`.
- SQLite remains strictly confined to `demo/` behind `@pelen/kit`'s database-agnostic store seams (`CooldownStore`, `QueryableUsageLedger`, `ChatSessionStore`, `AiLadderStore`, `EvalStore`), preserving `AGENTS.md` Rule 3.
- `demo/` defaults to loopback (`127.0.0.1`), Offline Mode (zero API keys required), env-only secrets with response/log/storage redaction, and gitignored `demo/.env*`, `demo/data/`, and `demo/.verify/`.
