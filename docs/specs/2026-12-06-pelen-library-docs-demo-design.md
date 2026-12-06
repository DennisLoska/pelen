# Design Spec: Unified `pelen` Library, Docs Site, Skills, and Demo App

**Date:** 2026-12-06
**Status:** Approved (Gate 1)
**Repository:** `DennisLoska/pelen` (renamed from `DennisLoska/kerf`)
**Target Version:** `0.2.0`

## 1. Purpose & North Star

`pelen` is an open-source, opinionated full-stack TypeScript + SolidJS kit for rapidly building AI-enabled web apps. Installing `pelen` provides:

1. **`pelen/ai`** (also re-exported at root `pelen`): the existing `kerf` quota-aware LLM router, failover ladder, cooldown store, structured output engine, and model catalog.
2. **`pelen/themes`**: zero-dependency **Tokyo Night**, **Rosé Pine**, and **Light** CSS custom-property palettes, Tailwind v4 `@theme inline` bridge, standalone prebuilt `pelen-themes.css`, and SSR-safe FOUC-free theme runtime.
3. **`pelen/chat`** & **`pelen/chat/server`**: shared streaming chat SSE protocol v1, isomorphic parser/reducer/transports (including deterministic mock `scriptedTransport`), and Fetch-standard server helpers (`createChatHandler`, `createAiSettingsHandler`, `createSSEResponse`, `memorySessionStore`) wired directly into `pelen/ai` with zero Hono or database coupling.
4. **`pelen/ui`**: SolidJS 1.9 + `@kobalte/core` + Tailwind v4 UI kit featuring `<AppShell>`, `<ThemeSwitcher>`, floating `<ChatLauncher>` + horizontally resizable `<ChatSidebar>`, `<ChatPanel>` with a Telos-inspired single-row composer (file upload + microphone input hooks), Lothendil-inspired `<AiSettingsPanel>` wired to `pelen/ai`, and 21 core UI primitives.
5. **`pelen/skills`**: packaged, installable Agent Skills (`skills/`) shipped inside the repository and npm tarball (and downloadable from the docs site) so coding agents immediately know how to install and compose `pelen`.

In addition, this repository ships:
- **GitHub Pages Documentation Site (`site/` -> `https://dennisloska.github.io/pelen/`):** clean shadcn/SolidUI-style component browser with live rendered previews across all 3 themes, installation & setup guides, API prop tables, LLM-friendly `/llms.txt` & `/llms-full.txt` (+ per-page Markdown copy), and a `/skills` browser & download page.
- **Local Reference Demo App (`demo/`):** an evaluation baseline with its **own dedicated `demo/package.json`** that installs `pelen` and its real peer dependencies, runs locally with a Hono backend wired to real `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` (or OpenCode Go) from `process.env` (degrading cleanly to mock streaming when no keys are set, with zero leaked secrets), and demonstrates every Entry Point working together.

**Non-goals for this pass:** Do not migrate sibling apps (`lothendil/admin`, `art-attack`, `telos`, `transcripts`, `token-tracker`, `brrrr`), do not couple `pelen` to SQLite or any database, and do not publish to npm automatically (keep `package.json` npm-ready while distributing tarballs & CSS assets via GitHub Releases).

---

## 2. Architectural Approach

Three structures were evaluated (ADR-0005):
- **Approach A (Chosen):** Single unified `pelen` package at the repository root with subpath exports; unpublished `site/` (docs) and `demo/` (evaluation baseline with its own `demo/package.json`) live in-repo outside `"files"`.
- **Approach B (Rejected):** npm workspaces monorepo (`packages/pelen`, `apps/*`) — unnecessary git churn and npm/Bun workspace hoisting drift.
- **Approach C (Rejected):** Separate `@pelen/*` packages — breaks unified versioning and complicates adoption.

### Repository Layout

```text
AGENTS.md
GLOSSARY.md
package.json                        # Published `pelen` v0.2.0
skills/                             # Installable agent skills (packaged in `files`)
  pelen/SKILL.md                    # Master skill: architecture, install, composition
  pelen-ui/SKILL.md                 # AppShell, primitives, ChatPanel, ChatSidebar, AiSettingsPanel
  pelen-ai/SKILL.md                 # Router, ladders, cooldowns, structured output, kerf migration
  pelen-chat/SKILL.md               # Chat Protocol v1, server handler, transports, reducer
  pelen-themes/SKILL.md             # Palettes, Tailwind v4 bridge, plain CSS, Pre-paint Script
src/
  index.ts                          # Root entry -> export * from "./ai/index.js"
  ai/                               # Existing kerf router moved via git mv
  themes/
    palettes.ts                     # Single source of truth for all 3 palettes & tokens
    runtime.ts                      # initTheme, setTheme, getTheme, subscribeTheme
    inline-script.ts                # themeInlineScript(), THEME_INLINE_SCRIPT (<600B)
    index.ts
  chat/
    protocol.ts                     # ChatEvent, ChatRequest, ChatErrorCode, AI settings DTOs
    sse.ts                          # encodeSSE, createSSEParser
    reducer.ts                      # Pure reduceChat(state, event | action)
    transports/
      sse.ts                        # sseTransport({ url, headers?, fetch? })
      scripted.ts                   # scriptedTransport({ script, speed?, seed? })
    index.ts                        # Isomorphic client entry
    server/
      sse-response.ts               # createSSEResponse({ onStream, signal, heartbeatMs })
      tool-loop.ts                  # Bounded Router.stream() -> tool exec -> re-stream loop
      error-map.ts                  # Safe PelenError -> ChatErrorCode mapping (no secret leaks)
      stores/memory.ts              # memorySessionStore()
      handler.ts                    # createChatHandler, createHonoChatRoute
      ai-settings.ts                # createAiSettingsHandler (GET status/catalog, PUT/DELETE override)
      index.ts                      # Server entry
  ui/
    cn.ts                           # clsx + tailwind-merge helper
    icons.tsx                       # Tiny inline SVG icons (zero lucide peer dep)
    theme/
      create-theme.ts               # createTheme() Solid signal wrapping subscribeTheme
      theme-switcher.tsx            # Desktop Kobalte Popover + mobile Sheet swatch picker
    primitives/                     # 21 core Solid + Kobalte + TW4 primitives
    shell/
      app-shell.tsx                 # Sticky w-60 sidebar, h-14 mobile topbar, Kobalte drawer
      sidebar-nav.tsx
      mobile-topbar.tsx
      page-header.tsx
    chat/
      create-pelen-chat.ts          # Solid store over reduceChat
      markdown.tsx                  # Built-in XSS-safe markdown subset (no innerHTML)
      tool-call-pill.tsx            # Expandable running/done/failed tool pill
      attachment-strip.tsx          # Removable uploaded/queued file pills above composer
      chat-composer.tsx             # Telos-inspired single-row composer (upload + textarea + mic + send/stop)
      chat-message.tsx              # User/assistant bubble, reasoning disclosure, copy/retry
      chat-thread.tsx               # Auto-scroll + user scroll-lock + jump-to-latest pill
      chat-session-list.tsx         # Session switcher + new chat button
      chat-panel.tsx                # Composed panel | page | drawer chat surface
      chat-launcher.tsx             # Fixed circular FAB button with focus restoration
      chat-sidebar.tsx              # Non-modal right sidebar with horizontal drag-resize handle
    ai/
      ai-settings-panel.tsx         # Lothendil-inspired Active Model + Quick Picks + Catalog Search + Provider Status
      model-picker.tsx              # Searchable catalog + quick pick cards with capability badges
      provider-status-list.tsx      # RouterStatus providers, ladder order, active cooldowns
    index.ts
    tailwind.css                    # `@source "./";`
  skills/
    index.ts                        # PELEN_SKILLS manifest + getSkill(name) + listSkills()
scripts/
  build-themes.mjs                  # Generates dist/themes/{themes,tailwind}.css from palettes.ts
  build-ui.mjs                      # Bundles dist/ui/index.{jsx,js} via tsup + copies tailwind.css
  build-skills.mjs                  # Validates skills/*/SKILL.md and emits dist/skills data
  extract-api.mjs                   # TS compiler API -> site/generated/api.json + llms.txt + llms-full.txt
  verify-package.mjs                # Packs tarball + tests server (Node/Bun), React, and Solid/TW4 consumers
site/                               # GitHub Pages Docs SPA (dogfooded with pelen/ui)
demo/                               # Evaluation baseline with dedicated demo/package.json (local Hono + Solid)
tests/
  ai/                               # Existing kerf test suite (migrated)
  themes/                           # Palette completeness, WCAG AA contrast, CSS drift, pre-paint, cross-tab sync
  chat/                             # Byte-split SSE, reducer, handler, tool loop, error sanitization, AI settings handler
  ui/                               # jsdom + @solidjs/testing-library + vitest-axe tests
  skills/                           # Skill manifest, frontmatter, and content integrity tests
  consumers/                        # basho, lothendil, telos contracts updated to pelen/ai
  boundaries.test.ts                # Enforces src/ import-direction invariants & zero solid-js in non-ui dist
  public-api.test.ts                # Export surface snapshots per Entry Point
```

### Package Exports & Dependency Isolation

```jsonc
{
  "name": "pelen",
  "version": "0.2.0",
  "type": "module",
  "sideEffects": ["*.css"],
  "files": ["dist", "skills", "README.md", "LICENSE"],
  "exports": {
    ".":                    { "types": "./dist/index.d.ts",             "import": "./dist/index.js" },
    "./ai":                 { "types": "./dist/ai/index.d.ts",          "import": "./dist/ai/index.js" },
    "./themes":             { "types": "./dist/themes/index.d.ts",      "import": "./dist/themes/index.js" },
    "./themes/themes.css":  "./dist/themes/themes.css",
    "./themes/tailwind.css":"./dist/themes/tailwind.css",
    "./chat":               { "types": "./dist/chat/index.d.ts",        "import": "./dist/chat/index.js" },
    "./chat/server":        { "types": "./dist/chat/server/index.d.ts", "import": "./dist/chat/server/index.js" },
    "./ui":                 { "types": "./dist/ui/index.d.ts", "solid": "./dist/ui/index.jsx", "import": "./dist/ui/index.js" },
    "./ui/tailwind.css":    "./dist/ui/tailwind.css",
    "./skills":             { "types": "./dist/skills/index.d.ts",      "import": "./dist/skills/index.js" },
    "./package.json":       "./package.json"
  },
  "dependencies": {
    "openai": "^7.69.0"
  },
  "peerDependencies": {
    "solid-js": "^1.9.0",
    "@kobalte/core": "^0.13.0",
    "clsx": "^2.1.1",
    "tailwind-merge": "^3.0.0",
    "class-variance-authority": "^0.7.1"
  },
  "peerDependenciesMeta": {
    "solid-js": { "optional": true },
    "@kobalte/core": { "optional": true },
    "clsx": { "optional": true },
    "tailwind-merge": { "optional": true },
    "class-variance-authority": { "optional": true }
  }
}
```

### Module Import-Direction Invariants

| Source Tree | Allowed Imports | Forbidden Imports |
| --- | --- | --- |
| `src/ai` | Node builtins, `openai` | `themes`, `chat`, `ui`, `skills`, UI peers |
| `src/themes` | None | All internal & external packages |
| `src/chat` (non-server) | None (Web standard APIs only) | `ai`, `themes`, `ui`, `skills`, Node builtins |
| `src/chat/server` | `src/chat`, `src/ai`, Node builtins | `themes`, `ui`, `skills`, UI peers |
| `src/ui` | `src/themes`, `src/chat` (client), UI optional peers | `ai`, `chat/server`, `skills`, Node builtins |
| `src/skills` | Node builtins (or generated static strings) | `ai`, `themes`, `chat`, `ui`, UI peers |

---

## 3. Detailed Subsystem Designs

### 3.1 `pelen/ai` (Migrated `kerf`)

- **Canonical symbols:** `pelen()`, `createRouter()`, `PelenError`, `ModelNotAllowedError` (extends `PelenError`), `RoutesExhaustedError` (extends `PelenError`), `PELEN_VERSION`, `PELEN_USER_AGENT` (`Pelen/${PELEN_VERSION}`), all provider factories (`anthropic`, `openai`, `opencodeGo`, `custom`, `openaiCompatible`, `lmstudio`), cooldown stores (`fileCooldownStore`, `memoryCooldownStore`), stream/structured helpers, and all types from `src/ai/types.ts`.
- **Backward-compatibility aliases (`@deprecated`, retained until `1.0.0`):** `export const kerf = pelen;`, `export { PelenError as KerfError, type PelenErrorOptions as KerfErrorOptions, PELEN_VERSION as KERF_VERSION, PELEN_USER_AGENT as KERF_USER_AGENT }`. `instanceof KerfError` continues to match `PelenError`.
- **Cooldown storage:** Default path changes to `${XDG_CACHE_HOME:-~/.cache}/pelen/cooldowns.json`. On first read, if that file does not exist, `fileCooldownStore` checks `${XDG_CACHE_HOME:-~/.cache}/kerf/cooldowns.json` read-only to honor active cooldowns across upgrades, and writes strictly to the new `pelen` path.
- **Root entry (`src/index.ts`):** `export * from "./ai/index.js";` so `import { pelen } from "pelen"` works seamlessly.

### 3.2 `pelen/themes`

- **Canonical Themes:** `"tokyo-night"`, `"rose-pine"`, `"light"`.
- **Theme Preference:** `ThemeId | "system"`, defaulting to `"system"` (`prefers-color-scheme: dark` -> `"tokyo-night"`, light -> `"light"`).
- **Exact Semantic Token Contract (unprefixed, shadcn/Tailwind v4 compatible):**
  - Core: `--background`, `--foreground`, `--surface` (inset surface), `--card`, `--card-foreground`, `--popover`, `--popover-foreground`, `--primary`, `--primary-foreground`, `--secondary`, `--secondary-foreground`, `--muted`, `--muted-foreground`, `--accent`, `--accent-foreground`, `--destructive`, `--destructive-foreground`, `--border`, `--input`, `--ring`.
  - Status: `--success`, `--success-foreground`, `--warning`, `--warning-foreground`, `--info`, `--info-foreground`.
  - Charts: `--chart-0` through `--chart-7`.
  - Typography & Radius: `--radius: 0.625rem`, `--font-sans` (`"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif`), `--font-mono` (`"JetBrains Mono", ui-monospace, SFMono-Regular, monospace`), `--font-serif` (`"Newsreader", "Iowan Old Style", Georgia, serif`).
- **Palette Values (harmonized from `telos`, `transcripts`, and `brrrr`):**
  - `tokyo-night`: bg `#1a1b26`, surface `#16161e`, card `#24283b`, popover/muted `#292e42`, foreground `#c0caf5`, muted-fg `#a9b1d6`, primary `#7aa2f7`, primary-fg `#16161e`, border `#3b4261`, input `#414868`, success `#9ece6a`, warning `#e0af68`, destructive `#f7768e`, info `#7dcfff`, charts `#7aa2f7 #9ece6a #e0af68 #bb9af7 #f7768e #7dcfff #73daca #ff9e64`.
  - `rose-pine`: bg `#191724`, surface `#1f1d2e`, card `#1f1d2e`, popover/muted `#26233a`, foreground `#e0def4`, muted-fg `#a39ec4`, primary `#ebbcba`, primary-fg `#191724`, border `#403d52`, input `#524f67`, success `#9ccfd8`, warning `#f6c177`, destructive `#eb6f92`, info `#9ccfd8`, charts `#ebbcba #9ccfd8 #f6c177 #c4a7e7 #eb6f92 #31748f #a6da95 #ea9a97`.
  - `light`: bg `#f8fafc`, surface `#f1f5f9`, card `#ffffff`, popover `#ffffff`, foreground `#0f172a`, muted `#f1f5f9`, muted-fg `#475569`, primary `#4f46e5`, primary-fg `#ffffff`, border `#e2e8f0`, input `#cbd5e1`, success `#047857`, warning `#b45309`, destructive `#dc2626`, info `#0369a1`, charts `#4f46e5 #047857 #d97706 #7c3aed #e11d48 #0284c7 #65a30d #db2777`.
  - All primary/foreground/muted/destructive pairs verified for WCAG AA contrast (>= 4.5:1 for normal text) in unit tests.
- **Generated CSS:**
  - `dist/themes/themes.css`: `:root, [data-theme="light"]`, `[data-theme="tokyo-night"]`, `[data-theme="rose-pine"]`, plus `@media (prefers-color-scheme: dark) { :root:not([data-theme]) { ...tokyo-night... } }`. Works on any scoped container `[data-theme="..."]`.
  - `dist/themes/tailwind.css`: `@import "./themes.css";`, `@custom-variant dark (&:where(.dark, .dark *));`, and `@theme inline` mapping every `--color-*`, `--radius-*`, and `--font-*`.
- **Runtime API (zero deps, SSR-safe):**
  - `THEMES`: metadata array (`id`, `label`, `scheme`, `swatches: [bg, card, primary]`).
  - `initTheme(opts?)`: reads `storageKey` (default `"pelen-theme"`) + optional `legacyKeys`, applies `data-theme`, toggles `.dark`, sets `style.colorScheme`, listens to `matchMedia` for `"system"`.
  - `setTheme(pref)`, `getTheme()`, `subscribeTheme(fn)` (with cross-tab `storage` sync).
  - `themeInlineScript(opts?)` & `THEME_INLINE_SCRIPT`: <600B synchronous `<head>` pre-paint script wrapped in `try/catch`.

### 3.3 `pelen/chat` & `pelen/chat/server`

- **Chat Protocol v1 (`x-pelen-chat: 1`):**
  - SSE frame: `id: <n>\ndata: <JSON>\n\n` plus `: ping\n\n` heartbeats (default 15s).
  - `ChatEvent` union:
    - `{ type: "session"; sessionId: string; messageId: string }`
    - `{ type: "status"; phase: string; label?: string }`
    - `{ type: "delta"; text: string }`
    - `{ type: "reasoning"; text: string }`
    - `{ type: "tool_call"; id: string; name: string; args: unknown }`
    - `{ type: "tool_result"; id: string; ok: boolean; summary?: string; result?: unknown }`
    - `{ type: "done"; finishReason: "stop" | "length" | "tool_limit"; route?: { provider: string; model: string }; usage?: ChatUsage }`
    - `{ type: "aborted" }`
    - `{ type: "error"; code: ChatErrorCode; message: string; retryable: boolean }`
  - `ChatErrorCode`: `"rate_limited" | "timeout" | "unavailable" | "bad_output" | "bad_request" | "unauthorized" | "internal"`.
  - `ChatRequest`: `{ sessionId?: string; message: { content: string; attachments?: ChatAttachmentRef[] }; regenerate?: boolean; clientMessageId?: string }`.
- **Isomorphic client (`pelen/chat`):**
  - `encodeSSE(event, id?)`, `createSSEParser()` (arbitrary chunk splits, CRLF, comment lines).
  - `ChatTransport = (req: ChatRequest, signal: AbortSignal) => AsyncIterable<ChatEvent>`.
  - `sseTransport({ url, headers?, fetch? })`, `scriptedTransport({ script, speed?, seed? })`, `streamChat(req, { transport, signal })`.
  - Pure `reduceChat(state, event | action)` managing `UiMessage[]` (`parts: (TextPart | ReasoningPart | ToolPart)[]`, `attachments?`, `status: "streaming" | "done" | "aborted" | "error"`, `error?`).
  - Shared AI settings DTO types (`AiSettingsSnapshot`, `AiModelOverride`, `AiQuickPick`) used by both `pelen/chat/server` and `pelen/ui`.
- **Server (`pelen/chat/server`):**
  - `createSSEResponse({ onStream, signal?, heartbeatMs?, headers? })`: generic Fetch-standard SSE `Response` factory reusable for chat or job streams.
  - `createChatHandler<Ctx>(opts)`: Fetch-standard `(req: Request) => Promise<Response>` wired to a `pelen/ai` `Router`, supporting `authorize`, principal-scoped `ChatSessionStore<Ctx>` (default `memorySessionStore()`), `system`, `tools` with bounded `maxToolSteps` (default 8), `route` overrides, `heartbeatMs`, `limits` (`maxBodyBytes`, `maxMessageChars`), and sanitized `mapError` (never leaks provider error text/keys).
  - `createHonoChatRoute<Ctx>(opts)`: thin structural Hono wrapper `(c: { req: { raw: Request } }) => Promise<Response>` requiring zero Hono dependency.
  - `createAiSettingsHandler<Ctx>(opts)`: Fetch-standard helper exposing `GET` (`AiSettingsSnapshot`: effective route, override vs. defaults source, `router.status()`, `router.listModels()`, quick picks) and `PUT`/`DELETE` (persist/reset model override via caller-provided `getOverride` / `setOverride` callbacks — zero DB coupling).

### 3.4 `pelen/ui` (SolidJS 1.9 + `@kobalte/core` + Tailwind v4)

- **Distribution:** `tsup` dual build (`dist/ui/index.jsx` preserved JSX under `"solid"`, `dist/ui/index.js` DOM-compiled under `"import"`) + `.d.ts` via `tsc` + `dist/ui/tailwind.css` (`@source "./";`). Static class strings / `cva` variants only.
- **Utilities & Theme:** `cn`, `createTheme()`, inline SVG icons, `<ThemeSwitcher>` (desktop Kobalte Popover + mobile Sheet with 3-color swatches + `System`/`Tokyo Night`/`Rosé Pine`/`Light`).
- **Core Primitives (21):** `Button`, `IconButton`, `Badge`, `Card` (`CardHeader`, `CardTitle`, `CardDescription`, `CardContent`, `CardFooter`), `Input`, `Textarea`, `Label`, `Field`, `Select`, `Switch`, `Checkbox`, `Tabs` (`TabsList`, `TabsTrigger`, `TabsContent`), `Dialog` (and subparts), `Sheet` (`side: "left" | "right" | "bottom"`), `Popover`, `DropdownMenu`, `Tooltip`, `Toast` (`<Toaster />` + `toast()`), `Alert`, `EmptyState`, `Skeleton`, `Spinner`, `Separator`, `Table` (and parts), `Kbd`.
- **Layout Shell:**
  - `<AppShell>`: router-agnostic (`currentPath`, custom `link` component defaulting to `<a>`), sticky `w-60` (`240px`) `bg-card border-r` desktop sidebar with 36px nav items and active left `bg-primary` indicator bar, footer defaulting to `<ThemeSwitcher />`, mobile `h-14` blurred topbar + Kobalte left drawer (`w-72 max-w-[85vw]`, 44px touch targets, closes automatically on `currentPath` change).
  - `<SidebarNav>`, `<MobileTopbar>`, `<PageHeader>`.
- **Chat UX (`createPelenChat` + components):**
  - `createPelenChat({ transport, sessionId?, initialMessages?, onSession?, onError? })`: Solid reactive wrapper over `reduceChat` exposing `messages`, `status`, `sessionId`, `send(text, attachments?)`, `stop()`, `retry(messageId?)`, `reset()`, `loadSession(id, messages)`.
  - **`<ChatComposer>` (Telos-inspired single-row layout):**
    - Optional `<AttachmentStrip>` rendered cleanly above the composer row showing removable file pills.
    - Single rounded pill/card row (`flex items-end gap-1.5 rounded-2xl border border-input bg-card px-2 py-1.5`):
      - Left: Upload button (`Paperclip`, triggers hidden `<input type="file" multiple>` or calls `onAttach(files)` when `allowAttachments` / `onAttach` is enabled).
      - Center: Auto-growing `<textarea rows={1}>` (`min-h-[40px] max-h-[160px]`), `Enter` sends, `Shift+Enter` newline, IME composition safe, `Escape` stops streaming.
      - Right: Microphone input button (pluggable `voice?: { state: "idle" | "recording" | "transcribing"; elapsedMs?: number; onToggle: () => void }` showing pulsing elapsed timer pill while recording, or custom `micSlot` override) + circular Send/Stop button (`h-9 w-9 rounded-full`, arrow -> Stop square while streaming).
  - **`<ChatLauncher>` + `<ChatSidebar>` (Lothendil-inspired + horizontal drag-resize):**
    - `<ChatLauncher>`: fixed circular floating button (`fixed right-4 bottom-4 z-40 size-12 rounded-full shadow-lg`), hidden when sidebar is open or disabled on full-page chat routes, restores focus to itself when sidebar closes.
    - `<ChatSidebar>`: non-modal `<aside role="complementary">` anchored right (`fixed top-0 right-0 z-40 h-dvh w-full md:w-[var(--pelen-chat-width)]`), featuring a **left-edge horizontal drag-resize handle** (`minWidth = 340`, `maxWidth = 760` clamped to `75vw`, `defaultWidth = 420`, keyboard `ArrowLeft`/`ArrowRight` resizing + `aria-orientation="vertical"` separator semantics + double-click reset, persisted to `localStorage` under `pelen-chat-width`), header actions (optional full-page expand link, New chat, Close `X`), `Escape` to close, full-width mobile layout.
  - **`<ChatPanel>`**, **`<ChatThread>`** (streaming auto-scroll + user scroll-lock + jump-to-latest pill), **`<ChatMessage>`** (built-in safe markdown renderer with zero `innerHTML`, `http/https/mailto` links only, reasoning disclosure, copy & retry actions, `renderContent` override), **`<ToolCallPill>`** (running/done/failed expandable args + summary), **`<ChatSessionList>`**.
- **AI Settings UI (Lothendil-inspired, wired to `pelen/ai` / `createAiSettingsHandler`):**
  - **`<AiSettingsPanel>`**: composed settings surface accepting `AiSettingsSnapshot` + `onSaveOverride(override)` + `onResetOverride()` + `onRefresh?()` (or `endpoint` URL helper), rendering:
    1. **Active AI Model Card:** source badge (`Model Override` vs `Deployment Defaults`), effective provider & model, routing ladder summary, unavailable/cooldown warning alert.
    2. **`<ModelPicker>` Card:** 3-column Quick Picks preset grid with capability badges (`Vision`, `Tools`, `JSON`), searchable Model Catalog filter input, Save Override & Reset to Defaults actions.
    3. **`<ProviderStatusList>` Card:** configured providers, status badges (`ready` / `cooldown` / `unconfigured`), active cooldown expiry timestamps, and Refresh button.

### 3.5 `pelen/skills` (Installable Agent Skills)

- Five focused, concise skill documents under `skills/` (following standard `SKILL.md` YAML frontmatter):
  1. `skills/pelen/SKILL.md` — Master guide: package map, installation, optional peers, Tailwind v4 setup, full-stack composition rules, anti-patterns.
  2. `skills/pelen-themes/SKILL.md` — Palettes, token usage, Tailwind v4 bridge, plain CSS release asset, Pre-paint Script setup.
  3. `skills/pelen-ai/SKILL.md` — Router builder, provider ladders, cooldown stores, structured output, migrating from `kerf`.
  4. `skills/pelen-chat/SKILL.md` — Chat Protocol v1, Fetch/Hono `createChatHandler`, `ChatSessionStore`, `createAiSettingsHandler`, `scriptedTransport`.
  5. `skills/pelen-ui/SKILL.md` — `<AppShell>`, `<ChatLauncher>` + resizable `<ChatSidebar>`, `<ChatPanel>` composer (mic/upload), `<AiSettingsPanel>`, and all 21 primitives.
- Shipped in `"files": ["dist", "skills", ...]` and exported via `pelen/skills` (`PELEN_SKILLS`, `listSkills()`, `getSkill(name)`), AND downloadable as individual `.md` files + a combined bundle from the GitHub Pages `/skills` page.

---

## 4. GitHub Pages Docs Site (`site/`) & Local Demo App (`demo/`)

### 4.1 GitHub Pages Documentation Site (`site/`)

- **Purpose:** Clean, simple, shadcn/SolidUI-inspired open-source documentation deployed to `https://dennisloska.github.io/pelen/` (separate from the local backend demo).
- **Stack:** Vite + SolidJS + `@solidjs/router` + Tailwind v4, dogfooding `pelen/ui` and `pelen/themes`, `base: "/pelen/"`, pre-rendered route `index.html` copies + `404.html` fallback for clean deep links.
- **Navigation & Pages:**
  - `/` — Clean overview hero, live Tokyo Night / Rosé Pine / Light switcher, install command, module cards (`ai`, `themes`, `chat`, `ui`, `skills`), and an interactive live mini-preview of `<ChatPanel>` (using `scriptedTransport`) + `<AiSettingsPanel>` + primitives.
  - `/getting-started` — Install steps for SolidJS + Tailwind v4, server-only Node/Bun, React plain CSS, and Python/HTML (`pelen-themes.css`), plus Pre-paint Script snippet.
  - `/themes` — Interactive palette swatches, live computed token table, Tailwind v4 bridge, plain CSS usage, JS API reference.
  - `/ai` — Router quickstart, providers, fallback ladders, cooldown stores, structured output, `kerf` migration guide.
  - `/chat` — Protocol v1 event table, Hono/Fetch `createChatHandler` & `createAiSettingsHandler` snippets, `ChatSessionStore` contract, `scriptedTransport`.
  - `/components` & `/components/:slug` — Shadcn-like component browser listing every `pelen/ui` component (including `<AppShell>`, `<ChatLauncher>` + resizable `<ChatSidebar>`, `<ChatPanel>`, `<ChatComposer>`, `<AiSettingsPanel>`, and all 21 primitives) with live rendered interactive preview, side-by-side 3-theme preview strip (using scoped `data-theme`), copyable TSX code, and extracted TypeScript props table (`scripts/extract-api.mjs`).
  - `/skills` — Browse every `pelen` agent skill, copy install command (`cp -r node_modules/pelen/skills/* ...` / `curl` from Pages), preview full `SKILL.md`, and download individual `SKILL.md` files.
- **LLM-Friendly Documentation:**
  - Build script generates `/llms.txt` (concise index with links to every `.md` doc and skill) and `/llms-full.txt` (complete single-file documentation dump) plus raw `/docs/*.md` and `/skills/*.md` files in `site/dist/`.
  - Every docs page includes a subtle **"Copy Markdown / LLM view"** button in the page header.

### 4.2 Local Reference Demo App (`demo/`, Evaluation Baseline)

- **Purpose:** Standalone evaluation baseline proving every `pelen` Entry Point installs and runs cleanly together in a real full-stack consumer app.
- **Dedicated `demo/package.json`:** Declares `"pelen": "file:.."` (or packed tarball in CI verification) plus real peer dependencies (`solid-js`, `@kobalte/core`, `clsx`, `tailwind-merge`, `class-variance-authority`, `tailwindcss`, `@tailwindcss/vite`, `hono`, `@hono/vite-dev-server`, `vite`, `vite-plugin-solid`).
- **Backend (`demo/server/index.ts`):**
  - Hono app mounting:
    - `POST /api/chat` -> `createHonoChatRoute(...)` wired to `pelen/ai` router + `memorySessionStore()` + sample tools (`search_pelen_docs`, `get_server_time`, `run_demo_check`).
    - `GET/PUT/DELETE /api/ai/settings` -> `createAiSettingsHandler(...)` with in-memory override state.
    - `GET /api/health` -> JSON status reporting whether live provider keys are detected (`mode: "live" | "mock"`, provider names only — never key values!).
  - **Environment keys:** Automatically configures `anthropic()` if `process.env.ANTHROPIC_API_KEY` is set, `openai()` if `process.env.OPENAI_API_KEY` is set, and `opencodeGo()` if OpenCode Go credentials exist. When no keys exist in `process.env`, responds gracefully and the client switches to `scriptedTransport` with a clear non-intrusive "Mock mode — set ANTHROPIC_API_KEY or OPENAI_API_KEY to chat live" banner. **Zero keys are ever committed, logged, or sent to the browser.**
- **Frontend (`demo/client/`):**
  - `<AppShell>` with navigation to **Dashboard** (Cards, Table, Badges, `--chart-*` SVG visualization, Skeleton toggle), **Assistant** (full-page `<ChatPanel>` + `<ChatSessionList>`), **AI Settings** (`<AiSettingsPanel>` wired to `/api/ai/settings`), and **Components** (interactive showcase).
  - Global floating `<ChatLauncher>` + horizontally resizable `<ChatSidebar>` available from every non-chat page, with single-row `<ChatComposer>` showcasing file attachment preview pills and simulated/Web-Speech microphone dictation hook.
- **Run command:** `npm run demo` (root convenience script) or `cd demo && npm install && npm run dev`.

---

## 5. CI, GitHub Pages & Release Packaging

- **`.github/workflows/ci.yml` (`ubuntu-latest`, Node 22/24 + Bun):**
  - `npm run typecheck`, `npm run lint`, `npm run build` + theme CSS drift check, `npm run test:coverage` (`node` + `jsdom`/Solid projects), `npm run verify:package` (testing packed tarball against server-only Node/Bun consumer with zero `solid-js`, React/plain consumer, and SolidJS + Tailwind v4 consumer verifying `@source` class emission and `solid` JSX condition), `npm run site:build` (aliased to `dist/`), and `demo/` typecheck + production client build check.
- **`.github/workflows/pages.yml` (`ubuntu-latest`):**
  - Triggers on `push` to `main` and `workflow_dispatch`.
  - Runs `npm ci && npm run build && PELEN_BASE=/pelen/ npm run site:build` -> `actions/upload-pages-artifact` (`site/dist`) -> `actions/deploy-pages`.
- **`.github/workflows/release.yml` (`ubuntu-latest`):**
  - Triggers on `v*` tag (asserts tag matches `package.json` version).
  - Runs `npm ci && npm run verify:package`, `npm pack` -> `pelen-<v>.tgz`, copies `dist/themes/themes.css` -> `pelen-themes-<v>.css` and `pelen-themes.css`, writes `SHA256SUMS`, and attaches all assets to the GitHub Release.

---

## 6. Testing & Verification Strategy

1. **`tests/ai/`:** All existing `kerf` unit, transport, stream, structured, security, cooldown concurrency, and consumer tests migrated to `pelen/ai`, plus deprecated `kerf` / `KerfError` alias tests and legacy cooldown read-only fallback test.
2. **`tests/themes/`:** Token completeness across all 3 themes, WCAG AA contrast check on all text/background pairs, generated CSS drift test against `palettes.ts`, jsdom Pre-paint Script tests (invalid storage, throwing storage, `system` matchMedia, `legacyKeys` migration), and cross-tab `subscribeTheme` sync.
3. **`tests/chat/`:** SSE byte-offset split round-trip tests (CRLF + heartbeats), pure `reduceChat` transition tests, `createChatHandler` tests with fake `Router` (tool loop + `maxToolSteps`, abort propagation, heartbeat, payload limits, error sanitization preventing secret/provider text leaks, principal-scoped `ChatSessionStore`), `createAiSettingsHandler` GET/PUT/DELETE tests, and `scriptedTransport` abort/determinism tests.
4. **`tests/ui/` (Vitest `jsdom` + `vite-plugin-solid` + `@solidjs/testing-library`):** `<AppShell>` (`aria-current`, drawer auto-close on `currentPath` change), `<ThemeSwitcher>`, `<ChatLauncher>` + `<ChatSidebar>` (horizontal drag resize + min/max clamp + `localStorage` persistence + `Escape` close + focus restoration), `<ChatComposer>` (single-row controls, file attachment strip, mic state/timer, Enter vs Shift+Enter vs IME, Stop while streaming), `<ChatMessage>` markdown XSS prevention (blocks `javascript:` / raw `<script>` / `onerror`), `<ChatThread>` scroll lock, `<AiSettingsPanel>` (quick picks, catalog search, save/reset override, cooldown alerts), and core primitives.
5. **`tests/skills/` & `tests/boundaries.test.ts` & `tests/public-api.test.ts`:** Validates all `skills/*/SKILL.md` frontmatter and `pelen/skills` exports, enforces import-direction matrix and zero `solid-js` imports in non-UI `dist/`, and snapshots public exports per Entry Point.
6. **`scripts/verify-package.mjs`:** Packs `pelen-<v>.tgz` and verifies:
   - Server-only consumer (Node + Bun) with zero peers installs no `solid-js` and passes `pelen`, `pelen/ai`, `pelen/chat`, `pelen/chat/server`, `pelen/themes`, `pelen/skills` smoke & type checks.
   - React/plain consumer (`jsx: react-jsx`) type-checks `pelen/themes` + `pelen/chat` and resolves CSS exports.
   - SolidJS + Tailwind v4 consumer builds `<AppShell>`, `<ChatPanel>`, `<ChatSidebar>`, and `<AiSettingsPanel>` via `"solid"` condition (`dist/ui/index.jsx`) and emits scanned Tailwind utility classes (`.bg-card`, `.w-60`, etc.).
   - `site:build` verifies `/llms.txt`, `/llms-full.txt`, `/skills/*.md`, and route `index.html` outputs exist.
