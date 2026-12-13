# pelen

`pelen` is an open-source, opinionated full-stack TypeScript + SolidJS kit for building AI-enabled web apps quickly. One package gives you a quota-aware LLM router with declarative agents and guardrails, 18 built-in core, Omarchy, and editorial themes, a streaming chat protocol with a Fetch-standard server handler, live system telemetry, a multimodal evaluation workbench (`@pelen/kit/eval`), an optional tRPC v11 + Zod v4 bridge, an accessible SolidJS UI kit with 68 icons, and agent skills that teach coding agents how to use all of it.

## Entry Points

The package has 18 Entry Points. The 15 web Entry Points use Web-standard APIs. They include `@pelen/kit/ui`, which runs in SolidJS browser apps. Three Host Entry Points require Node, Bun or Deno. See [Runtimes](https://pelen.dev/runtimes) for the checks that cover each entry.

| Entry Point | Runs on | What you get |
| --- | --- | --- |
| `@pelen/kit` / `@pelen/kit/ai` | Node, Bun, Deno | Quota-aware LLM router, fallback ladders, `memoryCooldownStore`, Env Source / Credential Source resolution, `defineAgent`, `defineTool`, Markdown prompts, guardrails, and `UsageLedger`. Only runtime dependency: `openai`. |
| `@pelen/kit/ai/fs` | Node, Bun, Deno (Host Entry Point) | `fileCooldownStore`, `loadPromptFile`, `loadPromptDir`, and the `openCodeAuthFile` Credential Source. |
| `@pelen/kit/themes` | Anywhere | 18 built-in core + Omarchy + editorial themes with `--syn-*` syntax tokens, a Tailwind v4 bridge, and a FOUC-free theme runtime. Zero dependencies. |
| `@pelen/kit/server` | Node, Bun, Deno | `createPelenServer` mounts chat, sessions, AI settings, telemetry, evaluations and Custom Routes behind one `authorize` callback. |
| `@pelen/kit/chat` | Browser and server | Chat Protocol v1 (SSE), syntax tokenizer (`tokenizeCode`), media URL validation, pure `reduceChat` reducer, `sseTransport`, and `scriptedTransport`. |
| `@pelen/kit/chat/server` | Node, Bun, Deno | `createChatEngine`, `createChatHandler`, `createAiSettingsService`, `createAiSettingsHandler`, `createSSEResponse`, and `memorySessionStore`. |
| `@pelen/kit/system` / `@pelen/kit/system/server` | Browser, Node, Bun, Deno | Live CPU, RAM, GPU, and disk telemetry snapshots, probe-driven coalescing sampler, and Fetch HTTP/SSE handlers. |
| `@pelen/kit/system/native` | Node, Bun, Deno (Host Entry Point) | Native System Probe (`createNativeSystemProbe`) and `createNativeSystemSampler`. |
| `@pelen/kit/eval` / `@pelen/kit/eval/server` | Browser, Node, Bun, Deno | Multimodal evaluation datasets, 15 deterministic/technical/LLM-judge scorers, Hard-Fail Invariant, live Eval Protocol SSE, baseline comparison, Human Review concordance, and AI Curation Copilot. |
| `@pelen/kit/eval/fs` | Node, Bun, Deno (Host Entry Point) | JSON-on-disk `fileEvalStore({ dir })`. |
| `@pelen/kit/rpc` / `@pelen/kit/rpc/server` | Browser and server | Optional tRPC v11 + Zod v4 router, Fetch/Hono adapters, `zodChatTool`, `zodStructuredSchema`, and drop-in client adapters (including `trpcEvalClient`). |
| `@pelen/kit/ui` | SolidJS browser apps | 64+ accessible components built on `@kobalte/core` and Tailwind v4, 68 icons, code blocks, media gallery, telemetry cards, `ChatSidebar`, `AiSettingsPanel`, and `EvalLab`. |
| `@pelen/kit/skills` | Tooling | Packaged agent skills (`PELEN_SKILLS`, `listSkills`, `getSkill`). |
| `@pelen/kit/testing` | Node, Bun, Deno | Framework-free test kit: Test Clock, Scripted Providers (`reply.*`/`fail.*`), `createTestRouter`, `expectRoutes`, seam fakes, and `runChatTurn`. No peer dependencies. |

## Design principles

- **Strict boundaries.** Server code never pulls `solid-js` or `@kobalte/core`; the UI never imports the router. Every Entry Point is a public subpath export. Web Entry Points use Web-standard APIs. Filesystem, OS and subprocess features live in three Host Entry Points. See [Runtimes](/runtimes) for the matrix and edge bundle coverage.
- **Bring your own database.** Persistence sits behind small interfaces (`CooldownStore`, `UsageLedger`, `ChatSessionStore`, `EvalStore`, AI Settings override callbacks) with in-memory and file defaults.
- **No secret leaks.** API keys are resolved on the server from an explicit `apiKey`, an Env Source (`process.env`, `Bun.env`, `Deno.env` or Workers `env` bindings) or a Credential Source such as `openCodeAuthFile()`. Keys are never embedded in client bundles, and raw provider errors are never forwarded to chat or eval clients.
- **Themeable by default.** Every component uses Semantic Tokens such as `bg-card` and `text-muted-foreground`, so all 18 built-in themes work without extra CSS.

## Where to go next

- [Getting started](getting-started.md) covers the Starter App, installation and the pre-paint script.
- [Server](server.md) covers routing, authentication, the Origin Guard and runtime adapters.
- [Themes](themes.md): 18 palettes, semantic/chart/syntax tokens, and the theme runtime.
- [Icons](icons.md): searchable gallery of all 68 geometric icons.
- [AI router](ai.md): providers, fallback ladders, and cooldowns.
- [Agents & tools](agents.md): `defineAgent`, `defineTool`, prompt templates, guardrails, and budgets.
- [Chat](chat.md): the protocol, the server handler, and transports.
- [System telemetry](system.md): host CPU, GPU, RAM, and disk probes and cards.
- [Evaluation Lab](eval.md): datasets, 15 scorers, Hard-Fail Invariant, live SSE runs, and `<EvalLab>`.
- [RPC](rpc.md): optional tRPC v11 + Zod v4 server and client bridge.
- [Components](components.md): every `@pelen/kit/ui` component with live previews.
- [Testing kit](testing.md): Scripted Providers, the Test Clock, seam fakes, and route assertions against the real router.
- [Skills](skills.md): agent skills for Claude Code, Codex, OpenCode, and others.
