# Pelen Design System Polish, Rich Chat, Hardware Telemetry, AI Framework & tRPC v11 Design

Date: 2026-12-07
Branch: `feat/design-system-polish-icons-rich-chat`
Risk Tier: `T3` (escalated at Phase 1 intake due to new public package subpaths, OS hardware probes, tRPC/Zod contracts, and AI agent/guardrail framework)
Status: Draft for Gate 1 review

## 1. Purpose & Scope

Elevate `pelen` into a mature, holistic 10/10 open-source TypeScript + SolidJS full-stack AI application kit while strictly preserving all `AGENTS.md` architectural invariants (`openai` sole hard runtime dependency, strict subpath boundaries, database-agnostic seams, zero secret leaks, public-specifier dogfooding, and zero legacy aliases).

### Sibling Thread Coordination Contract
Sibling PR `feat/trpc-zod-themes-cleanup` lands first on `main` and owns:
- Complete removal of legacy aliases (this branch introduces zero references to deprecated names).
- Repository homepage/description updates.
- Modular theme palette layout: `src/themes/palettes/base.ts` (`tokyo-night`, `rose-pine`, `light`) and `src/themes/palettes/omarchy.ts` (10 Omarchy themes), reserving `src/themes/palettes/art-attack.ts` for this branch's 5 editorial themes, adding optional `radius?: string` on `ThemePalette` and `group?: "core" | "omarchy" | "editorial"` on `ThemeMeta`, data-driven `css.ts`, `< 800`-byte dynamic `inline-script.ts`, and scrollable `ThemeSwitcher` checking `PALETTES[id].scheme === "light"`.

This branch owns:
1. **5 Editorial Themes (`art-attack`)** in `src/themes/palettes/art-attack.ts` (`gallery`, `white-cube`, `atelier`, `parchment`, `obsidian`) + **Syntax Highlighting, Motion & Elevation Tokens** derived automatically across all themes.
2. **Original, Copyright-Free Geometric Icon System** (68 bespoke 24×24 SVG icons in `src/ui/icons/`, zero third-party path copies) + searchable Icons gallery in `site/` and `demo/`.
3. **10/10 Design System Polish, Animations & Mobile Support** across all existing primitives (`Select`, `DropdownMenu`, `Popover`, `Tooltip`, `Dialog`, `Sheet`, `Toast` + `ChatLauncher` inset coordination, `Button`/`IconButton`, `Tabs`, `AppShell` mobile drawer & telemetry strip slots, `ChatSidebar`, `ChatThread`, `ChatMessage`).
4. **Rich Chat Experience & Demo Session List Fixes**:
   - `ChatSessionStore.delete(ctx, id)` + `memorySessionStore` + Fetch session routes + tRPC session CRUD.
   - Compact icon-driven, collapsible, deletable `ChatSessionList`.
   - Rich chat rendering: images (inline + multi-asset grid + lightbox), videos, audio (`AudioPlayer`), GFM tables, strikethrough, and syntax-highlighted fenced code blocks (`CodeBlock`), plus attachment URL preservation fix in `ChatPanel` & `demo/`.
   - Calm live AI Activity Indicator (`ChatActivityIndicator`) replacing noisy raw tool cards by default (with optional disclosure).
   - Live Voice Recording UX in `ChatComposer` (red pulsing state, real Web Audio `AnalyserNode` waveform + simulated fallback, elapsed timer, cancel/stop).
5. **New First-Class UI Components**: `CodeBlock`, `AudioPlayer`, `ImageViewer` (Lightbox), `MediaCard` + `AssetGrid`, responsive `DataTable` (sorting, search, sticky header, mobile stacked-card mode), and event-driven vertical & horizontal `SequenceCard` (inspired by `brrrr`).
6. **End-to-End Hardware / System Telemetry** (`pelen/system`, `pelen/system/server`, `pelen/rpc/server`, `pelen/ui`): OS probes for CPU (overall + per-core + load + temp), GPU (NVIDIA/AMD utilization, VRAM, temp, power, fan), RAM (used/cached/swap), and Disks (capacity GB + read/write throughput & IOPS), exposed via Fetch HTTP/SSE and tRPC, rendered as full dashboard cards or compact `<AppShell>` header/footer status strips.
7. **Provider Usage, Budget & Credits Telemetry** (`pelen/ai` -> `pelen/chat/server` -> `pelen/rpc` -> `AiSettingsPanel`): allowlisted response rate-limit & credit header parsing, database-agnostic `UsageLedger` + `BudgetPolicy` + `ProviderPricingTable`, surfaced cleanly in AI Settings UI.
8. **Structured AI Application Framework** (`pelen/ai` + `pelen/chat/server`): typed `defineTool` (structural Zod v4 / Standard Schema / JSON Schema, `activityLabel`, `toolMediaResult`), Markdown System Prompts + zero-`eval` template engine (`parsePromptMarkdown`, `renderPromptTemplate`, `loadPromptFile`, `loadPromptDir`), composable `input`/`output`/`tool` Guardrails, and declarative `defineAgent`.
9. **tRPC v11 + Zod v4 Full-Stack Subpaths** (`pelen/rpc` + `pelen/rpc/server`): implementing the vetted blueprint (isomorphic schemas/client + server routers + Hono/Fetch adapters + `createChatEngine` & `createAiSettingsService` + `AiSettingsClient`) unified with session CRUD, hardware telemetry, provider budget telemetry, and agents/tools.
10. **Docs Site (`site/`) & Local Demo (`demo/`)**: syntax-highlighted docs code blocks (`DocProse` + `CodeBlock`), Icons gallery, new component docs & previews, and a fully wired `demo/` showcasing every capability over public `pelen/*` specifiers.

---

## 2. Architectural Approaches & Trade-Offs

### 2.1 Subpath Layout (`pelen/system`, `pelen/rpc`, AI Agents)

| Approach | Description | Trade-offs |
| :--- | :--- | :--- |
| **Option A (Selected)** | Add isomorphic `pelen/system` + server `pelen/system/server`, and isomorphic `pelen/rpc` + server `pelen/rpc/server`. Place `defineTool`, `UsageLedger`, Prompt Templates, Guardrails, and `defineAgent` inside `pelen/ai`. | Symmetric with `pelen/chat` + `pelen/chat/server`. Keeps `pelen/ui` 100% browser-safe (imports only `pelen/themes`, `pelen/chat`, `pelen/system`). Keeps `pelen/ai` cohesive as the single server AI runtime without tiny fragmented subpaths. |
| Option B | Bundle hardware telemetry into `pelen/chat/server` and split agents into `pelen/agents`. | Pollutes `pelen/chat` with unrelated OS/GPU types; splits AI primitives across two packages despite tight coupling to `Router` and `UsageLedger`. |
| Option C | Single Node-only `pelen/system` and duplicate types inside `pelen/ui`. | Breaks single-source-of-truth for `SystemSnapshot` and invites accidental Node imports into browser bundles. |

### 2.2 Syntax Highlighting Engine

| Approach | Description | Trade-offs |
| :--- | :--- | :--- |
| **Option A (Selected)** | Zero-dependency linear-time tokenizer `tokenizeCode(code, lang)` in `pelen/chat` (~5 KB gz) supporting TS/JS/JSX/TSX, JSON, Bash/Shell, CSS, HTML/XML, Python, SQL, YAML, Markdown, Diff, Go, Rust, styled via 14 `--syn-*` CSS variables derived automatically for all 18 themes. Plus optional `highlight` prop seam on `<CodeBlock>` / `<Markdown>` for callers wanting Shiki. | Synchronous (zero WASM boot flicker during SSE token streaming), zero extra deps, SSR/jsdom/browser safe, instant 18-theme switching without re-tokenizing, linear $O(n)$ with 128 KB cap. |
| Option B | Bundle `shiki` (TextMate + Oniguruma WASM). | ~600 KB+ WASM/grammar weight, async init causes flash during live streaming, complicates zero-hard-dep rule. |
| Option C | Optional `prismjs` / `highlight.js` peer. | Global mutable grammar registry, harder ReDoS guarantees, requires hand-tuned CSS overrides per theme. |

### 2.3 Hardware Telemetry Probes

| Approach | Description | Trade-offs |
| :--- | :--- | :--- |
| **Option A (Selected)** | Zero-dependency native OS probes behind an injectable `SystemProbe` seam (`node:os`, Linux `/proc/stat`, `/proc/meminfo`, `/proc/diskstats`, `/sys/class/thermal`, Node 22 `fs.statfs`, macOS `sysctl`/`vm_stat`/`df`/`iostat`, and GPU probes via `execFile("nvidia-smi", ...)` / `rocm-smi` with `shell: false`, bounded timeout, and cached `ENOENT` fallback). | Zero extra dependencies, fast (~5–15 ms on Linux `/proc`), strict no-shell security, trivially testable via fixture files & fake `execFile`, Node + Bun compatible. Callers can still plug `systeminformation` into `SystemProbe`. |
| Option B | Depend on `systeminformation` as optional peer. | Heavy transitive surface, slower cold polls, shells out internally on several OSes, extra install step for core demo telemetry. |

### 2.4 Icon System Organization

| Approach | Description | Trade-offs |
| :--- | :--- | :--- |
| **Option A (Selected)** | Modular `src/ui/icons/` directory (7 semantic files + factory + `ICON_CATALOG` metadata) re-exported from `pelen/ui`. Every path is original 24×24 geometric artwork (1.75px stroke, 2px optical safe zone). | Preserves 100% backwards compatibility with existing `Icon*` exports in `pelen/ui`, keeps every file <180 LOC, tree-shakable, powers searchable Icon galleries in `site/` and `demo/`. |
| Option B | Separate `pelen/icons` subpath. | Adds duplicate Solid JSX build plumbing and forces internal UI components to cross another subpath boundary. |

---

## 3. Dependency-Boundary Matrix

Enforced automatically by `tests/boundaries.test.ts` and `scripts/verify-package.mjs`:

| Area (`src/...`) | Entry Point | Allowed Internal Areas | Allowed External / Bare Specifiers |
| :--- | :--- | :--- | :--- |
| `root` | `pelen` | `ai` (`./ai/index.js` only) | None |
| `ai` | `pelen/ai` | `ai` | `openai`, `openai/*`, `node:*` |
| `themes` | `pelen/themes` | `themes` | None |
| `chat` | `pelen/chat` | `chat` | None (isomorphic) |
| `chat/server` | `pelen/chat/server` | `chat`, `chat/server`, `ai` | `node:*` |
| `system` | `pelen/system` | `system` | None (isomorphic) |
| `system/server` | `pelen/system/server` | `system`, `system/server` | `node:*` |
| `rpc` | `pelen/rpc` | `rpc`, `chat`, `system`, `themes` | `@trpc/client`, `@trpc/client/*`, `zod`, `zod/*` (type-only `@trpc/server`) |
| `rpc/server` | `pelen/rpc/server` | `rpc`, `rpc/server`, `chat`, `chat/server`, `ai`, `system`, `system/server` | `@trpc/server`, `@trpc/server/*`, `zod`, `zod/*`, `node:*` |
| `ui` | `pelen/ui` | `ui`, `themes`, `chat`, `system` | `solid-js*`, `@kobalte/core*`, `clsx`, `tailwind-merge`, `class-variance-authority` |
| `skills` | `pelen/skills` | `skills` | `node:*` |

**Hard Package Invariants:**
- `package.json` `dependencies` remains solely `{ "openai": "^7.69.0" }`.
- Optional `peerDependencies`: `solid-js`, `@kobalte/core`, `clsx`, `tailwind-merge`, `class-variance-authority`, `zod` (`^4.0.0`), `@trpc/server` (`^11.0.0`), `@trpc/client` (`^11.0.0`).
- Zero `solid-js`/`@kobalte` references outside `dist/ui/`.
- Zero `@trpc/*`/`zod` references outside `dist/rpc/`.
- `dist/rpc/*.js` (excluding `dist/rpc/server/`) contains zero runtime `@trpc/server`, `node:*`, `openai`, or `ai` imports.
- `scripts/build-ui.mjs` externalizes `pelen/themes`, `pelen/chat`, and `pelen/system`.

---

## 4. Subsystem Designs & Module Interfaces

### 4.1 Editorial Themes, Syntax Tokens & Motion (`pelen/themes` + `pelen/ui/tailwind.css`)

#### Modular Palette Architecture (Sibling-Compatible)
- `src/themes/palettes/base.ts`: `tokyo-night`, `rose-pine`, `light` (`group: "core"`).
- `src/themes/palettes/art-attack.ts`: 5 editorial themes (`group: "editorial"`), using the exact OKLCH palettes and radii extracted from `art-attack`:
  - **`gallery`** (`dark`, `radius: "0.625rem"`, "Charcoal walls, gilt accent"): `background: oklch(0.17 0.006 75)`, `foreground: oklch(0.95 0.01 85)`, `card: oklch(0.205 0.007 75)`, `popover: oklch(0.225 0.008 75)`, `primary: oklch(0.8 0.12 80)`, `primary-foreground: oklch(0.2 0.03 70)`, `secondary: oklch(0.27 0.008 75)`, `muted: oklch(0.25 0.007 75)`, `muted-foreground: oklch(0.72 0.012 80)`, `accent: oklch(0.29 0.012 75)`, `destructive: oklch(0.62 0.19 25)`, `success: oklch(0.72 0.14 155)`, `warning: oklch(0.8 0.14 75)`, `border: oklch(0.3 0.008 75)`, `input: oklch(0.33 0.009 75)`, `ring: oklch(0.8 0.12 80)`.
  - **`white-cube`** (`light`, `radius: "0.625rem"`, "Bright and neutral"): `background: oklch(0.985 0.002 85)`, `foreground: oklch(0.2 0.01 260)`, `card: oklch(1 0 0)`, `popover: oklch(1 0 0)`, `primary: oklch(0.27 0.02 260)`, `primary-foreground: oklch(0.98 0.003 85)`, `secondary: oklch(0.95 0.004 85)`, `muted: oklch(0.955 0.004 85)`, `muted-foreground: oklch(0.48 0.012 260)`, `accent: oklch(0.935 0.006 85)`, `destructive: oklch(0.53 0.2 27)`, `success: oklch(0.5 0.13 155)`, `warning: oklch(0.55 0.13 65)`, `border: oklch(0.9 0.005 85)`, `input: oklch(0.86 0.006 85)`, `ring: oklch(0.45 0.08 260)`.
  - **`atelier`** (`dark`, `radius: "0.75rem"`, "Slate green, terracotta"): `background: oklch(0.21 0.018 165)`, `foreground: oklch(0.94 0.018 90)`, `card: oklch(0.245 0.02 165)`, `popover: oklch(0.265 0.021 165)`, `primary: oklch(0.72 0.13 45)`, `primary-foreground: oklch(0.18 0.03 40)`, `secondary: oklch(0.3 0.02 165)`, `muted: oklch(0.29 0.019 165)`, `muted-foreground: oklch(0.75 0.022 120)`, `accent: oklch(0.33 0.025 165)`, `destructive: oklch(0.64 0.18 25)`, `success: oklch(0.76 0.13 150)`, `warning: oklch(0.82 0.13 85)`, `border: oklch(0.34 0.02 165)`, `input: oklch(0.37 0.022 165)`, `ring: oklch(0.72 0.13 45)`.
  - **`parchment`** (`light`, `radius: "0.375rem"`, "Aged paper, oxblood ink"): `background: oklch(0.95 0.025 85)`, `foreground: oklch(0.25 0.03 55)`, `card: oklch(0.975 0.018 85)`, `popover: oklch(0.98 0.015 85)`, `primary: oklch(0.43 0.13 25)`, `primary-foreground: oklch(0.97 0.02 85)`, `secondary: oklch(0.91 0.03 80)`, `muted: oklch(0.92 0.028 82)`, `muted-foreground: oklch(0.46 0.035 60)`, `accent: oklch(0.89 0.035 78)`, `destructive: oklch(0.5 0.19 27)`, `success: oklch(0.47 0.11 150)`, `warning: oklch(0.52 0.12 65)`, `border: oklch(0.84 0.035 78)`, `input: oklch(0.8 0.04 75)`, `ring: oklch(0.43 0.13 25)`.
  - **`obsidian`** (`dark`, `radius: "0.5rem"`, "Near black, violet light"): `background: oklch(0.12 0.005 285)`, `foreground: oklch(0.96 0.005 285)`, `card: oklch(0.155 0.007 285)`, `popover: oklch(0.175 0.009 285)`, `primary: oklch(0.76 0.13 290)`, `primary-foreground: oklch(0.16 0.04 290)`, `secondary: oklch(0.22 0.01 285)`, `muted: oklch(0.2 0.009 285)`, `muted-foreground: oklch(0.71 0.015 285)`, `accent: oklch(0.24 0.02 290)`, `destructive: oklch(0.63 0.2 20)`, `success: oklch(0.75 0.15 165)`, `warning: oklch(0.82 0.14 85)`, `border: oklch(0.25 0.01 285)`, `input: oklch(0.28 0.012 285)`, `ring: oklch(0.76 0.13 290)`.
  - Each editorial theme completes `surface`, `info`, `info-foreground`, and harmonious `chart-0..7`, verified against automated WCAG AA contrast checks ($\ge 4.5:1$ text, $\ge 3:1$ UI controls) in `tests/themes/contrast.ts` (extended with an OKLCH -> sRGB luminance converter so OKLCH themes are tested with the exact same contrast rigor as hex themes!).
- **Per-Theme Radius & Syntax/Motion Tokens (`src/themes/css.ts`)**:
  - `ThemePalette` adds optional `radius?: string`, `group?: ThemeGroup`, and `syntax?: Partial<Record<SyntaxToken, string>>`.
  - `renderThemesCss()` emits `--radius` per theme (falling back to `TYPOGRAPHY.radius`), 14 derived `--syn-*` syntax tokens (`syn-bg`, `syn-fg`, `syn-comment`, `syn-keyword`, `syn-string`, `syn-number`, `syn-function`, `syn-type`, `syn-operator`, `syn-punctuation`, `syn-tag`, `syn-attr`, `syn-diff-add`, `syn-diff-del`), subtle elevation shadows (`--shadow-sm`, `--shadow-md`, `--shadow-lg`), and motion tokens (`--ease-out-expo`, `--duration-fast`, `--duration-normal`, `--duration-slow`).
  - `src/themes/inline-script.ts`: dynamically partitions light vs dark IDs from `PALETTES[id].scheme === "light"`, staying strictly `< 800` bytes across all 18 themes.
  - `src/ui/tailwind.css`: adds `@keyframes` (`pelen-fade-in/out`, `pelen-pop-in/out`, `pelen-slide-in/out-{left,right,bottom}`, `pelen-shimmer`, `pelen-pulse-ring`) and `@media (prefers-reduced-motion: reduce)` safety.

### 4.2 Original Geometric Icon System (`src/ui/icons/`)

- `createIcon(displayName, paths)` renders a 24×24 SVG (`stroke-width="1.75"`, `stroke-linecap="round"`, `stroke-linejoin="round"`, `aria-hidden="true"`).
- All 68 icons across 7 semantic modules (`navigation.tsx`, `chat.tsx`, `media.tsx`, `hardware.tsx`, `actions.tsx`, `status.tsx`, `code.tsx`) use newly hand-crafted original geometric paths on a 24×24 grid with 2px optical padding (zero copied third-party icon paths), while maintaining 100% export name backwards compatibility for all 21 existing `Icon*` components.
- Exports `ICON_CATALOG: readonly IconMeta[]` (`name`, `category`, `tags`, `component`) to power searchable Icon galleries in `site/` and `demo/`.

### 4.3 UI Primitive Polish & New Components (`pelen/ui`)

#### Existing Primitive Upgrades
- **`Select`**: `sameWidth={true}`, `gutter={4}`, `flip={true}`, trigger hover states, chevron 180° rotation on `data-[expanded]`, pop-in/out animations, optional `description` & `icon` on `SelectOption`.
- **`DropdownMenu`**: pop-in/out animations, `cursor-pointer`, `icon` & `shortcut` slots on `DropdownMenuItem`, destructive hover tint, plus `DropdownMenuCheckboxItem`, `DropdownMenuRadioGroup`, `DropdownMenuRadioItem`, `DropdownMenuGroup`, `DropdownMenuGroupLabel`.
- **`Popover` & `Tooltip`**: pop-in/out animations with `transform-origin: var(--kb-popper-content-transform-origin)`.
- **`Dialog` & `Sheet`**: `backdrop-blur-xs` overlay fade, mobile-safe `w-[calc(100%-2rem)]` Dialog width, directional Sheet slide animations.
- **`Toast` & `ChatLauncher`**: semantic variant icons + slide-fade animations; `<ChatLauncher>` sets `--pelen-launcher-inset: 4rem` on `:root` while mounted and visible (cleaned up on unmount/hide), and `<Toaster>` positions at `bottom-[calc(1rem+var(--pelen-launcher-inset,0px))] right-4` (with configurable `placement` prop) so toasts NEVER overlap the floating launcher.
- **`Button` & `IconButton`**: `IconButton` gains `size?: "xs" | "sm" | "md" | "lg"`; subtle `active:scale-[0.98]` feedback.
- **`Tabs`**: `TabsList` horizontal scroll on narrow screens (`overflow-x-auto [scrollbar-width:none]`).
- **`AppShell` & `ThemeSwitcher`**: `ThemeSwitcher` adds `mode?: "auto" | "popover" | "sheet" | "inline"` and scrollable `max-h-80 overflow-y-auto` list checking `PALETTES[resolved].scheme === "light"`; `AppShell` renders `ThemeSwitcher` with `mode="inline"` inside the mobile drawer (eliminating nested Sheets) and adds `headerStrip?: JSX.Element` and `footerStrip?: JSX.Element` slots for compact live telemetry bars.
- **`ChatSidebar` / `ChatThread` / `ChatMessage`**: slide transition + centered `IconGrip` handle on `ChatSidebar`, `IconArrowDown` in `ChatThread`'s Jump-to-latest pill, hover/focus-within icon action bar on `ChatMessage`.

#### New First-Class UI Components
1. **`CodeBlock`** (`src/ui/code/code-block.tsx`): syntax-highlighted code block using `tokenizeCode` from `pelen/chat` (overridable via `highlight` prop), language/filename header, optional line numbers, icon copy button (`IconCopy` -> `IconCheck`). Shared by `<Markdown>` and `site/` (`DocProse`).
2. **`AudioPlayer`** (`src/ui/media/audio-player.tsx`): `variant?: "inline" | "standalone"`, play/pause, interactive `role="slider"` waveform scrubber (pointer drag + keyboard Left/Right/Home/End), tabular-nums elapsed/duration, mute toggle, playback rate cycle (`1x`/`1.25x`/`1.5x`/`2x`), optional download button.
3. **`ImageViewer`, `MediaCard`, `AssetGrid`** (`src/ui/media/`): 4:3 asset cards for image/video/audio with metadata pills, multi-select checkbox, action menu; fullscreen `ImageViewer` lightbox (`KobalteDialog` focus trap) with click-to-zoom (`1x` <-> `2x`), prev/next keyboard navigation, Escape close, counter pill, download, and caption metadata bar.
4. **`DataTable<T>`** (`src/ui/data/data-table.tsx`): built atop `Table` primitives with sorting, search toolbar, density toggle (`compact | default`), sticky headers, loading skeleton rows, empty state, and `responsive?: "stack" | "scroll"` (stacked label/value cards below 640px).
5. **`SequenceCard`** (`src/ui/sequence/sequence-card.tsx`): inspired by `brrrr` — renders a `SequenceSnapshot` in `orientation?: "vertical" | "horizontal"` with per-step custom icons, 8 status tones (`pending|running|ok|resumed|skipped|warning|failed|interrupted`), tone-colored connectors, metric chips, collapsible stage groups, progress bar, single shared 1s `tabular-nums` live elapsed clock, and reduced-motion safety.

### 4.4 Chat Session List, Rich Media, Calm Activity & Voice Waveform

#### Session CRUD (`pelen/chat/server` + `pelen/ui`)
- `ChatSessionStore<Ctx>` adds `delete(ctx: Ctx, id: string): Promise<boolean>`, implemented in `memorySessionStore` with principal isolation and active-turn safety.
- New `createChatSessionsHandler<Ctx>(opts)` handles `GET /` (list), `GET /:id` (load mapped `UiMessage[]`), and `DELETE /:id` (delete).
- `ChatSessionList` redesign:
  - Compact single-row header (`"Chats"` + `<IconButton size="sm" label="New chat"><IconPlus /></IconButton>` + optional collapse `<IconButton size="sm" label="Collapse sessions"><IconPanelLeftClose /></IconButton>`).
  - Desktop collapsed mode shrinks to a slim 44px vertical icon rail (`IconPanelLeftOpen` + `IconPlus`); mobile supports collapse toggle/drawer.
  - Per-session delete `<IconButton size="xs">` (hover/focus on desktop, always visible on touch, optional `confirmDelete` two-step inline confirmation).
  - Clean internal padding and active left-accent indicator.

#### Rich Media & Syntax-Highlighted Markdown (`pelen/chat` + `pelen/ui`)
- `src/chat/protocol.ts`: adds `MediaPart` (`type: "media"`, `kind: "image" | "video" | "audio"`, `url`, `alt?`, `title?`, `mimeType?`, `poster?`, `width?`, `height?`, `durationSec?`, `meta?`), `media` `ChatEvent`, optional `activityLabel` on `tool_call`, optional `label` on `status`, and `StoredChatMessage.media` for persistence.
- `src/chat/highlight.ts`: pure `tokenizeCode(code, lang)` + `SyntaxToken` types + `safeMediaUrl(url, opts)` URL validator (allows `https:`, `http:`, relative `/...`, optional `blob:`; rejects `javascript:`, `vbscript:`, `file:`, `//protocol-relative`, `data:text/html`, `data:image/svg+xml`).
- `ChatPanel` preserves `url: attachment.url ?? attachment.previewUrl` in `readyAttachmentRefs`; `demo/` retains blob URLs for the session lifetime instead of revoking immediately on send.
- `ChatMessage` renders user image/video/audio attachments visually and renders assistant `MediaPart`s (1–2 images full/2-up, 3+ responsive grid clicking into `<ImageViewer>`, inline `<video controls>`, inline `<AudioPlayer variant="inline" />`).
- `Markdown` adds safe `![alt](url)` image rendering (with `onImageClick`), GFM tables, strikethrough, and `<CodeBlock>` for fenced code blocks.

#### Calm Live AI Activity Indicator (`src/ui/chat/chat-activity-indicator.tsx`)
- Replaces noisy raw tool-call cards by default (`showToolDetails?: boolean`, default `false`).
- Displays a single calm live status row during streaming (pulsing dot + smooth shimmer label derived from running tool's `activityLabel`, humanized tool name, or `status` phase like `"Thinking…"`).
- Completed steps fold behind a subtle disclosure chip (`"2 steps"` -> expands `<ToolCallPill>` rows on demand).

#### Voice Recording Waveform (`src/ui/chat/chat-composer.tsx` + `src/ui/chat/create-voice-recorder.ts`)
- `ComposerVoice` gains `levels?: readonly number[]` (normalized 0..1 amplitude buckets) and `onCancel?: () => void`.
- Exports `createVoiceRecorder()` browser helper (`MediaRecorder` + Web Audio `AnalyserNode` + `requestAnimationFrame` sampling, with clean fallback when `AnalyserNode` is unavailable).
- Active `recording` state swaps the composer bar into a pulsing red recording indicator, live bar-graph waveform, tabular elapsed clock (`0:14`), cancel (`IconX`), and stop/send (`IconSquare`) buttons.

### 4.5 End-to-End Hardware & System Telemetry (`pelen/system`, `pelen/system/server`, `pelen/ui`)

- **`pelen/system` (isomorphic, 0 deps)**: `CpuTelemetry`, `GpuTelemetry`, `MemoryTelemetry`, `DiskTelemetry`, `SystemSnapshot`, `SystemTelemetryClient`, `createTelemetryHistory(maxPoints)`, `formatBytesPerSec`, `formatGib`, `fetchSystemSnapshot`, `sseSystemTelemetryClient`.
- **`pelen/system/server` (Node/Bun, `node:*` only)**:
  - `SystemProbe` seam + `createNativeSystemProbe()` (Linux `/proc/stat`, `/proc/meminfo`, `/proc/diskstats`, `/sys/class/thermal`, `fs.statfs`, macOS `sysctl`/`vm_stat`/`df`/`iostat`, GPU `execFile("nvidia-smi", ...)` / `rocm-smi` with `shell: false`, 1500ms timeout, 512KB maxBuffer, 60s `ENOENT` cache).
  - `createSystemSampler({ probe, minIntervalMs: 1000, includeHostname: false, enableGpu: true })` coalescing concurrent requests.
  - `createSystemHandler(opts)` (Fetch JSON `GET`) and `createSystemSSEHandler(opts)` (Fetch SSE stream with abort cleanup).
- **`pelen/ui` (`src/ui/system/`)**:
  - `createSystemTelemetry({ client | endpoint | sseEndpoint, intervalMs, historyLength })` Solid hook.
  - `<SystemStatusStrip variant="compact" | "bar" />` for `<AppShell headerStrip / footerStrip>`.
  - `<HardwareCard>`, `<CpuCard>` (sparkline + per-core bar matrix + temp/load), `<GpuCard>` (util sparkline + VRAM bar + temp/power/fan), `<RamCard>` (used/cached/swap bar + sparkline), `<DiskCard>` (per-mount capacity bars + read/write MB/s & IOPS).

### 4.6 Provider Usage, Budget & Credits Telemetry (`pelen/ai` -> `pelen/chat/server` -> `pelen/ui`)

- `src/ai/transports/rate-limits.ts`: strict allowlisted header parser capturing OpenAI (`x-ratelimit-*`), Anthropic (`anthropic-ratelimit-*`), and credit/balance headers (`x-ratelimit-remaining-credits`, `x-credits-remaining`, `x-balance-usd`) on both success and 429 responses. Never reads auth or arbitrary headers.
- `src/ai/usage/`: database-agnostic `UsageLedger` seam (`memoryUsageLedger` default), `ProviderPricingTable` + overridable `DEFAULT_MODEL_PRICING`, `BudgetPolicy` (`providerCapsUsd`, `totalCapUsd`, `mode?: "warn" | "enforce"` defaulting to `"warn"` so adding display budgets never unexpectedly blocks production traffic).
- Wired into `RouterConfig` (`usage`, `pricing`, `budget`) and surfaced on `RouterStatus.providers[].usage` / `rateLimits` -> `AiSettingsSnapshot` -> `ProviderStatusList` & `AiSettingsPanel` (budget progress bar, estimated spend, remaining rate-limit / credit chips, cooldown badges).

### 4.7 Structured AI Application Framework (`pelen/ai` + `pelen/chat/server`)

- **`defineTool`** (`src/ai/tools/define-tool.ts`): accepts Zod v4 schemas (via structural `safeParse` + `toJSONSchema` duck-typing — zero Zod runtime import in `pelen/ai`!), Standard Schema v1 + `jsonSchema`, or raw `JsonSchema`. Validates args before `execute`, supports `activityLabel` (string or `(input) => string`) feeding `ChatActivityIndicator`, and supports `toolMediaResult(data, media, summary)` which emits `media` `ChatEvent`s and persists assistant media while passing only `data` back to the LLM.
- **Markdown System Prompts & Template Engine** (`src/ai/prompts/`):
  - `parsePromptMarkdown(raw)` parses YAML frontmatter (`---`) + Markdown body with zero deps.
  - `renderPromptTemplate(template, vars, opts?)`: safe recursive-descent AST evaluator (**zero `eval` / `new Function`**, `Object.hasOwn` lookups blocking `__proto__`/`prototype`/`constructor`) supporting `{{var}}`, `{{a.b}}`, `{{#if}}...{{else}}...{{/if}}`, `{{#each}}...{{/each}}`, `{{> partial}}` (cycle-checked, max depth 8), and optional `strict` missing-variable validation.
  - `loadPromptFile(path)` & `loadPromptDir(dir)`: Node loaders with canonicalized path-traversal protection.
- **Composable Guardrails & `defineAgent`** (`src/ai/agents/`):
  - `InputGuardrail`, `OutputGuardrail`, `ToolGuardrail` returning `{ action: "allow" | "transform" | "block" }`.
  - Built-ins: `maxLengthGuardrail`, `piiRedactGuardrail` (API keys/Bearer tokens/email/phone/SSN/CC), `blockedPatternsGuardrail`, `toolAllowlistGuardrail`, `toolOutputCapGuardrail`, `stripThinkTagsGuardrail`.
  - `defineAgent({ name, systemPrompt, tools, guardrails, route, maxToolSteps })` plugs directly into `createChatEngine` / `createChatHandler` / `createChatTrpcRouter`.

### 4.8 tRPC v11 + Zod v4 Subpaths (`pelen/rpc` + `pelen/rpc/server`)

- **Shared Server Seams in `pelen/chat/server`**: extract `createChatEngine` and `createAiSettingsService` so Fetch handlers and tRPC routers share a single tested implementation.
- **Zero-Dep UI Seam in `pelen/chat`**: add `AiSettingsClient` (`get`, `save`, `reset`) so `createAiSettings({ client })` & `<AiSettingsPanel client={...} />` accept tRPC clients without `pelen/ui` importing `@trpc/client` or `zod`.
- **`pelen/rpc` (isomorphic)**:
  - `schemas.ts`: canonical Zod v4 schemas (`ChatRequest`, `ChatEvent`, `MediaPart`, `ChatSessionSummary`, `StoredChatMessage`, `AiModelOverride`, `AiSettingsSnapshot`, `SystemSnapshot`, `ThemeId`) statically checked against core types via `satisfies z.ZodType<...>`.
  - `client.ts`: `createPelenClient<TRouter>({ url, headers, fetch })` (`httpBatchStreamLink`), `trpcChatTransport`, `trpcAiSettingsClient`, `trpcSystemTelemetryClient`, `zodStructuredSchema` (bridging Zod v4 into `pelen/ai` `completeObject()`).
  - `types.ts`: `inferRouterInputs`, `inferRouterOutputs`, `PelenRouter`.
- **`pelen/rpc/server`**:
  - `createPelenTrpc<Ctx>()` with sanitized `errorFormatter` (exposes Zod issues on `BAD_REQUEST`, never leaks stack traces or raw provider errors).
  - `zodChatTool` helper bridging Zod v4 cleanly into `defineTool`.
  - Composable routers: `createChatTrpcRouter` (`send` streamed async-generator mutation over POST `httpBatchStreamLink`, `listSessions`, `getSession`, `deleteSession`), `createAiSettingsTrpcRouter` (`get`, `setOverride`, `resetOverride`), `createSystemTrpcRouter` (`snapshot`, `stream`), and `createPelenRouter`.
  - Adapters: `createPelenFetchHandler` (with `maxBodyBytes` 413 guard) and zero-dep structural `createHonoTrpcRoute`.

### 4.9 Docs Site (`site/`), Demo App (`demo/`), Skills (`skills/`) & Glossary (`GLOSSARY.md`)

- **`site/`**: syntax-highlighted code blocks in both `DocProse` and `<CodeBlock>`, dedicated **Icons** route (`/icons`), updated **Themes** route (core + editorial filters), new component pages & live previews (`CodeBlock`, `AudioPlayer`, `ImageViewer`, `MediaCard`, `AssetGrid`, `DataTable`, `SequenceCard`, `ChatActivityIndicator`, `SystemStatusStrip`, `HardwareCard`, `CpuCard`, `GpuCard`, `RamCard`, `DiskCard`), plus docs for `pelen/system`, `pelen/rpc`, and `defineAgent`/`defineTool`/Prompt Templates/Guardrails.
- **`demo/`**: fully dogfooded over public `pelen/*` specifiers + tRPC v11 (`pelen/rpc` & `pelen/rpc/server`) + Hono, featuring:
  - Working server-synced collapsible & deletable chat session list (`ChatSessionList`)
  - Rich chat replies (mock + live) with syntax-highlighted code, inline images/video/audio, calm live AI activity indicator, and voice recording live waveform
  - Dedicated **Assets** gallery view (`AssetGrid`, `MediaCard`, `ImageViewer`, `AudioPlayer`)
  - Live **Hardware Telemetry** view (`CpuCard`, `GpuCard`, `RamCard`, `DiskCard`) + `<AppShell footerStrip={<SystemStatusStrip />} />`
  - **Operations / Pipelines** (`SequenceCard` vertical + horizontal) and responsive **`DataTable`** showcase
  - **Icons** searchable gallery + updated **AI Settings** showing provider spend, budget bars, and rate-limit credits
  - Sample Markdown system prompt (`demo/server/prompts/assistant.md`) + `defineTool` + `defineAgent` + guardrails wired on the demo server!
- **`skills/`**: update `pelen`, `pelen-themes`, `pelen-ai`, `pelen-chat`, `pelen-ui` skills (keeping each `< 12 KB` per `scripts/build-skills.mjs`) to cover the new capabilities, themes, icons, hardware telemetry, tRPC, and agent framework.

---

## 5. Verification & Quality Gates

- `npm run build` (`ai`, `themes`, `chat`, `system`, `rpc`, `ui`, `skills`)
- `npm run typecheck` (library + site + demo)
- `npm run lint` (ESLint across repo)
- `npm run test` (Vitest `node` + `dom` + `ui` + `vitest-axe` a11y, maintaining >= 90% lines / >= 85% branches coverage, updated public-API snapshots, boundary tests, dogfood tests)
- `npm run verify:package` (tarball pack + Node/Bun server-only consumer, React/plain consumer, Solid + Tailwind v4 consumer)
- `npm run site:build` (docs + `llms.txt` + `llms-full.txt` + skills downloads)
- `demo/` build & test suite green.
