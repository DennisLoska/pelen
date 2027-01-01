# pelen

Build full-stack AI web apps in TypeScript and SolidJS from one modular package: multi-provider LLM routing, a Fetch server, streaming chat, 20 built-in themes, and accessible UI.

## Entry Points

The package publishes 20 Entry Points: 16 Web-standard Core entries (including `@pelen/kit/ui` for SolidJS browser apps) and 4 Host Entry Points for Node, Bun, and Deno. See [Runtimes](runtimes.md) for runtime and edge-bundle checks.

| Entry Point | Runs on | What you get |
| --- | --- | --- |
| `@pelen/kit` / `@pelen/kit/ai` | Web Core (Node, Bun, Deno, edge) | Quota-aware LLM router, fallback ladders, `memoryCooldownStore`, Env Source / Credential Source resolution, `defineAgent`, `defineTool`, Markdown prompts, guardrails, and `UsageLedger`. Only runtime dependency: `openai`. |
| `@pelen/kit/ai/fs` | Host (Node, Bun, Deno) | `fileCooldownStore`, `loadPromptFile`, `loadPromptDir`, and the `openCodeAuthFile` Credential Source. |
| `@pelen/kit/themes` | Web Core (anywhere) | 20 built-in core + Omarchy + editorial themes with `--syn-*` syntax tokens, a Tailwind v4 bridge, and a FOUC-free theme runtime. Zero dependencies. |
| `@pelen/kit/server` | Web Core (Node, Bun, Deno, edge) | `createPelenServer` mounts chat, sessions, AI settings, telemetry, evaluations, and Custom Routes behind one `authorize` callback. |
| `@pelen/kit/chat` | Web Core (browser & server) | Chat Protocol v1 (SSE), syntax tokenizer (`tokenizeCode`), media URL validation, pure `reduceChat` reducer, `sseTransport`, `scriptedTransport`, `uploadChatAttachment`, and `deleteChatAttachment`. |
| `@pelen/kit/chat/server` | Web Core (Node, Bun, Deno, edge) | `createChatEngine`, `createChatHandler`, `createChatSessionsHandler`, `createChatAttachmentsHandler`, `createAiSettingsService`, `createAiSettingsHandler`, `createSSEResponse`, `memorySessionStore`, and `memoryAttachmentStore`. |
| `@pelen/kit/chat/fs` | Host (Node, Bun, Deno) | Atomic filesystem-backed `fileAttachmentStore({ directory })`. |
| `@pelen/kit/system` / `@pelen/kit/system/server` | Web Core (browser & server) | Live CPU, RAM, GPU, and disk telemetry snapshots, probe-driven coalescing sampler, and Fetch HTTP/SSE handlers. |
| `@pelen/kit/system/native` | Host (Node, Bun, Deno) | Native System Probe (`createNativeSystemProbe`) and `createNativeSystemSampler`. |
| `@pelen/kit/eval` / `@pelen/kit/eval/server` | Web Core (browser & server) | Multimodal evaluation datasets, 15 deterministic/technical/LLM-judge scorers, Hard-Fail Invariant, live Eval Protocol SSE, baseline comparison, Human Review concordance, and AI Curation Copilot. |
| `@pelen/kit/eval/fs` | Host (Node, Bun, Deno) | JSON-on-disk `fileEvalStore({ dir })`. |
| `@pelen/kit/media` | Web Core (browser & server) | One versioned Zod v4 schema for the metadata of images, stickers, backdrops, video, audio, and text, with lossless import, embedding text, and sidecar names. |
| `@pelen/kit/rpc` / `@pelen/kit/rpc/server` | Web Core (browser & server) | Optional tRPC v11 + Zod v4 router, Fetch/Hono adapters, `zodChatTool`, `zodStructuredSchema`, and drop-in client adapters (including `trpcEvalClient`). |
| `@pelen/kit/ui` | Web Core (SolidJS browser) | 80+ accessible components built on `@kobalte/core` and Tailwind v4, 68 icons, code blocks, media gallery, telemetry cards, `ChatSidebar`, `AiSettingsPanel`, and `EvalLab`. |
| `@pelen/kit/skills` | Web Core (anywhere) | Packaged agent skills (`PELEN_SKILLS`, `listSkills`, `getSkill`). |
| `@pelen/kit/testing` | Web Core (Node, Bun, Deno, edge) | Framework-free test kit: Test Clock, Scripted Providers (`reply.*`/`fail.*`), `createTestRouter`, `expectRoutes`, seam fakes, and `runChatTurn`. No peer dependencies. |

## Design principles

- **Strict boundaries.** Server code never pulls `solid-js` or `@kobalte/core`, UI code never imports the router, and host-only APIs stay isolated in four Host Entry Points.
- **Bring your own database.** Persistence sits behind small interfaces (`CooldownStore`, `UsageLedger`, `ChatSessionStore`, `ChatAttachmentStore`, `EvalStore`, and AI Settings override callbacks) with in-memory and file defaults.
- **No secret leaks.** API keys resolve only on the server from an explicit `apiKey`, an Env Source (`process.env`, `Bun.env`, `Deno.env`, or Workers `env` bindings), or a Credential Source such as `openCodeAuthFile()`. Keys never enter client bundles, and raw provider errors never reach clients.
- **Themeable by default.** Components style against Semantic Tokens (`bg-card`, `text-muted-foreground`), so all 20 built-in themes work with no extra CSS.

## Where to go next

- **Learn:** [Getting started](getting-started.md), [Why Pelen](why-pelen.md), [Architecture](architecture.md), [Recipes](recipes.md), [Agent skills](skills.md).
- **Reference:** [AI router](ai.md), [Agents & tools](agents.md), [Chat](chat.md), [Server](server.md), [Themes](themes.md), [Icons](icons.md), [System telemetry](system.md), [Evaluation Lab](eval.md), [Media metadata](media.md), [RPC](rpc.md), [Testing kit](testing.md), [Runtimes](runtimes.md), [Components](components.md).
