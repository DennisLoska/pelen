# AGENTS.md — `pelen`

## North Star

`pelen` is an open-source, opinionated full-stack TypeScript + SolidJS kit designed for rapid development of AI-enabled web applications. Installing `pelen` gives an application ready-made themes, accessible SolidJS + `@kobalte/core` + Tailwind v4 UI primitives, an `<AppShell>`, a floating chat launcher + horizontally resizable chat sidebar, a Telos-inspired single-row chat composer (with file upload and microphone input hooks), Lothendil-inspired AI Settings components, a streaming chat SSE protocol + Fetch-standard server handler, and the quota-aware `pelen/ai` LLM router — all working seamlessly together while remaining clean, composable, and open-sourceable.

## Core Architectural Rules

1. **Single package, strict subpath boundaries.** Root `package.json` publishes `pelen` with subpath Entry Points:
   - `pelen` / `pelen/ai` — quota-aware LLM router (migrated from `kerf`; only hard runtime dependency is `openai`).
   - `pelen/themes` — zero-dependency Tokyo Night / Rosé Pine / Light CSS custom properties, Tailwind v4 bridge, and FOUC-free theme runtime.
   - `pelen/chat` — isomorphic chat SSE protocol, parser/encoder, pure `reduceChat` reducer, `sseTransport`, `scriptedTransport`.
   - `pelen/chat/server` — Fetch-standard `createChatHandler`, `createAiSettingsHandler`, `createSSEResponse`, and `memorySessionStore` wired to `pelen/ai`.
   - `pelen/ui` — SolidJS 1.9 + `@kobalte/core` + Tailwind v4 UI kit (`solid-js`, `@kobalte/core`, `clsx`, `tailwind-merge`, `class-variance-authority` are optional `peerDependencies`).
   - `pelen/skills` — packaged agent skills (`skills/`) teaching coding agents how to install and compose `pelen` correctly.
2. **Import-direction invariants** (enforced by `tests/boundaries.test.ts`):
   - `src/ai` never imports `themes`, `chat`, `ui`, or `skills`.
   - `src/themes` has zero internal or external imports.
   - `src/chat` (client) is isomorphic: zero `ai` or Node-only imports.
   - `src/chat/server` imports only `chat` and `ai` (never `ui`).
   - `src/ui` imports only `themes`, `chat` (client), and UI optional peers (never `ai` or `chat/server`).
   - Server-only and React consumers MUST never pull `solid-js` or `@kobalte/core`.
3. **Database-agnostic seams.** Never couple `pelen` to SQLite, Postgres, Drizzle, or any ORM. Persistence sits behind clean interfaces (`CooldownStore`, `ChatSessionStore`, AI override callbacks) with in-memory/file defaults.
4. **Zero secret leaks.** API keys (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, OpenCode Go credentials) are read strictly from environment variables on the server at runtime. Never commit keys, never embed keys in `site/` or `demo/` client bundles, and never forward raw provider error bodies to chat clients.
5. **Public-specifier dogfooding.** `site/` (GitHub Pages docs) and `demo/` (local evaluation baseline with its own `demo/package.json`) import only public `pelen/*` specifiers, never `../src/*`.
6. **Keep `skills/` and `GLOSSARY.md` synchronized.** Whenever public Entry Points, theme tokens, chat events, or UI components change, update `skills/` (so `pelen/skills` and docs downloads stay accurate) and `GLOSSARY.md`.

## Key Commands

- `npm run typecheck` — TypeScript check across library and site
- `npm run lint` — ESLint across library, tests, site, and demo
- `npm run test` — Build + full Vitest suite (`node` + `jsdom`/Solid projects)
- `npm run build` — Build `dist/` (`ai`, `themes`, `chat`, `ui`, `skills`)
- `npm run verify:package` — Pack tarball and verify server-only (Node/Bun), React/plain, and Solid/TW4 consumers
- `npm run site:build` — Build the GitHub Pages docs site (including `llms.txt`, `llms-full.txt`, and skill downloads)
- `npm run demo` — Run the local evaluation baseline (`demo/` with its own `demo/package.json`)
