# pelen

> Opinionated full-stack TypeScript + SolidJS kit for AI-enabled web applications: quota-aware LLM routing, accessible themes, streaming chat protocol + server handler, SolidJS UI primitives, and packaged agent skills.

[![npm version](https://img.shields.io/npm/v/pelen)](https://www.npmjs.com/package/pelen)
[![license](https://img.shields.io/badge/license-MIT-blue)](./LICENSE)
[![CI](https://github.com/DennisLoska/pelen/actions/workflows/ci.yml/badge.svg)](https://github.com/DennisLoska/pelen/actions/workflows/ci.yml)

**Documentation:** [https://dennisloska.github.io/pelen/](https://dennisloska.github.io/pelen/) (including `llms.txt`, `llms-full.txt`, and downloadable agent skills)

---

## Install

```bash
npm install pelen
```

```bash
bun add pelen
# or: pnpm add pelen
# or: yarn add pelen
```

If you use the SolidJS + Tailwind v4 UI components (`pelen/ui`), install the optional UI peer dependencies:

```bash
npm install solid-js @kobalte/core clsx tailwind-merge class-variance-authority
```

Server-only (Node/Bun), React, and plain CSS consumers do **not** need `solid-js` or `@kobalte/core`.

---

## Entry Points

| Specifier | Purpose | Peer Requirements |
| --- | --- | --- |
| `pelen` / `pelen/ai` | Quota-aware LLM router (`pelen()`, `createRouter`, providers, cooldown stores, errors) | None (`openai` is the sole hard dependency) |
| `pelen/themes` | Palette definitions (`THEMES`, `PALETTES`), theme runtime (`initTheme`, `setTheme`, `getTheme`), and `THEME_INLINE_SCRIPT` | None |
| `pelen/themes/themes.css` | Standalone CSS custom properties for Tokyo Night, Rosé Pine, and Light | None |
| `pelen/themes/tailwind.css` | Tailwind v4 `@theme inline` bridge mapping Semantic Tokens and Chart Tokens | Tailwind CSS v4 |
| `pelen/chat` | Isomorphic Chat Protocol (`x-pelen-chat: 1`), SSE codec, pure `reduceChat` reducer, `sseTransport`, `scriptedTransport` | None |
| `pelen/chat/server` | Fetch-standard `createChatHandler`, `createAiSettingsHandler`, `createSSEResponse`, `memorySessionStore`, `createHonoChatRoute` | None (Node / Bun / Fetch server) |
| `pelen/ui` | SolidJS + `@kobalte/core` UI primitives, `<AppShell>`, `<ChatLauncher>`, `<ChatSidebar>`, `<ChatPanel>`, `<AiSettingsPanel>` | `solid-js`, `@kobalte/core`, `clsx`, `tailwind-merge`, `class-variance-authority` |
| `pelen/ui/tailwind.css` | `@source` directive scanning compiled `pelen/ui` utility classes | Tailwind CSS v4 |
| `pelen/skills` | Packaged Agent Skills (`PELEN_SKILLS`, `listSkills()`, `getSkill()`) | None |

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
} from "pelen/ai";
import {
  createChatHandler,
  createHonoChatRoute,
  memorySessionStore,
} from "pelen/chat/server";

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

`createChatHandler` returns a Fetch-standard `(req: Request) => Promise<Response>` for Node.js 22+ and Bun (`Bun.serve`), or pass the same `chatOptions` directly to Hono via `app.post("/api/chat", createHonoChatRoute(chatOptions))`. Edge runtimes such as Cloudflare Workers require Node.js compatibility (`nodejs_compat`, because `pelen/ai` uses Node built-ins) and an in-memory (`memoryCooldownStore()`) or custom `CooldownStore` instead of `fileCooldownStore()`.

### SolidJS + Tailwind v4

Import Tailwind v4 and the two `pelen` stylesheets in your main CSS file:

```css
@import "tailwindcss";
@import "pelen/themes/tailwind.css";
@import "pelen/ui/tailwind.css";
@source "./";
```

Compose `<AppShell>`, `<ChatLauncher>`, `<ChatSidebar>`, and `<ChatPanel>`:

```tsx
import { createSignal } from "solid-js";
import { sseTransport } from "pelen/chat";
import {
  AppShell,
  ChatLauncher,
  ChatPanel,
  ChatSidebar,
  createPelenChat,
} from "pelen/ui";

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

Use `pelen/themes` and `pelen/chat` in React or framework-free apps without pulling `solid-js`:

```tsx
import "pelen/themes/themes.css";
import { useEffect } from "react";
import { initTheme, setTheme, THEMES } from "pelen/themes";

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

Prevent a flash of wrong theme on page load by inlining `THEME_INLINE_SCRIPT` (under 600 bytes, zero dependencies) into `<head>` before your stylesheet renders:

```ts
import { THEME_INLINE_SCRIPT, themeInlineScript } from "pelen/themes";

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

`pelen` ships five structured Agent Skills (`pelen`, `pelen-themes`, `pelen-ai`, `pelen-chat`, `pelen-ui`) under `skills/` and exports them via `pelen/skills`:

```bash
mkdir -p .agents/skills
cp -r node_modules/pelen/skills/* .agents/skills/
```

Programmatic inspection:

```ts
import { getSkill, listSkills } from "pelen/skills";

console.log(listSkills().map((s) => s.name));
// ["pelen", "pelen-themes", "pelen-ai", "pelen-chat", "pelen-ui"]

const uiSkill = getSkill("pelen-ui");
```

Downloadable single-file skills and a combined `pelen-skills.md` bundle are also hosted at [https://dennisloska.github.io/pelen/](https://dennisloska.github.io/pelen/).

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

## Migrating from kerf

`pelen` succeeds `kerf` starting at `v0.2.0` (`kerf` lives on as `pelen` / `pelen/ai`).

| Old (`kerf`) | New (`pelen`) | Status |
| --- | --- | --- |
| `import { kerf } from "kerf"` | `import { pelen } from "pelen"` (or `"pelen/ai"`) | `kerf` re-exported as `@deprecated` alias until `1.0.0` |
| `KerfError`, `KerfErrorOptions` | `PelenError`, `PelenErrorOptions` | `@deprecated` aliases kept until `1.0.0` |
| `KERF_VERSION`, `KERF_USER_AGENT` | `PELEN_VERSION`, `PELEN_USER_AGENT` | `@deprecated` aliases kept until `1.0.0` |
| `${XDG_CACHE_HOME:-~/.cache}/kerf/cooldowns.json` | `${XDG_CACHE_HOME:-~/.cache}/pelen/cooldowns.json` | Automatic read-only fallback |

- **Deprecated aliases:** `kerf`, `KerfError`, `KerfErrorOptions`, `KERF_VERSION`, and `KERF_USER_AGENT` remain exported from `pelen` and `pelen/ai` until `1.0.0` so existing code can migrate incrementally.
- **Cooldown path fallback:** `fileCooldownStore()` writes to `${XDG_CACHE_HOME:-~/.cache}/pelen/cooldowns.json`. If that file does not exist yet, it automatically falls back (read-only) to `${XDG_CACHE_HOME:-~/.cache}/kerf/cooldowns.json` so active cooldowns carry over across upgrades.

---

## Development

Requirements: Node.js `>= 22.13.0` (and optionally Bun for Bun runtime checks).

```bash
npm run typecheck      # TypeScript check across library and site
npm run lint           # ESLint across library, tests, site, and demo
npm run test           # Build + full Vitest suite (node + jsdom/Solid projects)
npm run build          # Build dist/ (ai, themes, chat, ui, skills)
npm run verify:package # Pack tarball and verify server-only (Node/Bun), React/plain, Solid/TW4, and site
npm run site:build     # Build the GitHub Pages docs site (including llms.txt, llms-full.txt, skills)
npm run demo           # Run the local evaluation baseline (demo/ with its own demo/package.json)
```

---

## License

MIT License — see [LICENSE](./LICENSE).
