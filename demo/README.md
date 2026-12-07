# Pelen reference demo

This local SolidJS + Hono app consumes the built `pelen` package through its public Entry Points. It showcases the dashboard, accessible primitives, shared full-page and drawer chat, themes, and AI settings.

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

`OPENCODE_API_KEY` is the primary OpenCode Go credential variable (matching `pelen/ai`), and `OPENCODE_GO_API_KEY` is also supported as an alias. Fill in only keys you have; blank keys are ignored. Never commit real keys. Node loads the local file at startup. Restart the demo after changing credentials. Live routing follows the Anthropic → OpenAI → OpenCode Go ladder, restricted to configured providers. The assistant can search local documentation, get server time, and check the installed themes and skills.

The demo binds to localhost by default; it is intentionally not an authenticated production service. Chat history, cooldowns and model overrides are in memory. Attachment previews are local; only metadata is included in chat requests. Dictation uses browser speech recognition when supported, otherwise simulated text.

## Checks

From the repository root after building and installing demo dependencies:

```sh
npm --prefix demo test
npm --prefix demo run typecheck
npm --prefix demo run build
```

The production build contains client assets only; the API is served by the Hono Vite plugin during local development.
