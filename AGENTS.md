# AGENTS.md — `pelen`

## North Star

`pelen` is an open-source, opinionated full-stack TypeScript + SolidJS kit designed for rapid development of AI-enabled web applications. Installing `@pelen/kit` gives an application ready-made themes, accessible SolidJS + `@kobalte/core` + Tailwind v4 UI primitives, an `<AppShell>`, a floating chat launcher + horizontally resizable chat sidebar, a Telos-inspired single-row chat composer (with file upload and microphone input hooks), Lothendil-inspired AI Settings components, a streaming chat SSE protocol + Fetch-standard server handler, and the quota-aware `@pelen/kit/ai` LLM router — all working seamlessly together while remaining clean, composable, and open-sourceable.

## Core Architectural Rules

1. **Single package, strict subpath boundaries.** Root `package.json` publishes `@pelen/kit` with 20 Entry Points listed in the Entry Point Manifest (`scripts/lib/entry-points.mjs`): 16 `web` Entry Points (Web-standard Core; run on every Runtime: Node, Bun, Deno, Cloudflare Workers, Vercel Edge) and 4 Host Entry Points (`host`; Node, Bun and Deno only). `openai` is the sole hard runtime dependency; RPC and UI peers are optional `peerDependencies`:
   - `@pelen/kit` and `@pelen/kit/ai` — quota-aware LLM router, usage ledgers, tools, prompt templates, and agent definitions, Env Source / Credential Source resolution (`readEnv`, `pelen({ env })`, provider `credentialSource`) (only hard runtime dependency is `openai`).
   - `@pelen/kit/ai/fs` — Host Entry Point (Host Capability `fs`): `fileCooldownStore`, `loadPromptFile` / `loadPromptDir`, and the `openCodeAuthFile` Credential Source.
   - `@pelen/kit/themes` — zero-dependency CSS custom properties for 20 built-in palettes (3 core + 10 Omarchy + 7 editorial) plus `--syn-*` syntax tokens, Tailwind v4 bridge (`@pelen/kit/themes/themes.css`, `@pelen/kit/themes/tailwind.css`), and FOUC-free theme runtime.
   - `@pelen/kit/chat` — isomorphic chat SSE protocol, parser/encoder, pure `reduceChat` reducer, `sseTransport`, `scriptedTransport`, `uploadChatAttachment`, `deleteChatAttachment`.
   - `@pelen/kit/chat/server` — Fetch-standard `createChatHandler`, `createChatSessionsHandler`, `createChatAttachmentsHandler`, `createAiSettingsHandler`, `createSSEResponse`, transport-agnostic `createChatEngine` / `createAiSettingsService`, `memorySessionStore`, and `memoryAttachmentStore` wired to `@pelen/kit/ai`.
   - `@pelen/kit/chat/fs` — Host Entry Point (Host Capability `fs`): atomic filesystem-backed `fileAttachmentStore`.
   - `@pelen/kit/system` — isomorphic system telemetry types, formatters, rolling history (`createTelemetryHistory`), `fetchSystemSnapshot`, and `sseSystemTelemetryClient`.
   - `@pelen/kit/system/server` — probe-driven sampler (`createSystemSampler({ probe })`) and Fetch-standard HTTP/SSE handlers (`createSystemHandler`, `createSystemSSEHandler`).
   - `@pelen/kit/system/native` — Host Entry Point (Host Capabilities `os`, `fs`, `child_process`): native System Probe (`createNativeSystemProbe`) and `createNativeSystemSampler`.
   - `@pelen/kit/eval` — isomorphic evaluation domain types, artifact URL sanitizer, SSE protocol/parser/encoder, pure `reduceEvalRun` reducer, Wilson CI & concordance statistics, baseline comparison, JSONL codec, and Fetch/SSE `createEvalClient`.
   - `@pelen/kit/eval/server` — server-side evaluation stores, deterministic/LLM/VLM/panel scorers, concurrent run engine, ingestion adapters, Eval Copilot tools, and Fetch-standard HTTP/SSE handler wired to `@pelen/kit/ai`.
   - `@pelen/kit/eval/fs` — Host Entry Point (Host Capability `fs`): JSON-on-disk `fileEvalStore`.
   - `@pelen/kit/media` - one versioned Zod v4 schema for the metadata of media assets (`AssetMetadataSchema`, `parseAssetMetadata`, `importLegacyMetadata`, `assetEmbeddingText`, `sidecarFilename`) (`zod` is its optional `peerDependency`).
   - `@pelen/kit/server` — runtime-agnostic `createPelenServer` composer (Pelen Server) with `chatFeature`, `aiSettingsFeature`, `systemFeature`, `evalFeature` and `chatRoute`: one `authorize`, one `onError`, uniform `{ error: { code, message, retryable } }` bodies, built-in Origin Guard, health/version endpoints, Custom Routes.
   - `@pelen/kit/rpc` — isomorphic Zod v4 protocol schemas, typed tRPC client factory (`createPelenClient`), and tRPC adapters (`zod` and `@trpc/client` are optional `peerDependencies`, plus type-only `@trpc/server`).
   - `@pelen/kit/rpc/server` — tRPC v11 router factories (`createPelenTrpc`, `createChatTrpcRouter`, `createAiSettingsTrpcRouter`, `createSystemTrpcRouter`, `createEvalTrpcRouter`, `createPelenRouter`), `zodChatTool`, and Fetch/Hono adapters (`zod` and `@trpc/server` are optional `peerDependencies`).
   - `@pelen/kit/ui` — SolidJS 1.9 + `@kobalte/core` + Tailwind v4 UI kit (`solid-js`, `@kobalte/core`, `clsx`, `tailwind-merge`, `class-variance-authority`, and `onnxruntime-web` for optional local WebGPU/ONNX STT are optional `peerDependencies`).
   - `@pelen/kit/skills` — packaged agent skills (`skills/`) teaching coding agents how to install and compose `@pelen/kit` correctly.
   - `@pelen/kit/testing` - framework-free test kit (Test Clock, Scripted Providers with `reply.*`/`fail.*` Script Outcomes, Attempt Trace + `expectRoutes`, seam fakes, `createTestRouter`, `runChatTurn`, Select Control Helpers for Playwright and DOM tests) that drives the real Router on every Runtime; no peers.
2. **Import-direction invariants** (enforced by `tests/boundaries.test.ts` against the Entry Point Manifest; `npm run verify:package` runtime consumers re-check the built `dist/` on Bun, Deno and edge):
   - `src/index.ts` re-exports only `./ai/index.js`.
   - `src/ai` imports only `openai`; never imports `themes`, `chat`, `system`, `eval`, `rpc`, `ui`, or `skills`.
   - `src/themes` has zero internal or external imports.
   - `src/chat` (client) is isomorphic: zero external, `ai`, or Node-only imports.
   - `src/chat/server` imports only `chat` and `ai` (never `system`, `eval`, `rpc`, or `ui`).
   - `src/system` (client) is isomorphic: zero external or Node-only imports.
   - `src/system/server` imports only `system` (never `ai`, `chat`, `eval`, `rpc`, or `ui`).
   - `src/eval` (client) is isomorphic: zero external, `ai`, or Node-only imports.
   - `src/eval/server` imports only `eval` and `ai` (never `chat`, `system`, `rpc`, or `ui`).
   - `src/media` imports only `zod` and its own modules; no other area imports it.
   - `src/server` imports only leaf modules of `chat`, `chat/server`, `ai`, `system`, `system/server`, `eval`, `eval/server` (never any area `index.js` barrel, host-specific probe/file-store modules, `rpc`, `ui`, or any `node:*`); `tests/server/runtime-agnostic.test.ts` additionally walks the built `dist/server` JS and `.d.ts` closures.
   - `src/rpc` (client) imports only `chat` (client), `system` (client), `eval` (client), `themes`, and optional RPC client peers (`zod`, `@trpc/client`, type-only `@trpc/server`); zero `ai`, server, or Node-only runtime imports.
   - `src/rpc/server` imports only `rpc`, `chat`, `chat/server`, `ai`, `system`, `system/server`, `eval`, `eval/server`, and optional RPC server peers (`zod`, `@trpc/server`) (never `ui` or a Host Entry Point).
   - `src/ui` imports only `themes`, `chat` (client), `system` (client), `eval` (client), and UI optional peers (`solid-js`, `@kobalte/core`, `clsx`, `tailwind-merge`, `class-variance-authority`, optional dynamic `onnxruntime-web`); never `ai`, `rpc`, or `*/server`.
   - `src/skills` imports nothing outside `src/skills` (no `node:*`; skill content is embedded in `src/skills/data.ts`).
   - Host Entry Points: `src/ai/fs` imports only `ai` and `node:*`; `src/chat/fs` imports only `chat`, `chat/server`, and `node:*`; `src/eval/fs` imports only `eval`, `eval/server`, and `node:*`; `src/system/native` imports only `system`, `system/server`, and `node:*`.
   - Web Entry Points (every manifest row with `runtime: "web"`) never import `node:*` or bare built-ins (including type-only imports), never reference Node globals (`process`, `Buffer`, `__dirname`, `NodeJS`, …), and never import a Host Entry Point. `src/ai/env.ts` is the sole Node-global exemption (structural `globalThis` env reads). `tests/boundaries.test.ts` and the `npm run verify:package` runtime consumers (Bun-only, Deno, edge `vm` with Web globals only) enforce this.
   - `src/testing` uses relative imports only (never `node:*` or external packages) into `testing`, `ai`, `chat`, `chat/server`, `system`, `system/server`, `eval` and `eval/server` (never `rpc`, `ui`, `themes` or `skills`); it never imports `src/index.ts` or `src/ai/index.ts`, and imports from `system/server` and `eval/server` are type-only. Its transitive runtime imports must be free of Node built-ins.
   - `src/cli` (the non-Entry-Point Scaffold CLI behind the `pelen` bin) imports only `node:*` and `src/cli`.
   - Server-only (including `src/server`) and React consumers MUST never pull `solid-js` or `@kobalte/core`; non-RPC bundles never pull `@trpc/*`, and only `rpc` and `media` bundles pull `zod`.
3. **Database-agnostic seams.** Never couple `pelen` to SQLite, Postgres, Drizzle, or any ORM. Persistence and host integration sit behind clean interfaces (`CooldownStore`, `ChatSessionStore`, `ChatAttachmentStore`, `UsageLedger`, `SystemProbe`, `EvalStore`, and AI override callbacks) with in-memory/file/native defaults.
4. **Zero secret leaks.** API keys (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_API_KEY`, OpenCode Go credentials) are resolved server-side at runtime from an explicit `apiKey`, an Env Source (`process.env`, `Bun.env`, `Deno.env`, or Workers `env` bindings), or a Credential Source (e.g. `openCodeAuthFile()` from `@pelen/kit/ai/fs`). Never commit API keys, `.env` files (only key-less `.env.example` templates may be committed), SQLite databases, or credential files (`auth.json`); never embed keys in `site/` or `demo/` client bundles (forbid `VITE_*KEY|TOKEN|SECRET|PASSWORD`, Vite `define`/`envPrefix` in `demo/`, and client `process.env` reads); never render, log, persist, or return any key value (Settings and System expose `configured: true|false` only); never forward raw provider error bodies to chat clients; and never let any key reach Verification Evidence (screenshots, screen recordings, PR/issue text, chat transcripts, or agent logs). Enforced by `npm run guard`, `npm run guard:bundle` (with Canary Keys), ESLint, and `npm run verify:package`.
5. **Public-specifier dogfooding.** `site/` (Cloudflare Pages docs at `pelen.dev`) and `demo/` (the Pelenloth Demo App and Live Verification Baseline, with its own `demo/package.json`) import only public `@pelen/kit/*` specifiers, never `../src/*`.
6. **Keep `skills/` and `GLOSSARY.md` synchronized.** Whenever public Entry Points, theme tokens, chat events, or UI components change, update `skills/` (so `@pelen/kit/skills` and docs downloads stay accurate) and `GLOSSARY.md`. This is enforced by `npm run docs:check` (ADR 0016), per category: Entry Points, Chat Events and theme IDs must appear in `skills/`, the site and `GLOSSARY.md`; theme tokens in the pelen-themes skill and `site/content/themes.md`; UI components in `site/content/components.json` and the pelen-ui skill (subparts or a Docs Baseline entry excepted).
7. **Document every public export.** TSDoc follows `docs/tsdoc-style.md` and is enforced by the Doc Coverage Gate (`npm run docs:coverage`, `tests/docs/`). The API Reference (`/api/<entry>`, `/docs/api/<entry>.md`, `llms-full.txt`) is generated from the built declarations at `site:build`; never hand-edit it.
8. **Known Model IDs in docs.** Model IDs in `site/content/*.md`, `site/content/components.json`, `skills/*/SKILL.md`, `README.md`, `GLOSSARY.md`, `AGENTS.md`, `src/ui/**/*.tsx`, `demo/**/*.{ts,tsx}` and `site/src/**/*.{ts,tsx}` must be current `KNOWN_MODELS` IDs (`src/ai/models.ts`); update a lifecycle there when a vendor deprecates or retires a model, and every doc snippet must type-check or carry `no-check: <reason>`.
9. **Verify by the matrix.** `demo/` is the Live Verification Baseline. Before you start, run `npm run verify:plan`; before review, complete every selected row of the [Verification Matrix](#verification-matrix) and make `npm run verify:check` pass. Changed paths set the minimum; add rows for effects the paths do not show. Work in Offline Mode, keep evidence in gitignored `demo/.verify/`, and record it in the PR section `## Verification Evidence`. Inspect V3 and V4 media, then publish it with `npm run verify:publish-media` (ADR 0027).
10. **`demo/` has zero tests.** Keep zero test files, test runner dependencies and `test` scripts inside `demo/`. Tests that need the demo live in the root: `tests/integration/` may import demo server modules (such as the database code and the Origin Guard), `tests/e2e/` may drive the running demo, and CI runs the selected journeys (ADR 0025, ADR 0027).
11. **`demo/` never ships.** `demo/` stays `private`, outside root `package.json#files`, and blocked from the tarball by `npm run guard` and `npm run verify:package` (including the Demo Sentinel). Never import `demo/` from `src/`, `templates/`, or `skills/`.

## Verification Matrix

Generated from `scripts/lib/verification-matrix.mjs`; `npm run verify:plan` prints the path map's result for your change.

<!-- verification-matrix:start (generated by npm run matrix:write; do not edit) -->

| Row | Trigger | Mandatory verification | Skill |
| --- | --- | --- | --- |
| V0 | Every PR | `npm run guard`, `npm run lint`, `npm run build && npm run docs:check`; PR `## Verification Evidence`; CI green before merge | `pelen-verify` |
| V1 | Logic, types or tooling | Failing-first root test, `npm run typecheck`, `npm run test`; `npm run docs:coverage` if exports change | `pelen-verify` |
| V2 | A journey, API, stream or tool the demo can exercise offline | Demo typecheck, `npm run verify:demo -- --surface <s>`; add or update the journey | `pelen-demo-e2e` |
| V3 | Anything rendered: UI, theme, layout, copy, accessibility | V2 + `--shots --before`: light/dark at 1280 and 390 px; open every image and note what you saw; publish with `npm run verify:publish-media` | `pelen-demo-e2e` |
| V4 | Correct only over time: animation, gesture, drag, scroll-follow, streaming cadence | V3 + `--record`; inspect keyframes; check reduced motion; publish with `npm run verify:publish-media` | `pelen-demo-e2e` |
| V5 | Demo schema, stores, seeds, or a kit store seam | `npx vitest run --project integration`: round trip, reopen, upgrade of an existing database | `pelen-demo-data` |
| V6 | `site/`, public `skills/` | `npx vitest run tests/site tests/skills`, `npm run site:build`, `npm run guard:bundle -- --bundle site/dist`; view changed pages | `pelen-verify` |
| V7 | **Explicit request only**: live provider, release, deploy | `verify:demo -- --live <provider>`, or the release/deploy runbook | `pelen-demo-e2e`, `pelen-release`, `pelen-site-deploy` |
| V8 | Package shape: exports, Entry Points, dependencies, build, CLI, `templates/` | `npm run verify:package`; CLI/templates: `npm pack`, `node scripts/smoke-scaffold.mjs --runtime node --tarball "pelen-kit-*.tgz"`, delete tarball | `pelen-verify` |
| V9 | You started a server, browser or worktree | Stop only what you own; `verify:check` confirms | `pelen-verify` |

- Report every row as `PASS`, `FAIL`, `BLOCKED`, `WAIVED` or `N/A`. `PASS` needs evidence from this change that you inspected. Missing tools or no image support means `BLOCKED`.
- `WAIVED` is for a selected row that cannot observe the change, with a reason. V0 cannot be waived.
- Unclassified paths select V1, V2, V3 and V8 on all surfaces until they are added to the matrix.
- `npm run verify:check` must pass before review. A missing, stale or unjustified row is a blocking finding.
- After you inspected the V3 and V4 media, `npm run verify:publish-media` publishes it to the public, append-only `feat/screenshots` branch and embeds it in `demo/.verify/pr.md`. `verify:check` fails without it.
- Finish with an executive summary that embeds the local screenshots and recordings printed by `npm run verify:publish-media -- --summary`. Never put these local paths in a PR.
- A feature request never authorizes V7.

<!-- verification-matrix:end -->

## Deploy & Release

Full runbooks live in repo-local maintainer skills (never shipped to consumers; `.claude/skills` symlinks to `.agents/skills`). Load them before deploying or releasing:

- `.agents/skills/pelen-site-deploy/SKILL.md` — `https://pelen.dev` on Cloudflare Pages: automatic deploy, `npm run site:deploy`, infrastructure, token rotation, troubleshooting.
- `.agents/skills/pelen-release/SKILL.md` — releasing `@pelen/kit`: version bump PR, `vX.Y.Z` tag, npm Trusted Publishing, recovery.

Hard rules:

- **pelen.dev deploys automatically** when site-affecting changes merge to `main` (`.github/workflows/pages.yml`). PRs only build. Use `npm run site:deploy -- --production` solely to recover from a broken CI deploy, from a clean `main` matching `origin/main`.
- **Releases are tag-driven:** bump the version on a PR (`npm version <patch|minor|major> --no-git-tag-version`), merge, then push a `vX.Y.Z` tag on `main`. `.github/workflows/release.yml` publishes to npm with provenance and creates the GitHub Release.
- **Never add an `NPM_TOKEN`** or any npm/Cloudflare token to the repo or repo-level CI secrets, and never `npm publish` locally. npm trusts exactly `DennisLoska/pelen` + `release.yml` (do not rename it); Cloudflare secrets live only in the `main`-restricted `cloudflare-pages` GitHub environment.
- Maintainer skills belong in `.agents/skills/`, never in `skills/` (that folder is the public `@pelen/kit/skills` content shipped to npm and pelen.dev).

## Key Commands

`typecheck`, `test`, `test:coverage`, `test:bun`, `test:deno` and `verify:package` build `dist/` first. Each has a `:no-build` variant (for example `npm run test:no-build`) that reuses the current `dist/`. CI and release jobs build once and then run only those.

- `npm run typecheck` — TypeScript check across library and site
- `npm run lint` — ESLint across library, tests, site, and demo
- `npm run guard` — Static guardrails (no tracked secrets/DBs, key-less `.env.example`, zero tests in `demo/`, npm tarball exclusion and Demo Sentinel checks, client bundle exposure checks)
- `npm run guard:bundle` — Scan a built client bundle directory (`-- --bundle <dir> [--canary <value>]`) for leaked credentials, Canary Keys, and server-only SQLite imports
- `npm run test` — Build + full Vitest suite (`node` + `jsdom`/Solid projects)
- `npm run build`: Build `dist/` (`ai`, `ai/fs`, `themes`, `chat`, `chat/fs`, `system`, `system/native`, `eval`, `eval/fs`, `media`, `server`, `rpc`, `ui`, `skills`, `testing`, `cli`)
- `npm run template:write` — Regenerate `src/cli/template.ts` (and sync template dependency ranges) from `templates/app/`
- `npm run test:bun` / `npm run test:deno` — Build + Node-project Vitest suite under Bun (`bun --bun run test:bun`) or Deno
- `npm run docs:coverage` — Doc Coverage Gate over the built `.d.ts` (TSDoc rules + Doc Example compilation; run `npm run build` first; `-- --entry <slug>` to scope)
- `npm run verify:package` — Pack tarball and verify server-only (Node/Bun), React/plain, and Solid/TW4 consumers, plus Runtime consumers (Bun-only, Deno, edge) when their binaries exist. Flags (after `--`): `--runtimes=bun,deno,edge` selects Runtimes, `--require-runtimes` fails instead of skipping a missing Runtime, `--runtime-only` skips the standard consumers, `--bun` is shorthand for `--runtimes=bun --require-runtimes`
- `npm run build:testing` — Build the Testing Kit and its dependencies
- `npm run test:runtimes` — Build, then run the `@pelen/kit/testing` conformance cases under `bun test` and `deno test --no-check --no-prompt` (zero Deno permissions: the kit must stay hermetic; needs Bun and Deno 2 locally; CI job `testing-runtimes`)
- `npm run site:build` — Build the Cloudflare Pages docs site for `pelen.dev` (including `llms.txt`, `llms-full.txt`, and skill downloads)
- `npm run site:deploy` — Build and deploy `site/dist` to Cloudflare Pages via Wrangler CLI. Defaults to a preview of the current branch (`--branch`, `--dry-run`, `--skip-build`; never `main` implicitly); `--production` requires a clean `main` matching `origin/main` (`--force` bypasses with a warning)
- `npm run demo` — Run the Pelenloth Live Verification Baseline (`demo/` with its own `demo/package.json`); offline only without a provider key or `LMSTUDIO_BASE_URL` in the shell or `demo/.env` and without an OpenCode login file (`OPENCODE_AUTH_FILE` or `~/.local/share/opencode/auth.json`) (use `npm run verify:demo -- --serve` for guaranteed Offline Mode)
- `npm run docs:check`: Docs↔code sync gates (snippets, model IDs, Entry Points, numeric claims, exported-API docs, rule-6 coverage, generated artifacts); run `npm run build` first. `--live` also compares pelen.dev, `--prune-baseline` shrinks the Docs Baseline (ADR 0016)
- `npm run verify:plan`: Print the Verification Plan for this branch (`--base <ref>`, `--json`, `--markdown`, `--surfaces`)
- `npm run verify:demo`: Build the candidate and run isolated demo Playwright checks (`--surface`, `--shots[=<csv>]`, `--before`, `--record`, `--adhoc`, `--scenario`, `--serve`, `--live`)
- `npm run verify:publish-media`: Publish inspected V3 and V4 media to the append-only `feat/screenshots` branch and embed it in `demo/.verify/pr.md` (`--base <ref>`, `--file <path>`, `--remote <name>`, `--allow-host-telemetry`, `--dry-run`); `--summary` prints Markdown with local paths for the final reply
- `npm run verify:check`: Validate `demo/.verify/pr.md` against the Verification Plan, run manifests, Media Receipts, leftovers, and secret scans (`--base <ref>`, `--file <path>`)
- `npm run matrix:write`: Regenerate the Verification Matrix table in `AGENTS.md` from `scripts/lib/verification-matrix.mjs` (`--check` for drift)
