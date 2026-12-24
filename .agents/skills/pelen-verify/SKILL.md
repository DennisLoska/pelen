---
name: pelen-verify
description: Use when planning, running, or checking Verification Matrix rows (V0, V1, V6, V8, V9), filling in demo/.verify/pr.md, handling waivers or stale evidence, or classifying new paths. Maintainer-only; never shipped to package consumers.
---

# Verification workflow (V0, V1, V6, V8, V9)

Follow the generated Verification Matrix in `AGENTS.md`. Changed paths select the minimum rows; add rows for any effect the paths do not show.

## Verification loop

1. In a fresh worktree, install dependencies once with `npm ci`.
2. Run `npm run verify:plan` before editing (`--base <ref>`, `--json`, `--markdown`, `--surfaces`). Before any edit, base equals `HEAD`, so it selects only `V0`; this first run shows the format, and the plan after committing is the binding one.
3. Build the change test-first, commit, and rerun `npm run verify:plan`. Runs on a dirty tree record `dirty: true` and cannot back a `PASS`, and `npm run verify:check` rejects uncommitted or untracked files.
4. Run every selected row. Use `pelen-demo-e2e` for V2, V3, V4, and V7, and `pelen-demo-data` for V5.
5. Create the evidence directory and generate the PR table template:
   ```sh
   mkdir -p demo/.verify
   npm --silent run verify:plan -- --markdown > demo/.verify/pr.md
   ```
6. Fill in every row (`V0` to `V9`) under `## Verification Evidence`.
7. When V3 or V4 is `PASS`, publish the media you inspected: `npm run verify:publish-media` (see [Published media](#published-media)).
8. Run `npm run verify:check` (add `--base <ref>` or `--file <path>` when needed). Fix every reported error and repeat until it passes. Then use `demo/.verify/pr.md` in the PR description.
9. As the last step, run `npm --silent run verify:publish-media -- --summary` and embed the printed Markdown (local screenshots and recordings) in the executive summary of your final T3 Code reply. Never put these local paths in a PR: `verify:check` rejects them.

## Effect questions

Ask these after `npm run verify:plan` and add any matching row:

- Does anything look different (layout, theme, copy, accessibility)? Add **V3**.
- Is it only right over time (animation, gesture, drag, scroll-follow, streaming cadence)? Add **V4**.
- Must state survive a restart or upgrade an existing database? Add **V5**.
- Does the published package shape or a scaffolded app change? Add **V8**.
- Does `pelen.dev` or a public skill under `skills/` show it? Add **V6**.

## Statuses and rules

Every `PASS` and `WAIVED` row needs a real commit SHA (7 to 64 hex characters, never `HEAD`) and at least 10 characters of evidence or reason (not counting Markdown formatting, and containing no capitalized `TODO`/`TBD` or generated placeholder phrase such as `<fill in: ...>`, `<what you saw>`, or `<run the planned journeys with --surface: ...>`, matched case-insensitively).

- `PASS`: You ran the check on this change and inspected the output. Example: `V1 | PASS | 1234567890ab | npm run typecheck and npm run test passed`.
- `FAIL`: The check failed; blocks review until fixed. Example: `V2 | FAIL | 1234567890ab | tasks journey failed after reload`.
- `BLOCKED`: Missing tool (Chromium, `ffmpeg`) or no way to view images; blocks review until resolved. Example: `V4 | BLOCKED | 1234567890ab | ffmpeg is not installed`.
- `WAIVED`: A selected row cannot observe the change, with a specific reason. Example: `V2 | WAIVED | 1234567890ab | edited line is a comment only`. "Small change" is not a valid reason. **V0 cannot be waived.**
- `N/A`: Only for unselected rows. Example: `V6 | N/A | - | no site or public skill changed`.

## Row commands

- **V0:** Run `npm run guard`, `npm run lint`, and `npm run build && npm run docs:check`. Fill in `## Verification Evidence`. Until CI runs, record a row like `V0 | PASS | <sha> | guard, lint, build and docs:check passed; CI pending`, and merge only when CI is green.
- **V1:** Write a failing root test first, make it pass, then run `npm run typecheck` and `npm run test`. Run `npm run docs:coverage` when public exports change.
- **V6:** Run `npx vitest run tests/site tests/skills`, `npm run site:build`, and `npm run guard:bundle -- --bundle site/dist`, then view the changed pages.
- **V8:** Run `npm run verify:package`. When `src/cli/` or `templates/` changed, also run `npm pack` and `node scripts/smoke-scaffold.mjs --runtime node --tarball "pelen-kit-*.tgz"`, then delete the tarball afterwards and never commit it.

## Published media

`npm run verify:publish-media` takes the newest accepted run of every V3 and V4 surface and pushes its screenshots, recordings, and keyframe sheets to the public, append-only Media Branch `feat/screenshots`. It then writes a Media Receipt per run (`demo/.verify/media/<run-id>.json`) and embeds the `verification-media` block in `demo/.verify/pr.md`.

- **It is public and permanent.** The branch is append-only and world-readable. Look at every image and keyframe sheet first; the command refuses V3 and V4 rows that are unfinished. Preview with `--dry-run`.
- **Scan:** One failing file blocks the whole publish: PNG metadata or trailing bytes, a file that is not WebM, more than 10 MiB per file or 50 MiB in total, key shapes, or the value of a credential in the environment.
- **Host telemetry:** `system` screenshots, `system` recordings, recordings whose spec path mentions `system`, and ad-hoc recordings in runs covering `system` or with no declared surfaces stay local and the block says so. Pass `--allow-host-telemetry` only when the user asks for it. An ad-hoc spec on another surface whose filename does not mention `system` cannot be statically detected, so never publish an ad-hoc recording that opens `/system`.
- **Exit codes:** `0` done or already published, `1` not publishable, `2` usage error, `3` blocked (no GitHub remote, no push access, or the branch kept moving). Without push access, pass `--remote <name>` for your fork.
- **`verify:check` stays offline.** It compares receipts and block with the run manifests. After new runs, or if somebody edited the block, publish again. `WAIVED` and `N/A` rows need no media.

## Unclassified paths

Unclassified paths select V1, V2, V3, and V8 on all six Demo Surfaces. Add the path to `PATH_RULES` in `scripts/lib/verification-matrix.mjs`, add a test case in `tests/scripts/verification-matrix.test.ts`, and run `npm run matrix:write`. `tests/scripts/verification-reach.test.ts` fails when the rule misses a Demo Surface that can show the file: add the surface, or an exception with a reason.

## Staleness

After new commits, rerun only the rows and surfaces `npm run verify:check` reports as stale. V2, V3, V4, and V9 expire per planned Demo Surface (V4 also expires on a V3 change there; V9 follows V2). For missing or stale demo runs, `verify:check` prints the exact combined `npm run verify:demo` command to run.

## Cleanup (V9)

Stop every server, browser, or worktree you started by its exact PID, and remove worktrees you created with `git worktree remove`. Never use `pkill` or `killall`. A PID named by the checkout lock message or a V9 error can belong to another agent in a shared checkout; leave any process you did not start alone and wait. `npm run verify:check` inspects the records in `demo/.verify/state/` (`servers/`, `processes/`, `worktrees/`, `live/`, `media/`) and fails if harness leftovers remain. The next `npm run verify:demo` or `npm run verify:publish-media` removes what a killed command left behind. The check sees only what the harness started, not `npm run demo` or your own `git worktree add`.

## Stacked branches

Set the branch base once in git config:

```sh
git config branch.<name>.verifyBase <ref>
```

You can also pass `--base <ref>` to `verify:plan`, `verify:demo`, and `verify:check`. `verify:check` fails when the resolved base equals `HEAD`. Give `verify:demo --before` the same base as `verify:check`: V3 counts only if its before screenshots show that base, or an ancestor of it since which the surface has not changed.
