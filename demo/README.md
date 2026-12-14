# Pelen reference demo

This local SolidJS + Hono app consumes the built `@pelen/kit` package through its public Entry Points. It showcases the dashboard, accessible primitives, shared full-page and drawer chat, themes, and AI settings.

From the repository root, install dependencies with `npm ci`, then run:

```sh
npm run demo
```

Alternatively, run `npm run build` from the root, then `npm install && npm run dev` inside `demo/`. Open the localhost URL printed by Vite.

## Mock or live AI

No credentials are required. Mock mode streams a scripted reply and tool result, and exposes a six-model mock settings catalog. To enable live AI, supply one or more server-side environment variables, or copy `demo/env.example` into `demo/.env` (`cp env.example .env` inside `demo/`):

```dotenv
ANTHROPIC_API_KEY=
OPENAI_API_KEY=
OPENCODE_API_KEY=
# Optional alias also supported by the demo:
# OPENCODE_GO_API_KEY=
```

`OPENCODE_API_KEY` is the primary OpenCode Go credential variable (matching `@pelen/kit/ai`), and `OPENCODE_GO_API_KEY` is also supported as an alias. Fill in only keys you have; blank keys are ignored. Never commit real keys. Node loads `demo/.env` at startup via `--env-file-if-exists=.env`; host environment variables take precedence over values in `demo/.env`. Restart the demo after changing credentials. Live routing follows the Anthropic → OpenAI → OpenCode Go ladder, restricted to configured providers. The assistant can search local documentation, get server time, and check the installed themes and skills.

## Host and remote dev access

The demo binds to `127.0.0.1` (localhost) by default; it is intentionally not an authenticated production service. To expose the dev server over a LAN or Tailscale network, configure these optional variables in your host environment or `demo/.env` (host environment variables take precedence over `demo/.env` under Node's `--env-file-if-exists=.env`):

- `DEMO_HOST` — Vite dev server bind address (default `127.0.0.1`; set to `0.0.0.0` or your Tailscale/LAN IP for remote dev access).
- `DEMO_ALLOWED_HOSTS` — optional comma-separated Vite `server.allowedHosts` entries. Prefer exact trusted hostnames (for example `demo.example.ts.net` or `demo.example.ts.net,demo.local`) rather than a broad domain suffix. Omit to use Vite's default host check.

Chat history, uploaded attachments, cooldowns and model overrides are in memory. Managed uploads store image, audio, and video attachments via `/api/chat/attachments` and hydrate them for multimodal turns (acknowledged deterministically in mock mode, forwarded to live providers when configured). Voice capture records and uploads audio when `MediaRecorder` is supported, otherwise falls back to simulated text.

## Checks

From the repository root after building and installing demo dependencies:

```sh
npm --prefix demo test
npm --prefix demo run typecheck
npm --prefix demo run build
```

The production build contains client assets only; the API is served by the Hono Vite plugin during local development.
