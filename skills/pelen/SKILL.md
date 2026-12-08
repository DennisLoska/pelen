---
name: pelen
description: Use when installing, scaffolding, or composing a full-stack TypeScript and SolidJS AI web app with pelen across its Entry Points.
---

# pelen

`pelen` is a single-package, opinionated full-stack TypeScript + SolidJS kit for AI-enabled web applications: quota-aware LLM routing, 18 built-in themes with syntax/elevation/motion tokens, streaming SSE chat, host hardware telemetry, multimodal AI evaluation, typed tRPC v11 RPC routers, and accessible SolidJS UI components.

## When to use

Use this skill when adding `pelen` to a project, choosing which of the 13 Entry Points to import, wiring Tailwind v4 styles, or verifying package boundaries between server and browser bundles.

Load the specialized skills when diving deep into one area:
- `pelen-themes` — 18 built-in themes (3 core + 10 Omarchy + 5 editorial), Semantic Tokens, `--syn-*` syntax tokens, elevation/motion tokens, FOUC-free script, and theme runtime
- `pelen-ai` — quota-aware LLM router, providers, cooldowns, `UsageLedger`, `BudgetPolicy`, `defineTool`, `defineAgent`, Markdown prompts, guardrails, and structured outputs
- `pelen-chat` — Chat Protocol SSE events (`media`, `MediaPart`), `tokenizeCode`, `safeMediaUrl`, client transports, reducer, `createChatEngine`, Fetch/Hono handlers, and `pelen/rpc`
- `pelen-ui` — SolidJS primitives, 68 built-in icons (`ICON_CATALOG`), `<AppShell>`, rich chat/media/voice, `<CodeBlock>`, `<DataTable>`, `<SequenceCard>`, `<MetricCard>`, `<BarChart>`, `<DiffView>`, `<EvalLab>`, hardware telemetry cards, and `<AiSettingsPanel>`
- `pelen-eval` — multimodal evaluation workbench (`pelen/eval`, `pelen/eval/server`, `EvalStore`, `EvalTarget`, `EvalIngestionAdapter`, 15 scorers + `judge_panel`, Hard-Fail Invariant, AI Curation Copilot, and `<EvalLab>`)

## Install

Server-only or non-Solid apps only need `pelen` (`openai` is the sole runtime dependency; all UI and RPC packages are optional `peerDependencies`):

```bash
npm install pelen
# or: bun add pelen | pnpm add pelen | yarn add pelen
```

For SolidJS + Tailwind v4 apps using `pelen/ui`, install the optional UI `peerDependencies`:

```bash
npm install pelen solid-js @kobalte/core clsx tailwind-merge class-variance-authority
# plus tailwindcss v4 in your app build
```

For typed tRPC v11 + Zod v4 RPC (`pelen/rpc` and `pelen/rpc/server`), install the optional RPC `peerDependencies`:

```bash
npm install zod @trpc/client @trpc/server
```

## Core API

Every Entry Point is a strict public subpath export:

| Entry Point | Target | Purpose |
| --- | --- | --- |
| `pelen` / `pelen/ai` | Server (Node / Bun) | Quota-aware LLM router (`pelen()`, providers, cooldowns, `UsageLedger`, `defineTool`, `defineAgent`, prompts, guardrails) |
| `pelen/themes` | Browser / SSR / CSS | 18 themes (core, Omarchy, editorial), Semantic/Chart/Syntax/elevation/motion tokens, `initTheme`, `THEME_INLINE_SCRIPT` |
| `pelen/chat` | Isomorphic (Browser / Server) | Chat Protocol SSE framing (`MediaPart`), `tokenizeCode`, `safeMediaUrl`, `reduceChat`, `sseTransport`, `scriptedTransport` |
| `pelen/chat/server` | Server (Fetch standard) | `createChatEngine`, `createChatHandler`, `createChatSessionsHandler`, `createHonoChatRoute`, `createAiSettingsService`, `createAiSettingsHandler`, `memorySessionStore` |
| `pelen/system` | Isomorphic (Browser / Server) | Hardware telemetry types (`SystemSnapshot`), formatters (`formatGib`, `formatBytesPerSec`), `createTelemetryHistory`, `sseSystemTelemetryClient` |
| `pelen/system/server` | Server (Node / Bun) | `createNativeSystemProbe`, `createSystemSampler`, `createSystemHandler`, `createSystemSSEHandler` |
| `pelen/eval` | Isomorphic (Browser / Server) | Eval types, `safeArtifactUrl`, Eval Protocol SSE (`x-pelen-eval: 1`), `reduceEvalRun`, `computeRunMetrics`, `wilsonInterval95`, `computeConcordance`, `compareRuns`, `createEvalClient` |
| `pelen/eval/server` | Server (Node / Bun) | `memoryEvalStore`, `fileEvalStore`, `EvalTarget` helpers, `EvalIngestionAdapter`, 15 scorers (`createDefaultScorerRegistry`), `createEvalEngine`, `createEvalHandler`, `createEvalCopilotAgent` |
| `pelen/rpc` | Isomorphic (optional `zod` + `@trpc/client`) | Zod v4 schemas (`ChatRequestSchema`, `SystemSnapshotSchema`, `EvalRunSchema`), `createPelenClient`, `trpcChatTransport`, `trpcAiSettingsClient`, `trpcSystemTelemetryClient`, `trpcEvalClient`, `zodStructuredSchema` |
| `pelen/rpc/server` | Server (optional `zod` + `@trpc/server`) | `createPelenTrpc`, `createPelenRouter`, `createChatTrpcRouter`, `createAiSettingsTrpcRouter`, `createSystemTrpcRouter`, `createEvalTrpcRouter`, `createPelenFetchHandler`, `createHonoTrpcRoute`, `zodChatTool` |
| `pelen/ui` | SolidJS Browser | 64+ UI components, 68 icons (`ICON_CATALOG`), `<AppShell>`, rich chat & media, `<CodeBlock>`, `<DataTable>`, `<SequenceCard>`, `<MetricCard>`, `<BarChart>`, `<DiffView>`, `<EvalLab>`, hardware telemetry cards, `<AiSettingsPanel>` |
| `pelen/skills` | Node / Tooling | Packaged Agent Skills (`PELEN_SKILLS`, `listSkills`, `getSkill`) |

Tailwind v4 stylesheet setup in your app CSS:

```css
@import "tailwindcss";
@import "pelen/themes/tailwind.css";
@import "pelen/ui/tailwind.css";
```

Programmatic skill discovery from `pelen/skills`:

```ts
import { getSkill, listSkills } from "pelen/skills";

const catalog = listSkills();
const uiGuide = getSkill("pelen-ui");
```

Minimal full-stack wiring:

```ts
// server.ts
import { anthropic, openai, pelen } from "pelen/ai";
import { createChatHandler, memorySessionStore } from "pelen/chat/server";

const router = pelen()
  .use(openai({ defaultModel: "gpt-4o-mini" }))
  .use(anthropic({ defaultModel: "claude-3-5-sonnet-latest" }))
  .fallback("openai", "anthropic")
  .build();

export const handleChat = createChatHandler({ router, store: memorySessionStore() });
```

```tsx
// app.tsx
import { sseTransport } from "pelen/chat";
import { createPelenChat, ChatPanel } from "pelen/ui";

export function Assistant() {
  const chat = createPelenChat({ transport: sseTransport({ url: "/api/chat" }) });
  return <ChatPanel chat={chat} title="Assistant" />;
}
```

## Composition rules

- Always import from public subpath specifiers (`pelen`, `pelen/ai`, `pelen/themes`, `pelen/chat`, `pelen/chat/server`, `pelen/system`, `pelen/system/server`, `pelen/eval`, `pelen/eval/server`, `pelen/rpc`, `pelen/rpc/server`, `pelen/ui`, `pelen/skills`).
- Keep server code on `pelen/ai`, `pelen/chat/server`, `pelen/system/server`, `pelen/eval/server`, and `pelen/rpc/server`; none pulls `solid-js` or `@kobalte/core`.
- Keep `@trpc/*` and `zod` optional: non-RPC entrypoints never import them, and `pelen/rpc` client never imports `@trpc/server` at runtime.
- Keep persistence behind `CooldownStore`, `UsageLedger`, `ChatSessionStore`, `SystemProbe`, `EvalStore`, and AI settings override callbacks so your database stays decoupled.
- Load `THEME_INLINE_SCRIPT` in `<head>` and import `pelen/themes/tailwind.css` before `pelen/ui/tailwind.css`.
- Store provider API keys strictly in server environment variables; never expose secrets to browser bundles.

## Anti-patterns

- Importing `pelen/ai`, `pelen/chat/server`, `pelen/system/server`, `pelen/eval/server`, or `pelen/rpc/server` inside browser components.
- Importing `pelen/ui` in server-only or React bundles that do not install SolidJS optional `peerDependencies`.
- Deep-importing internal paths inside `pelen/dist/*` instead of documented Entry Points.
- Hardcoding hex color values in UI components instead of using `pelen/themes` Semantic Tokens and `--syn-*` syntax tokens.
- Forwarding raw upstream provider errors to chat, eval, or RPC clients instead of using `createChatHandler` / `createEvalHandler` / `toChatError` / `createPelenTrpc`.
