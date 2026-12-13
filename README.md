# pelen

**An opinionated full-stack TypeScript + SolidJS kit for building AI web apps.** Install one package, `@pelen/kit`, and get an LLM router with automatic fallbacks, a streaming chat protocol and server handler, 18 ready-made themes, accessible SolidJS UI components, evaluation tooling, and agent skills that teach coding agents how to use it all.

[![npm version](https://img.shields.io/npm/v/@pelen/kit)](https://www.npmjs.com/package/@pelen/kit)
[![license](https://img.shields.io/badge/license-MIT-blue)](./LICENSE)
[![CI](https://github.com/DennisLoska/pelen/actions/workflows/ci.yml/badge.svg)](https://github.com/DennisLoska/pelen/actions/workflows/ci.yml)

**[Documentation](https://pelen.dev)** · [Getting started](https://pelen.dev/getting-started) · [Components](https://pelen.dev/components) · [API reference](https://pelen.dev/api) · [llms.txt](https://pelen.dev/llms.txt) · [Releases](https://github.com/DennisLoska/pelen/releases)

## Features

- **LLM router** (`@pelen/kit/ai`): fallback ladders across OpenAI, Anthropic, and OpenCode Go with quota-aware cooldowns, usage ledgers, tools, prompt templates, and agents.
- **Streaming chat** (`@pelen/kit/chat`, `@pelen/kit/chat/server`): an SSE chat protocol with a pure client reducer and `CustomPart` cards that tools can return via `toolCustomResult`. The Fetch-standard handler runs on Node, Bun, Deno, Cloudflare Workers, and Vercel Edge and integrates with Hono.
- **Themes** (`@pelen/kit/themes`): 18 palettes as plain CSS custom properties, a Tailwind v4 bridge, and a flash-free theme runtime. Works without any JavaScript framework.
- **SolidJS UI** (`@pelen/kit/ui`): accessible Kobalte-based primitives, `<AppShell>`, a floating chat launcher with a resizable sidebar and Chat Renderer Registry, AI Settings, and `<EvalLab>`.
- **Evaluation** (`@pelen/kit/eval`): datasets, deterministic and LLM/VLM scorers, a concurrent run engine, confidence intervals, and baseline comparison.
- **System telemetry** (`@pelen/kit/system`): CPU, memory, and GPU probes with HTTP/SSE handlers and dashboard cards.
- **Typed RPC** (`@pelen/kit/rpc`): optional tRPC v11 + Zod v4 routers and a typed client.
- **Agent skills** (`@pelen/kit/skills`): skills that teach coding agents to install and compose pelen correctly.
- **Testing kit** (`@pelen/kit/testing`): scripted providers, a fake clock, seam fakes, and framework-free route assertions that exercise the real router under Vitest, Jest, `bun:test`, or `Deno.test`.

`openai` is the only hard dependency. UI and RPC peers are optional, so server-only, React, and plain-CSS apps never pull in SolidJS, tRPC, or Zod. See [Entry Points](#entry-points) for the full list of subpaths.

Every Entry Point except the three Host Entry Points runs on Node, Bun, Deno, Cloudflare Workers and Vercel Edge; see [Runtimes](https://pelen.dev/runtimes). Upgrading from 0.1? See [CHANGELOG.md](CHANGELOG.md).

---

## Quick Start

### Create an app

```bash
npx @pelen/kit create my-app && cd my-app && npm run dev
```

The Starter App includes a themed SolidJS shell, streaming chat and AI settings. In **Offline Mode**, the server streams a canned reply until you add a provider key from `.env.example` to `.env`.

| Runtime | Create and start |
| --- | --- |
| Bun | `bunx --bun @pelen/kit create my-app && cd my-app && bun run dev` |
| Deno | `deno run -A npm:@pelen/kit create my-app && cd my-app && deno task dev` |

Plain `bunx` follows the Node shebang. Use `--bun` as above or append `--runtime bun` to generate Bun scripts.

### Add to an existing app

Install `@pelen/kit` and set `OPENAI_API_KEY` on the server. One [Pelen Server](https://pelen.dev/server) serves chat, sessions and settings under `/api`.

```ts
import { openai, pelen as buildRouter } from "@pelen/kit/ai";
import { aiSettingsFeature, chatFeature, createPelenServer } from "@pelen/kit/server";

const router = buildRouter().use(openai({ defaultModel: "gpt-6-luna" })).build();

export const pelen = createPelenServer({
  router,
  chat: chatFeature(),
  settings: aiSettingsFeature(),
});
```

In Hono, mount it with `app.all("/api/*", (c) => pelen(c.req.raw))`. This example is open for local development. Before deployment, add `authorize` to authenticate callers and keep the **Origin Guard** enabled for cookie-based sessions. For multiple users, store settings overrides per principal.

### SolidJS + Tailwind v4

Import Tailwind v4 and the two `@pelen/kit` stylesheets in your main CSS file:

```css
@import "tailwindcss";
@import "@pelen/kit/themes/tailwind.css";
@import "@pelen/kit/ui/tailwind.css";
@source "./";
```

Compose `<AppShell>`, `<ChatLauncher>`, `<ChatSidebar>`, and `<ChatPanel>`:

```tsx
import { createSignal } from "solid-js";
import {
  AppShell,
  ChatLauncher,
  ChatPanel,
  ChatSidebar,
  PelenApiProvider,
  createPelenChat,
} from "@pelen/kit/ui";

export function App() {
  return (
    <PelenApiProvider apiBase="/api">
      <Workspace />
    </PelenApiProvider>
  );
}

function Workspace() {
  const [chatOpen, setChatOpen] = createSignal(false);
  const chat = createPelenChat();

  return (
    <AppShell
      brand={<span class="font-semibold">My App</span>}
      nav={[{ label: "Overview", href: "/" }]}
      currentPath="/"
    >
      <div class="p-6">Main content</div>

      <ChatLauncher open={chatOpen()} onOpen={() => setChatOpen(true)} />
      <ChatSidebar open={chatOpen()} onClose={() => setChatOpen(false)}>
        <ChatPanel chat={chat} variant="drawer" />
      </ChatSidebar>
    </AppShell>
  );
}
```

The child component reads the provider’s API Base when it creates the controller. An explicit `createPelenChat({ transport: sseTransport({ url }) })` still works.

### Low-level handlers (advanced)

Compose providers with a fallback Ladder and expose a Fetch-standard streaming chat endpoint:

```ts
import { anthropic, openai, opencodeGo, pelen } from "@pelen/kit/ai";
import { fileCooldownStore, openCodeAuthFile } from "@pelen/kit/ai/fs";
import {
  createChatHandler,
  createHonoChatRoute,
  memorySessionStore,
} from "@pelen/kit/chat/server";

// Host-provided: verify your signed session cookie or bearer token.
declare function verifySessionUserId(request: Request): Promise<string | undefined>;

const router = pelen()
  .use(opencodeGo({ defaultModel: "gpt-6-luna", credentialSource: openCodeAuthFile() }))
  .use(openai({ defaultModel: "gpt-6.2-sol" }))
  .use(anthropic({ defaultModel: "claude-sonnet-5-5" }))
  .fallback("opencode-go", "openai", "anthropic")
  .cooldowns(fileCooldownStore())
  .timeout(30_000)
  .build();

// Local-dev / single-process example: supply `authorize` and a principal-scoped
// store so callers are authenticated and chat sessions stay isolated per user.
const chatOptions = {
  router,
  authorize: async (req: Request) => {
    const userId = await verifySessionUserId(req); // return null to reject with 401
    return userId ? { userId } : null;
  },
  store: memorySessionStore<{ userId: string }>({
    principal: (ctx) => ctx.userId,
  }),
  system: "You are a concise, helpful engineering assistant.",
};

export const handleChat = createChatHandler(chatOptions);

// Hono mounting (`createHonoChatRoute` accepts `CreateChatHandlerOptions`, not a `ChatHandler`):
// app.post("/api/chat", createHonoChatRoute(chatOptions));
```

> **Production auth note:** Leaving `authorize` unset is only appropriate for local development. Production deployments **must** supply `authorize` to authenticate callers and isolate chat sessions by principal (using `memorySessionStore({ principal: (ctx) => ctx.userId })` for a single process or a database-backed `ChatSessionStore` for multi-instance deployments).

`createChatHandler` returns a Fetch-standard `(req: Request) => Promise<Response>` for Node.js 22+, Bun (`Bun.serve({ idleTimeout: 30, fetch: handleChat })`: keep `idleTimeout` above the 15 s chat heartbeat, Bun's default is 10 s), Deno (`Deno.serve(handleChat)`), Cloudflare Workers and Vercel Edge, or pass the same `chatOptions` directly to Hono via `app.post("/api/chat", createHonoChatRoute(chatOptions))`. `fileCooldownStore()` and `openCodeAuthFile()` come from the Host Entry Point `@pelen/kit/ai/fs` (Node, Bun, Deno).

### Runtimes

Every `web` Entry Point uses only Web-standard APIs (`fetch`, Web Streams, `crypto.randomUUID`), so the same imports run on Node, Bun, Deno, Cloudflare Workers and Vercel Edge. Filesystem, OS and subprocess features live in three Host Entry Points (`@pelen/kit/ai/fs`, `@pelen/kit/eval/fs`, `@pelen/kit/system/native`) for Node, Bun and Deno; never import them from edge bundles.

On Cloudflare Workers, pass bindings with `pelen({ env, providers })` and use `memoryCooldownStore()` or a custom `CooldownStore`; `fileCooldownStore()` lives in `@pelen/kit/ai/fs` for Node, Bun and Deno:

```ts
import { memoryCooldownStore, openai, pelen, readEnv } from "@pelen/kit/ai";
import { createChatHandler, memorySessionStore, type ChatHandler, type ChatSessionStore } from "@pelen/kit/chat/server";

// Module scope: build once per `env`, not per request (production needs a durable ChatSessionStore).
const store: ChatSessionStore<string> = memorySessionStore();
const cooldowns = memoryCooldownStore();
const handlers = new WeakMap<object, ChatHandler>();

// Without `authorize`, anyone who finds the URL can spend your API key. Minimal shared-secret
// bearer check (`wrangler secret put CHAT_TOKEN`); verify per-user sessions or tokens in real apps.
function bearerAuth(env: Record<string, unknown>): (req: Request) => string | null {
  const token = readEnv("CHAT_TOKEN", env);
  return (req) => (token && req.headers.get("authorization") === `Bearer ${token}` ? "chat-client" : null);
}

export default {
  fetch(request: Request, env: Record<string, unknown>): Promise<Response> {
    let handleChat = handlers.get(env);
    if (handleChat === undefined) {
      const router = pelen({ env, cooldowns, providers: [openai({ defaultModel: "gpt-6.2-sol" })] });
      handleChat = createChatHandler({ router, store, authorize: bearerAuth(env) });
      handlers.set(env, handleChat);
    }
    return handleChat(request);
  },
};
```

Keys resolve from an explicit `apiKey`, then the Env Source (`env`, or `Deno.env` / `process.env` / `Bun.env`), then an optional `credentialSource`. See [Runtimes](https://pelen.dev/runtimes) for the runtime matrix, Deno permissions, per-Runtime servers and the 0.1 migration table.

### React / Plain CSS

Use `@pelen/kit/themes` and `@pelen/kit/chat` in React or framework-free apps without pulling `solid-js`:

```tsx no-check: React example; the docs type-check compiles tsx against Solid JSX without React types
import "@pelen/kit/themes/themes.css";
import { useEffect } from "react";
import { initTheme, setTheme, THEMES } from "@pelen/kit/themes";

export function ThemePicker() {
  useEffect(() => initTheme(), []);

  return (
    <div style={{ display: "flex", gap: "0.5rem" }}>
      {THEMES.map((theme) => (
        <button key={theme.id} type="button" onClick={() => setTheme(theme.id)}>
          {theme.label}
        </button>
      ))}
    </div>
  );
}
```

### Python / Plain HTML

Every GitHub Release publishes standalone `pelen-themes.css` and versioned `pelen-themes-<version>.css` assets (with `SHA256SUMS`) for non-Node apps (FastAPI, Django, Flask, static HTML):

```html
<!doctype html>
<html lang="en" data-theme="tokyo-night" class="dark">
  <head>
    <meta charset="utf-8" />
    <link rel="stylesheet" href="./pelen-themes.css" />
  </head>
  <body style="background: var(--background); color: var(--foreground);">
    <h1>Hello from pelen themes</h1>
  </body>
</html>
```

---

## Install

```bash
npm install @pelen/kit
```

```bash
bun add @pelen/kit
# or: pnpm add @pelen/kit
# or: yarn add @pelen/kit
```

If you use the SolidJS + Tailwind v4 UI components (`@pelen/kit/ui`), install the optional UI peer dependencies:

```bash
npm install solid-js @kobalte/core clsx tailwind-merge class-variance-authority
```

If you use the tRPC v11 + Zod v4 RPC layer (`@pelen/kit/rpc`, `@pelen/kit/rpc/server`), install the optional RPC peer dependencies:

```bash
npm install zod@^4 @trpc/server@^11 @trpc/client@^11
```

Server-only (Node, Bun, Deno, Workers, Vercel Edge), React, and plain CSS consumers do **not** need `solid-js` or `@kobalte/core`, and non-RPC consumers do **not** need `zod` or `@trpc/*`.

---

## Pre-paint Script

Prevent a flash of wrong theme on page load by inlining `THEME_INLINE_SCRIPT` (under 800 bytes, zero dependencies) into `<head>` before your stylesheet renders:

```ts
import { THEME_INLINE_SCRIPT, themeInlineScript } from "@pelen/kit/themes";

// Default key ("pelen-theme") and default preference ("system"):
const html = `<script>${THEME_INLINE_SCRIPT}</script>`;

// Or customize storage key / legacy migration keys:
const customHtml = `<script>${themeInlineScript({
  storageKey: "my-app-theme",
  legacyKeys: ["old-theme-key"],
  defaultPreference: "tokyo-night",
})}</script>`;
```

---

## Agent Skills

`pelen` ships seven structured Agent Skills (`pelen`, `pelen-themes`, `pelen-ai`, `pelen-chat`, `pelen-ui`, `pelen-eval`, `pelen-testing`) under `skills/` and exports them via `@pelen/kit/skills`:

```bash
mkdir -p .agents/skills
cp -r node_modules/@pelen/kit/skills/* .agents/skills/
```

Programmatic inspection:

```ts
import { getSkill, listSkills } from "@pelen/kit/skills";

console.log(listSkills().map((s) => s.name));
// ["pelen", "pelen-themes", "pelen-ai", "pelen-chat", "pelen-ui", "pelen-eval", "pelen-testing"]

const uiSkill = getSkill("pelen-ui");
```

Downloadable single-file skills and a combined `pelen-skills.md` bundle are also hosted at [https://pelen.dev](https://pelen.dev).

---

## Entry Points

`@pelen/kit` publishes 18 TypeScript/ESM Entry Points (plus 3 CSS subpaths). 15 are `web` (every Runtime); the 3 Host Entry Points need Node, Bun or Deno:

| Specifier | Purpose | Peer Requirements |
| --- | --- | --- |
| `@pelen/kit` / `@pelen/kit/ai` | Quota-aware LLM router (`pelen()`, `createRouter`, providers, `memoryCooldownStore`, usage ledgers, tools/prompts/agents, errors, `readEnv` / Env Source / Credential Source) | None (`openai` is the sole hard dependency) |
| `@pelen/kit/ai/fs` | Host (Node/Bun/Deno, `fs`): `fileCooldownStore`, `loadPromptFile`, `loadPromptDir`, `openCodeAuthFile` | None |
| `@pelen/kit/themes` | Palette definitions (`THEMES`, `PALETTES`, `--syn-*` syntax tokens), theme runtime (`initTheme`, `setTheme`, `getTheme`), and `THEME_INLINE_SCRIPT` | None |
| `@pelen/kit/themes/themes.css` | Standalone CSS custom properties (semantic, chart, and `--syn-*` syntax tokens) for 18 built-in themes: 3 core (`tokyo-night`, `rose-pine`, `light`), 10 Omarchy (`catppuccin`, `gruvbox`, `kanagawa`, `everforest`, `nord`, `osaka-jade`, `matte-black`, `ristretto`, `catppuccin-latte`, `flexoki-light`), and 5 editorial (`gallery`, `white-cube`, `atelier`, `parchment`, `obsidian`) | None |
| `@pelen/kit/themes/tailwind.css` | Tailwind v4 `@theme inline` bridge mapping Semantic Tokens, Chart Tokens, and `--syn-*` syntax tokens | Tailwind CSS v4 |
| `@pelen/kit/server` | Runtime-agnostic Pelen Server composer with `createPelenServer`, `chatFeature`, `aiSettingsFeature`, `systemFeature`, `evalFeature`, and `chatRoute` | None (Fetch server) |
| `@pelen/kit/chat` | Isomorphic Chat Protocol (`x-pelen-chat: 1`), SSE codec, `CustomPart`, pure `reduceChat` reducer, `sseTransport`, `scriptedTransport` | None |
| `@pelen/kit/chat/server` | Fetch-standard `createChatHandler`, `createChatSessionsHandler`, `createAiSettingsHandler`, `createSSEResponse`, transport-agnostic `createChatEngine` / `createAiSettingsService`, `toolCustomResult`, `memorySessionStore`, `createHonoChatRoute` | None (any Runtime) |
| `@pelen/kit/system` | Isomorphic system telemetry types, formatters, rolling history (`createTelemetryHistory`), `fetchSystemSnapshot`, `sseSystemTelemetryClient` | None |
| `@pelen/kit/system/server` | Probe-driven sampler (`createSystemSampler({ probe })`) and Fetch-standard HTTP/SSE handlers (`createSystemHandler`, `createSystemSSEHandler`) | None (any Runtime) |
| `@pelen/kit/system/native` | Host (Node/Bun/Deno, `os`/`fs`/`child_process`): `createNativeSystemProbe`, `createNativeSystemSampler` | None |
| `@pelen/kit/eval` | Isomorphic evaluation domain types, artifact URL sanitizer (`safeArtifactUrl`), SSE protocol/parser/encoder, pure `reduceEvalRun` reducer, Wilson CI & concordance statistics, baseline comparison, JSONL codec, and Fetch/SSE `createEvalClient` | None |
| `@pelen/kit/eval/server` | Server-side evaluation store (`memoryEvalStore`), deterministic/LLM/VLM/panel scorers, concurrent run engine (`createEvalEngine`), ingestion adapters, Eval Copilot tools, and Fetch-standard HTTP/SSE handlers (`createEvalHandler`, `createEvalSSEHandler`) | None (any Runtime) |
| `@pelen/kit/eval/fs` | Host (Node/Bun/Deno, `fs`): `fileEvalStore` | None |
| `@pelen/kit/rpc` | Isomorphic Zod v4 protocol schemas, typed tRPC client factory (`createPelenClient`), and tRPC adapters (`trpcChatTransport`, `trpcAiSettingsClient`, `trpcSystemTelemetryClient`, `trpcEvalClient`, `zodStructuredSchema`) | `zod@^4`, `@trpc/client@^11` |
| `@pelen/kit/rpc/server` | tRPC v11 router factories (`createPelenTrpc`, `createChatTrpcRouter`, `createAiSettingsTrpcRouter`, `createSystemTrpcRouter`, `createEvalTrpcRouter`, `createPelenRouter`), `zodChatTool`, Fetch/Hono adapters (`createPelenFetchHandler`, `createHonoTrpcRoute`) | `zod@^4`, `@trpc/server@^11` |
| `@pelen/kit/ui` | SolidJS + `@kobalte/core` UI primitives, icons, media/data/system cards, `<AppShell>`, `<ChatLauncher>`, `<ChatSidebar>`, `<ChatPanel>`, Chat Renderer Registry, `<AiSettingsPanel>`, `<EvalLab>` | `solid-js`, `@kobalte/core`, `clsx`, `tailwind-merge`, `class-variance-authority` |
| `@pelen/kit/ui/tailwind.css` | `@source` directive scanning compiled `@pelen/kit/ui` utility classes | Tailwind CSS v4 |
| `@pelen/kit/skills` | Packaged Agent Skills (`PELEN_SKILLS`, `listSkills()`, `getSkill()`) | None |
| `@pelen/kit/testing` | Framework-free test kit: `testClock`, `scriptedProvider` + `reply.*`/`fail.*`, `createTestRouter`, `expectRoutes`, seam fakes (`inspectableCooldownStore`, `recordingUsageLedger`, `testSessionStore`, `recordingEvalStore`, `scriptedSystemProbe`, `scriptedJudge`, `scriptedScorer`), `runChatTurn` | None (any Runtime and test runner) |

---

## Local Reference Demo

Run the self-contained reference application (`demo/`, with its own `demo/package.json`) to evaluate `<AppShell>`, themes, `<ChatSidebar>`, `<ChatPanel>`, `<AiSettingsPanel>`, and streaming chat locally:

```bash
npm run demo
```

Provide any combination of provider keys via environment variables (or `demo/.env`) to talk to live models:

- `OPENCODE_API_KEY` — OpenCode Go
- `OPENAI_API_KEY` — OpenAI
- `ANTHROPIC_API_KEY` — Anthropic

With no API keys set, the demo starts cleanly in deterministic **mock mode** so every chat and AI settings flow works out of the box without credentials.

In the Assistant page or chat drawer, choose **Show me a job proposal** and click **Start job**. The progress card updates in place. Reopen the session from the Assistant page’s session list to see the completed card. The job example runs locally in both mock and live mode.

---

## Development

Requirements: Node.js `>= 22.13.0` (and optionally Bun and Deno for Runtime checks).

```bash
npm run typecheck      # TypeScript check across library and site
npm run lint           # ESLint across library, tests, site, and demo
npm run test           # Build + full Vitest suite (node + jsdom/Solid projects)
npm run test:deno      # Build + node Vitest project under Deno (bun --bun run test:bun for Bun)
npm run build          # Build dist/ (ai, ai/fs, themes, chat, system, system/native, eval, eval/fs, server, rpc, ui, skills, testing, cli)
npm run docs:coverage  # TSDoc gate over dist/*.d.ts (after npm run build)
npm run verify:package # Pack tarball and verify server-only (Node/Bun), React/plain, Solid/TW4, site, and Runtime consumers
                       # (Bun-only, Deno, edge; --runtimes=bun,deno,edge, --require-runtimes, --runtime-only, --bun)
npm run test:runtimes  # Run Testing Kit conformance tests under Bun and Deno
npm run site:build     # Build the Cloudflare Pages docs site for pelen.dev (including llms.txt, llms-full.txt, skills)
npm run site:deploy    # Build and deploy site/dist to Cloudflare Pages via Wrangler CLI: preview of the current branch by default
                       # (--branch, --dry-run, --skip-build); --production only from a clean main matching origin/main (--force overrides)
npm run demo           # Run the local evaluation baseline (demo/ with its own demo/package.json)
npm run docs:check     # Check README, site pages and skills against the built package (run npm run build first)
```

**Docs stay in sync.** Every TypeScript snippet in this README, the pelen.dev pages and the packaged skills is type-checked against the built package, and model IDs, Entry Point lists and documented counts are checked against the code. `docs:check` runs in CI and weekly against pelen.dev (see ADR 0016).


### Deploying and releasing (maintainers)

`https://pelen.dev` deploys automatically from `main`, and releases are cut by pushing a `vX.Y.Z` tag (npm Trusted Publishing, no tokens). Step-by-step runbooks live in the repo-local agent skills [`.agents/skills/pelen-site-deploy`](./.agents/skills/pelen-site-deploy/SKILL.md) and [`.agents/skills/pelen-release`](./.agents/skills/pelen-release/SKILL.md).

---

## License

MIT License — see [LICENSE](./LICENSE).
