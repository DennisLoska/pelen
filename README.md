# pelen

**An opinionated full-stack TypeScript + SolidJS kit for building AI web apps.** Install one package, `@pelen/kit`, and get an LLM router with automatic fallbacks, a streaming chat protocol and server handler, 18 ready-made themes, accessible SolidJS UI components, evaluation tooling, and agent skills that teach coding agents how to use it all.

[![npm version](https://img.shields.io/npm/v/@pelen/kit)](https://www.npmjs.com/package/@pelen/kit)
[![license](https://img.shields.io/badge/license-MIT-blue)](./LICENSE)
[![CI](https://github.com/DennisLoska/pelen/actions/workflows/ci.yml/badge.svg)](https://github.com/DennisLoska/pelen/actions/workflows/ci.yml)

**[Documentation](https://pelen.dev)** · [Getting started](https://pelen.dev/getting-started) · [Components](https://pelen.dev/components) · [llms.txt](https://pelen.dev/llms.txt) · [Releases](https://github.com/DennisLoska/pelen/releases)

## Features

- **LLM router** (`@pelen/kit/ai`): fallback ladders across OpenAI, Anthropic, and OpenCode Go with quota-aware cooldowns, usage ledgers, tools, prompt templates, and agents.
- **Streaming chat** (`@pelen/kit/chat`, `@pelen/kit/chat/server`): an SSE chat protocol, a pure reducer for clients, and a Fetch-standard handler for Node.js, Bun, and Hono.
- **Themes** (`@pelen/kit/themes`): 18 palettes as plain CSS custom properties, a Tailwind v4 bridge, and a flash-free theme runtime. Works without any JavaScript framework.
- **SolidJS UI** (`@pelen/kit/ui`): accessible Kobalte-based primitives, `<AppShell>`, a floating chat launcher with a resizable sidebar, AI Settings, and `<EvalLab>`.
- **Evaluation** (`@pelen/kit/eval`): datasets, deterministic and LLM/VLM scorers, a concurrent run engine, confidence intervals, and baseline comparison.
- **System telemetry** (`@pelen/kit/system`): CPU, memory, and GPU probes with HTTP/SSE handlers and dashboard cards.
- **Typed RPC** (`@pelen/kit/rpc`): optional tRPC v11 + Zod v4 routers and a typed client.
- **Agent skills** (`@pelen/kit/skills`): skills that teach coding agents to install and compose pelen correctly.
- **Testing kit** (`@pelen/kit/testing`): scripted providers, a fake clock, seam fakes, and framework-free route assertions that exercise the real router under Vitest, Jest, `bun:test`, or `Deno.test`.

`openai` is the only hard dependency. UI and RPC peers are optional, so server-only, React, and plain-CSS apps never pull in SolidJS, tRPC, or Zod. See [Entry Points](#entry-points) for the full list of subpaths.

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

Server-only (Node/Bun), React, and plain CSS consumers do **not** need `solid-js` or `@kobalte/core`, and non-RPC consumers do **not** need `zod` or `@trpc/*`.

---

## Quick Start

### Server-Only (Node.js / Bun)

Compose providers with a fallback Ladder and expose a Fetch-standard streaming chat endpoint:

```ts
import {
  anthropic,
  fileCooldownStore,
  openai,
  opencodeGo,
  pelen,
} from "@pelen/kit/ai";
import {
  createChatHandler,
  createHonoChatRoute,
  memorySessionStore,
} from "@pelen/kit/chat/server";

// Host-provided: verify your signed session cookie or bearer token.
declare function verifySessionUserId(request: Request): Promise<string | undefined>;

const router = pelen()
  .use(opencodeGo({ defaultModel: "gpt-6-luna" }))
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

`createChatHandler` returns a Fetch-standard `(req: Request) => Promise<Response>` for Node.js 22+ and Bun (`Bun.serve`), or pass the same `chatOptions` directly to Hono via `app.post("/api/chat", createHonoChatRoute(chatOptions))`. Edge runtimes such as Cloudflare Workers require Node.js compatibility (`nodejs_compat`, because `@pelen/kit/ai` uses Node built-ins) and an in-memory (`memoryCooldownStore()`) or custom `CooldownStore` instead of `fileCooldownStore()`.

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
import { sseTransport } from "@pelen/kit/chat";
import {
  AppShell,
  ChatLauncher,
  ChatPanel,
  ChatSidebar,
  createPelenChat,
} from "@pelen/kit/ui";

export function App() {
  const [chatOpen, setChatOpen] = createSignal(false);
  const chat = createPelenChat({
    transport: sseTransport({ url: "/api/chat" }),
  });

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

`@pelen/kit` publishes 14 TypeScript/ESM Entry Points (plus 3 CSS subpaths):

| Specifier | Purpose | Peer Requirements |
| --- | --- | --- |
| `@pelen/kit` / `@pelen/kit/ai` | Quota-aware LLM router (`pelen()`, `createRouter`, providers, cooldown stores, usage ledgers, tools/prompts/agents, errors) | None (`openai` is the sole hard dependency) |
| `@pelen/kit/themes` | Palette definitions (`THEMES`, `PALETTES`, `--syn-*` syntax tokens), theme runtime (`initTheme`, `setTheme`, `getTheme`), and `THEME_INLINE_SCRIPT` | None |
| `@pelen/kit/themes/themes.css` | Standalone CSS custom properties (semantic, chart, and `--syn-*` syntax tokens) for 18 built-in themes: 3 core (`tokyo-night`, `rose-pine`, `light`), 10 Omarchy (`catppuccin`, `gruvbox`, `kanagawa`, `everforest`, `nord`, `osaka-jade`, `matte-black`, `ristretto`, `catppuccin-latte`, `flexoki-light`), and 5 editorial (`gallery`, `white-cube`, `atelier`, `parchment`, `obsidian`) | None |
| `@pelen/kit/themes/tailwind.css` | Tailwind v4 `@theme inline` bridge mapping Semantic Tokens, Chart Tokens, and `--syn-*` syntax tokens | Tailwind CSS v4 |
| `@pelen/kit/chat` | Isomorphic Chat Protocol (`x-pelen-chat: 1`), SSE codec, pure `reduceChat` reducer, `sseTransport`, `scriptedTransport` | None |
| `@pelen/kit/chat/server` | Fetch-standard `createChatHandler`, `createChatSessionsHandler`, `createAiSettingsHandler`, `createSSEResponse`, transport-agnostic `createChatEngine` / `createAiSettingsService`, `memorySessionStore`, `createHonoChatRoute` | None (Node / Bun / Fetch server) |
| `@pelen/kit/system` | Isomorphic system telemetry types, formatters, rolling history (`createTelemetryHistory`), `fetchSystemSnapshot`, `sseSystemTelemetryClient` | None |
| `@pelen/kit/system/server` | Host telemetry probe (`createNativeSystemProbe`), sampler (`createSystemSampler`), and Fetch-standard HTTP/SSE handlers (`createSystemHandler`, `createSystemSSEHandler`) | None (Node / Bun server) |
| `@pelen/kit/eval` | Isomorphic evaluation domain types, artifact URL sanitizer (`safeArtifactUrl`), SSE protocol/parser/encoder, pure `reduceEvalRun` reducer, Wilson CI & concordance statistics, baseline comparison, JSONL codec, and Fetch/SSE `createEvalClient` | None |
| `@pelen/kit/eval/server` | Server-side evaluation stores (`memoryEvalStore`, `fileEvalStore`), deterministic/LLM/VLM/panel scorers, concurrent run engine (`createEvalEngine`), ingestion adapters, Eval Copilot tools, and Fetch-standard HTTP/SSE handlers (`createEvalHandler`, `createEvalSSEHandler`) | None (Node / Bun / Fetch server) |
| `@pelen/kit/rpc` | Isomorphic Zod v4 protocol schemas, typed tRPC client factory (`createPelenClient`), and tRPC adapters (`trpcChatTransport`, `trpcAiSettingsClient`, `trpcSystemTelemetryClient`, `trpcEvalClient`, `zodStructuredSchema`) | `zod@^4`, `@trpc/client@^11` |
| `@pelen/kit/rpc/server` | tRPC v11 router factories (`createPelenTrpc`, `createChatTrpcRouter`, `createAiSettingsTrpcRouter`, `createSystemTrpcRouter`, `createEvalTrpcRouter`, `createPelenRouter`), `zodChatTool`, Fetch/Hono adapters (`createPelenFetchHandler`, `createHonoTrpcRoute`) | `zod@^4`, `@trpc/server@^11` |
| `@pelen/kit/ui` | SolidJS + `@kobalte/core` UI primitives, icons, media/data/system cards, `<AppShell>`, `<ChatLauncher>`, `<ChatSidebar>`, `<ChatPanel>`, `<AiSettingsPanel>`, `<EvalLab>` | `solid-js`, `@kobalte/core`, `clsx`, `tailwind-merge`, `class-variance-authority` |
| `@pelen/kit/ui/tailwind.css` | `@source` directive scanning compiled `@pelen/kit/ui` utility classes | Tailwind CSS v4 |
| `@pelen/kit/skills` | Packaged Agent Skills (`PELEN_SKILLS`, `listSkills()`, `getSkill()`) | None |
| `@pelen/kit/testing` | Framework-free test kit: `testClock`, `scriptedProvider` + `reply.*`/`fail.*`, `createTestRouter`, `expectRoutes`, seam fakes (`inspectableCooldownStore`, `recordingUsageLedger`, `testSessionStore`, `recordingEvalStore`, `scriptedSystemProbe`, `scriptedJudge`, `scriptedScorer`), `runChatTurn` | None (Node / Bun / Deno; any test runner) |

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

---

## Development

Requirements: Node.js `>= 22.13.0` (and optionally Bun for Bun runtime checks).

```bash
npm run typecheck      # TypeScript check across library and site
npm run lint           # ESLint across library, tests, site, and demo
npm run test           # Build + full Vitest suite (node + jsdom/Solid projects)
npm run build          # Build dist/ (ai, themes, chat, system, eval, rpc, ui, skills)
npm run verify:package # Pack tarball and verify server-only (Node/Bun), React/plain, Solid/TW4, and site
npm run site:build     # Build the Cloudflare Pages docs site for pelen.dev (including llms.txt, llms-full.txt, skills)
npm run site:deploy    # Build and deploy site/dist to Cloudflare Pages via Wrangler CLI: preview of the current branch by default
                       # (--branch, --dry-run, --skip-build); --production only from a clean main matching origin/main (--force overrides)
npm run demo           # Run the local evaluation baseline (demo/ with its own demo/package.json)
npm run docs:check     # Check README, site pages and skills against the built package (run npm run build first)
```

**Docs stay in sync.** Every TypeScript snippet in this README, the pelen.dev pages and the packaged skills is type-checked against the built package, and model IDs, Entry Point lists and documented counts are checked against the code. `docs:check` runs in CI and weekly against pelen.dev (see ADR 0015).


### Deploying and releasing (maintainers)

`https://pelen.dev` deploys automatically from `main`, and releases are cut by pushing a `vX.Y.Z` tag (npm Trusted Publishing, no tokens). Step-by-step runbooks live in the repo-local agent skills [`.agents/skills/pelen-site-deploy`](./.agents/skills/pelen-site-deploy/SKILL.md) and [`.agents/skills/pelen-release`](./.agents/skills/pelen-release/SKILL.md).

---

## License

MIT License — see [LICENSE](./LICENSE).
