# ADR-0025: Verification Matrix and root-owned demo tests

`pelen` adopts a data-driven **Verification Matrix** (`scripts/lib/verification-matrix.mjs`, generated into `AGENTS.md`) so changed paths select a reproducible minimum set of checks, agents add rows for effects the paths do not show, `npm run verify:demo` drives isolated offline demo checks, `npm run verify:check` detects missing or stale evidence, and root-owned `tests/integration/` and `tests/e2e/` suites may exercise `demo/`.

**Status:** accepted

**Considered Options:**
- **Prose table only:** Requires no scripts to maintain, but different models and contributors classify changes inconsistently and skipped rows go unnoticed.
- **Import-graph automation:** Precise for TypeScript imports, but misses CSS, SSE, and SQL effects, and shared barrel modules tend to select every check.
- **Table plus small planner and checker (chosen):** Uses a dependency-free path map to compute a reproducible minimum plan (`npm run verify:plan`), enforces non-stale evidence and cleanup locally (`npm run verify:check`), and keeps the `AGENTS.md` table synchronized (`npm run matrix:write`), with only small verification scripts to maintain.

**Consequences:**
- Amends [ADR-0024](0024-demo-live-verification-baseline.md) (`AGENTS.md` rule 10): root `tests/integration/` may import demo database code, root `tests/e2e/` may drive the running demo through Playwright, and CI runs the selected journeys in the `demo-e2e` job.
- Unchanged from ADR-0024: `demo/` keeps zero test files, zero test runner dependencies, and no `test` script, enforced by guard G3 (`npm run guard`), and `demo/` stays excluded from the published npm tarball.
- `npm run verify:check` runs on the author's machine, so the CI `demo-e2e` job is the independent proof that the selected journeys pass.
- New repository paths must be added to `scripts/lib/verification-matrix.mjs` (with tests and `npm run matrix:write`); unclassified paths fail safe by selecting V1, V2, V3, and V8 on all six Demo Surfaces.
- Visual comparison remains human-inspected and pixel differences stay informational rather than gating.
