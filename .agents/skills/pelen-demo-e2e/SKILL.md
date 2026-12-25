---
name: pelen-demo-e2e
description: Use when running Verification Matrix demo checks (V2, V3, V4, V7), writing ad-hoc Playwright specs, inspecting screenshots or motion keyframes, injecting failures, or running an explicit live provider check. Maintainer-only; never shipped to package consumers.
---

# Demo verification and Playwright journeys (V2, V3, V4, V7)

Use `npm run verify:demo` to run isolated offline Playwright checks against `demo/`. Each run builds `@pelen/kit`, runs the demo typecheck required by V2, and builds `demo/` automatically. Commit before running so `manifest.json` records `dirty: false` and can back a `PASS`.

## Setup

Install dependencies and Chromium once:

```sh
npm ci
npx playwright install chromium
```

Install system `ffmpeg` for V4 recordings. Exit codes from `verify:demo`: `0` passed, `1` check failure, `2` usage error, `3` blocked (missing Playwright, Chromium, `ffmpeg`, live key, or checkout lock held by another run).

## Commands

Surfaces: `tasks`, `chat`, `insights`, `eval`, `settings`, `system`.

```sh
npm run verify:demo -- --surface tasks,chat              # V2 journeys (light and dark)
npm run verify:demo -- --surface chat --shots --before   # V3 shots (1280 and 390 px, light and dark)
npm run verify:demo -- --surface tasks --shots=tasks,chat,insights,eval,settings,system --before
npm run verify:demo -- --surface tasks --record          # V4 video and keyframe sheets
npm run verify:demo -- --surface <s> --adhoc <spec> --record
npm run verify:demo -- --adhoc demo/.verify/adhoc/pin.e2e.ts
npm run verify:demo -- --serve --scenario empty          # isolated offline server (default, empty, stress)
```

`--scenario` applies to `--serve`, `--adhoc`, and `--shots`; permanent journeys always use `default`. Each run writes `demo/.verify/runs/<id>/report.html` and `manifest.json`, and prints suggested lines for `demo/.verify/pr.md`. Base screenshots cache under `demo/.verify/base/<sha>/`.

For interactive offline exploration, use `npm run verify:demo -- --serve`, never `npm run demo` (which goes live when a provider key or `LMSTUDIO_BASE_URL` is set in the shell or `demo/.env`, or when an OpenCode login file at `OPENCODE_AUTH_FILE` or `~/.local/share/opencode/auth.json` provides credentials). Because `--serve` runs until stopped, holds the checkout lock (other `verify:demo` runs exit `3`), and makes `verify:check` fail V9, start it in the background and stop it with the `kill <pid>` command it prints.

## Ad-hoc specs and demo coverage

Put feature-specific specs under `demo/.verify/adhoc/<feature>.e2e.ts` (plain characters in the path; must end with `.e2e.ts`):

```ts
import { expect, injectFailure, sendChat, test } from "../../../tests/e2e/fixture.js";

test("verifies the new feature", async ({ page, open, restart, checkA11y }) => {
  await open("tasks");
  // interact with the page, then verify persistence and accessibility
  await restart("tasks");
  await checkA11y("tasks");
});
```

Do not add `test.use({ scenario: "default" })` to an ad-hoc spec; it silently overrides `--scenario` passed to `verify:demo`. Move the steps into `tests/e2e/<surface>.e2e.ts` when a surface's core journey changes. If a kit component is not mounted in `demo/`, mount it in `demo/` first; otherwise V2 and V3 are `BLOCKED`.

## Selectors, persistence, and failure injection

- **Selectors:** Use ARIA roles and accessible names (`getByRole`, `getByLabel`). Fix a missing accessible name in the component; never add a test ID or a fixed wait.
- **Persistence:** Always verify persistence with `await restart("<surface>")` (navigates to `about:blank`, runs `demo.restart()` on the same SQLite database, and reopens the surface), not only `page.reload()`. In-memory state survives a reload.
- **Failure injection:** Call `guard.expectFailure(pathname)` with an exact pathname such as `"/api/chat"` (no globs) before `await injectFailure(page, urlGlob, kind)`, where `kind` is `"http-500"`, `"network"`, or `"truncated-stream"`. Clear the route with `await page.unroute(urlGlob)`. An API request that is still unanswered 2 seconds after the test ends fails it, unless `guard.expectFailure` allows its pathname.

## Visual rubric (V3)

Open every before and after image in `demo/.verify/runs/<id>/shots/` (or through `report.html`). Check each image for:

1. Hierarchy and alignment.
2. Clipping or horizontal overflow at 390 px.
3. Contrast and keyboard focus in both light and dark themes.
4. Empty, loading, and error states. Captures wait until loading has finished, so check loading and error states with an ad-hoc spec.
5. Long text handling (`--scenario stress`).
6. Unintended differences from the before screenshot.

Write one sentence per image in `demo/.verify/pr.md`. Never mark V3 `PASS` without viewing the images.

The telemetry strip in the shell is a grey box on every surface except `system`, because its values differ in every run. Evaluation timings and activity timestamps also differ between before and after; ignore them unless your change affects them.

## Motion rubric (V4)

The recording must contain the changed motion, which the permanent journey often does not exercise. Combine the journey with an ad-hoc motion spec using `npm run verify:demo -- --surface <s> --adhoc <spec> --record`, and make the ad-hoc spec wait until the animation has ended before it reloads or finishes. With `--record`, every selected journey and ad-hoc spec needs a video with keyframes in both `record` and `record-reduced-motion`; a spec that opens no page or sets `video: "off"` fails the run.

Open the extracted keyframe sheets (`recordings/<name>/sheet-*.png`) in reading order for both normal (`record` / `record-adhoc`) and reduced-motion (`record-reduced-motion` / `record-reduced-motion-adhoc`) runs. Check start, middle, and end states, layout jumps, mid-flight interruption, and that reduced motion removes or shortens animation.

Describe only what a frame shows, and name the sheet. Recordings run at 25 fps and can drop frames, so a short animation may jump from start to end. If the middle is missing, record again. If it is still missing, capture it in the ad-hoc spec: right after the trigger, pause the animations with `document.getAnimations()`, set `currentTime` to about 25, 50 and 75 % of the duration, and save a `page.screenshot` to `testInfo.outputPath(...)` each time. Passing motion assertions do not prove that the motion is visible.

## Publish and summarize (V3, V4)

After you opened every image and filled in V3 and V4 in `demo/.verify/pr.md`:

```sh
npm run verify:publish-media -- --dry-run            # what would be published, after the scan
npm run verify:publish-media                         # push to feat/screenshots, embed in demo/.verify/pr.md
npm --silent run verify:publish-media -- --summary   # local paths for the final T3 Code reply
```

Published media is public and permanent. Media of the `system` surface shows host telemetry and stays local unless the user asks for `--allow-host-telemetry`; it is still part of `--summary`. Never publish an ad-hoc recording that opens `/system`. End your final reply with an executive summary that embeds the screenshots and recordings from `--summary`. `pelen-verify` has the rules and exit codes.

## Live provider check (V7)

Run `npm run verify:demo -- --live <provider>` (`openai`, `anthropic`, `gemini`, `opencode-go`; combines with no other flag) **only** when the current user request explicitly asks for it. A key in the shell is not consent.

The runner passes only that provider's env key (never the OpenCode login file), sends one prompt asserting 1 to 3 rows in `ai_usage` from that provider, and suppresses traces, screenshots, and error output. Never paste provider replies into logs, evidence files, or PR text.
