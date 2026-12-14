# pelen

Build full-stack AI web apps in TypeScript and SolidJS from one package. `pelen` combines a quota-aware LLM router, a unified Fetch server, streaming SSE chat, live hardware telemetry, a multimodal evaluation workbench (`@pelen/kit/eval`), an optional tRPC v11 + Zod v4 bridge, 18 built-in themes, an accessible SolidJS UI kit with 68 icons, and packaged agent skills.

Start with [Getting started](getting-started.md) to scaffold an app or mount `/api`, then explore [Server](server.md) and [Runtimes](runtimes.md) for deployment architecture.

## Entry Points

The package publishes 19 Entry Points: 15 Web-standard Core entries (including `@pelen/kit/ui` for SolidJS browser apps) and 4 Host Entry Points for Node, Bun, and Deno. See [Runtimes](https://pelen.dev/runtimes) for runtime and edge-bundle checks.

| Entry Point | Runs on | What you get |
| --- | --- | --- |
| `@pelen/kit` / `@pelen/kit/ai` | Node, Bun, Deno | Quota-aware LLM router, fallback ladders, `memoryCooldownStore`, Env Source / Credential Source resolution, `defineAgent`, `defineTool`, Markdown prompts, guardrails, and `UsageLedger`. Only runtime dependency: `openai`. |
| `@pelen/kit/ai/fs` | Node, Bun, Deno (Host Entry Point) | `fileCooldownStore`, `loadPromptFile`, `loadPromptDir`, and the `openCodeAuthFile` Credential Source. |
| `@pelen/kit/themes` | Anywhere | 18 built-in core + Omarchy + editorial themes with `--syn-*` syntax tokens, a Tailwind v4 bridge, and a FOUC-free theme runtime. Zero dependencies. |
| `@pelen/kit/server` | Node, Bun, Deno | `createPelenServer` mounts chat, sessions, AI settings, telemetry, evaluations and Custom Routes behind one `authorize` callback. |
| `@pelen/kit/chat` | Browser and server | Chat Protocol v1 (SSE), syntax tokenizer (`tokenizeCode`), media URL validation, pure `reduceChat` reducer, `sseTransport`, `scriptedTransport`, `uploadChatAttachment`, and `deleteChatAttachment`. |
| `@pelen/kit/chat/server` | Node, Bun, Deno | `createChatEngine`, `createChatHandler`, `createChatSessionsHandler`, `createChatAttachmentsHandler`, `createAiSettingsService`, `createAiSettingsHandler`, `createSSEResponse`, `memorySessionStore`, and `memoryAttachmentStore`. |
| `@pelen/kit/chat/fs` | Node, Bun, Deno (Host Entry Point) | Atomic filesystem-backed `fileAttachmentStore({ directory })`. |
| `@pelen/kit/system` / `@pelen/kit/system/server` | Browser, Node, Bun, Deno | Live CPU, RAM, GPU, and disk telemetry snapshots, probe-driven coalescing sampler, and Fetch HTTP/SSE handlers. |
| `@pelen/kit/system/native` | Node, Bun, Deno (Host Entry Point) | Native System Probe (`createNativeSystemProbe`) and `createNativeSystemSampler`. |
| `@pelen/kit/eval` / `@pelen/kit/eval/server` | Browser, Node, Bun, Deno | Multimodal evaluation datasets, 15 deterministic/technical/LLM-judge scorers, Hard-Fail Invariant, live Eval Protocol SSE, baseline comparison, Human Review concordance, and AI Curation Copilot. |
| `@pelen/kit/eval/fs` | Node, Bun, Deno (Host Entry Point) | JSON-on-disk `fileEvalStore({ dir })`. |
| `@pelen/kit/rpc` / `@pelen/kit/rpc/server` | Browser and server | Optional tRPC v11 + Zod v4 router, Fetch/Hono adapters, `zodChatTool`, `zodStructuredSchema`, and drop-in client adapters (including `trpcEvalClient`). |
| `@pelen/kit/ui` | SolidJS browser apps | 64+ accessible components built on `@kobalte/core` and Tailwind v4, 68 icons, code blocks, media gallery, telemetry cards, `ChatSidebar`, `AiSettingsPanel`, and `EvalLab`. |
| `@pelen/kit/skills` | Tooling | Packaged agent skills (`PELEN_SKILLS`, `listSkills`, `getSkill`). |
| `@pelen/kit/testing` | Node, Bun, Deno | Framework-free test kit: Test Clock, Scripted Providers (`reply.*`/`fail.*`), `createTestRouter`, `expectRoutes`, seam fakes, and `runChatTurn`. No peer dependencies. |

## Design principles

- **Strict boundaries.** Server code never pulls `solid-js` or `@kobalte/core`, and UI code never imports the router. Every Entry Point is a public subpath: Web Entry Points use Web-standard APIs, while filesystem, OS, and subprocess features live in four Host Entry Points. See [Runtimes](/runtimes) for the matrix and edge-bundle coverage.
- **Bring your own database.** Persistence sits behind small interfaces (`CooldownStore`, `UsageLedger`, `ChatSessionStore`, `ChatAttachmentStore`, `EvalStore`, and AI Settings override callbacks) with in-memory and file defaults.
- **No secret leaks.** API keys resolve on the server from an explicit `apiKey`, an Env Source (`process.env`, `Bun.env`, `Deno.env`, or Workers `env` bindings), or a Credential Source such as `openCodeAuthFile()`. Keys never enter client bundles, and raw provider errors never reach chat or eval clients.
- **Themeable by default.** Components style against Semantic Tokens (`bg-card`, `text-muted-foreground`), so all 18 built-in themes work with no extra CSS.

## Where to go next

- [Getting started](getting-started.md): scaffold the Starter App, install `@pelen/kit`, and wire the pre-paint script.
- [Server](server.md): mount features, configure `authorize`, keep the Origin Guard enabled, and adapt to your host.
- [Runtimes](runtimes.md): runtime matrix, environment resolution, Deno permissions, and Host Entry Points.
- [Themes](themes.md): 18 built-in themes, Semantic/Chart/Syntax Tokens, and the theme runtime.
- [Icons](icons.md): searchable gallery of all 68 geometric icons.
- [AI router](ai.md): providers, fallback ladders, and cooldowns.
- [Agents & tools](agents.md): `defineAgent`, `defineTool`, prompt templates, guardrails, and budgets.
- [Chat](chat.md): Chat Protocol v1, Fetch handlers, and transports.
- [System telemetry](system.md): host CPU, GPU, RAM, and disk probes and cards.
- [Evaluation Lab](eval.md): datasets, 15 scorers, Hard-Fail Invariant, live SSE runs, and `<EvalLab>`.
- [RPC](rpc.md): optional tRPC v11 + Zod v4 server and client bridge.
- [Components](components.md): every `@pelen/kit/ui` component with live previews.
- [Testing kit](testing.md): Scripted Providers, the Test Clock, seam fakes, and route assertions against the real router.
- [Skills](skills.md): agent skills for Claude Code, Codex, OpenCode, and other coding agents.
