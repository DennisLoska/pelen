# Why Pelen

Build AI web apps in TypeScript without gluing together separate SDKs, custom SSE parsers, and brittle failover logic.

Most AI stacks start fast and stall at the seams: one SDK for OpenAI, another for Anthropic, hand-rolled SSE framing, dark-mode flashes, and no settings UI when a provider hits a rate limit. `@pelen/kit` replaces that glue in one TypeScript package.

## What makes it different

- **Working starter in one command.** `npx @pelen/kit create my-app` boots a SolidJS + Hono app with streaming chat, session history, file uploads, 20 built-in themes, and live fallback controls, runnable offline with no API keys.
- **One package, strict boundaries.** Server entry points never pull `solid-js` or `@kobalte/core`, UI code never sees API keys, and non-RPC apps never install `zod` or `@trpc/*`. `openai` is the sole hard dependency.
- **Multi-provider failover and cooldowns.** Put OpenAI, Anthropic, Gemini, OpenCode Go, or local LM Studio on a fallback ladder. On `429` or timeout, the router cools down the failing provider and skips it until recovery.
- **Database-agnostic seams.** Sessions, attachments, cooldowns, usage ledgers, eval runs, and AI overrides sit behind small TypeScript interfaces with memory and file defaults. Swap in SQLite, Postgres, Drizzle, or Redis anytime.
- **Zero vendor lock-in.** MIT-licensed and built on Web-standard `Request`, `Response`, and `ReadableStream`. Run on Node, Bun, or Deno, bundle Web Entry Points for edge runtimes, or use `@pelen/kit/themes` and `@pelen/kit/chat` in React or plain HTML.
- **Deterministic router testing.** `@pelen/kit/testing` drives the real router with scripted providers and a virtual clock, letting you assert fallback order, cooldown expiry, stream cuts, and chat turns in milliseconds with no network.

## Pick only the layer you need

| If you are building... | Start with |
| --- | --- |
| A brand-new full-stack AI app | `npx @pelen/kit create my-app` ([Getting started](getting-started.md)) |
| An AI backend in Node, Bun, Deno, or Hono | `@pelen/kit/ai` + `@pelen/kit/server` ([Server](server.md)) |
| A SolidJS interface with chat & AI settings | `@pelen/kit/ui` + `@pelen/kit/themes` ([Components](components.md)) |
| A React or plain HTML app needing palettes or SSE chat | `@pelen/kit/themes` + `@pelen/kit/chat` ([Recipes](recipes.md), [Chat](chat.md)) |
| An offline regression harness for prompts and models | `@pelen/kit/eval` + `@pelen/kit/testing` ([Evaluation Lab](eval.md)) |

## Next steps

- Follow [Getting started](getting-started.md) to scaffold the starter app or mount Pelen into an existing project.
- Read [Architecture](architecture.md) to see how the 19 Entry Points connect end to end.
- Browse [Recipes](recipes.md) for copy-paste patterns you can drop into an existing codebase.
