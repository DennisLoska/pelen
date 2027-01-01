<p align="center">
  <img src="https://raw.githubusercontent.com/DennisLoska/pelen/main/site/public/images/pelen-mark.svg" width="72" height="72" alt="">
</p>
<h1 align="center">pelen</h1>
<p align="center">
  <strong>The open-source TypeScript kit for AI apps.</strong><br>
  Multi-provider LLM routing with automatic failover, streaming chat, 20 built-in themes, and accessible SolidJS UI in one modular package.
</p>
<p align="center">
  <a href="https://www.npmjs.com/package/@pelen/kit"><img alt="npm version" src="https://img.shields.io/npm/v/@pelen/kit"></a>
  <a href="https://github.com/DennisLoska/pelen/blob/main/LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-blue"></a>
  <a href="https://github.com/DennisLoska/pelen/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/DennisLoska/pelen/actions/workflows/ci.yml/badge.svg"></a>
</p>
<p align="center">
  <a href="https://pelen.dev">pelen.dev</a> ·
  <a href="https://pelen.dev/getting-started">Getting started</a> ·
  <a href="https://pelen.dev/architecture">Architecture</a> ·
  <a href="https://pelen.dev/components">Components</a> ·
  <a href="https://pelen.dev/api">API reference</a> ·
  <a href="https://pelen.dev/llms.txt">llms.txt</a> ·
  <a href="https://github.com/DennisLoska/pelen/releases">Releases</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/DennisLoska/pelen/main/site/public/images/starter/starter-settings-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/DennisLoska/pelen/main/site/public/images/starter/starter-settings-light.png">
    <img alt="Pelen Starter App showing the active AI model, live provider fallback ladder editor, and provider status cards" src="https://raw.githubusercontent.com/DennisLoska/pelen/main/site/public/images/starter/starter-settings-dark.png" width="100%">
  </picture>
  <br>
  <sub><em>Pelen Starter App: active model controls, live provider fallback ladder, and theme switching.</em></sub>
</p>

---

## Quick Start

### 1. Scaffold a full-stack app

```bash
npx @pelen/kit create my-app && cd my-app && npm run dev
```

You get a themed SolidJS shell, streaming chat with attachments, and AI Settings. Runs in **Offline Mode** with canned streaming replies until you add a provider key from `.env.example` to `.env`.

| Runtime | Command |
| --- | --- |
| Bun | `bunx --bun @pelen/kit create my-app && cd my-app && bun run dev` |
| Deno | `deno run -A npm:@pelen/kit create my-app && cd my-app && deno task dev` |

<sub>Use `--bun` so `bunx` runs the CLI under Bun instead of Node; append `--runtime bun` to generate Bun start and test scripts.</sub>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/DennisLoska/pelen/main/site/public/images/starter/starter-chat-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/DennisLoska/pelen/main/site/public/images/starter/starter-chat-light.png">
    <img alt="Pelen Starter App streaming chat workspace with session list, token usage, and file attachment composer" src="https://raw.githubusercontent.com/DennisLoska/pelen/main/site/public/images/starter/starter-chat-dark.png" width="100%">
  </picture>
  <br>
  <sub><em>Built-in streaming chat workspace with server-side sessions, file attachments, and token usage.</em></sub>
</p>

### 2. Add to an existing app

```bash
npm install @pelen/kit
```

Set `OPENAI_API_KEY` on the server and mount one [Pelen Server](https://pelen.dev/server) under `/api`:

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

Mount it in Hono with `app.all("/api/*", (c) => pelen(c.req.raw))`. Before deployment, add `authorize` to authenticate callers, keep the **Origin Guard** enabled for cookie sessions, and store settings overrides per principal for multi-user apps.

### 3. SolidJS + Tailwind v4 UI

Import Tailwind v4 and the two Pelen stylesheets in your main CSS file:

```css
@import "tailwindcss";
@import "@pelen/kit/themes/tailwind.css";
@import "@pelen/kit/ui/tailwind.css";
@source "./";
```

Wrap your app in `<PelenApiProvider>` and compose `<AppShell>`, `<ChatLauncher>`, `<ChatSidebar>`, and `<ChatPanel>`:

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

`createPelenChat()` reads `apiBase` from `<PelenApiProvider>`. Passing an explicit transport (`createPelenChat({ transport: sseTransport({ url }) })`) also works.

<details>
<summary>Package managers &amp; optional peer dependencies</summary>

```bash
bun add @pelen/kit
# or: pnpm add @pelen/kit
# or: yarn add @pelen/kit
```

- **SolidJS + Tailwind v4 UI (`@pelen/kit/ui`):** `npm install solid-js @kobalte/core clsx tailwind-merge class-variance-authority`
- **Media metadata (`@pelen/kit/media`):** `npm install zod@^4`
- **tRPC v11 + Zod v4 RPC (`@pelen/kit/rpc`, `@pelen/kit/rpc/server`):** `npm install zod@^4 @trpc/server@^11 @trpc/client@^11`

`openai` is the sole hard dependency. Server-only, React, and plain CSS consumers do **not** need `solid-js` or `@kobalte/core`, and only `@pelen/kit/rpc` needs `@trpc/*`. `zod` is needed by `@pelen/kit/rpc` and `@pelen/kit/media`.

</details>

<details>
<summary>Low-level handlers &amp; multi-provider fallback ladder</summary>

For custom routing outside `createPelenServer`, compose providers with a fallback ladder and expose a Fetch-standard streaming chat handler:

```ts
import { anthropic, gemini, openai, opencodeGo, pelen } from "@pelen/kit/ai";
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
  .use(gemini({ defaultModel: "gemini-4-hydrogen" }))
  .fallback("opencode-go", "openai", "anthropic", "gemini")
  .cooldowns(fileCooldownStore())
  .timeout(30_000)
  .build();

// Authenticate callers and isolate sessions per user.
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

> **Production auth note:** Leaving `authorize` unset is for local development only. Production deployments must supply `authorize` to authenticate callers and isolate chat sessions by principal (using `memorySessionStore({ principal: (ctx) => ctx.userId })` for one process or a database-backed `ChatSessionStore` across instances).

`createChatHandler` returns a Fetch-standard `(req: Request) => Promise<Response>` for Node.js 22.13+, Bun (`Bun.serve({ idleTimeout: 30, fetch: handleChat })`), and Deno (`Deno.serve(handleChat)`). `fileCooldownStore()` and `openCodeAuthFile()` live in the Host Entry Point `@pelen/kit/ai/fs`.

</details>

---

## Features

| Capability | Highlights |
| --- | --- |
| **LLM Router** (`@pelen/kit/ai`) | Route across OpenAI, Anthropic, Google Gemini, and OpenCode Go with quota-aware fallbacks, usage ledgers, tools, and agents. |
| **Pelen Server** (`@pelen/kit/server`) | Mount chat, sessions, AI settings, telemetry, and evaluations behind one Fetch handler with unified `authorize` and Origin Guard. |
| **Streaming Chat** (`@pelen/kit/chat`, `@pelen/kit/chat/server`) | Isomorphic SSE protocol, Fetch handlers, server-side sessions, file attachments, AI settings, and custom tool cards. |
| **SolidJS UI & Themes** (`@pelen/kit/ui`, `@pelen/kit/themes`) | Accessible primitives, `<AppShell>`, chat and AI settings panels, per-capability model cards (`<AiCapabilityCard>`), `<EvalLab>`, 20 built-in themes, and Tailwind v4 integration. |
| **System Telemetry** (`@pelen/kit/system`, `@pelen/kit/system/server`) | Probe-driven samplers, HTTP/SSE handlers, isomorphic clients, and rolling metric history. |
| **Evaluation Lab** (`@pelen/kit/eval`, `@pelen/kit/eval/server`) | Multimodal datasets, deterministic/LLM/VLM scorers, a concurrent run engine, SSE streaming, and comparison statistics. |
| **Media Metadata** (`@pelen/kit/media`) | One versioned Zod v4 schema for images, stickers, backdrops, video, audio, and text, with provenance, lossless import, and embedding text. |
| **Typed RPC** (`@pelen/kit/rpc`, `@pelen/kit/rpc/server`) | Shared Zod v4 schemas, tRPC v11 router factories (`createEvalTrpcRouter`, `createPelenRouter`), typed clients, and Fetch/Hono adapters. |
| **Testing & Skills** (`@pelen/kit/testing`, `@pelen/kit/skills`) | Drive the real router with scripted providers and a test clock, plus seven packaged Agent Skills (`pelen-eval`, `pelen-ui`, and more). |

`openai` is the only hard dependency; UI and RPC peers are optional and database persistence sits behind small store interfaces. See [Entry Points](#entry-points), [Architecture](https://pelen.dev/architecture), [Runtimes](https://pelen.dev/runtimes), and [CHANGELOG.md](https://github.com/DennisLoska/pelen/blob/main/CHANGELOG.md).

---

## Entry Points

`@pelen/kit` publishes **20 TypeScript/ESM Entry Points** (plus 3 CSS subpaths): 16 Web-standard modules and 4 Host Entry Points for Node, Bun, and Deno.

| Specifier | Purpose | Peers |
| --- | --- | --- |
| `@pelen/kit` / `@pelen/kit/ai` | Quota-aware LLM router, providers, cooldowns, usage ledgers, tools, prompts, agents | None (`openai` hard dep) |
| `@pelen/kit/ai/fs` | Host (`fs`): `fileCooldownStore`, prompt loaders, `openCodeAuthFile` | None |
| `@pelen/kit/themes` | Palette definitions, `--syn-*` syntax tokens, theme runtime, `THEME_INLINE_SCRIPT` | None |
| `@pelen/kit/themes/themes.css` | Standalone CSS custom properties for all 20 built-in themes | None |
| `@pelen/kit/themes/tailwind.css` | Tailwind v4 `@theme inline` bridge for semantic, chart, and `--syn-*` tokens | Tailwind v4 |
| `@pelen/kit/server` | Runtime-agnostic `createPelenServer` with chat, settings, system, and eval features | None |
| `@pelen/kit/chat` | Isomorphic SSE protocol (`x-pelen-chat: 1`), `reduceChat`, transports, attachments | None |
| `@pelen/kit/chat/server` | Fetch chat, session, attachment, and AI settings handlers; `createHonoChatRoute` | None |
| `@pelen/kit/chat/fs` | Host (`fs`): atomic `fileAttachmentStore` | None |
| `@pelen/kit/system` | Telemetry types, formatters, rolling history, HTTP/SSE clients | None |
| `@pelen/kit/system/server` | Probe-driven sampler and Fetch HTTP/SSE telemetry handlers | None |
| `@pelen/kit/system/native` | Host (`os`/`fs`/`child_process`): native system probe and sampler | None |
| `@pelen/kit/eval` | Eval types, SSE reducer, Wilson CI & concordance stats, JSONL codec, client | None |
| `@pelen/kit/eval/server` | Eval stores, deterministic/LLM/VLM scorers, run engine, Copilot tools, handlers | None |
| `@pelen/kit/eval/fs` | Host (`fs`): JSON-on-disk `fileEvalStore` | None |
| `@pelen/kit/media` | Versioned asset metadata schema, lossless legacy import, embedding text, sidecar names | `zod@^4` |
| `@pelen/kit/rpc` | Shared Zod v4 schemas, `createPelenClient`, tRPC client adapters | `zod@^4`, `@trpc/client@^11` |
| `@pelen/kit/rpc/server` | tRPC v11 routers (`createPelenRouter`, `createEvalTrpcRouter`), Fetch/Hono adapters | `zod@^4`, `@trpc/server@^11` |
| `@pelen/kit/ui` | SolidJS + `@kobalte/core` primitives, `<AppShell>`, chat, AI settings, `<EvalLab>` | `solid-js`, `@kobalte/core`, `clsx`, `tailwind-merge`, `class-variance-authority` |
| `@pelen/kit/ui/tailwind.css` | `@source` directive scanning compiled `@pelen/kit/ui` utility classes | Tailwind v4 |
| `@pelen/kit/skills` | Packaged Agent Skills (`PELEN_SKILLS`, `listSkills()`, `getSkill()`) | None |
| `@pelen/kit/testing` | Framework-free test kit: `testClock`, `scriptedProvider`, `expectRoutes`, seam fakes | None |

<details>
<summary>All 20 built-in themes</summary>

- **Core (3):** `tokyo-night`, `rose-pine`, `light`
- **Omarchy (10):** `catppuccin`, `gruvbox`, `kanagawa`, `everforest`, `nord`, `osaka-jade`, `matte-black` *(default dark)*, `ristretto`, `catppuccin-latte`, `flexoki-light`
- **Editorial (7):** `gallery`, `white-cube`, `atelier`, `parchment`, `obsidian`, `lothendil`, `lothendil-light`

</details>

---

## Runtimes & Other Frameworks

- **Server runtimes:** **Node.js >= 22.13**, **Bun**, and **Deno** run all server and Host Entry Points (`@pelen/kit/ai/fs`, `@pelen/kit/chat/fs`, `@pelen/kit/eval/fs`, `@pelen/kit/system/native`).
- **Browser & edge bundles:** CI checks the browser UI in a SolidJS app and the other Web Entry Points in edge bundles via a Web-globals-only `node:vm` simulation. Keep the four Host Entry Points out of edge bundles.
- **Cloudflare & Vercel:** Streaming chat and evaluation passed local `workerd` checks; on Vercel, use the Node.js runtime. See the [Runtime guide](https://pelen.dev/runtimes#how-support-is-verified) for the full matrix and Deno permissions.

<details>
<summary>Cloudflare Workers &amp; edge example</summary>

On Cloudflare Workers, pass bindings with `pelen({ env, providers })` and use `memoryCooldownStore()` or a custom `CooldownStore`; `fileCooldownStore()` lives in `@pelen/kit/ai/fs` for Node, Bun, and Deno. Exercise this example in your target Worker configuration before deploying.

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

Keys resolve from an explicit `apiKey`, then the Env Source (`env`, or `Deno.env` / `process.env` / `Bun.env`), then an optional `credentialSource`. See [Runtimes](https://pelen.dev/runtimes) for per-Runtime servers.

</details>

<details>
<summary>Pre-paint theme script (FOUC-free, under 800 bytes)</summary>

Prevent a flash of the wrong theme on load by inlining `THEME_INLINE_SCRIPT` (under 800 bytes, zero dependencies) into `<head>` before your stylesheet renders:

```ts
import { THEME_INLINE_SCRIPT, themeInlineScript } from "@pelen/kit/themes";

// Default key ("pelen-theme") and default preference ("system"):
const html = `<script>${THEME_INLINE_SCRIPT}</script>`;

// Or customize storage key, legacy migration keys, and default preference:
const customHtml = `<script>${themeInlineScript({
  storageKey: "my-app-theme",
  legacyKeys: ["old-theme-key"],
  defaultPreference: "matte-black",
})}</script>`;
```

</details>

<details>
<summary>React, plain CSS, and Python / static HTML</summary>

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

Every GitHub Release also publishes standalone `pelen-themes.css` and versioned `pelen-themes-<version>.css` assets (with `SHA256SUMS`) for non-Node apps (FastAPI, Django, Flask, static HTML):

```html
<!doctype html>
<html lang="en" data-theme="matte-black" class="dark">
  <head>
    <meta charset="utf-8" />
    <link rel="stylesheet" href="./pelen-themes.css" />
  </head>
  <body style="background: var(--background); color: var(--foreground);">
    <h1>Hello from pelen themes</h1>
  </body>
</html>
```

</details>

---

## Agent Skills

`@pelen/kit/skills` ships seven structured Agent Skills (`pelen`, `pelen-themes`, `pelen-ai`, `pelen-chat`, `pelen-ui`, `pelen-eval`, `pelen-testing`) under `node_modules/@pelen/kit/skills/`.

**Existing projects (recommended default):** You do **not** need to install or copy all 7 skills into `.agents/skills/` or `.claude/skills/`. Add this single line to your project's `AGENTS.md` instead:

```markdown
For `@pelen/kit` APIs and conventions, check `node_modules/@pelen/kit/skills/*/SKILL.md`.
```

This always matches the installed `@pelen/kit` version (zero version drift across upgrades), adds minimal context (~15 tokens instead of 7 always-listed skill entries), and lets agents read the relevant `SKILL.md` on demand when touching Pelen code.

**When to install the skills (per-project, not global):** Copying skills into a repository makes sense for **greenfield projects** (nudging agents toward `@pelen/kit` primitives, idioms, and testing helpers from turn 1 instead of reinventing components) or **new / external teams and first-time setups** that benefit from proactive skill discovery alongside [`llms.txt`](https://pelen.dev/llms.txt). Install per-project rather than globally so Pelen skills do not bloat prompts in unrelated repositories:

```bash
mkdir -p .agents/skills && cp -r node_modules/@pelen/kit/skills/* .agents/skills/
```

Programmatic access via `listSkills()` and `getSkill("pelen-ui")` is exported from `@pelen/kit/skills`, and downloadable single-file skills plus a combined `pelen-skills.md` bundle are hosted at [https://pelen.dev/skills](https://pelen.dev/skills).

---

## Local Demo & Development

From a repo clone, run the local demo app (**Pelenloth**, private and excluded from the npm tarball) to explore `<AppShell>`, 20 built-in themes, `<ChatPanel>` with custom cards and artifacts, `<AiSettingsPanel>` with a card per AI capability, `<EvalLab>`, native system telemetry, tRPC v11, and SQLite persistence.

```bash
npm run demo
```

Without provider keys or `LMSTUDIO_BASE_URL` in your shell or `demo/.env` (and without an OpenCode login file), `npm run demo` starts in deterministic **Offline Mode**. Use `npm run verify:demo -- --serve` for guaranteed offline runs. See [`demo/README.md`](https://github.com/DennisLoska/pelen/blob/main/demo/README.md) and the [Verification Matrix](https://github.com/DennisLoska/pelen/blob/main/AGENTS.md#verification-matrix).

<details>
<summary>Demo Live Mode variables, npm scripts &amp; maintainer runbooks</summary>

### Demo Live Mode variables

Add any combination to your shell or `demo/.env` (`cp demo/.env.example demo/.env`):

- `OPENCODE_API_KEY`: OpenCode Go (`OPENCODE_GO_API_KEY` and `OPENCODE_AUTH_FILE` / `~/.local/share/opencode/auth.json` also supported)
- `OPENAI_API_KEY`: OpenAI
- `ANTHROPIC_API_KEY`: Anthropic
- `GEMINI_API_KEY` / `GOOGLE_API_KEY`: Google Gemini
- `LMSTUDIO_BASE_URL`: local LM Studio server (optional `LMSTUDIO_MODEL`)

### Development scripts (Node.js >= 22.13.0)

```bash
npm run typecheck      # TypeScript check across library and site
npm run lint           # ESLint across library, tests, site, and demo
npm run guard          # Static guardrails (secrets, key-less .env.example, zero demo tests, npm exclusion)
npm run guard:bundle   # Scan a built client bundle for leaked secrets, Canary Keys, and SQLite imports
npm run test           # Build + full Vitest suite (node + jsdom/Solid projects)
npm run test:deno      # Build + node Vitest project under Deno (bun --bun run test:bun for Bun)
npm run build          # Build dist/ (all 20 TypeScript/ESM Entry Points, CSS subpaths, and CLI)
npm run docs:coverage  # TSDoc gate over dist/*.d.ts (after npm run build)
npm run verify:package # Pack tarball and verify Node/Bun, React/plain, Solid/TW4, site, and Runtime consumers
                       # (Bun-only, Deno, edge bundle + node:vm simulation)
npm run test:runtimes  # Run Testing Kit conformance tests under Bun and Deno
npm run site:build     # Build pelen.dev docs site (including llms.txt, llms-full.txt, skills)
npm run site:deploy    # Deploy site/dist to Cloudflare Pages via Wrangler (preview by default; --production from clean main)
npm run demo           # Run the Pelenloth local demo app
npm run verify:plan    # Plan required Verification Matrix rows and Demo Surfaces
npm run verify:demo    # Run isolated offline demo checks or --serve (--surface, --shots, --before, --record)
npm run verify:check   # Validate demo/.verify/pr.md evidence, run manifests, leftovers, and secret scans
npm run docs:check     # Check README, pelen.dev pages, and skills against the built package (ADR 0016)
```

### Deploying and releasing

Maintainer runbooks live in [`.agents/skills/pelen-site-deploy`](https://github.com/DennisLoska/pelen/blob/main/.agents/skills/pelen-site-deploy/SKILL.md) and [`.agents/skills/pelen-release`](https://github.com/DennisLoska/pelen/blob/main/.agents/skills/pelen-release/SKILL.md). `https://pelen.dev` deploys automatically from `main`, and releases publish via `vX.Y.Z` tags using npm Trusted Publishing.

</details>

---

## License

MIT License. See [LICENSE](https://github.com/DennisLoska/pelen/blob/main/LICENSE).
