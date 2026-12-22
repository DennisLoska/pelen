---
name: pelen-verify
description: Use when planning, running, or checking Verification Matrix rows (V0, V1, V6, V8, V9), filling in demo/.verify/pr.md, handling waivers or stale evidence, or classifying new paths. Maintainer-only; never shipped to package consumers.
---

# Verification workflow (V0, V1, V6, V8, V9)

Follow the generated Verification Matrix in `AGENTS.md`. Changed paths select the minimum rows; add rows for any effect the paths do not show.

## Verification loop

1. Run `npm run verify:plan` before editing (`--base <ref>`, `--json`, `--markdown`, `--surfaces`).
2. Build the change test-first, then commit before collecting evidence. Runs on a dirty tree record `dirty: true` and cannot back a `PASS`, and `npm run verify:check` rejects uncommitted or untracked files.
3. Run every selected row. Use `pelen-demo-e2e` for V2, V3, V4, and V7, and `pelen-demo-data` for V5.
4. Create the evidence directory and generate the PR table template:
   ```sh
   mkdir -p demo/.verify
   npm --silent run verify:plan -- --markdown > demo/.verify/pr.md
   ```
5. Fill in every row (`V0` to `V9`) under `## Verification Evidence`, then run `npm run verify:check` (add `--base <ref>` or `--file <path>` when needed). Fix every reported error and repeat until it passes.

## Effect questions

Ask these after `npm run verify:plan` and add any matching row:

- Does anything look different (layout, theme, copy, accessibility)? Add **V3**.
- Is it only right over time (animation, gesture, drag, scroll-follow, streaming cadence)? Add **V4**.
- Must state survive a restart or upgrade an existing database? Add **V5**.
- Does the published package shape or a scaffolded app change? Add **V8**.
- Does `pelen.dev` or a public skill under `skills/` show it? Add **V6**.

## Statuses and rules

Every `PASS` and `WAIVED` row needs a real commit SHA (7 to 64 hex characters, never `HEAD`) and at least 10 characters of evidence or reason (never starting with `<`, `TODO`, or `TBD`).

- `PASS`: You ran the check on this change and inspected the output. Example: `V1 | PASS | 1234567890ab | npm run typecheck and npm run test passed`.
- `FAIL`: The check failed; blocks review until fixed. Example: `V2 | FAIL | 1234567890ab | tasks journey failed after reload`.
- `BLOCKED`: Missing tool (Chromium, `ffmpeg`) or no way to view images; blocks review until resolved. Example: `V4 | BLOCKED | 1234567890ab | ffmpeg is not installed`.
- `WAIVED`: A selected row cannot observe the change, with a specific reason. Example: `V2 | WAIVED | 1234567890ab | edited line is a comment only`. "Small change" is not a valid reason. **V0 cannot be waived.**
- `N/A`: Only for unselected rows. Example: `V6 | N/A | - | no site or public skill changed`.

## Row commands

- **V0:** Run `npm run guard`, `npm run lint`, and `npm run build && npm run docs:check`. Fill in `## Verification Evidence`. Write `CI pending` until CI runs, and merge only when CI is green.
- **V1:** Write a failing root test first, make it pass, then run `npm run typecheck` and `npm run test`. Run `npm run docs:coverage` when public exports change.
- **V6:** Run `npx vitest run tests/site tests/skills`, `npm run site:build`, and `npm run guard:bundle -- --bundle site/dist`, then view the changed pages.
- **V8:** Run `npm run verify:package`, plus `node scripts/smoke-scaffold.mjs` when `src/cli/` or `templates/` changed.

## Unclassified paths

Unclassified paths select V1, V2, V3, and V8 on all six Demo Surfaces. Add the path to `PATH_RULES` in `scripts/lib/verification-matrix.mjs`, add a test case in `tests/scripts/verification-matrix.test.ts`, and run `npm run matrix:write`.

## Staleness

After new commits, rerun only the rows and surfaces `npm run verify:check` reports as stale. V2, V3, V4, and V9 expire per planned Demo Surface (V4 also expires on a V3 change there; V9 follows V2). For missing or stale demo runs, `verify:check` prints the exact combined `npm run verify:demo` command to run.

## Cleanup (V9)

Stop every server, browser, or worktree you started by its exact PID. Never use `pkill` or `killall`. `npm run verify:check` inspects `demo/.verify/state/servers/` and `demo/.verify/state/worktrees/` and fails if owned leftovers remain.

## Stacked branches

Set the branch base once in git config:

```sh
git config branch.<name>.verifyBase <ref>
```

You can also pass `--base <ref>` to `verify:plan`, `verify:demo`, and `verify:check`. `verify:check` fails when the resolved base equals `HEAD`.
