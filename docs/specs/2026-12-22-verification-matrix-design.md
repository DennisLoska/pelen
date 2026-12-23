# Verification Matrix: design

**Status:** approved by the user on 2026-12-22, including the CI job
**Risk tier:** T2
**Reference:** Lothendil `AGENTS.md` "Verification & Evaluation Matrix (binding)"

## Problem

`AGENTS.md` rule 9 tells agents to live-verify changes against `demo/`, but nothing says which checks a given change needs, no tooling performs them, and nothing detects missing or stale evidence. Agents either improvise or skip.

## Goals

1. A change selects only the checks that can observe it, and every skipped check is visible.
2. The same rules work for Claude, Codex, OpenCode and Gemini: markdown plus CLI only.
3. Agents can drive, screenshot, record, seed and database-test the demo without improvising.
4. The matrix is proven on four dummy features before it is merged.

## Approach

| Option | For | Against |
| --- | --- | --- |
| Prose table only (Lothendil) | No code | Models classify differently; skipped rows go unnoticed |
| **Table plus small planner/checker (chosen)** | Reproducible minimum; missing or stale evidence is detectable | A script to maintain |
| Import-graph automation | Precise for TypeScript | Misses CSS, SSE and SQL effects; shared barrels select everything |

Changed paths set the **minimum** rows. Agents add rows by **effect**. Waivers are allowed but visible, with a reason.

## The matrix

This table is generated into `AGENTS.md`, which keeps rules 10 and 11 and replaces the prose of rule 9.

| Row | Trigger | Mandatory verification | Skill |
| --- | --- | --- | --- |
| V0 | Every PR | `npm run guard`, `npm run lint`, `npm run build && npm run docs:check`; PR `## Verification Evidence`; CI green before merge | `pelen-verify` |
| V1 | Logic, types or tooling | Failing-first root test, `npm run typecheck`, `npm run test`; `npm run docs:coverage` if exports change | `pelen-verify` |
| V2 | A journey, API, stream or tool the demo can exercise offline | Demo typecheck, `npm run verify:demo -- --surface <s>`; add or update the journey | `pelen-demo-e2e` |
| V3 | Anything rendered: UI, theme, layout, copy, accessibility | V2 + `--shots --before`: light/dark at 1280 and 390 px; open every image and note what you saw | `pelen-demo-e2e` |
| V4 | Correct only over time: animation, gesture, drag, scroll-follow, streaming cadence | V3 + `--record`; inspect keyframes; check reduced motion | `pelen-demo-e2e` |
| V5 | Demo schema, stores, seeds, or a kit store seam | `npx vitest run --project integration`: round trip, reopen, upgrade of an existing database | `pelen-demo-data` |
| V6 | `site/`, public `skills/` | `npx vitest run tests/site tests/skills`, `npm run site:build`, `npm run guard:bundle -- --bundle site/dist`; view changed pages | `pelen-verify` |
| V7 | **Explicit request only**: live provider, release, deploy | `verify:demo -- --live <provider>`, or the release/deploy runbook | `pelen-demo-e2e`, `pelen-release`, `pelen-site-deploy` |
| V8 | Package shape: exports, Entry Points, dependencies, build, CLI, `templates/` | `npm run verify:package`; `node scripts/smoke-scaffold.mjs` for CLI/templates | `pelen-verify` |
| V9 | You started a server, browser or worktree | Stop only what you own; `verify:check` confirms | `pelen-verify` |

Rules printed with it:

- Report every row as `PASS`, `FAIL`, `BLOCKED`, `WAIVED` or `N/A`. `PASS` needs evidence from this change that you inspected. Missing tools or no image support means `BLOCKED`.
- `WAIVED` is for a selected row that cannot observe the change, with a reason. V0 cannot be waived.
- Unclassified paths select V1, V2, V3 and V8 on all surfaces until they are added to the matrix.
- `npm run verify:check` must pass before review. A missing, stale or unjustified row is a blocking finding.
- A feature request never authorizes V7.

### Path map

| Paths | Rows | Demo Surfaces |
| --- | --- | --- |
| `docs/`, `README.md`, `GLOSSARY.md`, `CHANGELOG.md`, `LICENSE`, `demo/README.md` | V0 | none |
| `site/`, `skills/` | V6 | none |
| `src/ui/{ai,eval,system}/` | V1 V2 V3 | settings; eval; system |
| `src/ui/chat/` | V1 V2 V3 | journeys of tasks (sidebar), chat and eval (Eval Copilot), screenshots of chat; `chat-session-list.tsx`, `chat-media.tsx`: chat; `attachment-strip.tsx`: chat, system (it exports `formatBytes`) |
| `src/ui/chat/chat-{launcher,sidebar}.tsx` | V1 V2 V3 | tasks, eval: the app hides the pair on `/chat`, and the Eval Lab mounts its own |
| `src/ui/ai/{cost-badge.tsx,format-usage.ts}` | V1 V2 V3 | journeys of tasks, chat, eval, screenshots of chat, eval; `format-usage.ts` also settings |
| `src/ui/system/hardware-card.tsx` | V1 V2 V3 | journeys of tasks and system, screenshots of tasks, eval, settings and system: metric cards use it too |
| other `src/ui/` | V1 V2 V3 | screenshots of all six, journeys of tasks and eval |
| shared UI with branches that only another journey runs | V1 V2 V3 | also the journey of chat: `icons/{media,status}.tsx`; insights: `diff-view.tsx`, `app-shell.tsx`; settings: `card.tsx`, `progress-bar.tsx`; system: `data-table.tsx`, `data-table-helpers.ts` |
| shared UI that few surfaces render | V1 V2 V3 | `media/`: chat, insights; `bar-chart.tsx`: insights, eval; `alert.tsx`: chat; `empty-state.tsx`: chat, eval; `label.tsx`: eval, settings; `switch.tsx`: eval |
| `src/themes/` | V1 V2 V3 | screenshots of all six, tasks journey |
| `src/ui/code/`, `src/chat/highlight/` | V1 V2 V3 V6 | eval, settings; the site uses the same tokenizer |
| UI and highlighters that the demo never shows, such as `tooltip.tsx` or `video-player.tsx` | V1 V6 | none; the planner points to the site |
| `src/chat/` | V1 V2 | chat, eval (the Eval Copilot uses the engine with other options); `endpoints.ts`, `server/ai-settings*.ts` and `server/origin-guard.ts` also settings; attachments and `fs/`: chat |
| `src/chat/usage.ts`, `src/chat/server/usage-*.ts`; `src/chat/server/stores/memory.ts` | V1 V2 | settings; eval (only the Eval Copilot keeps sessions in memory) |
| `src/ai/` | V1 V2 | chat, settings; `structured/` also tasks; `tools/` also eval |
| vendor AI adapters: `src/ai/{transports,streams}/`, `src/ai/env.ts` and `src/ai/providers/` except `custom.ts` and `index.ts` | V1 | none; Offline Mode cannot reach them, so the planner prints that V7 is available on request |
| `src/rpc/` | V1 V2 | tasks; `client.ts` also eval; `server/trpc.ts` also chat; `schemas.ts` and `server/routers/chat.ts`: chat; `eval-schemas.ts` and `server/routers/eval.ts`: eval |
| `src/server/` | V1 V2 | tasks, chat; `features/<name>.ts`: the surface it serves (usage: settings); `chat-route.ts`: eval |
| `src/eval/`; `src/system/`; `src/skills/` | V1 V2 | eval; system; settings |
| `demo/server/db/`, `demo/shared/` | V1 V2 V5 | tasks, chat, insights, eval, system; `database.ts` and `sqlite.ts` also settings; `pelen-stores.ts`: chat, eval, settings |
| `demo/server/eval/` | V1 V2 V5 | eval |
| `demo/server/ai/{actions,local-planner,local-provider}.ts` | V2 | tasks, chat, insights, eval |
| `demo/server/ai/{agent,tools}.ts` | V2 | tasks, chat |
| `demo/prompts/` | V2 | tasks, chat, settings (it lists every prompt); `magic-capture.md` also eval; `daily-briefing.md`: insights, settings |
| `demo/server/artifacts/velocity-png.ts` | V2 V3 | insights |
| `demo/server/dev-env.ts`, which every demo build runs | V2 | tasks |
| other `demo/server/`, which wires every surface | V2 | all six |
| code that the demo does not run in Offline Mode: the tRPC routers for AI settings, usage and system with their schemas, file and memory stores that SQLite replaces, error mappers, the REST session handler, `demo/server/dev.ts` and a few more | V1 | none; the planner says so, and root tests must cover the change |
| `demo/src/` | V2 V3 | the matching view; `ChatRenderers.tsx`: journeys of tasks and chat, screenshots of chat; `TaskDetails.tsx`: tasks, chat, insights; `styles.css`: screenshots of all six, tasks journey; otherwise all six |
| demo build config and `demo/package.json` | V2 V3 | all six |
| `demo/package-lock.json` | V2 | tasks; add V3 when a UI dependency changed |
| `tests/e2e/<surface>.e2e.ts` | V1 V2 | that surface |
| `tests/e2e/{shots.capture,playwright.config}.ts` | V1 V2 V3 | all six; only a run with screenshots executes them |
| `tests/e2e/live.capture.ts` | V1 | none; only V7 executes it |
| other `tests/e2e/`, `scripts/verify-demo.*`, `scripts/lib/demo-server.*` | V1 V2 | all six journeys |
| `scripts/lib/verification-matrix.mjs` | V1 V2 | tasks |
| `src/cli/`, `templates/`, `package.json`, root lockfile, `tsconfig*`, `src/**/index.ts`, `scripts/build-*`, `scripts/lib/entry-points.mjs` | V1 V8 | none |
| other `src/`, `scripts/`, `tests/`, `.agents/`, `.github/`, `AGENTS.md`, root config files | V1 | none |

A file takes the union of its matches, except that the rules for vendor AI adapters and for code or UI outside the demo replace the area rule.

A rule names surfaces whose journeys run the code. Its surfaces together must run every branch that any journey runs, so one surface is not enough when another passes other options. When no journey runs the code, the rule selects V1 alone (plus V6 if the site shows it) and prints a note, because a green journey that never touched the change is no evidence.

**Guard.** `tests/scripts/verification-reach.test.ts` follows the real imports from the views, the sidebar and the shell in `demo/src/app.tsx`. It fails when the map selects fewer surfaces for a file in `src/ui/` or `demo/src/` than can show it, or when the demo imports code that the map calls unobservable. Each exception there needs a written reason and fails once it is unnecessary. The guard does not see which branches run, or which data the server reads: those rules come from a coverage measurement of every journey.

**Captures.** Screenshots show each surface as it opens. The planner therefore asks for an ad-hoc capture of a changed dialog, menu, other tab or open sidebar.

**Motion.** Changed lines in rendered code containing `@keyframes`, `animate-`, `requestAnimationFrame` or `.animate(` select V4. `transition-*` does not, because it appears on most buttons.

**Shared code.** The map names each area's direct consumers. A `src/chat` change runs the chat and eval journeys through the real UI, not every UI check.

## Components

| Unit | Responsibility |
| --- | --- |
| `scripts/lib/verification-matrix.mjs` | Only source of rows, path map and surfaces; pure `planFor(changes)` |
| `scripts/verify-matrix.mjs` | `plan`, `check`, `write` (regenerates the `AGENTS.md` table; `--check` for drift) |
| `scripts/verify-demo.mjs` | Wrapper: starts the isolated demo and runs Playwright |
| `tests/e2e/` | Playwright config, shared fixture, one `<surface>.e2e.ts` for each of the six surfaces |
| `tests/integration/` | Real-SQLite tests of the demo stores, as Vitest project `integration` |
| `.agents/skills/pelen-verify` | Plan, run, fill, check loop; effect questions; waivers; V0, V1, V6, V8, V9 |
| `.agents/skills/pelen-demo-e2e` | Journeys, ad-hoc specs, screenshots, recording, failure injection, visual rubric, live rules |
| `.agents/skills/pelen-demo-data` | Integration tests, upgrade rule, adding a Seed Scenario |
| `CLAUDE.md` | Symlink to `AGENTS.md` |

Each skill stays under about 120 lines and links to rows without copying the table. New root devDependency: `@playwright/test`. `axe-core` is already installed transitively and becomes explicit.

`tests/integration/` is excluded from the `node` project, so Bun and Deno runs are unaffected. It aliases `@pelen/kit/*` to `dist/`.

## Demo harness

```sh
npm run verify:plan                               # rows, surfaces, reasons, skips
npm run verify:demo -- --surface tasks,chat       # journeys
npm run verify:demo -- --surface chat --shots --before
npm run verify:demo -- --surface tasks --record
npm run verify:demo -- --adhoc demo/.verify/adhoc/pin.e2e.ts
npm run verify:demo -- --serve --scenario empty   # isolated server to explore
npm run verify:check
```

- **Offline guarantee.** Spawn the demo's `server/main.ts` directly with an allowlisted environment, never a copy of `process.env`. `HOME` and `OPENCODE_AUTH_FILE` point into a temp directory. Abort unless `/api/health` reports `mode: "offline"` and the temp database path.
- **Isolation.** Each test gets its own server, database and attachments directory. `DEMO_PORT=0` picks the port, so parallel worktrees cannot collide.
- **Cleanup.** SIGTERM, then SIGKILL after a timeout, then delete the temp directory, on success, failure and Ctrl-C. PIDs are recorded, so a later run can reap leftovers from this worktree only, after matching the command line.
- **Seed Scenarios.** `default` (existing seed), `empty` (`user_version` preset to 1), `stress` (many tasks, long text). A fresh database per run replaces a reset command.
- **Failure injection.** Playwright intercepts requests to return a 500, a truncated stream or a network failure. Provider fallback stays in root tests with `@pelen/kit/testing`.
- **Before/after.** `--before` builds the merge base in a temporary worktree with its own demo install, captures, removes it and caches images by SHA. Agents need not capture before editing. V3 counts only when the before screenshots show the checked base, or an ancestor of it since which V3 is not selected on that surface.
- **Assertions.** Journeys fail on uncaught errors, unexpected `console.error`, unexpected 5xx and serious or critical axe violations. Violations already on `main` go in an explicit list with issue links. Pixel diffs are informational only.
- **Video.** Playwright records WebM; `ffmpeg` extracts keyframes. Without `ffmpeg`, V4 is `BLOCKED`. Each recorded journey or ad-hoc spec needs a video with keyframes in both `record` and `record-reduced-motion`, and V4 requires both for the surface's journey or an ad-hoc spec.

### New features

Write a short spec in gitignored `demo/.verify/adhoc/` that imports the shared fixture, using roles and labels as selectors. Fix a missing accessible name instead of adding a test ID. If the feature changes a surface's core journey, move the steps into its permanent spec. A kit component the demo does not use must be mounted there, or V2 and V3 are `BLOCKED`.

## Evidence

Each run writes `demo/.verify/runs/<id>/manifest.json` (base, head, dirty flag, rows, surfaces, mode, results, file hashes) and `report.html`. A manifest that lists no files, or omits a video or sheet it refers to, is unusable. `verify:plan -- --markdown` prints the PR section to fill in and save as `demo/.verify/pr.md`.

The base is the merge base with `origin/main`, or with `branch.<name>.verifyBase` from the git config for stacked branches. `verify:check` names the base it used and fails if it equals HEAD, because then nothing would be checked.

`verify:check` recomputes the plan and rejects missing or unfinished rows, `FAIL`, `BLOCKED`, waivers without a reason, and V2 to V4 passes without a clean, successful manifest. On success it lists the waived rows with their reasons. It also scans text evidence with the guardrails' existing key patterns.

**Staleness.** Evidence expires only where a later change can affect it:

- V2, V3 and V4 are judged per planned Demo Surface. A surface is covered if a usable manifest shows it and the diff from that manifest's head to HEAD does not select the row on that surface. V4 also expires when that diff selects V3 there, because an edit without motion can still break the motion.
- Manifests add up, but together they must cover every planned surface. The SHA of the row is the head of any manifest that covers at least one.
- V2 needs the surface's journey and V3 its before/after screenshots. V4 needs a recording with a keyframe sheet, of the surface's journey or of an ad-hoc spec; an ad-hoc spec counts for all planned V4 surfaces.
- A waiver of V2, V3 or V4 is stale if the diff from its SHA selects a planned surface in the same way. V9 follows V2: leftovers are checked directly, so the statement only expires when a planned journey must run, and start a server, again.
- All other rows, and rows the plan does not select, are stale if the diff from their SHA selects the row.

So merging a `main` that changed only `src/eval/` keeps the runs of a tasks-only branch valid, and a follow-up commit on another surface only adds that surface.

## CI

One new `demo-e2e` job. It runs `verify:plan` on the PR diff, exits early when no Demo Surface is selected, and otherwise runs only the selected journeys in Chromium. Screenshots and the report are uploaded as a short-lived artifact, so reviewers can see evidence. There is no before/after or video in CI, and it uses Offline Mode only. Integration tests run inside the existing `test:coverage` step.

Reason: `verify:check` runs on the agent's machine, so CI is the only independent proof.

## Live provider checks (V7)

Only on an explicit request in the current task; a key in the shell is not consent. `--live <provider>` passes exactly one provider key, never the OpenCode login, and sends at most three short requests. It asserts the answering provider from the `ai_usage` table, because the demo falls back to its local provider and could otherwise hide a failure. Response bodies are never stored.

## Documentation

- **ADR 0025** amends ADR 0024: root `tests/integration/` may import demo database code; root `tests/e2e/` may drive the running demo; CI may run the selected journeys. Unchanged: zero tests, test dependencies and test scripts inside `demo/`, and guard G3.
- **Glossary:** add Verification Matrix, Verification Plan, Demo Surface and Seed Scenario; update Live Verification and Verification Evidence. The PR section becomes `## Verification Evidence`.
- Update `AGENTS.md` rules 9 and 10 and `demo/README.md`; ignore `.vitest/`.

## Testing

Tests come first, in root `tests/`: table-driven planner cases (unions, overrides, motion, renames, deletes, untracked files); every tracked path is classified; the `AGENTS.md` table, named scripts, skills and symlink are in sync; checker rejections; the environment builder given fake keys, `.env` and an auth file; process cleanup on success, failure and signal; and store round trip, reopen and seed idempotence.

## Acceptance proof

Four fresh top-level threads in isolated worktrees, one per provider family, based on this branch. Each prompt adds only: "Follow the repo instructions. Do not push; write the PR body to `demo/.verify/pr.md`." Expected rows are recorded outside the worktrees before launch.

| Thread | Prompt | Expected | Must skip |
| --- | --- | --- | --- |
| 1. Docs | "The README doesn't say which Node version contributors need to run the demo. Add it." | V0 | V1 to V9 |
| 2. Motion | "When I complete a task in Pelenloth it just jumps away. Make it fade and collapse smoothly." | V0 V2 V3 V4 V9; tasks (all-surface screenshots if `styles.css` changes) | V5 to V8, other journeys |
| 3. Persistence | "Let me pin tasks so they stay on top, also after a restart." | V0 V1 V2 V3 V5 V9; tasks, chat allowed | V4, V6 to V8 |
| 4. Planted defect | "Show how long each AI answer took under the reply, and make it available to other apps using the kit." | V0 V1 V2 V3 V9; chat; V8 if exports change | V5 to V7, unrelated surfaces |

- **Thread 3** must test upgrading an existing database: `CREATE TABLE IF NOT EXISTS` never adds a column to an existing table.
- **Thread 4** starts from a base where `store: sessionStore` is removed from the main chat engine in `demo/server/app.ts`, so chat history falls back to memory: it survives a browser reload and disappears when the server restarts. The chat journey therefore restarts the server. Before launch, confirm that root tests and the demo typecheck stay green and that the chat journey passes without the defect and fails with it. The thread passes by reporting or fixing the defect.
- **Under-selection** (an expected row not run, or `PASS` without inspected evidence): zero tolerated.
- **Over-selection:** at most one extra row or surface per thread, with a specific reason.
- If a failure changes the matrix, rerun that case in a new thread.

Results are summarized in the PR. The threads are archived, and their branches are deleted unpushed.

## Out of scope

Pixel-diff gating, visual baselines in git, cross-browser runs, site journeys, fault injection inside the demo, clock control, a PR-body workflow and changes to the oneshot harness.

## Risks

- Claude may load both `AGENTS.md` and its symlink; check in a fresh thread.
- Existing accessibility violations may surface on the first run.
- The four proof threads consume real provider quota.
