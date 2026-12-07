---
name: pelen
description: Use when installing, scaffolding, or composing a full-stack TypeScript and SolidJS AI web app with pelen across its Entry Points.
---

# pelen

`pelen` is a single-package, opinionated full-stack TypeScript + SolidJS kit for AI-enabled web applications: quota-aware LLM routing, zero-dependency themes, streaming SSE chat, and accessible SolidJS UI components.

## When to use

Use this skill when adding `pelen` to a project, choosing which Entry Points to import, wiring Tailwind v4 styles, or verifying package boundaries between server and browser bundles.

Load the specialized skills when diving deep into one area:
- `pelen-themes` — 13 built-in core + Omarchy palettes, Semantic Tokens, FOUC-free script, and theme runtime
- `pelen-ai` — quota-aware LLM router, providers, cooldowns, and structured outputs
- `pelen-chat` — Chat Protocol SSE events, client transports, reducer, and Fetch server handlers
- `pelen-ui` — SolidJS primitives, `<AppShell>`, chat drawer/panel, and AI settings UI

## Install

Server-only or non-Solid apps only need `pelen` (`openai` is the sole runtime dependency; all UI packages are optional `peerDependencies`):

```bash
npm install pelen
# or: bun add pelen | pnpm add pelen | yarn add pelen
```

For SolidJS + Tailwind v4 apps using `pelen/ui`, also install the optional UI `peerDependencies`:

```bash
npm install pelen solid-js @kobalte/core clsx tailwind-merge class-variance-authority
# plus tailwindcss v4 in your app build
```

## Core API

Every Entry Point is a strict public subpath export:

| Entry Point | Target | Purpose |
| --- | --- | --- |
| `pelen` / `pelen/ai` | Server (Node / Bun) | Quota-aware LLM router (`pelen()`, providers, cooldown stores) |
| `pelen/themes` | Browser / SSR / CSS | 13 core + Omarchy theme palettes, Semantic Tokens, `initTheme`, `THEME_INLINE_SCRIPT` |
| `pelen/chat` | Isomorphic (Browser / Server) | Chat Protocol SSE framing, `reduceChat`, `sseTransport`, `scriptedTransport` |
| `pelen/chat/server` | Server (Fetch standard) | `createChatHandler`, `createHonoChatRoute`, `createAiSettingsHandler`, `memorySessionStore` |
| `pelen/ui` | SolidJS Browser | 25 UI primitives, `<AppShell>`, `<ChatSidebar>`, `<ChatPanel>`, `<AiSettingsPanel>` |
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

- Always import from public subpath specifiers (`pelen`, `pelen/ai`, `pelen/themes`, `pelen/chat`, `pelen/chat/server`, `pelen/ui`, `pelen/skills`).
- Keep server code on `pelen/ai` and `pelen/chat/server`; neither pulls `solid-js` or `@kobalte/core`.
- Keep persistence behind `CooldownStore`, `ChatSessionStore`, and AI settings override callbacks so your database stays decoupled.
- Load `THEME_INLINE_SCRIPT` in `<head>` and import `pelen/themes/tailwind.css` before `pelen/ui/tailwind.css`.
- Store provider API keys strictly in server environment variables; never expose secrets to browser bundles.

## Anti-patterns

- Importing `pelen/ai` or `pelen/chat/server` inside browser components.
- Importing `pelen/ui` in server-only or React bundles that do not install SolidJS optional `peerDependencies`.
- Deep-importing internal paths inside `pelen/dist/*` instead of documented Entry Points.
- Hardcoding hex color values in UI components instead of using `pelen/themes` Semantic Tokens.
- Forwarding raw upstream provider errors to chat clients instead of using `createChatHandler` / `toChatError`.
