# Pelen Design System Polish, Rich Chat, Hardware Telemetry, AI Framework & tRPC v11 Implementation Plan

> **For agentic workers:** REQUIRED SKILL: invoke the dispatch skill via the skill tool to implement this plan task-by-task. Execution is subagent-driven only: never execute inline. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver the complete Pelen full-stack upgrade—5 editorial OKLCH themes with syntax/motion tokens, 68 original geometric icons, polished accessible UI primitives, rich chat (media, calm activity, voice waveform, session CRUD), new code/media/data/sequence/telemetry components, native OS/GPU hardware telemetry (`pelen/system` + `pelen/system/server`), provider usage/budget/rate-limit telemetry, a structured AI framework (`defineTool`, Markdown prompt templates, guardrails, `defineAgent`), tRPC v11 + Zod v4 subpaths (`pelen/rpc` + `pelen/rpc/server`), and full dogfooding across `site/` and `demo/`.

**Architecture:** Preserves strict single-package subpath boundaries (`openai` remains the sole hard runtime dependency; SolidJS, Kobalte, Tailwind utilities, Zod v4, and tRPC v11 are optional `peerDependencies`). Isomorphic client subpaths (`pelen/themes`, `pelen/chat`, `pelen/system`, `pelen/rpc`) never pull Node or server runtimes; server subpaths (`pelen/ai`, `pelen/chat/server`, `pelen/system/server`, `pelen/rpc/server`) never pull `solid-js` or `@kobalte/core`; `pelen/ui` imports only `pelen/themes`, `pelen/chat`, `pelen/system`, and UI peers. Shared service seams (`createChatEngine`, `createAiSettingsService`, `createSystemSampler`) back both Fetch and tRPC transports without duplication.

**Tech Stack:** TypeScript 6, Node >= 22.13, SolidJS 1.9, `@kobalte/core` 0.13, Tailwind CSS v4, Vitest 5 (`node` + `dom` + `ui` + `vitest-axe`), `tsup` + `esbuild-plugin-solid`, `openai` 7, Zod v4 (optional peer), tRPC v11 (optional peer), Hono (demo only).

---

## Execution Waves & Dependency Graph

Tasks are organized into 7 waves so every task in the same wave touches strictly disjoint files (zero merge conflicts) and every commit leaves `npm run build` and targeted Vitest suites green.

| Wave | Tasks (Parallel Within Wave) | Dependencies | Owned File Scope (Disjoint Per Wave) |
| :--- | :--- | :--- | :--- |
| **Wave 1** | **Task 1** (Themes), **Task 2** (Tokenizer & Chat Protocol), **Task 4** (AI Rate Limits & UsageLedger), **Task 8** (68 Icons) | None | `src/themes/**` + `src/ui/tailwind.css`; `src/chat/*.ts`; `src/ai/transports/**` + `src/ai/usage/**` + `src/ai/{types,router,index}.ts`; `src/ui/icons/**` + `src/ui/icons.tsx` |
| **Wave 2** | **Task 3** (Chat Server Seams & Sessions), **Task 6** (Hardware Telemetry), **Task 9** (UI Primitive Polish & AI Usage UI), **Task 10** (Code & Media UI) | T3←T2,T4; T6←none; T9←T1,T2,T8; T10←T1,T2,T8 | `src/chat/server/**`; `src/system/**`; `src/ui/{primitives,theme,shell,ai}/**` + `src/ui/chat/{chat-launcher,chat-sidebar,chat-thread}.tsx`; `src/ui/{code,media}/**` |
| **Wave 3** | **Task 5** (AI Framework: Tools/Prompts/Guardrails/Agents + Engine Wiring), **Task 11** (Rich Chat UI, Activity, Voice & Session List) | T5←T3,T4; T11←T2,T8,T9,T10 | `src/ai/{tools,prompts,agents}/**` + `src/ai/index.ts` + `src/chat/server/{chat-engine,tool-loop,handler,index}.ts`; `src/ui/chat/{markdown,chat-activity-indicator,chat-message,chat-panel,chat-session-list,create-voice-recorder,chat-composer}.ts(x)` |
| **Wave 4** | **Task 7** (tRPC v11 + Zod v4 Subpaths, `package.json`, `build-ui.mjs`, `vitest.config.ts`) | T1,T2,T3,T5,T6 | `src/rpc/**`, `package.json`, `scripts/build-ui.mjs`, `vitest.config.ts` |
| **Wave 5** | **Task 12** (DataTable, SequenceCard, System Telemetry UI & `src/ui/index.ts`) | T6,T7,T8,T9,T10,T11 | `src/ui/{data,sequence,system}/**`, `src/ui/index.ts` |
| **Wave 6** | **Task 13** (Boundaries, Public API Snapshots, Package Verifier, `skills/`, `GLOSSARY.md`) | T1–T12 | `tests/boundaries.test.ts`, `tests/public-api.test.ts`, `tests/ui/public-api.test.tsx`, `scripts/verify-package.mjs`, `skills/**`, `src/skills/data.ts`, `GLOSSARY.md` |
| **Wave 7** | **Task 14** (Docs Site Overhaul `site/`), **Task 15** (Local Demo App Overhaul `demo/`) | T13 | `site/**`; `demo/**` |

---

## Wave 1 — Foundational Parallel Subsystems

### Task 1: Modular Editorial Themes, Syntax/Motion/Elevation Tokens & CSS Keyframes

**Seat:** `implementer`
**Glossary & Seams:** Preserves `pelen/themes` zero-dependency boundary, sibling-compatible modular palette layout (`src/themes/palettes/{base,art-attack}.ts`), `ThemeGroup` (`"core" | "omarchy" | "editorial"`), `ThemePalette.radius`, 14 `--syn-*` tokens, and FOUC-free `< 800`-byte inline theme script.

**Files:**
- Create: `src/themes/palettes/base.ts`
- Create: `src/themes/palettes/art-attack.ts`
- Modify: `src/themes/types.ts`
- Modify: `src/themes/palettes.ts`
- Modify: `src/themes/css.ts`
- Modify: `src/themes/inline-script.ts`
- Modify: `src/themes/index.ts`
- Modify: `src/ui/tailwind.css`
- Create: `tests/themes/contrast.ts`
- Test: `tests/themes/editorial-themes.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/themes/contrast.ts` with a hex + OKLCH -> linear sRGB -> WCAG relative luminance helper, and create `tests/themes/editorial-themes.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import {
  PALETTES,
  THEMES,
  renderInlineThemeScript,
  renderThemesCss,
} from "../../src/themes/index.js";
import { contrastRatio } from "./contrast.js";

const EDITORIAL_IDS = ["gallery", "white-cube", "atelier", "parchment", "obsidian"] as const;
const SYNTAX_TOKENS = [
  "--syn-bg", "--syn-fg", "--syn-comment", "--syn-keyword", "--syn-string",
  "--syn-number", "--syn-function", "--syn-type", "--syn-operator",
  "--syn-punctuation", "--syn-tag", "--syn-attr", "--syn-diff-add", "--syn-diff-del",
] as const;

describe("editorial themes, syntax tokens, motion, and inline script", () => {
  it("registers all 5 editorial themes with group metadata and exact radii", () => {
    const radii: Record<(typeof EDITORIAL_IDS)[number], string> = {
      gallery: "0.625rem",
      "white-cube": "0.625rem",
      atelier: "0.75rem",
      parchment: "0.375rem",
      obsidian: "0.5rem",
    };
    for (const id of EDITORIAL_IDS) {
      const palette = PALETTES[id];
      const meta = THEMES.find((t) => t.id === id);
      expect(palette).toBeDefined();
      expect(palette.radius).toBe(radii[id]);
      expect(meta?.group).toBe("editorial");
    }
  });

  it("satisfies WCAG AA contrast (>= 4.5 text, >= 3.0 UI) for every theme including OKLCH", () => {
    for (const [id, palette] of Object.entries(PALETTES)) {
      expect(contrastRatio(palette.tokens.foreground, palette.tokens.background), `${id} fg/bg`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(palette.tokens["muted-foreground"], palette.tokens.background), `${id} muted/bg`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(palette.tokens["primary-foreground"], palette.tokens.primary), `${id} primary-fg/primary`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(palette.tokens.primary, palette.tokens.background), `${id} primary/bg`).toBeGreaterThanOrEqual(3.0);
    }
  });

  it("renders per-theme --radius, 14 --syn-* tokens, elevation shadows, and motion tokens", () => {
    const css = renderThemesCss();
    for (const token of SYNTAX_TOKENS) {
      expect(css).toContain(token);
    }
    expect(css).toContain("--shadow-sm:");
    expect(css).toContain("--shadow-md:");
    expect(css).toContain("--shadow-lg:");
    expect(css).toContain("--ease-out-expo:");
    expect(css).toContain("--duration-fast:");
    expect(css).toContain("--duration-normal:");
    expect(css).toContain("--duration-slow:");
    expect(css).toContain('--radius: 0.75rem');
    expect(css).toContain('--radius: 0.375rem');
  });

  it("keeps dynamic inline FOUC script strictly under 800 bytes", () => {
    const script = renderInlineThemeScript();
    expect(Buffer.byteLength(script, "utf8")).toBeLessThan(800);
    expect(script).toContain("white-cube");
    expect(script).toContain("parchment");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run --project node tests/themes/editorial-themes.test.ts`
Expected: FAIL because editorial theme IDs (`gallery`, `white-cube`, `atelier`, `parchment`, `obsidian`), `group`, `radius`, and `--syn-*` CSS outputs do not exist yet.

- [ ] **Step 3: Write minimal implementation**

1. `tests/themes/contrast.ts`: implement `parseColorToLinearRgb(value: string)` supporting `#rgb`/`#rrggbb` and `oklch(L C H)` (OKLCH -> OKLab -> LMS -> linear sRGB with gamut clamping `[0, 1]`), plus `relativeLuminance` and `contrastRatio(fg, bg)`.
2. `src/themes/types.ts`: add `export type ThemeGroup = "core" | "omarchy" | "editorial";`, `export type SyntaxTokenName = "bg" | "fg" | "comment" | "keyword" | "string" | "number" | "function" | "type" | "operator" | "punctuation" | "tag" | "attr" | "diff-add" | "diff-del";`, optional `radius?: string`, `group?: ThemeGroup`, and `syntax?: Partial<Record<SyntaxTokenName, string>>` on `ThemePalette`, and `group: ThemeGroup` on `ThemeMeta`. Expand `ThemeId` union dynamically from `keyof typeof PALETTES`.
3. `src/themes/palettes/base.ts`: move `tokyo-night`, `rose-pine`, `light` with `group: "core"`.
4. `src/themes/palettes/art-attack.ts`: define the 5 exact OKLCH palettes (`gallery`, `white-cube`, `atelier`, `parchment`, `obsidian`) with exact token values and radii from the spec, completing `surface` (between `background` and `card`), `info`, `info-foreground`, and harmonious `chart-0..7` verified against WCAG AA.
5. `src/themes/palettes.ts`: compose `BASE_PALETTES` and `ART_ATTACK_PALETTES` (and keep structure clean for optional sibling `omarchy.ts` spread) into `PALETTES` and `THEMES`.
6. `src/themes/css.ts`:
   - Derive the 14 `--syn-*` tokens per theme (`syn-bg` from `card`/`surface`, `syn-fg` from `foreground`, `syn-comment` from `muted-foreground`, `syn-keyword` from `primary`, `syn-string` from `success`, `syn-number`/`syn-attr` from `warning`, `syn-function`/`syn-tag` from `info`/`chart-1`, `syn-type` from `chart-2`, `syn-operator`/`syn-punctuation` from `muted-foreground`, `syn-diff-add` from `success`, `syn-diff-del` from `destructive`, honoring any explicit `palette.syntax` overrides).
   - Emit `--radius: ${palette.radius ?? TYPOGRAPHY.radius};`, elevation tokens (`--shadow-sm`, `--shadow-md`, `--shadow-lg` tailored for dark vs light `scheme`), and motion tokens (`--ease-out-expo: cubic-bezier(0.16, 1, 0.3, 1)`, `--duration-fast: 120ms`, `--duration-normal: 200ms`, `--duration-slow: 320ms`).
7. `src/themes/inline-script.ts`: derive `lightIds` dynamically via `Object.entries(PALETTES).filter(([, p]) => p.scheme === "light").map(([id]) => id)` and `allIds` cleanly so the minified IIFE checks `document.documentElement.dataset.theme` and `colorScheme` in `< 800` bytes.
8. `src/ui/tailwind.css`: append `@keyframes` (`pelen-fade-in`, `pelen-fade-out`, `pelen-pop-in`, `pelen-pop-out`, `pelen-slide-in-left`, `pelen-slide-out-left`, `pelen-slide-in-right`, `pelen-slide-out-right`, `pelen-slide-in-bottom`, `pelen-slide-out-bottom`, `pelen-shimmer`, `pelen-pulse-ring`) and `@media (prefers-reduced-motion: reduce)` resetting animation/transition durations to `0.01ms`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npm run build && npx vitest run --project node tests/themes/`
Expected: PASS (all theme contrast, CSS rendering, and inline-script byte-size tests green; `dist/themes/themes.css` regenerated).

- [ ] **Step 5: Commit**

```bash
git add src/themes/ src/ui/tailwind.css tests/themes/
git commit -m "feat(themes): add 5 editorial OKLCH themes, syntax/motion tokens, and contrast checks"
```

---

### Task 2: Zero-Dep Syntax Tokenizer (`highlight.ts`) & Chat Protocol / Reducer Extensions

**Seat:** `implementer`
**Glossary & Seams:** Preserves `pelen/chat` zero-dependency isomorphic boundary (no `ai`, `ui`, or `node:*` imports). Introduces `tokenizeCode`, `safeMediaUrl`, `MediaPart`, `AiProviderUsage`, and `AiSettingsClient` (zero-dep UI seam so `pelen/ui` accepts tRPC clients without importing `@trpc/client`).

**Files:**
- Create: `src/chat/highlight.ts`
- Modify: `src/chat/protocol.ts`
- Modify: `src/chat/reducer.ts`
- Modify: `src/chat/index.ts`
- Test: `tests/chat/highlight.test.ts`
- Test: `tests/chat/protocol-media.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/chat/highlight.test.ts` and `tests/chat/protocol-media.test.ts`:

```ts
// tests/chat/highlight.test.ts
import { describe, expect, it } from "vitest";
import { safeMediaUrl, tokenizeCode } from "../../src/chat/index.js";

describe("tokenizeCode", () => {
  it("tokenizes TypeScript keywords, strings, comments, numbers, and preserves exact text", () => {
    const src = `// greeting\nexport const count = 42;\nconst msg = "hi";`;
    const tokens = tokenizeCode(src, "ts");
    expect(tokens.map((t) => t.value).join("")).toBe(src);
    expect(tokens.some((t) => t.type === "comment" && t.value.includes("greeting"))).toBe(true);
    expect(tokens.some((t) => t.type === "keyword" && t.value === "const")).toBe(true);
    expect(tokens.some((t) => t.type === "number" && t.value === "42")).toBe(true);
    expect(tokens.some((t) => t.type === "string" && t.value === '"hi"')).toBe(true);
  });

  it("supports diff, bash, json, python, sql, html, css, yaml, go, rust without crashing", () => {
    const diff = `+added line\n-removed line\n unchanged`;
    const tokens = tokenizeCode(diff, "diff");
    expect(tokens.some((t) => t.type === "diff-add")).toBe(true);
    expect(tokens.some((t) => t.type === "diff-del")).toBe(true);
    for (const lang of ["bash", "json", "python", "sql", "html", "css", "yaml", "go", "rust", "md"]) {
      const sample = `key = "val" # 123\n`;
      expect(tokenizeCode(sample, lang).map((t) => t.value).join("")).toBe(sample);
    }
  });

  it("caps inputs above 128 KB to a single plain token in linear time", () => {
    const huge = "const x = 1;\n".repeat(12_000); // > 131_072 chars
    const tokens = tokenizeCode(huge, "ts");
    expect(tokens).toEqual([{ type: "plain", value: huge }]);
  });
});

describe("safeMediaUrl", () => {
  it("allows https, http, relative paths, and optional blob URLs", () => {
    expect(safeMediaUrl("https://cdn.example.com/a.png")).toBe("https://cdn.example.com/a.png");
    expect(safeMediaUrl("/assets/demo.mp3")).toBe("/assets/demo.mp3");
    expect(safeMediaUrl("blob:https://app.local/123", { allowBlob: true })).toBe("blob:https://app.local/123");
    expect(safeMediaUrl("blob:https://app.local/123", { allowBlob: false })).toBeNull();
  });

  it("blocks javascript, vbscript, file, protocol-relative, html, and svg data URLs", () => {
    for (const bad of [
      "javascript:alert(1)",
      "  JaVaScRiPt:alert(1)",
      "vbscript:msgbox(1)",
      "file:///etc/passwd",
      "//evil.example/x.png",
      "data:text/html,<script>alert(1)</script>",
      "data:image/svg+xml,<svg onload=alert(1)>",
    ]) {
      expect(safeMediaUrl(bad), bad).toBeNull();
    }
  });
});
```

```ts
// tests/chat/protocol-media.test.ts
import { describe, expect, it } from "vitest";
import { createInitialChatState, reduceChat } from "../../src/chat/index.js";

describe("reduceChat media and calm activity extensions", () => {
  it("reduces status.label, tool_call.activityLabel, and media events into UiMessage parts", () => {
    let state = createInitialChatState();
    state = reduceChat(state, { type: "session", sessionId: "s1" });
    state = reduceChat(state, { type: "status", status: "thinking", label: "Analyzing prompt…" });
    expect(state.activityLabel).toBe("Analyzing prompt…");

    state = reduceChat(state, {
      type: "tool_call",
      id: "tc1",
      name: "render_preview",
      args: { prompt: "sunset" },
      activityLabel: "Rendering preview…",
    });
    state = reduceChat(state, {
      type: "media",
      media: { type: "media", kind: "image", url: "/img/sunset.png", alt: "Sunset" },
    });
    state = reduceChat(state, { type: "done" });

    const assistant = state.messages.at(-1);
    expect(assistant?.parts).toContainEqual({
      type: "tool",
      id: "tc1",
      name: "render_preview",
      args: { prompt: "sunset" },
      activityLabel: "Rendering preview…",
      state: "running",
    });
    expect(assistant?.parts).toContainEqual({
      type: "media",
      kind: "image",
      url: "/img/sunset.png",
      alt: "Sunset",
    });
    expect(state.activityLabel).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run --project node tests/chat/highlight.test.ts tests/chat/protocol-media.test.ts`
Expected: FAIL with missing exports `tokenizeCode`, `safeMediaUrl`, and unhandled `media` event / `activityLabel`.

- [ ] **Step 3: Write minimal implementation**

1. Create `src/chat/highlight.ts`:
   - Export `SyntaxTokenType`, `CodeToken`, `SafeMediaUrlOptions`, `MAX_HIGHLIGHT_CHARS = 131_072`.
   - Implement `tokenizeCode(code: string, lang?: string): CodeToken[]`: normalize language alias; return `[{ type: "plain", value: code }]` when `code.length > MAX_HIGHLIGHT_CHARS` or empty; run single-pass index cursor scanner (zero backtracking regexes) handling line/block comments, single/double/backtick strings with escapes, numbers, keywords/types/functions per language table (`ts/js/jsx/tsx`, `json`, `bash/sh/shell/zsh`, `css`, `html/xml`, `python/py`, `sql`, `yaml/yml`, `markdown/md`, `diff`, `go`, `rust/rs`), tags/attrs for HTML/XML/JSX, and `diff-add`/`diff-del` for `diff`. Always coalesce adjacent identical token types and guarantee `tokens.map(t => t.value).join("") === code`.
   - Implement `safeMediaUrl(url: string, opts?: SafeMediaUrlOptions): string | null`: trim + reject ASCII control chars (`[\u0000-\u001f\u007f]`), allow single leading `/` (not `//`), parse absolute URLs allowing `https:`, `http:`, `blob:` (only when `opts?.allowBlob ?? true`), and `data:image/(png|jpeg|webp|gif|avif);base64,` (only when `opts?.allowDataImage === true`, explicitly excluding `svg+xml` and `text/html`).
2. Modify `src/chat/protocol.ts`:
   - Add `MediaKind`, `MediaPart`, `{ type: "media"; media: MediaPart }` to `ChatEvent`, `activityLabel?: string` on `tool_call` event and `ToolCallPart`, `label?: string` on `status` event, `media?: MediaPart[]` on `StoredChatMessage`.
   - Add `AiProviderRateLimits`, `AiProviderUsage`, optional `usage?: AiProviderUsage` and `rateLimits?: AiProviderRateLimits` on `AiSettingsProviderSnapshot`, and `AiSettingsClient` (`get(): Promise<AiSettingsSnapshot>`, `save(override: AiModelOverride | null): Promise<AiSettingsSnapshot>`, `reset(): Promise<AiSettingsSnapshot>`).
3. Modify `src/chat/reducer.ts`:
   - Add `activityLabel?: string` to `ChatState`.
   - Handle `status.label`, `tool_call.activityLabel`, and `media` event (appending `event.media` to active assistant message `parts`), clearing `activityLabel` on `done` / `error`.
4. Modify `src/chat/index.ts` to re-export `highlight.ts` and all new protocol/client types.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run --project node tests/chat/`
Expected: PASS (all existing and new chat tests green).

- [ ] **Step 5: Commit**

```bash
git add src/chat/highlight.ts src/chat/protocol.ts src/chat/reducer.ts src/chat/index.ts tests/chat/highlight.test.ts tests/chat/protocol-media.test.ts
git commit -m "feat(chat): add linear-time syntax tokenizer, safeMediaUrl, media events, and AiSettingsClient seam"
```

---

### Task 4: Provider Rate-Limit / Credit Headers & Database-Agnostic `UsageLedger` / `BudgetPolicy`

**Seat:** `implementer-deep`
**Glossary & Seams:** Preserves `pelen/ai` dependency boundary (`openai` + `node:*` only) and database-agnostic persistence seam (`UsageLedger` interface with `memoryUsageLedger` default). Introduces `ProviderRateLimits`, `UsageLedger`, `BudgetPolicy`, and `DEFAULT_MODEL_PRICING`.

**Files:**
- Create: `src/ai/transports/rate-limits.ts`
- Create: `src/ai/usage/types.ts`
- Create: `src/ai/usage/pricing.ts`
- Create: `src/ai/usage/memory-ledger.ts`
- Create: `src/ai/usage/budget.ts`
- Create: `src/ai/usage/index.ts`
- Modify: `src/ai/transports/openai-compat.ts`
- Modify: `src/ai/transports/anthropic.ts`
- Modify: `src/ai/types.ts`
- Modify: `src/ai/router.ts`
- Modify: `src/ai/index.ts`
- Test: `tests/ai/rate-limits.test.ts`
- Test: `tests/ai/usage-ledger.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/ai/rate-limits.test.ts` and `tests/ai/usage-ledger.test.ts`:

```ts
// tests/ai/rate-limits.test.ts
import { describe, expect, it } from "vitest";
import { parseRateLimitHeaders } from "../../src/ai/index.js";

describe("parseRateLimitHeaders", () => {
  it("parses allowlisted OpenAI, Anthropic, and credit headers and ignores secrets", () => {
    const openai = parseRateLimitHeaders(new Headers({
      "x-ratelimit-limit-requests": "500",
      "x-ratelimit-remaining-requests": "498",
      "x-ratelimit-limit-tokens": "200000",
      "x-ratelimit-remaining-tokens": "198500",
      "x-credits-remaining": "42.50",
      authorization: "Bearer sk-secret",
    }));
    expect(openai).toEqual({
      limitRequests: 500,
      remainingRequests: 498,
      limitTokens: 200000,
      remainingTokens: 198500,
      remainingCredits: 42.5,
    });
    expect(JSON.stringify(openai)).not.toContain("sk-secret");

    const anthropic = parseRateLimitHeaders({
      "anthropic-ratelimit-requests-limit": "100",
      "anthropic-ratelimit-requests-remaining": "95",
      "anthropic-ratelimit-tokens-reset": "2026-12-07T12:00:00Z",
      "x-balance-usd": "19.25",
    });
    expect(anthropic).toMatchObject({
      limitRequests: 100,
      remainingRequests: 95,
      resetAt: "2026-12-07T12:00:00Z",
      balanceUsd: 19.25,
    });
  });

  it("returns undefined when no allowlisted headers are present", () => {
    expect(parseRateLimitHeaders(new Headers({ "content-type": "application/json" }))).toBeUndefined();
  });
});
```

```ts
// tests/ai/usage-ledger.test.ts
import { describe, expect, it } from "vitest";
import {
  DEFAULT_MODEL_PRICING,
  Router,
  estimateUsageCostUsd,
  memoryUsageLedger,
} from "../../src/ai/index.js";

describe("UsageLedger, BudgetPolicy, and Router telemetry", () => {
  it("estimates cost and summarizes usage per provider in memoryUsageLedger", async () => {
    const ledger = memoryUsageLedger();
    const cost = estimateUsageCostUsd("gpt-4o-mini", 1_000_000, 500_000, DEFAULT_MODEL_PRICING);
    expect(cost).toBeGreaterThan(0);

    await ledger.record({
      provider: "openai",
      model: "gpt-4o-mini",
      inputTokens: 1000,
      outputTokens: 500,
      estimatedCostUsd: 0.01,
      timestamp: Date.now(),
    });

    const summary = await ledger.summary({ provider: "openai" });
    expect(summary.requests).toBe(1);
    expect(summary.inputTokens).toBe(1000);
    expect(summary.outputTokens).toBe(500);
    expect(summary.estimatedCostUsd).toBeCloseTo(0.01, 6);
  });

  it("defaults BudgetPolicy mode to warn (never blocks) and skips over-budget providers only in enforce mode", async () => {
    const ledger = memoryUsageLedger();
    await ledger.record({
      provider: "openai",
      model: "gpt-4o",
      inputTokens: 1000,
      outputTokens: 1000,
      estimatedCostUsd: 10,
      timestamp: Date.now(),
    });

    const warnRouter = new Router({
      providers: [
        {
          id: "openai",
          kind: "custom",
          models: ["gpt-4o"],
          complete: async () => ({
            text: "ok-warn",
            model: "gpt-4o",
            provider: "openai",
            usage: { inputTokens: 10, outputTokens: 5 },
          }),
        },
      ],
      usage: ledger,
      budget: { providerCapsUsd: { openai: 5 } }, // default mode: "warn"
    });
    const warnRes = await warnRouter.complete({ messages: [{ role: "user", content: "hi" }] });
    expect(warnRes.text).toBe("ok-warn");
    const status = await warnRouter.status();
    expect(status.providers[0]?.usage?.exceeded).toBe(true);

    const enforceRouter = new Router({
      providers: [
        {
          id: "openai",
          kind: "custom",
          models: ["gpt-4o"],
          complete: async () => ({ text: "never", model: "gpt-4o", provider: "openai" }),
        },
        {
          id: "backup",
          kind: "custom",
          models: ["backup-1"],
          complete: async () => ({ text: "fallback-ok", model: "backup-1", provider: "backup" }),
        },
      ],
      usage: ledger,
      budget: { providerCapsUsd: { openai: 5 }, mode: "enforce" },
    });
    const enforcedRes = await enforceRouter.complete({ messages: [{ role: "user", content: "hi" }] });
    expect(enforcedRes.text).toBe("fallback-ok");
    expect(enforcedRes.provider).toBe("backup");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run --project node tests/ai/rate-limits.test.ts tests/ai/usage-ledger.test.ts`
Expected: FAIL with missing `parseRateLimitHeaders`, `memoryUsageLedger`, `DEFAULT_MODEL_PRICING`, `estimateUsageCostUsd`, and `usage`/`budget` router config.

- [ ] **Step 3: Write minimal implementation**

1. Create `src/ai/transports/rate-limits.ts`: define strict allowlist parsing OpenAI (`x-ratelimit-*`), Anthropic (`anthropic-ratelimit-*`), and credit/balance (`x-ratelimit-remaining-credits`, `x-credits-remaining`, `x-balance-usd`) headers. Parse numeric fields safely (`Number.isFinite`), normalize reset timestamps, never read any non-allowlisted header.
2. Update `src/ai/transports/openai-compat.ts` and `src/ai/transports/anthropic.ts`: extract `parseRateLimitHeaders(response.headers)` on both successful responses and 429 error responses and attach `rateLimits` to transport results/errors.
3. Create `src/ai/usage/types.ts`, `pricing.ts`, `memory-ledger.ts`, `budget.ts`, `index.ts`:
   - `DEFAULT_MODEL_PRICING`: map common OpenAI/Anthropic/OpenCode models to `{ inputPerMillionUsd, outputPerMillionUsd }`, with `estimateUsageCostUsd` falling back to `0` when unknown.
   - `memoryUsageLedger()`: in-memory `UsageLedger` storing records and returning aggregated `UsageSummary` filtered by optional `{ provider?, since? }`.
   - `evaluateProviderBudget(policy, providerId, providerUsd, totalUsd)`: defaults `mode` to `"warn"`, computes `capUsd`, `utilization`, `exceeded`, and `blocked: mode === "enforce" && exceeded`.
4. Update `src/ai/types.ts` and `src/ai/router.ts`:
   - Add `usage?: UsageLedger`, `pricing?: ProviderPricingTable`, `budget?: BudgetPolicy` to `RouterConfig`.
   - Store latest `ProviderRateLimits` per provider ID on `Router` instance.
   - Before dispatching to a candidate provider, check `evaluateProviderBudget`; skip only when `blocked === true`.
   - After `complete()` or `stream()` finishes, record usage into `usage` ledger with estimated cost.
   - Expose `usage` and `rateLimits` on each provider entry in `Router.status()`.
5. Re-export all usage/pricing/budget/rate-limit symbols from `src/ai/index.ts`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run --project node tests/ai/`
Expected: PASS (all existing and new `src/ai` tests green).

- [ ] **Step 5: Commit**

```bash
git add src/ai/transports/ src/ai/usage/ src/ai/types.ts src/ai/router.ts src/ai/index.ts tests/ai/rate-limits.test.ts tests/ai/usage-ledger.test.ts
git commit -m "feat(ai): add rate-limit header parser, UsageLedger seam, pricing table, and BudgetPolicy"
```

---

### Task 8: Original 68-Icon Geometric Library (`src/ui/icons/`)

**Seat:** `implementer`
**Glossary & Seams:** Preserves 100% export-name backwards compatibility for all 21 existing `Icon*` components via `src/ui/icons.tsx` re-exporting `./icons/index.js`. Every SVG path is original geometric 24×24 artwork (1.75px stroke, 2px optical padding, zero third-party path copies).

**Files:**
- Create: `src/ui/icons/factory.tsx`
- Create: `src/ui/icons/navigation.tsx`
- Create: `src/ui/icons/chat.tsx`
- Create: `src/ui/icons/media.tsx`
- Create: `src/ui/icons/hardware.tsx`
- Create: `src/ui/icons/actions.tsx`
- Create: `src/ui/icons/status.tsx`
- Create: `src/ui/icons/code.tsx`
- Create: `src/ui/icons/catalog.tsx`
- Create: `src/ui/icons/index.tsx`
- Modify: `src/ui/icons.tsx`
- Test: `tests/ui/icons.test.tsx`

- [ ] **Step 1: Write the failing test**

Create `tests/ui/icons.test.tsx`:

```tsx
import { render } from "@solidjs/testing-library";
import { describe, expect, it } from "vitest";
import { ICON_CATALOG, IconCpu, IconGrip, IconMenu, IconPanelLeftClose } from "../../src/ui/icons/index.js";

describe("original 68-icon geometric library", () => {
  it("exports exactly 68 unique icons with valid categories and search tags", () => {
    expect(ICON_CATALOG).toHaveLength(68);
    const names = new Set(ICON_CATALOG.map((i) => i.name));
    expect(names.size).toBe(68);
    for (const meta of ICON_CATALOG) {
      expect(meta.tags.length).toBeGreaterThan(0);
      expect(["navigation", "chat", "media", "hardware", "actions", "status", "code"]).toContain(meta.category);
    }
  });

  it("renders accessible 24x24 geometric SVGs with 1.75px stroke and class pass-through", () => {
    for (const Icon of [IconMenu, IconGrip, IconPanelLeftClose, IconCpu]) {
      const { container, unmount } = render(() => <Icon class="h-5 w-5 text-primary" />);
      const svg = container.querySelector("svg");
      expect(svg).not.toBeNull();
      expect(svg?.getAttribute("viewBox")).toBe("0 0 24 24");
      expect(svg?.getAttribute("stroke-width")).toBe("1.75");
      expect(svg?.getAttribute("aria-hidden")).toBe("true");
      expect(svg?.getAttribute("class")).toContain("h-5");
      unmount();
    }
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run --project ui tests/ui/icons.test.tsx`
Expected: FAIL because `src/ui/icons/index.tsx` and `ICON_CATALOG` do not exist yet.

- [ ] **Step 3: Write minimal implementation**

1. Create `src/ui/icons/factory.tsx`: export `IconProps` (`JSX.SvgSVGAttributes<SVGSVGElement> & { size?: number | string }`) and `createIcon(displayName: string, renderPaths: () => JSX.Element)` rendering `<svg width={local.size ?? "1em"} height={local.size ?? "1em"} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" {...rest}>{renderPaths()}</svg>`.
2. Create the 7 semantic modules totaling exactly 68 original geometric icons (all paths confined within coordinates `2..22` for 2px optical padding, keeping every file `< 180` LOC):
   - `navigation.tsx` (12): `IconMenu`, `IconX`, `IconChevronDown`, `IconChevronUp`, `IconChevronLeft`, `IconChevronRight`, `IconArrowDown`, `IconArrowUp`, `IconArrowLeft`, `IconArrowRight`, `IconPanelLeftClose`, `IconPanelLeftOpen`.
   - `chat.tsx` (9): `IconSend`, `IconMessageSquare`, `IconSparkles`, `IconBot`, `IconUser`, `IconPaperclip`, `IconMic`, `IconMicOff`, `IconWand`.
   - `media.tsx` (12): `IconImage`, `IconVideo`, `IconAudio`, `IconPlay`, `IconPause`, `IconSquare`, `IconVolume`, `IconVolumeMute`, `IconMaximize`, `IconZoomIn`, `IconZoomOut`, `IconDownload`.
   - `hardware.tsx` (9): `IconCpu`, `IconGpu`, `IconMemory`, `IconHardDrive`, `IconThermometer`, `IconActivity`, `IconServer`, `IconGauge`, `IconZap`.
   - `actions.tsx` (11): `IconPlus`, `IconTrash`, `IconCopy`, `IconCheck`, `IconRefresh`, `IconSearch`, `IconFilter`, `IconSliders`, `IconEdit`, `IconExternalLink`, `IconGrip`.
   - `status.tsx` (9): `IconSun`, `IconMoon`, `IconSettings`, `IconInfo`, `IconAlertTriangle`, `IconAlertCircle`, `IconCheckCircle`, `IconClock`, `IconShield`.
   - `code.tsx` (6): `IconCode`, `IconTerminal`, `IconBraces`, `IconFileCode`, `IconGitBranch`, `IconDatabase`.
   *(Verify all 21 pre-existing `Icon*` names from the current `src/ui/icons.tsx` are included in the 68; adjust module counts while preserving total = 68 if any pre-existing name differs.)*
3. Create `src/ui/icons/catalog.tsx`: export `IconCategory`, `IconMeta`, and `ICON_CATALOG: readonly IconMeta[]` listing all 68 icons with descriptive search tags.
4. Create `src/ui/icons/index.tsx` re-exporting `factory.tsx`, all 7 modules, and `catalog.tsx`.
5. Replace `src/ui/icons.tsx` body with `export * from "./icons/index.js";` so all existing relative `./icons.js` imports continue working unchanged.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run --project ui tests/ui/icons.test.tsx`
Expected: PASS (68 unique icons rendered cleanly with 24×24 viewBox and 1.75px stroke).

- [ ] **Step 5: Commit**

```bash
git add src/ui/icons/ src/ui/icons.tsx tests/ui/icons.test.tsx
git commit -m "feat(ui): add original 68-icon geometric SVG library and ICON_CATALOG"
```

---

## Wave 2 — Server Seams, Hardware Telemetry & UI Primitives / Media

### Task 3: Chat Session Delete, `createChatSessionsHandler`, `createChatEngine` & `createAiSettingsService`

**Seat:** `implementer-deep`
**Glossary & Seams:** Preserves `ChatSessionStore<Ctx>` database-agnostic seam with principal isolation; extracts transport-neutral `createChatEngine` and `createAiSettingsService` inside `pelen/chat/server` so Fetch and tRPC share one implementation.

**Files:**
- Modify: `src/chat/server/session-store.ts`
- Create: `src/chat/server/sessions-handler.ts`
- Create: `src/chat/server/chat-engine.ts`
- Create: `src/chat/server/ai-settings-service.ts`
- Modify: `src/chat/server/handler.ts`
- Modify: `src/chat/server/ai-settings.ts`
- Modify: `src/chat/server/index.ts`
- Test: `tests/chat/server/sessions-and-engine.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/chat/server/sessions-and-engine.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { Router, memoryUsageLedger } from "../../../src/ai/index.js";
import {
  createAiSettingsService,
  createChatEngine,
  createChatSessionsHandler,
  memorySessionStore,
} from "../../../src/chat/server/index.js";

describe("ChatSessionStore.delete, createChatSessionsHandler, createChatEngine, createAiSettingsService", () => {
  it("enforces principal isolation on delete and handles GET list, GET :id, DELETE :id", async () => {
    const store = memorySessionStore<{ userId: string }>({
      resolvePrincipal: (ctx) => ctx.userId,
    });
    await store.append({ userId: "alice" }, "sess-1", [
      {
        id: "m1",
        role: "assistant",
        content: "Here is your image",
        createdAt: 1000,
        media: [{ type: "media", kind: "image", url: "/a.png", alt: "A" }],
      },
    ]);

    expect(await store.delete({ userId: "bob" }, "sess-1")).toBe(false);

    const handler = createChatSessionsHandler({
      store,
      resolveContext: (req) => ({ userId: req.headers.get("x-user") ?? "alice" }),
    });

    const listRes = await handler(new Request("http://local/api/sessions", { headers: { "x-user": "alice" } }));
    expect(listRes.status).toBe(200);
    expect(await listRes.json()).toHaveLength(1);

    const getRes = await handler(new Request("http://local/api/sessions/sess-1", { headers: { "x-user": "alice" } }));
    expect(getRes.status).toBe(200);
    const detail = await getRes.json();
    expect(detail.messages[0].parts).toContainEqual({ type: "media", kind: "image", url: "/a.png", alt: "A" });

    const delOther = await handler(new Request("http://local/api/sessions/sess-1", { method: "DELETE", headers: { "x-user": "bob" } }));
    expect(delOther.status).toBe(404);

    const delOwner = await handler(new Request("http://local/api/sessions/sess-1", { method: "DELETE", headers: { "x-user": "alice" } }));
    expect(delOwner.status).toBe(200);
    expect(await store.list({ userId: "alice" })).toHaveLength(0);
  });

  it("streams turns through createChatEngine and surfaces usage in createAiSettingsService", async () => {
    const ledger = memoryUsageLedger();
    const router = new Router({
      providers: [
        {
          id: "mock",
          kind: "custom",
          models: ["mock-1"],
          complete: async () => ({
            text: "hello engine",
            model: "mock-1",
            provider: "mock",
            usage: { inputTokens: 12, outputTokens: 8 },
          }),
        },
      ],
      usage: ledger,
    });
    const store = memorySessionStore();
    const engine = createChatEngine({ router, store });
    const events = [];
    for await (const ev of engine.streamTurn(undefined, { sessionId: "s-eng", message: "hi" })) {
      events.push(ev);
    }
    expect(events.some((e) => e.type === "delta" && e.text.includes("hello engine"))).toBe(true);
    expect(events.at(-1)?.type).toBe("done");

    const settings = createAiSettingsService({ router });
    const snap = await settings.get(undefined);
    expect(snap.providers[0]?.usage?.requests).toBe(1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run --project node tests/chat/server/sessions-and-engine.test.ts`
Expected: FAIL with missing `store.delete`, `createChatSessionsHandler`, `createChatEngine`, and `createAiSettingsService`.

- [ ] **Step 3: Write minimal implementation**

1. `src/chat/server/session-store.ts`: add `delete(ctx: Ctx, id: string): Promise<boolean>` to `ChatSessionStore<Ctx>`. In `memorySessionStore`, track active session lock/in-flight turn IDs (if a turn is actively mutating the session, mark deleted cleanly without cross-principal access; verify principal ownership before removing and returning `true`, else `false`). Preserve `StoredChatMessage.media` during `append`/`load`.
2. `src/chat/server/sessions-handler.ts`: implement `createChatSessionsHandler<Ctx>({ store, resolveContext, basePath? })`:
   - `GET /` -> `200` JSON array of `ChatSessionSummary`
   - `GET /:id` -> `200` JSON `{ id, messages: UiMessage[] }` (mapping `StoredChatMessage.media` to `MediaPart`s in `parts`) or `404`
   - `DELETE /:id` -> `200` JSON `{ deleted: true }` or `404`
   - Reject other methods with `405`.
3. `src/chat/server/chat-engine.ts`: extract the turn execution generator (`streamTurn(ctx, request, signal?)`), `listSessions(ctx)`, `getSession(ctx, id)`, `deleteSession(ctx, id)` from `handler.ts` into `createChatEngine<Ctx>(opts)`. Refactor `src/chat/server/handler.ts` (`createChatHandler`) to instantiate `createChatEngine` and wrap `streamTurn` in `createSSEResponse`.
4. `src/chat/server/ai-settings-service.ts`: extract `createAiSettingsService<Ctx>(opts)` exposing `get(ctx)`, `setOverride(ctx, override)`, `resetOverride(ctx)` and mapping `RouterStatus.providers[].usage` & `rateLimits` into `AiSettingsSnapshot` via `buildAiSettingsSnapshot`. Refactor `src/chat/server/ai-settings.ts` (`createAiSettingsHandler`) to call `createAiSettingsService`.
5. Export all new functions and types from `src/chat/server/index.ts`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run --project node tests/chat/server/`
Expected: PASS (all existing and new `chat/server` tests green).

- [ ] **Step 5: Commit**

```bash
git add src/chat/server/ tests/chat/server/sessions-and-engine.test.ts
git commit -m "feat(chat/server): add session delete, createChatSessionsHandler, createChatEngine, and createAiSettingsService"
```

---

### Task 6: End-to-End Hardware & System Telemetry (`pelen/system` + `pelen/system/server`)

**Seat:** `implementer-deep`
**Glossary & Seams:** Introduces isomorphic `pelen/system` (zero deps) and Node/Bun `pelen/system/server` (`node:*` only) behind an injectable `SystemProbe` seam. Enforces `shell: false`, 1500ms timeout, 512KB `maxBuffer`, and 60s `ENOENT` negative cache for GPU probes.

**Files:**
- Create: `src/system/types.ts`
- Create: `src/system/history.ts`
- Create: `src/system/format.ts`
- Create: `src/system/client.ts`
- Create: `src/system/index.ts`
- Create: `src/system/server/types.ts`
- Create: `src/system/server/linux.ts`
- Create: `src/system/server/macos.ts`
- Create: `src/system/server/gpu.ts`
- Create: `src/system/server/probe.ts`
- Create: `src/system/server/sampler.ts`
- Create: `src/system/server/http.ts`
- Create: `src/system/server/sse.ts`
- Create: `src/system/server/index.ts`
- Test: `tests/system/system-client.test.ts`
- Test: `tests/system/system-server.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/system/system-client.test.ts` and `tests/system/system-server.test.ts`:

```ts
// tests/system/system-client.test.ts
import { describe, expect, it } from "vitest";
import { createTelemetryHistory, formatBytesPerSec, formatGib } from "../../src/system/index.js";

describe("pelen/system isomorphic helpers", () => {
  it("keeps bounded ring buffer history and formats GiB and throughput", () => {
    const history = createTelemetryHistory(3);
    for (let i = 1; i <= 5; i++) {
      history.push({
        timestamp: i * 1000,
        platform: "linux",
        uptimeSec: i * 10,
        cpu: { usagePercent: i * 10, cores: [i * 10], loadAvg: [0.5, 0.4, 0.3] },
        memory: { totalBytes: 16e9, usedBytes: 8e9, freeBytes: 8e9, cachedBytes: 2e9, swapTotalBytes: 0, swapUsedBytes: 0 },
        gpus: [],
        disks: [],
      });
    }
    expect(history.points().map((p) => p.timestamp)).toEqual([3000, 4000, 5000]);
    expect(formatGib(1024 ** 3 * 4.5)).toBe("4.5 GiB");
    expect(formatBytesPerSec(1024 ** 2 * 125)).toBe("125.0 MB/s");
  });
});
```

```ts
// tests/system/system-server.test.ts
import { describe, expect, it, vi } from "vitest";
import {
  createNativeSystemProbe,
  createSystemHandler,
  createSystemSSEHandler,
  createSystemSampler,
  parseLinuxMeminfo,
  parseLinuxProcStat,
  parseNvidiaSmiCsv,
} from "../../src/system/server/index.js";

describe("pelen/system/server probes, sampler, HTTP, and SSE", () => {
  it("parses Linux /proc/stat deltas, /proc/meminfo, and nvidia-smi CSV", () => {
    const t1 = parseLinuxProcStat("cpu  100 0 50 850 0 0 0 0\ncpu0 50 0 25 425 0 0 0 0\n");
    const t2 = parseLinuxProcStat("cpu  150 0 75 925 0 0 0 0\ncpu0 75 0 50 450 0 0 0 0\n");
    expect(t2.overall.total - t1.overall.total).toBe(150);

    const mem = parseLinuxMeminfo(
      "MemTotal:       16384000 kB\nMemFree:         2000000 kB\nMemAvailable:    8192000 kB\nCached:          4000000 kB\nSwapTotal:       2097152 kB\nSwapFree:        1048576 kB\n",
    );
    expect(mem.totalBytes).toBe(16384000 * 1024);
    expect(mem.swapUsedBytes).toBe(1048576 * 1024);

    const gpus = parseNvidiaSmiCsv("0, NVIDIA RTX 4090, 62, 12288, 24576, 68, 285.5, 450.0, 55\n");
    expect(gpus[0]).toMatchObject({
      index: 0,
      name: "NVIDIA RTX 4090",
      utilizationPercent: 62,
      vramUsedBytes: 12288 * 1024 * 1024,
      vramTotalBytes: 24576 * 1024 * 1024,
      temperatureC: 68,
      powerWatts: 285.5,
      fanPercent: 55,
    });
  });

  it("coalesces concurrent sampler calls, caches ENOENT GPU probes for 60s, and serves JSON + SSE", async () => {
    let calls = 0;
    const probe = {
      sample: vi.fn(async () => {
        calls += 1;
        return {
          timestamp: Date.now(),
          platform: "linux" as const,
          uptimeSec: 120,
          cpu: { usagePercent: 25, cores: [20, 30], loadAvg: [0.5, 0.4, 0.3] as [number, number, number] },
          memory: { totalBytes: 8e9, usedBytes: 4e9, freeBytes: 4e9, cachedBytes: 1e9, swapTotalBytes: 0, swapUsedBytes: 0 },
          gpus: [],
          disks: [],
        };
      }),
    };
    const sampler = createSystemSampler({ probe, minIntervalMs: 1000 });
    const [a, b] = await Promise.all([sampler.sample(), sampler.sample()]);
    expect(calls).toBe(1);
    expect(a.timestamp).toBe(b.timestamp);

    const jsonRes = await createSystemHandler({ sampler })(new Request("http://local/api/system"));
    expect(jsonRes.status).toBe(200);
    expect(jsonRes.headers.get("cache-control")).toContain("no-store");

    const ac = new AbortController();
    const sseRes = await createSystemSSEHandler({ sampler, intervalMs: 50 })(
      new Request("http://local/api/system/stream", { signal: ac.signal }),
    );
    expect(sseRes.headers.get("content-type")).toContain("text/event-stream");
    const reader = sseRes.body!.getReader();
    const chunk = await reader.read();
    expect(new TextDecoder().decode(chunk.value)).toContain("event: snapshot");
    ac.abort();
    await reader.cancel();

    // Verify ENOENT negative cache on GPU probe
    const execFileMock = vi.fn().mockRejectedValue(Object.assign(new Error("not found"), { code: "ENOENT" }));
    const nativeProbe = createNativeSystemProbe({ execFile: execFileMock as never });
    await nativeProbe.sample({ enableGpu: true, includeHostname: false });
    const callsAfterFirst = execFileMock.mock.calls.length;
    await nativeProbe.sample({ enableGpu: true, includeHostname: false });
    expect(execFileMock.mock.calls.length).toBe(callsAfterFirst);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run --project node tests/system/system-client.test.ts tests/system/system-server.test.ts`
Expected: FAIL because `src/system/` and `src/system/server/` do not exist yet.

- [ ] **Step 3: Write minimal implementation**

1. `src/system/types.ts`: define `CpuTelemetry` (`usagePercent`, `cores`, `loadAvg`, `temperatureC?`, `model?`), `GpuTelemetry` (`index`, `name`, `vendor`, `utilizationPercent`, `vramUsedBytes`, `vramTotalBytes`, `temperatureC?`, `powerWatts?`, `powerLimitWatts?`, `fanPercent?`), `MemoryTelemetry`, `DiskTelemetry` (`mount`, `device?`, `totalBytes`, `usedBytes`, `availableBytes`, `readBytesPerSec?`, `writeBytesPerSec?`, `iops?`), `SystemSnapshot`, `SystemTelemetryClient`.
2. `src/system/history.ts`: `createTelemetryHistory(maxPoints = 60)` ring buffer.
3. `src/system/format.ts`: `formatBytesPerSec`, `formatGib`, `formatPercent`, `formatTempC`.
4. `src/system/client.ts`: `fetchSystemSnapshot(endpoint, init?)` and `sseSystemTelemetryClient(endpoint, opts?)` parsing `event: snapshot` SSE messages with `AbortController` teardown.
5. `src/system/server/`:
   - `linux.ts`: export `parseLinuxProcStat`, `parseLinuxMeminfo`, `parseLinuxDiskstats`, and readers for `/proc/stat`, `/proc/meminfo`, `/proc/diskstats`, `/sys/class/thermal/thermal_zone*/temp`, and `fs.statfs` mount stats.
   - `macos.ts`: `execFile` (`shell: false`, `timeout: 1500`, `maxBuffer: 512 * 1024`) readers/parsers for `sysctl`, `vm_stat`, `df -kP`, `iostat`.
   - `gpu.ts`: export `parseNvidiaSmiCsv`, `parseRocmSmiJson`, and `probeGpus(execFile, now)` calling `nvidia-smi` / `rocm-smi` with `shell: false`, 1500ms timeout, 512KB maxBuffer, and a per-binary 60s `ENOENT` negative cache.
   - `probe.ts`: `createNativeSystemProbe(deps?)` dispatching by `process.platform` with `node:os` fallback; omits `hostname` unless `includeHostname: true`.
   - `sampler.ts`: `createSystemSampler({ probe, minIntervalMs = 1000, includeHostname = false, enableGpu = true })` coalescing concurrent calls via shared in-flight promise and short-circuiting cached snapshots inside `minIntervalMs`.
   - `http.ts`: `createSystemHandler({ sampler })` returning `200` JSON with `Cache-Control: no-store`.
   - `sse.ts`: `createSystemSSEHandler({ sampler, intervalMs = 2000 })` streaming initial + periodic `event: snapshot\ndata: ...\n\n` frames and cleaning up intervals on `request.signal` abort or stream cancel.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run --project node tests/system/`
Expected: PASS (all system client, parser, sampler, ENOENT cache, HTTP, and SSE tests green).

- [ ] **Step 5: Commit**

```bash
git add src/system/ tests/system/
git commit -m "feat(system): add isomorphic pelen/system and native OS/GPU pelen/system/server telemetry"
```

---

### Task 9: Existing UI Primitive Polish, Animations, Toast/Launcher Inset & Mobile Fixes

**Seat:** `implementer`
**Glossary & Seams:** Preserves `pelen/ui` boundary (imports only `pelen/themes`, `pelen/chat`, UI peers). Wires `AiSettingsClient` into `createAiSettings` & `<AiSettingsPanel>` without importing `@trpc/client`. Eliminates nested mobile Sheets in `<AppShell>` and coordinates `<Toaster>` with `<ChatLauncher>` via `--pelen-launcher-inset`.

**Files:**
- Modify: `src/ui/primitives/select.tsx`
- Modify: `src/ui/primitives/dropdown-menu.tsx`
- Modify: `src/ui/primitives/popover.tsx`
- Modify: `src/ui/primitives/tooltip.tsx`
- Modify: `src/ui/primitives/dialog.tsx`
- Modify: `src/ui/primitives/sheet.tsx`
- Modify: `src/ui/primitives/toast.tsx`
- Modify: `src/ui/primitives/button.tsx`
- Modify: `src/ui/primitives/icon-button.tsx`
- Modify: `src/ui/primitives/tabs.tsx`
- Modify: `src/ui/theme/theme-switcher.tsx`
- Modify: `src/ui/shell/app-shell.tsx`
- Modify: `src/ui/chat/chat-launcher.tsx`
- Modify: `src/ui/chat/chat-sidebar.tsx`
- Modify: `src/ui/chat/chat-thread.tsx`
- Modify: `src/ui/ai/create-ai-settings.ts`
- Modify: `src/ui/ai/provider-status-list.tsx`
- Modify: `src/ui/ai/ai-settings-panel.tsx`
- Test: `tests/ui/primitives-polish.test.tsx`
- Test: `tests/ui/ai-settings-usage.test.tsx`

- [ ] **Step 1: Write the failing test**

Create `tests/ui/primitives-polish.test.tsx` and `tests/ui/ai-settings-usage.test.tsx`:

```tsx
// tests/ui/primitives-polish.test.tsx
import { render, screen } from "@solidjs/testing-library";
import { describe, expect, it } from "vitest";
import { AppShell } from "../../src/ui/shell/app-shell.js";
import { ChatLauncher } from "../../src/ui/chat/chat-launcher.js";
import { IconButton } from "../../src/ui/primitives/icon-button.js";
import { ThemeSwitcher } from "../../src/ui/theme/theme-switcher.js";

describe("UI primitive polish, launcher inset, and AppShell strips", () => {
  it("sets and cleans up --pelen-launcher-inset on documentElement when ChatLauncher mounts/unmounts", () => {
    const { unmount } = render(() => <ChatLauncher open={false} onToggle={() => {}} />);
    expect(document.documentElement.style.getPropertyValue("--pelen-launcher-inset")).toBe("4rem");
    unmount();
    expect(document.documentElement.style.getPropertyValue("--pelen-launcher-inset")).toBe("");
  });

  it("supports IconButton xs/sm/md/lg sizes and ThemeSwitcher inline mode without nesting sheets", () => {
    const { container } = render(() => (
      <AppShell
        brand={<span>Pelen</span>}
        headerStrip={<div data-testid="hdr-strip">CPU 12%</div>}
        footerStrip={<div data-testid="ftr-strip">GPU 40%</div>}
      >
        <IconButton size="xs" label="Small action">+</IconButton>
        <ThemeSwitcher mode="inline" />
      </AppShell>
    ));
    expect(screen.getByTestId("hdr-strip")).toBeTruthy();
    expect(screen.getByTestId("ftr-strip")).toBeTruthy();
    expect(container.querySelector('[aria-label="Small action"]')).not.toBeNull();
  });
});
```

```tsx
// tests/ui/ai-settings-usage.test.tsx
import { render, screen, waitFor } from "@solidjs/testing-library";
import { describe, expect, it, vi } from "vitest";
import type { AiSettingsClient } from "../../src/chat/index.js";
import { AiSettingsPanel } from "../../src/ui/ai/ai-settings-panel.js";

describe("AiSettingsPanel client seam and provider budget/credits UI", () => {
  it("loads via AiSettingsClient and renders estimated spend, budget progress, and credits", async () => {
    const client: AiSettingsClient = {
      get: vi.fn(async () => ({
        override: null,
        effective: { provider: "openai", model: "gpt-4o" },
        providers: [
          {
            id: "openai",
            available: true,
            models: ["gpt-4o"],
            usage: {
              estimatedCostUsd: 3.5,
              inputTokens: 50_000,
              outputTokens: 12_000,
              requests: 14,
              capUsd: 10,
              utilization: 0.35,
              exceeded: false,
            },
            rateLimits: {
              remainingRequests: 480,
              limitRequests: 500,
              remainingCredits: 25.0,
            },
          },
        ],
      })),
      save: vi.fn(),
      reset: vi.fn(),
    };

    render(() => <AiSettingsPanel client={client} />);
    await waitFor(() => expect(screen.getByText(/\$3\.50/)).toBeTruthy());
    expect(screen.getByText(/480\/500 req/i)).toBeTruthy();
    expect(client.get).toHaveBeenCalledTimes(1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run --project ui tests/ui/primitives-polish.test.tsx tests/ui/ai-settings-usage.test.tsx`
Expected: FAIL because `--pelen-launcher-inset`, `AppShell` strips, `ThemeSwitcher mode="inline"`, `IconButton size`, and `AiSettingsPanel client` / usage rendering are not yet implemented.

- [ ] **Step 3: Write minimal implementation**

1. `select.tsx`: set `sameWidth={true}`, `gutter={4}`, `flip={true}`, trigger hover styles, `data-[expanded]:rotate-180` chevron transition, pop-in/out keyframes, optional `description?: string` & `icon?: JSX.Element` on `SelectOption`.
2. `dropdown-menu.tsx`: add pop-in/out animations, `cursor-pointer`, `icon` & `shortcut` slots on `DropdownMenuItem`, destructive hover tint, and export `DropdownMenuCheckboxItem`, `DropdownMenuRadioGroup`, `DropdownMenuRadioItem`, `DropdownMenuGroup`, `DropdownMenuGroupLabel`.
3. `popover.tsx` & `tooltip.tsx`: add pop-in/out animations with `[transform-origin:var(--kb-popper-content-transform-origin)]`.
4. `dialog.tsx` & `sheet.tsx`: add `backdrop-blur-xs` overlay fade, mobile-safe `w-[calc(100%-2rem)]` Dialog width, directional Sheet slide animations (`pelen-slide-in-{left,right,bottom}`).
5. `toast.tsx` & `chat-launcher.tsx`: add semantic variant icons + slide-fade animations to Toast; `<Toaster>` adds `placement?: "bottom-right" | "bottom-left" | "top-right" | "top-left"` defaulting to `bottom-[calc(1rem+var(--pelen-launcher-inset,0px))] right-4`; `<ChatLauncher>` sets `document.documentElement.style.setProperty("--pelen-launcher-inset", "4rem")` in a reactive `createEffect` while visible (`!props.open && !props.hidden`) and removes it on hide or `onCleanup`.
6. `button.tsx` & `icon-button.tsx`: add `active:scale-[0.98]` feedback; add `size?: "xs" | "sm" | "md" | "lg"` (`h-6 w-6`, `h-8 w-8`, `h-9 w-9`, `h-10 w-10`) to `IconButton`.
7. `tabs.tsx`: add `overflow-x-auto [scrollbar-width:none]` on `TabsList`.
8. `theme-switcher.tsx`: add `mode?: "auto" | "popover" | "sheet" | "inline"`, `max-h-80 overflow-y-auto` scrollable list, and `PALETTES[resolved()].scheme === "light"` check.
9. `app-shell.tsx`: render `<ThemeSwitcher mode="inline" />` inside the mobile drawer (eliminating nested Sheets) and render optional `headerStrip?: JSX.Element` and `footerStrip?: JSX.Element` slots.
10. `chat-sidebar.tsx` & `chat-thread.tsx`: add slide transition + centered `<IconGrip />` on resize handle in `ChatSidebar`; add `<IconArrowDown />` in `ChatThread` Jump-to-latest pill.
11. `create-ai-settings.ts`, `provider-status-list.tsx`, `ai-settings-panel.tsx`: accept `client?: AiSettingsClient` alongside `endpoint`; render provider spend (`$3.50`), optional budget cap progress bar (`role="progressbar"`), remaining request/token/credit chips, and cooldown badges in `ProviderStatusList`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run --project ui tests/ui/primitives-polish.test.tsx tests/ui/ai-settings-usage.test.tsx`
Expected: PASS (plus existing `tests/ui/` suite passes with zero regressions).

- [ ] **Step 5: Commit**

```bash
git add src/ui/primitives/ src/ui/theme/ src/ui/shell/ src/ui/chat/chat-launcher.tsx src/ui/chat/chat-sidebar.tsx src/ui/chat/chat-thread.tsx src/ui/ai/ tests/ui/primitives-polish.test.tsx tests/ui/ai-settings-usage.test.tsx
git commit -m "feat(ui): polish primitives, animations, launcher toast inset, AppShell strips, and AI usage UI"
```

---

### Task 10: New Code & Media UI Components (`CodeBlock`, `AudioPlayer`, `ImageViewer`, `MediaCard`, `AssetGrid`)

**Seat:** `implementer`
**Glossary & Seams:** Consumes `tokenizeCode` and `safeMediaUrl` from `pelen/chat` (never duplicating parsing logic) and `--syn-*` CSS variables from `pelen/themes`. Includes accessible focus trapping via `@kobalte/core/dialog` in `ImageViewer` and `role="slider"` keyboard scrubbing in `AudioPlayer`.

**Files:**
- Create: `src/ui/code/code-block.tsx`
- Create: `src/ui/media/audio-player.tsx`
- Create: `src/ui/media/image-viewer.tsx`
- Create: `src/ui/media/media-card.tsx`
- Create: `src/ui/media/asset-grid.tsx`
- Test: `tests/ui/code-and-media.test.tsx`

- [ ] **Step 1: Write the failing test**

Create `tests/ui/code-and-media.test.tsx`:

```tsx
import { fireEvent, render, screen } from "@solidjs/testing-library";
import { describe, expect, it, vi } from "vitest";
import { CodeBlock } from "../../src/ui/code/code-block.js";
import { AssetGrid } from "../../src/ui/media/asset-grid.js";
import { AudioPlayer } from "../../src/ui/media/audio-player.js";
import { ImageViewer } from "../../src/ui/media/image-viewer.js";

describe("CodeBlock, AudioPlayer, ImageViewer, MediaCard, AssetGrid", () => {
  it("highlights code via tokenizeCode, supports line numbers, filename, and custom highlighter", () => {
    const { container } = render(() => (
      <CodeBlock code={`const a = 1;\nconst b = 2;`} language="ts" filename="math.ts" showLineNumbers />
    ));
    expect(screen.getByText("math.ts")).toBeTruthy();
    expect(container.querySelector('[data-token="keyword"]')?.textContent).toBe("const");
    expect(container.querySelectorAll('[data-line-number]').length).toBe(2);
  });

  it("renders AudioPlayer with role=slider keyboard scrubbing and playback rate cycling", async () => {
    render(() => <AudioPlayer src="/sample.mp3" title="Voice Memo" durationSec={60} variant="inline" />);
    const slider = screen.getByRole("slider");
    expect(slider.getAttribute("aria-valuemax")).toBe("60");
    const rateBtn = screen.getByRole("button", { name: /playback rate/i });
    expect(rateBtn.textContent).toContain("1x");
    await fireEvent.click(rateBtn);
    expect(rateBtn.textContent).toContain("1.25x");
  });

  it("navigates and toggles 2x zoom inside ImageViewer lightbox", async () => {
    const onClose = vi.fn();
    render(() => (
      <ImageViewer
        open
        onOpenChange={(open) => { if (!open) onClose(); }}
        images={[
          { url: "/one.png", alt: "First", caption: "First shot" },
          { url: "/two.png", alt: "Second", caption: "Second shot" },
        ]}
        initialIndex={0}
      />
    ));
    expect(screen.getByText("1 / 2")).toBeTruthy();
    await fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(screen.getByText("2 / 2")).toBeTruthy();
  });

  it("renders AssetGrid cards with selection and opens lightbox callback", async () => {
    const onOpen = vi.fn();
    render(() => (
      <AssetGrid
        items={[
          { id: "1", kind: "image", url: "/a.png", title: "Sunset", meta: ["PNG", "1024×768"] },
          { id: "2", kind: "audio", url: "/b.mp3", title: "Narration", durationSec: 42 },
        ]}
        onItemOpen={onOpen}
      />
    ));
    expect(screen.getByText("Sunset")).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: /open sunset/i }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: "1" }), 0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run --project ui tests/ui/code-and-media.test.tsx`
Expected: FAIL because `src/ui/code/code-block.tsx` and `src/ui/media/*.tsx` do not exist yet.

- [ ] **Step 3: Write minimal implementation**

1. `src/ui/code/code-block.tsx`: render header (`filename ?? language`, copy `<IconButton>` swapping `<IconCopy />` -> `<IconCheck />` for 2s), `<pre><code>` using `props.highlight ?? tokenizeCode` with `<span data-token={tok.type} style={{ color: tokenVar(tok.type) }}>` mapped to the 14 `--syn-*` tokens, optional line numbers (`data-line-number`).
2. `src/ui/media/audio-player.tsx`: validate `src` via `safeMediaUrl`; support `variant?: "inline" | "standalone"`, play/pause `<audio>` element, 32-bar deterministic/provided waveform with `role="slider"` (`aria-valuemin="0"`, `aria-valuemax`, `aria-valuenow`, pointer drag + `ArrowLeft`/`ArrowRight`/`Home`/`End` keyboard seeking), `tabular-nums` elapsed/duration, mute toggle, playback rate cycle (`[1, 1.25, 1.5, 2]`), optional download link.
3. `src/ui/media/image-viewer.tsx`: built on `@kobalte/core/dialog` (`Dialog.Root`, `Dialog.Portal`, `Dialog.Overlay`, `Dialog.Content`) with click-to-zoom (`1x` <-> `2x`), prev/next buttons + `ArrowLeft`/`ArrowRight` keyboard navigation, counter pill (`1 / N`), download link, caption/metadata bar, validating URLs via `safeMediaUrl`.
4. `src/ui/media/media-card.tsx` & `src/ui/media/asset-grid.tsx`: 4:3 card supporting `image` (click-to-open), `video` (poster + play badge), and `audio` (inline waveform preview); metadata badge pills, optional multi-select checkbox, custom `actions` slot; `AssetGrid` responsive CSS grid (`grid-cols-1 sm:grid-cols-2 lg:grid-cols-3`) with empty-state slot and built-in `ImageViewer` integration when `lightbox !== false`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run --project ui tests/ui/code-and-media.test.tsx`
Expected: PASS (all CodeBlock, AudioPlayer, ImageViewer, MediaCard, and AssetGrid tests green).

- [ ] **Step 5: Commit**

```bash
git add src/ui/code/ src/ui/media/ tests/ui/code-and-media.test.tsx
git commit -m "feat(ui): add CodeBlock, AudioPlayer, ImageViewer, MediaCard, and AssetGrid components"
```

---

## Wave 3 — Structured AI Framework & Rich Chat UI

### Task 5: Structured AI Framework (`defineTool`, Prompts, Guardrails, `defineAgent`) + Engine Integration

**Seat:** `implementer-deep`
**Glossary & Seams:** Preserves `src/ai` zero-Zod/zero-chat boundary using structural duck-typing (`safeParse` + `toJSONSchema` / Standard Schema v1) and `ToolMediaAttachment`. Enforces zero `eval`/`new Function` and `Object.hasOwn` prototype-pollution protection in `renderPromptTemplate`, plus canonicalized path-traversal rejection in `loadPromptFile`/`loadPromptDir`.

**Files:**
- Create: `src/ai/tools/define-tool.ts`
- Create: `src/ai/prompts/frontmatter.ts`
- Create: `src/ai/prompts/template.ts`
- Create: `src/ai/prompts/loaders.ts`
- Create: `src/ai/prompts/index.ts`
- Create: `src/ai/agents/guardrails.ts`
- Create: `src/ai/agents/builtins.ts`
- Create: `src/ai/agents/define-agent.ts`
- Create: `src/ai/agents/index.ts`
- Modify: `src/ai/index.ts`
- Modify: `src/chat/server/chat-engine.ts`
- Modify: `src/chat/server/handler.ts`
- Modify: `src/chat/server/index.ts`
- Test: `tests/ai/framework.test.ts`
- Test: `tests/chat/server/agent-engine.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/ai/framework.test.ts` and `tests/chat/server/agent-engine.test.ts`:

```ts
// tests/ai/framework.test.ts
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  blockedPatternsGuardrail,
  defineAgent,
  defineTool,
  isToolMediaResult,
  loadPromptDir,
  loadPromptFile,
  maxLengthGuardrail,
  parsePromptMarkdown,
  piiRedactGuardrail,
  renderPromptTemplate,
  stripThinkTagsGuardrail,
  toolAllowlistGuardrail,
  toolMediaResult,
  toolOutputCapGuardrail,
} from "../../src/ai/index.js";

describe("Prompt Markdown, safe template engine, and path-safe loaders", () => {
  it("parses YAML frontmatter and renders variables, #if/#else, #each, and partials safely", () => {
    const raw = `---\nname: assistant\ntags:\n  - helpful\n  - safe\n---\nHello {{user.name}}!{{#if pro}} [PRO]{{else}} [FREE]{{/if}}\n{{#each items}}- {{this}}\n{{/each}}{{> footer}}`;
    const parsed = parsePromptMarkdown(raw);
    expect(parsed.meta.name).toBe("assistant");
    expect(parsed.meta.tags).toEqual(["helpful", "safe"]);

    const out = renderPromptTemplate(
      parsed.body,
      { user: { name: "Ada" }, pro: true, items: ["a", "b"] },
      { partials: { footer: "Bye." }, strict: true },
    );
    expect(out).toBe("Hello Ada! [PRO]\n- a\n- b\nBye.");
  });

  it("blocks prototype pollution, partial cycles, missing strict vars, and path traversal", async () => {
    expect(renderPromptTemplate("{{__proto__.polluted}}{{constructor.name}}", {})).toBe("");
    expect(() =>
      renderPromptTemplate("{{> a}}", {}, { partials: { a: "{{> b}}", b: "{{> a}}" } }),
    ).toThrow(/cycle|depth/i);
    expect(() => renderPromptTemplate("{{missing}}", {}, { strict: true })).toThrow(/missing/i);

    const dir = mkdtempSync(join(tmpdir(), "pelen-prompts-"));
    writeFileSync(join(dir, "sys.md"), "---\nname: sys\n---\nHi {{name}}");
    const loaded = await loadPromptFile(join(dir, "sys.md"), { baseDir: dir });
    expect(loaded.meta.name).toBe("sys");
    expect((await loadPromptDir(dir)).size).toBe(1);
    await expect(loadPromptFile(join(dir, "../etc/passwd"), { baseDir: dir })).rejects.toThrow(/traversal|outside/i);
  });
});

describe("defineTool, built-in guardrails, and defineAgent", () => {
  it("validates args structurally, resolves activityLabel, and tags toolMediaResult", async () => {
    const tool = defineTool({
      name: "gen_img",
      description: "Generate image",
      activityLabel: (input: { prompt: string }) => `Generating "${input.prompt}"…`,
      input: {
        safeParse: (v: unknown) =>
          typeof v === "object" && v !== null && typeof (v as { prompt?: unknown }).prompt === "string"
            ? { success: true as const, data: v as { prompt: string } }
            : { success: false as const, error: "prompt required" },
      },
      jsonSchema: { type: "object", properties: { prompt: { type: "string" } }, required: ["prompt"] },
      execute: async (input) =>
        toolMediaResult({ id: "img-1" }, [{ kind: "image", url: "/gen/1.png", alt: input.prompt }], "Generated 1 image"),
    });

    expect(tool.resolveActivityLabel({ prompt: "cat" })).toBe('Generating "cat"…');
    const result = await tool.run({ prompt: "cat" }, {});
    expect(isToolMediaResult(result)).toBe(true);
    await expect(tool.run({ bad: true }, {})).rejects.toThrow(/prompt required/);
  });

  it("runs all 6 built-in guardrails accurately", async () => {
    expect((await maxLengthGuardrail(5).check("123456", {})).action).toBe("block");
    const pii = await piiRedactGuardrail().check("Email me at a@b.com with Bearer sk-1234567890", {});
    expect(pii.action).toBe("transform");
    if (pii.action === "transform") expect(pii.value).not.toContain("a@b.com");
    expect((await blockedPatternsGuardrail([/drop table/i]).check("DROP TABLE users", {})).action).toBe("block");
    expect((await toolAllowlistGuardrail(["search"]).check({ name: "shell", args: {} }, {})).action).toBe("block");
    const capped = await toolOutputCapGuardrail(10).check({ name: "search", result: "0123456789abcdef" }, {});
    expect(capped.action).toBe("transform");
    const stripped = await stripThinkTagsGuardrail().check("<think>secret</think>Answer", {});
    expect(stripped).toEqual({ action: "transform", value: "Answer", reason: "strip-think-tags" });

    const agent = defineAgent({ name: "helper", systemPrompt: "Be helpful.", tools: [] });
    expect(agent.name).toBe("helper");
  });
});
```

```ts
// tests/chat/server/agent-engine.test.ts
import { describe, expect, it } from "vitest";
import { Router, defineAgent, defineTool, stripThinkTagsGuardrail, toolMediaResult } from "../../../src/ai/index.js";
import { createChatEngine, memorySessionStore } from "../../../src/chat/server/index.js";

describe("createChatEngine with defineAgent, toolMediaResult, and guardrails", () => {
  it("emits activityLabel + media event, strips LLM media payload, persists StoredChatMessage.media, and applies output guardrails", async () => {
    let call = 0;
    const router = new Router({
      providers: [
        {
          id: "mock",
          kind: "custom",
          models: ["mock-1"],
          complete: async (req) => {
            call += 1;
            if (call === 1) {
              return {
                text: "",
                model: "mock-1",
                provider: "mock",
                toolCalls: [{ id: "tc1", name: "make_chart", arguments: JSON.stringify({ title: "CPU" }) }],
              };
            }
            const toolMsg = req.messages.find((m) => m.role === "tool");
            expect(toolMsg?.content).not.toContain("/chart.png");
            return { text: "<think>hidden</think>Chart ready.", model: "mock-1", provider: "mock" };
          },
        },
      ],
    });

    const chartTool = defineTool({
      name: "make_chart",
      description: "Render chart",
      activityLabel: (i: { title: string }) => `Rendering ${i.title} chart…`,
      jsonSchema: { type: "object", properties: { title: { type: "string" } }, required: ["title"] },
      execute: async () =>
        toolMediaResult({ ok: true }, [{ kind: "image", url: "/chart.png", alt: "CPU chart" }]),
    });

    const agent = defineAgent({
      name: "analyst",
      systemPrompt: "You analyze telemetry.",
      tools: [chartTool],
      guardrails: { output: [stripThinkTagsGuardrail()] },
    });

    const store = memorySessionStore();
    const engine = createChatEngine({ router, store, agent });
    const events = [];
    for await (const ev of engine.streamTurn(undefined, { sessionId: "s-agent", message: "plot cpu" })) {
      events.push(ev);
    }

    expect(events).toContainEqual(expect.objectContaining({ type: "tool_call", activityLabel: "Rendering CPU chart…" }));
    expect(events).toContainEqual(expect.objectContaining({ type: "media", media: expect.objectContaining({ url: "/chart.png" }) }));
    const saved = await store.load(undefined, "s-agent");
    expect(saved.at(-1)?.content).toBe("Chart ready.");
    expect(saved.at(-1)?.media).toHaveLength(1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run --project node tests/ai/framework.test.ts tests/chat/server/agent-engine.test.ts`
Expected: FAIL because `src/ai/tools/`, `src/ai/prompts/`, `src/ai/agents/`, and agent wiring in `createChatEngine` do not exist yet.

- [ ] **Step 3: Write minimal implementation**

1. `src/ai/tools/define-tool.ts`: implement structural schema duck-typing (`safeParse` + `toJSONSchema?`, Standard Schema `"~standard"`, or raw `jsonSchema`), `toolMediaResult(data, media, summary?)` with non-enumerable symbol/brand, `isToolMediaResult`, and `defineTool`.
2. `src/ai/prompts/frontmatter.ts`, `template.ts`, `loaders.ts`, `index.ts`:
   - Zero-dep YAML frontmatter parser (`---` fences, scalars, string arrays, 1-level nested maps).
   - Recursive-descent AST compiler/evaluator (no `eval`, no `new Function`) with `Object.hasOwn` lookups blocking `__proto__`, `prototype`, `constructor`; supports `{{var}}`, `{{a.b}}`, `{{#if}}...{{else}}...{{/if}}`, `{{#each}}...{{/each}}`, `{{> partial}}` (cycle set + max depth 8), and `strict` mode.
   - `loadPromptFile` & `loadPromptDir` resolving canonical paths with `realpath` and rejecting any path escaping `baseDir`.
3. `src/ai/agents/guardrails.ts`, `builtins.ts`, `define-agent.ts`, `index.ts`:
   - `InputGuardrail`, `OutputGuardrail`, `ToolGuardrail` + runners (`runInputGuardrails`, `runOutputGuardrails`, `runToolGuardrails`).
   - All 6 built-in guardrails (`maxLengthGuardrail`, `piiRedactGuardrail`, `blockedPatternsGuardrail`, `toolAllowlistGuardrail`, `toolOutputCapGuardrail`, `stripThinkTagsGuardrail`).
   - `defineAgent({ name, description?, systemPrompt, tools?, guardrails?, route?, maxToolSteps? })`.
4. Export everything from `src/ai/index.ts`.
5. Wire `agent?: DefinedAgent` and `DefinedTool` into `src/chat/server/chat-engine.ts` (and pass through `createChatHandler`): run input guardrails before calling router; run tool guardrails before/after execution; emit `activityLabel` on `tool_call`; intercept `isToolMediaResult(out)` to emit `{ type: "media", media }` and append to persisted `StoredChatMessage.media` while serializing only `out.data` (or `out.summary`) back into the LLM `tool` message; run output guardrails on assistant response.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run --project node tests/ai/ tests/chat/server/`
Expected: PASS (all AI framework and agent-engine tests green).

- [ ] **Step 5: Commit**

```bash
git add src/ai/tools/ src/ai/prompts/ src/ai/agents/ src/ai/index.ts src/chat/server/ tests/ai/framework.test.ts tests/chat/server/agent-engine.test.ts
git commit -m "feat(ai): add defineTool, safe Markdown prompt engine, guardrails, defineAgent, and chat-engine wiring"
```

---

### Task 11: Rich Chat UI, Calm Activity, Voice Waveform & Session List

**Seat:** `implementer-deep`
**Glossary & Seams:** Preserves `pelen/ui` boundary; reuses `safeMediaUrl`, `CodeBlock`, `AudioPlayer`, `ImageViewer`, `IconButton`, and `src/ui/icons/`. Fixes user attachment URL preservation in `ChatPanel` so user-attached images/audio remain visible after send.

**Files:**
- Modify: `src/ui/chat/markdown.tsx`
- Create: `src/ui/chat/chat-activity-indicator.tsx`
- Modify: `src/ui/chat/chat-message.tsx`
- Modify: `src/ui/chat/chat-panel.tsx`
- Modify: `src/ui/chat/chat-session-list.tsx`
- Create: `src/ui/chat/create-voice-recorder.ts`
- Modify: `src/ui/chat/chat-composer.tsx`
- Test: `tests/ui/rich-chat.test.tsx`
- Test: `tests/ui/chat-session-list.test.tsx`
- Test: `tests/ui/chat-composer-voice.test.tsx`

- [ ] **Step 1: Write the failing test**

Create `tests/ui/rich-chat.test.tsx`, `tests/ui/chat-session-list.test.tsx`, and `tests/ui/chat-composer-voice.test.tsx`:

```tsx
// tests/ui/rich-chat.test.tsx
import { fireEvent, render, screen } from "@solidjs/testing-library";
import { describe, expect, it } from "vitest";
import { ChatActivityIndicator } from "../../src/ui/chat/chat-activity-indicator.js";
import { ChatMessage } from "../../src/ui/chat/chat-message.js";
import { Markdown } from "../../src/ui/chat/markdown.js";

describe("Markdown rich blocks, ChatActivityIndicator, and ChatMessage media", () => {
  it("renders GFM tables, strikethrough, CodeBlock, and safe images while blocking javascript: URLs", () => {
    const md = [
      "| Col | Val |",
      "| --- | --- |",
      "| A | ~~old~~ **new** |",
      "",
      "![Safe](/ok.png)",
      "![Bad](javascript:alert(1))",
      "",
      "```ts",
      "const ok = true;",
      "```",
    ].join("\n");
    const { container } = render(() => <Markdown content={md} />);
    expect(container.querySelector("table")).not.toBeNull();
    expect(container.querySelector("del")?.textContent).toBe("old");
    expect(container.querySelector('img[src="/ok.png"]')).not.toBeNull();
    expect(container.querySelector('img[src^="javascript:"]')).toBeNull();
    expect(container.querySelector('[data-token="keyword"]')?.textContent).toBe("const");
  });

  it("hides raw tool cards by default behind calm ChatActivityIndicator and folds completed steps", async () => {
    render(() => (
      <ChatMessage
        message={{
          id: "m1",
          role: "assistant",
          createdAt: 1,
          parts: [
            { type: "tool", id: "t1", name: "fetch_docs", args: {}, activityLabel: "Reading docs…", state: "done", result: "ok" },
            { type: "media", kind: "image", url: "/chart.png", alt: "Chart" },
            { type: "text", text: "Done." },
          ],
        }}
      />
    ));
    expect(screen.getByText(/1 step/i)).toBeTruthy();
    expect(screen.getByAltText("Chart")).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: /1 step/i }));
    expect(screen.getByText(/fetch_docs/i)).toBeTruthy();
  });

  it("shows live shimmer activity label while streaming", () => {
    render(() => <ChatActivityIndicator streaming label="Searching codebase…" steps={[]} />);
    expect(screen.getByText("Searching codebase…")).toBeTruthy();
  });
});
```

```tsx
// tests/ui/chat-session-list.test.tsx
import { fireEvent, render, screen } from "@solidjs/testing-library";
import { describe, expect, it, vi } from "vitest";
import { ChatSessionList } from "../../src/ui/chat/chat-session-list.js";

describe("ChatSessionList compact header, collapse rail, and two-step delete", () => {
  it("supports collapsible rail and confirmDelete workflow", async () => {
    const onDelete = vi.fn();
    const onNew = vi.fn();
    render(() => (
      <ChatSessionList
        sessions={[{ id: "s1", title: "Telemetry chat", updatedAt: Date.now() }]}
        activeId="s1"
        onSelect={() => {}}
        onNew={onNew}
        onDelete={onDelete}
        confirmDelete
        collapsible
      />
    ));
    await fireEvent.click(screen.getByRole("button", { name: /new chat/i }));
    expect(onNew).toHaveBeenCalledTimes(1);

    await fireEvent.click(screen.getByRole("button", { name: /delete telemetry chat/i }));
    expect(onDelete).not.toHaveBeenCalled();
    await fireEvent.click(screen.getByRole("button", { name: /confirm delete/i }));
    expect(onDelete).toHaveBeenCalledWith("s1");

    await fireEvent.click(screen.getByRole("button", { name: /collapse sessions/i }));
    expect(screen.getByRole("button", { name: /expand sessions/i })).toBeTruthy();
  });
});
```

```tsx
// tests/ui/chat-composer-voice.test.tsx
import { fireEvent, render, screen } from "@solidjs/testing-library";
import { describe, expect, it, vi } from "vitest";
import { ChatComposer } from "../../src/ui/chat/chat-composer.js";

describe("ChatComposer live voice recording waveform", () => {
  it("renders pulsing red recording bar, amplitude bars, elapsed timer, cancel, and stop", async () => {
    const onStop = vi.fn();
    const onCancel = vi.fn();
    render(() => (
      <ChatComposer
        onSend={() => {}}
        voice={{
          state: "recording",
          elapsedMs: 14_000,
          levels: [0.2, 0.8, 0.5, 0.9],
          onStart: () => {},
          onStop,
          onCancel,
        }}
      />
    ));
    expect(screen.getByText("0:14")).toBeTruthy();
    expect(document.querySelectorAll("[data-voice-bar]").length).toBe(4);
    await fireEvent.click(screen.getByRole("button", { name: /cancel recording/i }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    await fireEvent.click(screen.getByRole("button", { name: /stop recording/i }));
    expect(onStop).toHaveBeenCalledTimes(1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run --project ui tests/ui/rich-chat.test.tsx tests/ui/chat-session-list.test.tsx tests/ui/chat-composer-voice.test.tsx`
Expected: FAIL because `ChatActivityIndicator`, rich `Markdown` features, `ChatSessionList` collapse/delete, and `ChatComposer` waveform state are not yet implemented.

- [ ] **Step 3: Write minimal implementation**

1. `src/ui/chat/markdown.tsx`: extend parser/renderer to support GFM tables (`<table>` inside `overflow-x-auto`), `~~strikethrough~~` (`<del>`), safe `![alt](url)` images validated via `safeMediaUrl` (firing optional `onImageClick`), and `<CodeBlock>` for fenced code blocks (passing optional `highlight` prop).
2. `src/ui/chat/chat-activity-indicator.tsx`: render single calm live status row when `streaming` (pulsing dot + `pelen-shimmer` text from running tool `activityLabel`, humanized tool name, or `status` label defaulting to `"Thinking…"`). When completed `steps.length > 0`, render a subtle disclosure button (`"{N} step(s)"`) expanding `<ToolCallPill>` rows on demand.
3. `src/ui/chat/chat-message.tsx`:
   - Add hover/focus-within icon action bar (`IconCopy` -> `IconCheck`).
   - Render user attachments visually (image thumbnail, video player, or `<AudioPlayer variant="inline" />` validated with `safeMediaUrl`).
   - Render assistant `MediaPart`s: 1–2 images as full/2-up cards, 3+ as responsive grid opening `<ImageViewer>`, `<video controls>` for video, `<AudioPlayer variant="inline" />` for audio.
   - Default `showToolDetails?: boolean` to `false`, rendering `<ChatActivityIndicator>` instead of expanded raw tool cards.
4. `src/ui/chat/chat-panel.tsx`: preserve `url: attachment.url ?? attachment.previewUrl` in `readyAttachmentRefs` so user media previews persist inside sent messages.
5. `src/ui/chat/chat-session-list.tsx`: compact single-row header (`"Chats"` + `<IconButton size="sm" label="New chat"><IconPlus /></IconButton>` + optional collapse `<IconButton size="sm" label="Collapse sessions"><IconPanelLeftClose /></IconButton>`); desktop collapsed 44px vertical icon rail (`IconPanelLeftOpen` + `IconPlus`); active left-accent bar; per-session delete `<IconButton size="xs" label="Delete {title}"><IconTrash /></IconButton>` (hover/focus desktop, visible touch) with optional `confirmDelete` two-step inline confirmation (`Confirm delete` / `Cancel`).
6. `src/ui/chat/create-voice-recorder.ts`: browser Solid helper wrapping `navigator.mediaDevices.getUserMedia` + `MediaRecorder` + Web Audio `AnalyserNode` + `requestAnimationFrame` sampling into 24 normalized `0..1` buckets (with deterministic simulated pulse fallback when `AudioContext`/`AnalyserNode` is absent), elapsed timer, `start()`, `stop()`, `cancel()`, and full `onCleanup` track/context disposal.
7. `src/ui/chat/chat-composer.tsx`: extend `ComposerVoice` with `levels?: readonly number[]` and `onCancel?: () => void`; when `voice.state === "recording"`, replace input row with pulsing red dot (`pelen-pulse-ring`), live `[data-voice-bar]` amplitude bars, `tabular-nums` elapsed clock (`M:SS`), cancel `<IconButton label="Cancel recording"><IconX /></IconButton>`, and stop `<IconButton label="Stop recording"><IconSquare /></IconButton>`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run --project ui tests/ui/rich-chat.test.tsx tests/ui/chat-session-list.test.tsx tests/ui/chat-composer-voice.test.tsx`
Expected: PASS (all rich chat, session list, and voice composer tests green).

- [ ] **Step 5: Commit**

```bash
git add src/ui/chat/ tests/ui/rich-chat.test.tsx tests/ui/chat-session-list.test.tsx tests/ui/chat-composer-voice.test.tsx
git commit -m "feat(ui/chat): add rich Markdown/media, ChatActivityIndicator, voice waveform, and collapsible session list"
```

---

## Wave 4 — tRPC v11 + Zod v4 Subpaths & Package Configuration

### Task 7: tRPC v11 + Zod v4 Subpaths (`pelen/rpc`, `pelen/rpc/server`), `package.json`, `build-ui.mjs` & `vitest.config.ts`

**Seat:** `implementer-deep`
**Glossary & Seams:** Enforces `pelen/rpc` isomorphic client boundary (zero runtime `@trpc/server`, `node:*`, `openai`, or `ai` imports) and `pelen/rpc/server` boundary. Adds `./system`, `./system/server`, `./rpc`, `./rpc/server` exports and optional `peerDependencies` (`zod@^4`, `@trpc/server@^11`, `@trpc/client@^11`) while keeping `openai` the sole hard `dependencies` entry. Externalizes `pelen/system` in `scripts/build-ui.mjs` and aliases it in `vitest.config.ts`.

**Files:**
- Modify: `package.json`
- Modify: `scripts/build-ui.mjs`
- Modify: `vitest.config.ts`
- Create: `src/rpc/schemas.ts`
- Create: `src/rpc/client.ts`
- Create: `src/rpc/types.ts`
- Create: `src/rpc/index.ts`
- Create: `src/rpc/server/trpc.ts`
- Create: `src/rpc/server/zod-tool.ts`
- Create: `src/rpc/server/routers/chat.ts`
- Create: `src/rpc/server/routers/ai-settings.ts`
- Create: `src/rpc/server/routers/system.ts`
- Create: `src/rpc/server/router.ts`
- Create: `src/rpc/server/adapters.ts`
- Create: `src/rpc/server/index.ts`
- Test: `tests/rpc/trpc-fullstack.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/rpc/trpc-fullstack.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { Router } from "../../src/ai/index.js";
import { createAiSettingsService, createChatEngine, memorySessionStore } from "../../src/chat/server/index.js";
import { createSystemSampler } from "../../src/system/server/index.js";
import {
  ChatRequestSchema,
  createPelenClient,
  trpcAiSettingsClient,
  trpcChatTransport,
  trpcSystemTelemetryClient,
  zodStructuredSchema,
} from "../../src/rpc/index.js";
import {
  createAiSettingsTrpcRouter,
  createChatTrpcRouter,
  createHonoTrpcRoute,
  createPelenFetchHandler,
  createPelenRouter,
  createSystemTrpcRouter,
  zodChatTool,
} from "../../src/rpc/server/index.js";

describe("pelen/rpc and pelen/rpc/server end-to-end over Fetch", () => {
  it("streams chat mutations, runs session CRUD, AI settings, system snapshot, 413 guard, and sanitized errors", async () => {
    const router = new Router({
      providers: [
        {
          id: "mock",
          kind: "custom",
          models: ["mock-1"],
          complete: async () => ({ text: "trpc reply", model: "mock-1", provider: "mock" }),
        },
      ],
    });
    const store = memorySessionStore();
    const tool = zodChatTool({
      name: "echo",
      description: "Echo input",
      input: z.object({ text: z.string() }),
      execute: async (i) => ({ echoed: i.text }),
    });
    const engine = createChatEngine({ router, store, tools: [tool] });
    const aiService = createAiSettingsService({ router });
    const sampler = createSystemSampler({
      probe: {
        sample: async () => ({
          timestamp: 1000,
          platform: "linux",
          uptimeSec: 50,
          cpu: { usagePercent: 15, cores: [15], loadAvg: [0.1, 0.1, 0.1] },
          memory: { totalBytes: 8e9, usedBytes: 2e9, freeBytes: 6e9, cachedBytes: 1e9, swapTotalBytes: 0, swapUsedBytes: 0 },
          gpus: [],
          disks: [],
        }),
      },
    });

    const appRouter = createPelenRouter({
      chat: createChatTrpcRouter({ engine }),
      aiSettings: createAiSettingsTrpcRouter({ service: aiService }),
      system: createSystemTrpcRouter({ sampler }),
    });
    const handler = createPelenFetchHandler({
      router: appRouter,
      endpoint: "/api/trpc",
      maxBodyBytes: 64 * 1024,
      createContext: () => ({}),
    });

    // 413 body cap check
    const tooBig = await handler(
      new Request("http://local/api/trpc/chat.send", {
        method: "POST",
        body: "x".repeat(70 * 1024),
      }),
    );
    expect(tooBig.status).toBe(413);

    const client = createPelenClient<typeof appRouter>({
      url: "http://local/api/trpc",
      fetch: (input, init) => handler(new Request(input, init)),
    });

    const transport = trpcChatTransport(client);
    const events = [];
    for await (const ev of transport.send({ sessionId: "s-rpc", message: "hello" })) {
      events.push(ev);
    }
    expect(events.some((e) => e.type === "delta" && e.text.includes("trpc reply"))).toBe(true);

    const sessions = await client.chat.listSessions.query();
    expect(sessions).toHaveLength(1);
    expect(await client.chat.deleteSession.mutate({ id: "s-rpc" })).toEqual({ deleted: true });

    const aiClient = trpcAiSettingsClient(client);
    const snap = await aiClient.get();
    expect(snap.providers[0]?.id).toBe("mock");

    const sysClient = trpcSystemTelemetryClient(client);
    const sys = await sysClient.snapshot();
    expect(sys.cpu.usagePercent).toBe(15);

    // Zod v4 structured schema bridge + Hono structural adapter
    const structured = zodStructuredSchema(z.object({ ok: z.boolean() }), "check");
    expect(structured.parse({ ok: true })).toEqual({ ok: true });
    expect(ChatRequestSchema.safeParse({ message: "hi" }).success).toBe(true);
    const honoRoute = createHonoTrpcRoute({ router: appRouter, endpoint: "/api/trpc", createContext: () => ({}) });
    expect(typeof honoRoute).toBe("function");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run --project node tests/rpc/trpc-fullstack.test.ts`
Expected: FAIL because `zod`, `@trpc/server`, `@trpc/client` devDependencies and `src/rpc/` do not exist yet.

- [ ] **Step 3: Write minimal implementation**

1. `package.json`:
   - Add `./system`, `./system/server`, `./rpc`, `./rpc/server` to `exports`.
   - Add `zod: "^4.0.0"`, `@trpc/server: "^11.0.0"`, `@trpc/client: "^11.0.0"` to `peerDependencies`, mark each `optional: true` in `peerDependenciesMeta`, and install them into `devDependencies` (keeping `dependencies` strictly `{ "openai": "^7.69.0" }`).
2. `scripts/build-ui.mjs`: add `[resolve(srcDir, "system/index"), "pelen/system"]` to `SELF_ENTRY_POINTS`, `"pelen/system"` to `EXTERNAL`, and update the `selfRef` error message to list `../themes/index.js, ../chat/index.js, or ../system/index.js`.
3. `vitest.config.ts`: update `ui` project alias regex from `/^pelen\/(themes|chat)$/` to `/^pelen\/(themes|chat|system)$/`.
4. `src/rpc/`:
   - `schemas.ts`: canonical Zod v4 schemas (`MediaPartSchema`, `ChatRequestSchema`, `ChatEventSchema`, `ChatSessionSummarySchema`, `StoredChatMessageSchema`, `AiModelOverrideSchema`, `AiSettingsSnapshotSchema`, `SystemSnapshotSchema`, `ThemeIdSchema`) each statically checked via `satisfies z.ZodType<...>`.
   - `client.ts`: `createPelenClient<TRouter>({ url, headers?, fetch? })` using `createTRPCClient` + `httpBatchStreamLink`; `trpcChatTransport(client)` consuming streamed async iterable from `client.chat.send.mutate`; `trpcAiSettingsClient(client)` implementing `AiSettingsClient`; `trpcSystemTelemetryClient(client)` implementing `SystemTelemetryClient`; `zodStructuredSchema(schema, name)` using `z.toJSONSchema` + `schema.parse`.
   - `types.ts`: re-export `inferRouterInputs`, `inferRouterOutputs`, `PelenRouter` (type-only `@trpc/server` imports).
5. `src/rpc/server/`:
   - `trpc.ts`: `createPelenTrpc<Ctx>()` with sanitized `errorFormatter` exposing `zodError` issues only on `BAD_REQUEST` and stripping stack traces / raw provider errors.
   - `zod-tool.ts`: `zodChatTool` wrapping `defineTool` with `z.toJSONSchema(input)` + `input.safeParse`.
   - `routers/chat.ts`: `createChatTrpcRouter` (`send` async-generator mutation over POST `httpBatchStreamLink`, `listSessions`, `getSession`, `deleteSession`).
   - `routers/ai-settings.ts`: `createAiSettingsTrpcRouter` (`get`, `setOverride`, `resetOverride`).
   - `routers/system.ts`: `createSystemTrpcRouter` (`snapshot`, `stream` async generator yielding `SystemSnapshot` until `signal` aborts).
   - `router.ts`: `createPelenRouter({ chat?, aiSettings?, system? })`.
   - `adapters.ts`: `createPelenFetchHandler` wrapping `@trpc/server/adapters/fetch` (`fetchRequestHandler`) with pre-read `maxBodyBytes` (default 1 MB) returning `413 Payload Too Large` before parsing; structural zero-dep `createHonoTrpcRoute` returning `(c: { req: { raw: Request } }) => Promise<Response>`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npm run build && npx vitest run --project node tests/rpc/trpc-fullstack.test.ts`
Expected: PASS (full build including `dist/system`, `dist/rpc`, `dist/ui` succeeds and all tRPC end-to-end tests pass).

- [ ] **Step 5: Commit**

```bash
git add package.json package-lock.json scripts/build-ui.mjs vitest.config.ts src/rpc/ tests/rpc/
git commit -m "feat(rpc): add tRPC v11 + Zod v4 subpaths, Hono/Fetch adapters, and pelen/system package wiring"
```

---

## Wave 5 — Data, Sequence & System Telemetry UI + UI Barrel

### Task 12: `DataTable`, `SequenceCard`, System Telemetry UI Components & `src/ui/index.ts`

**Seat:** `implementer-deep`
**Glossary & Seams:** Consumes `pelen/system` via `../../system/index.js` (rewritten to `pelen/system` by `scripts/build-ui.mjs`). Preserves zero server/Node imports in `pelen/ui`. Exports all new UI components, hooks, icons, and types from `src/ui/index.ts`.

**Files:**
- Create: `src/ui/data/data-table.tsx`
- Create: `src/ui/sequence/types.ts`
- Create: `src/ui/sequence/sequence-card.tsx`
- Create: `src/ui/system/create-system-telemetry.ts`
- Create: `src/ui/system/system-status-strip.tsx`
- Create: `src/ui/system/hardware-card.tsx`
- Create: `src/ui/system/cpu-card.tsx`
- Create: `src/ui/system/gpu-card.tsx`
- Create: `src/ui/system/ram-card.tsx`
- Create: `src/ui/system/disk-card.tsx`
- Modify: `src/ui/index.ts`
- Test: `tests/ui/data-and-sequence.test.tsx`
- Test: `tests/ui/system-telemetry.test.tsx`

- [ ] **Step 1: Write the failing test**

Create `tests/ui/data-and-sequence.test.tsx` and `tests/ui/system-telemetry.test.tsx`:

```tsx
// tests/ui/data-and-sequence.test.tsx
import { fireEvent, render, screen } from "@solidjs/testing-library";
import { describe, expect, it } from "vitest";
import { DataTable, SequenceCard } from "../../src/ui/index.js";

describe("DataTable and SequenceCard", () => {
  it("sorts, filters by search, toggles density, and supports responsive stack mode", async () => {
    const rows = [
      { id: "1", name: "Beta", latencyMs: 120 },
      { id: "2", name: "Alpha", latencyMs: 45 },
    ];
    render(() => (
      <DataTable
        rows={rows}
        getRowId={(r) => r.id}
        searchable
        responsive="stack"
        columns={[
          { key: "name", header: "Model", sortable: true, accessor: (r) => r.name },
          { key: "latencyMs", header: "Latency", sortable: true, accessor: (r) => r.latencyMs },
        ]}
      />
    ));

    await fireEvent.click(screen.getByRole("button", { name: /model/i }));
    const cells = screen.getAllByRole("cell");
    expect(cells[0]?.textContent).toBe("Alpha");

    const search = screen.getByRole("searchbox");
    await fireEvent.input(search, { target: { value: "Beta" } });
    expect(screen.queryByText("Alpha")).toBeNull();
    expect(screen.getByText("Beta")).toBeTruthy();
  });

  it("renders SequenceCard in vertical and horizontal modes with 8 tones, chips, and collapsible groups", async () => {
    const snapshot = {
      title: "Release Pipeline",
      status: "running" as const,
      startedAt: Date.now() - 5000,
      groups: [
        {
          id: "g1",
          label: "Verification",
          collapsible: true,
          steps: [
            { id: "s1", label: "Build", tone: "ok" as const, durationMs: 1200, metrics: [{ label: "bundle", value: "18 KB" }] },
            { id: "s2", label: "Tests", tone: "running" as const, startedAt: Date.now() - 2000 },
          ],
        },
      ],
    };
    const { container, unmount } = render(() => <SequenceCard snapshot={snapshot} orientation="horizontal" />);
    expect(screen.getByText("Release Pipeline")).toBeTruthy();
    expect(screen.getByText("18 KB")).toBeTruthy();
    expect(container.querySelector('[data-orientation="horizontal"]')).not.toBeNull();
    unmount();
  });
});
```

```tsx
// tests/ui/system-telemetry.test.tsx
import { render, screen, waitFor } from "@solidjs/testing-library";
import { describe, expect, it, vi } from "vitest";
import type { SystemSnapshot, SystemTelemetryClient } from "../../src/system/index.js";
import {
  CpuCard,
  DiskCard,
  GpuCard,
  RamCard,
  SystemStatusStrip,
  createSystemTelemetry,
} from "../../src/ui/index.js";

const SNAPSHOT: SystemSnapshot = {
  timestamp: 10_000,
  platform: "linux",
  uptimeSec: 3600,
  cpu: { usagePercent: 42, cores: [30, 54], loadAvg: [0.8, 0.7, 0.6], temperatureC: 61 },
  memory: { totalBytes: 32 * 1024 ** 3, usedBytes: 16 * 1024 ** 3, freeBytes: 10 * 1024 ** 3, cachedBytes: 6 * 1024 ** 3, swapTotalBytes: 4 * 1024 ** 3, swapUsedBytes: 512 * 1024 ** 2 },
  gpus: [{ index: 0, name: "RTX 4090", vendor: "nvidia", utilizationPercent: 77, vramUsedBytes: 12 * 1024 ** 3, vramTotalBytes: 24 * 1024 ** 3, temperatureC: 70, powerWatts: 310, fanPercent: 60 }],
  disks: [{ mount: "/", totalBytes: 500 * 1024 ** 3, usedBytes: 250 * 1024 ** 3, availableBytes: 250 * 1024 ** 3, readBytesPerSec: 120 * 1024 ** 2, writeBytesPerSec: 45 * 1024 ** 2, iops: 320 }],
};

describe("createSystemTelemetry and hardware UI cards", () => {
  it("fetches snapshots via client and renders strip + CPU/GPU/RAM/Disk cards", async () => {
    const client: SystemTelemetryClient = { snapshot: vi.fn(async () => SNAPSHOT) };
    function Harness() {
      const telemetry = createSystemTelemetry({ client, intervalMs: 60_000 });
      return (
        <div>
          <SystemStatusStrip telemetry={telemetry} variant="bar" />
          <CpuCard telemetry={telemetry} />
          <GpuCard telemetry={telemetry} />
          <RamCard telemetry={telemetry} />
          <DiskCard telemetry={telemetry} />
        </div>
      );
    }
    render(() => <Harness />);
    await waitFor(() => expect(screen.getAllByText(/42%/).length).toBeGreaterThan(0));
    expect(screen.getByText(/RTX 4090/)).toBeTruthy();
    expect(screen.getByText(/16\.0 GiB/)).toBeTruthy();
    expect(screen.getByText(/\//)).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run --project ui tests/ui/data-and-sequence.test.tsx tests/ui/system-telemetry.test.tsx`
Expected: FAIL because `DataTable`, `SequenceCard`, and `src/ui/system/*` are not implemented or exported from `src/ui/index.ts`.

- [ ] **Step 3: Write minimal implementation**

1. `src/ui/data/data-table.tsx`: generic `<DataTable<T>>` built atop `Table` primitives with column sorting (`asc`/`desc`/`none` + `aria-sort`), debounced search box (`role="searchbox"`), density toggle (`compact | default`), sticky headers (`stickyHeader`), loading skeleton rows (`loading`), custom `emptyState`, and `responsive?: "stack" | "scroll"` rendering stacked label/value cards below `sm:` (`640px`).
2. `src/ui/sequence/types.ts` & `src/ui/sequence/sequence-card.tsx`: define `SequenceTone` (`"pending" | "running" | "ok" | "resumed" | "skipped" | "warning" | "failed" | "interrupted"`), `SequenceStep`, `SequenceGroup`, `SequenceSnapshot`. Render `orientation?: "vertical" | "horizontal"` with `data-orientation`, per-step custom icon slot, tone-colored node badges and connectors, metric chips, collapsible stage groups, top progress bar, and one shared 1s `setInterval` `tabular-nums` live elapsed clock (only active while a step is `running`, disposed in `onCleanup`).
3. `src/ui/system/`:
   - `create-system-telemetry.ts`: accepts `{ client?, endpoint?, sseEndpoint?, intervalMs = 2000, historyLength = 60 }`, uses `createTelemetryHistory`, `fetchSystemSnapshot`, and `sseSystemTelemetryClient` from `../../system/index.js`, exposes reactive `snapshot()`, `history()`, `loading()`, `error()`, `refresh()`, with `onCleanup` timer/stream teardown.
   - `system-status-strip.tsx`: `<SystemStatusStrip telemetry={...} variant="compact" | "bar" />` showing live `tabular-nums` CPU %, RAM GiB, optional GPU % / temp, and Disk I/O.
   - `hardware-card.tsx`: shared card frame with icon, title, live badge, and inline SVG sparkline helper.
   - `cpu-card.tsx`, `gpu-card.tsx`, `ram-card.tsx`, `disk-card.tsx`: specialized cards rendering sparklines, per-core bar matrix + temp/load (CPU), utilization + VRAM bar + temp/power/fan (GPU), stacked used/cached/swap bar (RAM), and per-mount capacity bars + read/write `formatBytesPerSec` & IOPS (Disk).
4. `src/ui/index.ts`: export all new icons & `ICON_CATALOG`, `DropdownMenu*` additions, `CodeBlock`, `AudioPlayer`, `ImageViewer`, `MediaCard`, `AssetGrid`, `ChatActivityIndicator`, `createVoiceRecorder`, `DataTable`, `SequenceCard`, `createSystemTelemetry`, `SystemStatusStrip`, `HardwareCard`, `CpuCard`, `GpuCard`, `RamCard`, `DiskCard`, and all their public types.

- [ ] **Step 4: Run test to verify it passes**

Run: `npm run build && npx vitest run --project ui`
Expected: PASS (full `dist/ui/index.jsx`, `dist/ui/index.js`, `dist/ui/index.d.ts` built cleanly and all UI tests pass).

- [ ] **Step 5: Commit**

```bash
git add src/ui/data/ src/ui/sequence/ src/ui/system/ src/ui/index.ts tests/ui/data-and-sequence.test.tsx tests/ui/system-telemetry.test.tsx
git commit -m "feat(ui): add DataTable, SequenceCard, hardware telemetry cards, and pelen/ui exports"
```

---

## Wave 6 — Boundaries, Public API Snapshots, Package Verifier, Skills & Glossary

### Task 13: Boundary Tests, Public API Snapshots, Package Verifier, Skills & Glossary

**Seat:** `implementer`
**Glossary & Seams:** Enforces the full Dependency-Boundary Matrix across all 11 areas (`root`, `ai`, `themes`, `chat`, `chat/server`, `system`, `system/server`, `rpc`, `rpc/server`, `ui`, `skills`), verifies packed tarball consumers (Node/Bun server-only, React/plain, Solid + Tailwind v4), keeps every `skills/*/SKILL.md` `< 12 KB`, and synchronizes `GLOSSARY.md`.

**Files:**
- Modify: `tests/boundaries.test.ts`
- Modify: `tests/public-api.test.ts`
- Modify: `tests/ui/public-api.test.tsx`
- Modify: `scripts/verify-package.mjs`
- Modify: `skills/pelen/SKILL.md`
- Modify: `skills/pelen-themes/SKILL.md`
- Modify: `skills/pelen-ai/SKILL.md`
- Modify: `skills/pelen-chat/SKILL.md`
- Modify: `skills/pelen-ui/SKILL.md`
- Modify: `src/skills/data.ts` (regenerated via `npm run skills:write`)
- Modify: `GLOSSARY.md`

- [ ] **Step 1: Write the failing test**

Extend `tests/boundaries.test.ts` and `tests/public-api.test.ts`:
1. In `tests/boundaries.test.ts`, add `"system"`, `"system/server"`, `"rpc"`, `"rpc/server"` to `Area`, `areaOf`, `bareAllowed`, and `internalAllowed` per the exact spec matrix:
   - `system`: internal `["system"]`, bare `false`
   - `system/server`: internal `["system", "system/server"]`, bare `node:*`
   - `rpc`: internal `["rpc", "chat", "system", "themes"]`, bare `@trpc/client*`, `zod*` (plus type-only `@trpc/server` in `.ts` sources; assert zero runtime `@trpc/server`, `node:*`, `openai`, or `ai` in `dist/rpc/*.js` excluding `dist/rpc/server/`)
   - `rpc/server`: internal `["rpc", "rpc/server", "chat", "chat/server", "ai", "system", "system/server"]`, bare `@trpc/server*`, `zod*`, `node:*`
   - `ui`: add `"system"` to `internalAllowed.ui` and require `/\/(?:themes|chat|system)\/index\.js$/`; assert `dist/ui/index.js` externalizes `pelen/system`.
   - Add assertion: zero `@trpc/` or `zod` references anywhere outside `dist/rpc/`.
2. In `tests/public-api.test.ts` & `tests/ui/public-api.test.tsx`, add export contract checks for `pelen/system`, `pelen/system/server`, `pelen/rpc`, `pelen/rpc/server`, and updated exports on `pelen/ai`, `pelen/themes`, `pelen/chat`, `pelen/chat/server`, `pelen/ui`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run --project node tests/boundaries.test.ts tests/public-api.test.ts && npx vitest run --project ui tests/ui/public-api.test.tsx`
Expected: FAIL on outdated snapshots or unverified new subpaths until snapshots/verifier/skills are updated.

- [ ] **Step 3: Write minimal implementation**

1. Finalize `tests/boundaries.test.ts`, `tests/public-api.test.ts`, and `tests/ui/public-api.test.tsx` with exact updated public export lists.
2. Update `scripts/verify-package.mjs`:
   - **Server-only (Node/Bun) consumer** (zero `solid-js`/`@kobalte`): import `pelen`, `pelen/ai`, `pelen/chat/server`, `pelen/system/server`, and `pelen/rpc/server` (with `zod` & `@trpc/server`) and assert runtime smoke calls succeed.
   - **React/plain consumer** (zero `solid-js`): import `pelen/themes`, `pelen/chat`, `pelen/system`, and `pelen/rpc` (with `zod` & `@trpc/client`) and assert `tokenizeCode`, `PALETTES.gallery`, `formatGib`, and `ChatRequestSchema` work.
   - **Solid + Tailwind v4 consumer**: import `pelen/ui` (`CodeBlock`, `DataTable`, `SequenceCard`, `CpuCard`, `ICON_CATALOG`) and `pelen/ui/tailwind.css` and compile cleanly.
3. Update all 5 `skills/*/SKILL.md` files (concisely documenting editorial themes, `--syn-*` tokens, 68 icons, rich chat/media/voice, `pelen/system`, `pelen/rpc`, `defineTool`, Markdown prompts, guardrails, `defineAgent`, `UsageLedger`; keep every file strictly `< 12 KB`) and run `npm run skills:write`.
4. Update `GLOSSARY.md` with canonical entries for `ThemeGroup`, `SyntaxToken`, `MediaPart`, `AiSettingsClient`, `UsageLedger`, `BudgetPolicy`, `DefinedTool`, `DefinedAgent`, `Guardrail`, `SystemProbe`, `SystemSnapshot`, `SequenceSnapshot`, and `PelenRouter`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npm run skills:write && npm run build && npm run test && npm run verify:package`
Expected: PASS (boundaries, public API, coverage >= 90% lines / >= 85% branches, skills `< 12 KB`, and all 3 packed tarball consumer environments green).

- [ ] **Step 5: Commit**

```bash
git add tests/boundaries.test.ts tests/public-api.test.ts tests/ui/public-api.test.tsx scripts/verify-package.mjs skills/ src/skills/data.ts GLOSSARY.md
git commit -m "test(package): enforce full subpath boundaries, update API snapshots, package verifier, skills, and glossary"
```

---

## Wave 7 — Public-Specifier Dogfooding (`site/` & `demo/`)

### Task 14: Docs Site Overhaul (`site/`)

**Seat:** `implementer`
**Glossary & Seams:** Public-specifier dogfooding only (`pelen/*`, zero `../src/*`). Reuses `tokenizeCode` from `pelen/chat` and `<CodeBlock>`, `ICON_CATALOG`, and new components from `pelen/ui`.

**Files:**
- Modify: `site/src/docs/doc-prose.tsx`
- Modify: `site/src/docs/code-block.tsx`
- Create: `site/src/routes/icons.tsx`
- Create: `site/src/routes/system.tsx`
- Create: `site/src/routes/rpc.tsx`
- Create: `site/src/routes/agents.tsx`
- Modify: `site/src/routes/themes.tsx`
- Modify: `site/content/components.json`
- Modify: `site/src/registry/previews.tsx`
- Modify: `site/src/app.tsx`
- Test: `tests/site/dogfood-and-build.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/site/dogfood-and-build.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "../..");

describe("site/ docs coverage and public-specifier dogfooding", () => {
  it("lists all new first-class UI components in site/content/components.json", () => {
    const components = JSON.parse(readFileSync(resolve(root, "site/content/components.json"), "utf8")) as Array<{ name: string }>;
    const names = new Set(components.map((c) => c.name));
    for (const required of [
      "CodeBlock", "AudioPlayer", "ImageViewer", "MediaCard", "AssetGrid",
      "DataTable", "SequenceCard", "ChatActivityIndicator",
      "SystemStatusStrip", "HardwareCard", "CpuCard", "GpuCard", "RamCard", "DiskCard",
    ]) {
      expect(names.has(required), `missing ${required}`).toBe(true);
    }
  });

  it("registers /icons, /system, /rpc, and /agents routes without relative ../src/ imports", () => {
    const app = readFileSync(resolve(root, "site/src/app.tsx"), "utf8");
    expect(app).toContain("/icons");
    expect(app).toContain("/system");
    expect(app).toContain("/rpc");
    expect(app).toContain("/agents");
    expect(app).not.toMatch(/from\s+["']\.\.\/.*src\//);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run --project node tests/site/dogfood-and-build.test.ts`
Expected: FAIL because new component entries and routes do not exist in `site/` yet.

- [ ] **Step 3: Write minimal implementation**

1. Update `site/src/docs/doc-prose.tsx` and `site/src/docs/code-block.tsx`: highlight fenced code blocks using `tokenizeCode` from `pelen/chat` (styled with `--syn-*` CSS variables) and icon copy button.
2. Create `site/src/routes/icons.tsx`: searchable + category-filterable gallery over `ICON_CATALOG` from `pelen/ui` with click-to-copy JSX import snippet.
3. Update `site/src/routes/themes.tsx`: add theme group filter tabs (`All`, `Core`, `Editorial`, plus `Omarchy` if present), live swatch grid, and syntax-highlighted `<CodeBlock>` preview.
4. Add entries to `site/content/components.json` and interactive live previews in `site/src/registry/previews.tsx` for `CodeBlock`, `AudioPlayer`, `ImageViewer`, `MediaCard`, `AssetGrid`, `DataTable`, `SequenceCard`, `ChatActivityIndicator`, `SystemStatusStrip`, `HardwareCard`, `CpuCard`, `GpuCard`, `RamCard`, and `DiskCard`.
5. Create `site/src/routes/system.tsx`, `site/src/routes/rpc.tsx`, and `site/src/routes/agents.tsx` (with corresponding `site/content/{system,rpc,agents}.md` docs) documenting `pelen/system` + `pelen/system/server`, `pelen/rpc` + `pelen/rpc/server`, and `defineAgent`/`defineTool`/Prompt Templates/Guardrails/`UsageLedger`.
6. Wire routes and icon-enhanced navigation links in `site/src/app.tsx` (removing duplicate mobile `ThemeSwitcher`).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run --project node tests/site/dogfood-and-build.test.ts && npm run site:build && npx tsc --noEmit -p site/tsconfig.json`
Expected: PASS (`site/` builds cleanly including `llms.txt`, `llms-full.txt`, and skill downloads; zero TypeScript errors).

- [ ] **Step 5: Commit**

```bash
git add site/ tests/site/dogfood-and-build.test.ts
git commit -m "feat(site): add syntax-highlighted docs, Icons gallery, editorial themes, and System/RPC/Agents pages"
```

---

### Task 15: Local Demo App Overhaul (`demo/`)

**Seat:** `implementer-deep`
**Glossary & Seams:** Full public-specifier dogfooding (`pelen`, `pelen/ai`, `pelen/themes`, `pelen/chat`, `pelen/chat/server`, `pelen/system`, `pelen/system/server`, `pelen/rpc`, `pelen/rpc/server`, `pelen/ui`). Zero secret leaks in client bundles; blob URLs retained for session lifetime (revoked on session delete/unmount, never on send).

**Files:**
- Modify: `demo/package.json`
- Create: `demo/server/prompts/assistant.md`
- Create: `demo/server/agent.ts`
- Modify: `demo/server/app.ts`
- Create: `demo/client/trpc.ts`
- Create: `demo/client/pages/assets.tsx`
- Create: `demo/client/pages/telemetry.tsx`
- Create: `demo/client/pages/operations.tsx`
- Create: `demo/client/pages/icons.tsx`
- Modify: `demo/client/chat-context.tsx`
- Modify: `demo/client/attachments.ts`
- Modify: `demo/client/pages/assistant.tsx`
- Modify: `demo/client/pages/settings.tsx`
- Modify: `demo/client/app.tsx`
- Test: `demo/tests/server-trpc.test.ts`

- [ ] **Step 1: Write the failing test**

Create `demo/tests/server-trpc.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { createApp } from "../server/app.js";

describe("demo Hono + tRPC v11 full-stack server", () => {
  it("serves tRPC chat streaming, session list/get/delete, AI settings usage, and system snapshot", async () => {
    const app = createApp({});

    const sysRes = await app.request("/api/trpc/system.snapshot");
    expect(sysRes.status).toBe(200);
    expect(await sysRes.text()).toContain("cpu");

    const aiRes = await app.request("/api/trpc/aiSettings.get");
    expect(aiRes.status).toBe(200);
    expect(await aiRes.text()).toContain("providers");

    const sessionsRes = await app.request("/api/trpc/chat.listSessions");
    expect(sessionsRes.status).toBe(200);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --prefix demo install && npx vitest run demo/tests/server-trpc.test.ts`
Expected: FAIL because `demo/server/app.ts` does not yet mount `createHonoTrpcRoute`.

- [ ] **Step 3: Write minimal implementation**

1. `demo/package.json`: ensure `hono`, `zod` (`^4`), `@trpc/server` (`^11`), `@trpc/client` (`^11`) are listed alongside `"pelen": "file:.."` and add `"test": "vitest run"`.
2. `demo/server/prompts/assistant.md`: sample Markdown system prompt with frontmatter (`name: pelen-demo-assistant`) and `{{appName}}` / `{{#if liveMode}}` template blocks.
3. `demo/server/agent.ts`: load `assistant.md` via `loadPromptFile` + `renderPromptTemplate`, define typed tools with `zodChatTool` (including a sample asset generator returning `toolMediaResult` with demo images/audio and a telemetry summary tool), configure `defineAgent` with `maxLengthGuardrail`, `piiRedactGuardrail`, and `stripThinkTagsGuardrail`.
4. `demo/server/app.ts`: wire `Router` (with `memoryUsageLedger` + `BudgetPolicy` + rich mock mode returning syntax-highlighted code, media parts, and tool activity labels when no API keys are set), shared `memorySessionStore`, `createChatEngine`, `createAiSettingsService`, `createSystemSampler`, `createPelenRouter`, and `createHonoTrpcRoute` mounted on `/api/trpc/*` in Hono alongside existing `/api/chat`, `/api/chat/sessions/*`, `/api/ai/settings`, and `/api/system` routes (preserving existing CSRF/security invariants).
5. `demo/client/trpc.ts`: create typed `pelenClient` (`createPelenClient`), `chatTransport` (`trpcChatTransport`), `aiSettingsClient` (`trpcAiSettingsClient`), and `systemClient` (`trpcSystemTelemetryClient`).
6. `demo/client/app.tsx`: wrap routes in `<AppShell footerStrip={<SystemStatusStrip telemetry={telemetry} variant="bar" />} />` with icon-enhanced navigation to Dashboard, Assistant, Assets, Telemetry, Operations, Icons, Components, and Settings.
7. `demo/client/chat-context.tsx`, `demo/client/attachments.ts`, `demo/client/pages/assistant.tsx`: wire server-synced collapsible & deletable `<ChatSessionList>` (`listSessions`/`getSession`/`deleteSession`), retain user attachment blob URLs for the session lifetime (revoking only on session delete or component unmount), enable `<ChatActivityIndicator>` + live `<ChatComposer>` voice recording via `createVoiceRecorder()`.
8. Create `demo/client/pages/assets.tsx` (`AssetGrid`, `MediaCard`, `ImageViewer`, `AudioPlayer`), `demo/client/pages/telemetry.tsx` (`CpuCard`, `GpuCard`, `RamCard`, `DiskCard`), `demo/client/pages/operations.tsx` (vertical + horizontal `SequenceCard` + responsive `DataTable`), `demo/client/pages/icons.tsx` (searchable `ICON_CATALOG`), and update `demo/client/pages/settings.tsx` (`<AiSettingsPanel client={aiSettingsClient} />`).

- [ ] **Step 4: Run test to verify it passes**

Run: `npm run build && npm --prefix demo install && npm --prefix demo run build && npm --prefix demo test`
Expected: PASS (demo client & server build cleanly over public `pelen/*` specifiers and demo server tRPC tests pass).

- [ ] **Step 5: Commit**

```bash
git add demo/
git commit -m "feat(demo): overhaul demo app with tRPC v11, Hono, rich chat, telemetry, agents, and new UI showcase"
```

---

## Final Verification Gate

After all 15 tasks are committed, run the complete repository quality gate via the `verify` skill:

```bash
npm run build && npm run typecheck && npm run lint && npm run test:coverage && npm run verify:package && npm run site:build && npm --prefix demo run build && npm --prefix demo test
```

Expected:
- All 7 build targets (`ai`, `themes`, `chat`, `system`, `rpc`, `ui`, `skills`) succeed cleanly.
- `tsc --noEmit` passes for library, `site/`, and `demo/`.
- `eslint .` reports 0 errors.
- Vitest `node` + `dom` + `ui` + `vitest-axe` suites pass with `>= 90%` lines and `>= 85%` branches coverage.
- `verify:package` passes all 3 consumer environments (Node/Bun server-only, React/plain, Solid + Tailwind v4).
- `site:build` generates docs, `llms.txt`, `llms-full.txt`, and `< 12 KB` skill downloads.
- `demo/` builds and passes tests cleanly.
