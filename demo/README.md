# Pelenloth — Live Verification Baseline

Pelenloth (`demo/`) is a private, unpublished, zero-test full-stack SolidJS + Hono + SQLite application that consumes `@pelen/kit` exclusively through its public subpath Entry Points. It serves as the repository's **Live Verification Baseline** for manually verifying UI, theme, chat, RPC, Eval Lab, and telemetry changes before review.

## What Pelenloth exercises

- **Public `@pelen/kit` Entry Points**: `@pelen/kit/ai`, `@pelen/kit/ai/fs`, `@pelen/kit/themes`, `@pelen/kit/chat`, `@pelen/kit/chat/server`, `@pelen/kit/chat/fs`, `@pelen/kit/system`, `@pelen/kit/system/native`, `@pelen/kit/eval`, `@pelen/kit/eval/server`, `@pelen/kit/server`, `@pelen/kit/rpc`, `@pelen/kit/rpc/server`, `@pelen/kit/ui`, and `@pelen/kit/skills` (plus `@pelen/kit/themes/tailwind.css` and `@pelen/kit/ui/tailwind.css`).
- **6 SQLite persistence seams** in `demo/data/pelenloth.db` (`CooldownStore`, `QueryableUsageLedger`, `ChatSessionStore`, `AiLadderStore`, `AiModelOverride` callbacks, and `EvalStore`), alongside `fileAttachmentStore` on disk (`demo/data/attachments`) and workspace projects/tasks/activity tables.
- **20 built-in themes** across core, Omarchy, and editorial palettes with the FOUC-free `THEME_INLINE_SCRIPT` pre-paint hook and `<ThemeSwitcher>`.
- **7 custom chat cards** (`pelenloth.todo-card`, `pelenloth.todo-list`, `pelenloth.todo-diff`, `pelenloth.triage-plan`, `pelenloth.plan-sequence`, `pelenloth.analytics-card`, and `pelenloth.status`) plus a server-rendered PNG velocity chart artifact (`/api/artifacts/velocity.png`).
- **Eval Lab & Eval Copilot**: `<EvalLab>` connected to seeded datasets, deterministic + LLM judge scorers, live SSE Eval Runs, an Eval Copilot chat route (`/api/eval/copilot`), and a `sqlite-todos` ingestion adapter that imports workspace tasks directly into evaluation datasets.
- **Native system telemetry**: `@pelen/kit/system/native` coalescing sampler streaming live CPU, RAM, GPU, and disk metrics over SSE into `<SystemStatusStrip>`, `<CpuCard>`, `<RamCard>`, `<GpuCard>`, and `<DiskCard>`, paired with SQLite table stats and the active Entry Point catalog.

## Quick start

From the repository root, install dependencies with `npm ci`, then boot the dev server:

```sh
npm run demo
```

This builds `@pelen/kit`, installs `demo/` dependencies, and starts Vite + Hono dev mode on `http://127.0.0.1:5173`. It runs in Offline Mode only when no provider key or `LMSTUDIO_BASE_URL` is set in the shell or `demo/.env` and no OpenCode login file (`OPENCODE_AUTH_FILE` or `~/.local/share/opencode/auth.json`) provides credentials. For guaranteed offline exploration (including agent verification), run `npm run verify:demo -- --serve` instead.

To run the standalone production server against the built browser bundle:

```sh
npm run build
npm --prefix demo run build
npm --prefix demo run start
```

The production server serves `/api/*` and `demo/dist` on `http://127.0.0.1:4173` by default (override with `DEMO_PORT` or `PORT`).

## Offline Mode vs Live Mode

- **Offline Mode**: Zero credentials are required. When no provider key or `LMSTUDIO_BASE_URL` is set in the shell or `demo/.env` and no OpenCode login file (`OPENCODE_AUTH_FILE` or `~/.local/share/opencode/auth.json`) provides credentials, Pelenloth routes through its deterministic `pelenloth-local` provider so tasks, Magic Capture, triage, breakdown, streaming SSE chat + tools, custom cards, AI Settings, and Eval Lab all work out of the box. Use `npm run verify:demo -- --serve` to guarantee Offline Mode even when keys, `LMSTUDIO_BASE_URL`, or an OpenCode login file exist on the machine.
- **Live Mode**: Export provider keys in your shell environment, or copy the key-less template into a local gitignored `demo/.env`:

```sh
cp demo/.env.example demo/.env
```

Supported server-side provider variables:

- `OPENCODE_API_KEY` — OpenCode Go primary credential (`OPENCODE_GO_API_KEY` is also accepted as an alias; `OPENCODE_AUTH_FILE` or `~/.local/share/opencode/auth.json` is consulted via `openCodeAuthFile()`).
- `OPENAI_API_KEY` — OpenAI
- `ANTHROPIC_API_KEY` — Anthropic
- `GEMINI_API_KEY` or `GOOGLE_API_KEY` — Google Gemini
- `LMSTUDIO_BASE_URL` (with optional `LMSTUDIO_MODEL`) — local LM Studio server

Node loads `demo/.env` at startup via `--env-file-if-exists=.env` (and Vite mirrors `demo/.env` to the server-side `process.env` in dev only); **host shell environment variables always take precedence** over `demo/.env`. Never commit `demo/.env` or real keys. Keys never enter client bundles, logs, SQLite, or HTTP responses — Settings and System expose `configured: true|false` and active provider names only.

## Runtime support

- **Node.js `>= 22.13.0`** (`node:sqlite`) — canonical runtime for both dev (`npm run demo`) and production (`npm --prefix demo run start`).
- **Bun** (`bun:sqlite`) — best-effort support for running the built server (`bun demo/server/main.ts` after `npm --prefix demo run build`).

## Live Verification checklist

Before starting a change, run `npm run verify:plan` to see the required rows and Demo Surfaces. Run the selected checks against isolated offline servers with `npm run verify:demo -- --surface <surfaces>` (adding `--shots --before` or `--record` when selected), or explore interactively offline with `npm run verify:demo -- --serve`. Do not use `npm run demo` for verification, because it goes live when a provider key, `LMSTUDIO_BASE_URL`, or an OpenCode login file is present. Before review, record every row under `## Verification Evidence` in `demo/.verify/pr.md` and make `npm run verify:check` pass.

### What to look at

1. **Design System & Themes**: Switch across light and dark palettes (core, Omarchy, editorial) via `<ThemeSwitcher>` and check `<AppShell>`, tabs, dialogs, cards, badges, contrast, and keyboard focus states.
2. **Streaming Chat & Tools**: Exercise both the full-page AI Copilot (`/chat`) and `<ChatSidebar>` drawer — verify SSE token streaming, tool calls, all affected custom chat cards (`pelenloth.*`), `/api/artifacts/velocity.png`, session persistence, and attachments/voice controls.
3. **tRPC & SQLite**: Create, edit, filter, break down, triage, and complete tasks on `/` (including Magic Capture), then reload the browser to confirm state persists in `demo/data/pelenloth.db`.
4. **Eval Lab**: Open `/eval`, inspect datasets and scorers, run a live Eval Run over SSE, test SQLite task ingestion and baseline comparison, and send a prompt in Eval Copilot.
5. **System Telemetry**: Open `/system`, confirm live SSE updates in `<SystemStatusStrip>` and CPU/RAM/GPU/Disk cards, and inspect SQLite table counts and active Entry Points.

Save local Verification Evidence (run manifests, reports, screenshots, recordings, and keyframe sheets) in gitignored `demo/.verify/`, and never put API keys, `.env` contents, or unredacted credentials in captures or PR text. Generate the PR section template with `mkdir -p demo/.verify && npm --silent run verify:plan -- --markdown > demo/.verify/pr.md`, fill in every row, publish the inspected screenshots and recordings with `npm run verify:publish-media`, and run `npm run verify:check`.

## Zero tests by design

`demo/` intentionally contains **zero** unit, integration, or end-to-end test files, zero test runner dependencies, and no `test` script (`npm run guard` enforces this). All automated tests live in root `tests/`: `tests/integration/` tests the demo SQLite database, its stores and the Origin Guard directly, and `tests/e2e/` drives the running demo through Playwright (ADR 0025).

CI validates `demo/` through static and build gates, runs `tests/integration/` inside the Vitest coverage suite, and runs the selected `tests/e2e/` journeys in the `demo-e2e` job:

```sh
npm run guard
npm --prefix demo run typecheck
npm --prefix demo run build
npm run guard:bundle -- --bundle demo/dist
```

During CI, `npm --prefix demo run build` runs with synthetic **Canary Keys** in provider env vars so `npm run guard:bundle` proves no secret env value or server-only SQLite import reaches `demo/dist`.

## Loopback default & LAN/Tailscale access

Pelenloth binds to `127.0.0.1` (loopback) by default. Its Origin Guard answers only trusted hosts, for pages and `/api/*` alike, and rejects everything else with `403`. It is a local development and verification app, not an authenticated multi-user service: everyone in your tailnet who can reach it can use it, so limit access with Tailscale ACLs.

At startup the demo asks the local `tailscale` command for this machine's own full MagicDNS name and Tailscale IPs, and trusts exactly these. No other `*.ts.net` name or Tailscale address is trusted, and the detected names are never logged.

**Recommended: `tailscale serve`.** Keep the demo on loopback and let Tailscale terminate HTTPS:

```sh
npm run demo
tailscale serve --bg 5173    # or 4173 for `npm --prefix demo run start`
```

Then open `https://demo.example.ts.net`, with the full name of your machine.

**Direct binding.** Bind to the Tailscale IP of the machine:

```sh
DEMO_HOST=100.64.0.1 npm run demo
```

Then open `http://100.64.0.1:5173` or `http://demo.example.ts.net:5173`.

Optional server-side variables, in your shell or `demo/.env`:

- `DEMO_HOST`: bind address (default `127.0.0.1`). A concrete address is trusted automatically, a wildcard such as `0.0.0.0` is not.
- `DEMO_PORT`: standalone server port (default `4173`; falls back to `PORT`).
- `DEMO_ALLOWED_HOSTS`: comma-separated exact `host` or `host:port` entries to trust as well, such as a LAN IP or the short name of the machine. Short names are not trusted by default, because any network can resolve them.
- `DEMO_ALLOWED_ORIGINS`: comma-separated exact `http://` or `https://` origins. Tailscale does not need it.
- `DEMO_TAILSCALE`: `auto` (default) detects the Tailscale names of this machine, `off` does not.

Tailscale Funnel is not supported: requests from the public internet get `403`. Restart the demo after the machine joins a tailnet or gets a new name. Never commit personal tailnet hostnames or local network addresses.

## Resetting local state

Delete `demo/data` to wipe the local SQLite database (`pelenloth.db`, `-wal`, `-shm`) and uploaded attachments (`demo/data/attachments`). Pelenloth automatically recreates and re-seeds the database on the next start:

```sh
rm -rf demo/data
```

Local Verification Evidence stored in `demo/.verify/` can be cleared the same way (`rm -rf demo/.verify`).
