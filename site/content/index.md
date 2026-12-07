# pelen

`pelen` is an open-source, opinionated full-stack TypeScript + SolidJS kit for building AI-enabled web apps quickly. One package gives you a quota-aware LLM router, 13 built-in core and Omarchy themes, a streaming chat protocol with a Fetch-standard server handler, an accessible SolidJS UI kit, and agent skills that teach coding agents how to use all of it.

## Entry Points

| Entry Point | Runs on | What you get |
| --- | --- | --- |
| `pelen` / `pelen/ai` | Node, Bun | Quota-aware LLM router: provider ladders, automatic fallback, cooldown stores, streaming, and structured output. Only runtime dependency: `openai`. |
| `pelen/themes` | Anywhere | 13 built-in core + Omarchy themes as CSS custom properties, a Tailwind v4 bridge, and a FOUC-free theme runtime. Zero dependencies. |
| `pelen/chat` | Browser and server | Chat Protocol v1 (SSE), parser and encoder, the pure `reduceChat` reducer, `sseTransport`, and `scriptedTransport`. |
| `pelen/chat/server` | Node, Bun, any Fetch runtime | `createChatHandler`, `createAiSettingsHandler`, `createSSEResponse`, and `memorySessionStore`, wired to `pelen/ai`. |
| `pelen/ui` | SolidJS browser apps | 40+ accessible components built on `@kobalte/core` and Tailwind v4, including `AppShell`, `ChatSidebar`, `ChatPanel`, and `AiSettingsPanel`. |
| `pelen/skills` | Tooling | Packaged agent skills (`PELEN_SKILLS`, `listSkills`, `getSkill`). |

## Design principles

- **Strict boundaries.** Server code never pulls `solid-js` or `@kobalte/core`; the UI never imports the router. Every Entry Point is a public subpath export.
- **Bring your own database.** Persistence sits behind small interfaces (`CooldownStore`, `ChatSessionStore`, AI Settings override callbacks) with in-memory and file defaults.
- **No secret leaks.** API keys are read from server environment variables only, and raw provider errors are never forwarded to chat clients.
- **Themeable by default.** Every component uses Semantic Tokens such as `bg-card` and `text-muted-foreground`, so all 13 built-in themes work without extra CSS.

## Where to go next

- [Getting started](getting-started.md): install and wire Tailwind v4 and the pre-paint script.
- [Themes](themes.md): palettes, tokens, and the theme runtime.
- [AI router](ai.md): providers, fallback ladders, and cooldowns.
- [Chat](chat.md): the protocol, the server handler, and transports.
- [Components](components.md): every `pelen/ui` component with live previews.
- [Skills](skills.md): agent skills for Claude Code, Codex, OpenCode, and others.
