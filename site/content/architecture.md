# Architecture

One package, five layers, and strict import boundaries enforced in CI across Node, Bun, Deno, and edge bundles.

In a full Pelen app, browser components stream over SSE or tRPC into `createPelenServer`, which applies Origin Guard and authentication before passing turns to the AI router and your providers.

## Layer boundaries

`@pelen/kit` publishes 19 Entry Points split between **15 Web-standard Core** entry points and **4 Host** entry points. Every arrow flows one way so bundlers never drag server or UI code across the wrong boundary:

| Layer | Entry Points | Boundary guarantee |
| --- | --- | --- |
| **Browser UI & Themes** | `@pelen/kit/ui`, `@pelen/kit/themes` | Never imports `@pelen/kit/ai`, server handlers, or Node built-ins. Zero runtime dependencies in `themes`. |
| **Isomorphic Protocols** | `@pelen/kit/chat`, `@pelen/kit/system`, `@pelen/kit/eval`, `@pelen/kit/rpc` | Pure types, SSE codecs, reducers, and Fetch/tRPC clients that run in both browser and server. |
| **Web-Standard Server** | `@pelen/kit`, `@pelen/kit/ai`, `@pelen/kit/server`, `@pelen/kit/chat/server`, `@pelen/kit/system/server`, `@pelen/kit/eval/server`, `@pelen/kit/rpc/server` | Built on Fetch `Request`, `Response`, and `ReadableStream`. Never pulls `solid-js`, `@kobalte/core`, or `node:*`. |
| **Host Entry Points** | `@pelen/kit/ai/fs`, `@pelen/kit/chat/fs`, `@pelen/kit/eval/fs`, `@pelen/kit/system/native` | Node, Bun, and Deno helpers for disk persistence, local credential files, and OS telemetry probes. Keep these out of edge bundles. |
| **Tooling & Testing** | `@pelen/kit/testing`, `@pelen/kit/skills` | Framework-free router test harness and packaged coding-agent skills. |

## Storage and host seams

`@pelen/kit` never couples you to SQLite, Postgres, or an ORM. Every store and host probe sits behind a small interface with a working default:

| Concern | Interface | Built-in defaults |
| --- | --- | --- |
| Provider cooldowns | `CooldownStore` | `memoryCooldownStore()`, `fileCooldownStore()` (`ai/fs`) |
| Token & spend tracking | `UsageLedger` | `memoryUsageLedger()`, `recordingUsageLedger()` (`testing`) |
| Chat conversations | `ChatSessionStore` | `memorySessionStore()` (`chat/server`) |
| Multimodal uploads | `ChatAttachmentStore` | `memoryAttachmentStore()`, `fileAttachmentStore()` (`chat/fs`) |
| Saved ladders & Disabled Models | `AiSettingsStore` | `memoryAiSettingsStore()` (`chat/server`) |
| Evaluation runs | `EvalStore` | `memoryEvalStore()`, `fileEvalStore()` (`eval/fs`) |
| Host telemetry | `SystemProbe` | `createNativeSystemProbe()` (`system/native`) |

## Security and secret isolation

1. **Server-side credential resolution.** API keys resolve only on the server from an explicit `apiKey`, an Env Source (`process.env`, `Bun.env`, `Deno.env`, or Workers `env` bindings), or a Credential Source such as `openCodeAuthFile()`.
2. **Sanitized client surfaces.** Settings and telemetry endpoints report readiness (`ready`, `cooldown`, `unconfigured`), never raw key values. Raw provider error bodies stay on the server via `onError` and never leak into SSE chat streams.
3. **Unified HTTP boundary.** `createPelenServer` applies the Origin Guard to every matched route (including public routes) and runs one `authorize(req)` callback to isolate sessions, uploads, and AI settings per principal.

## Next steps

- Try copy-paste setups in [Recipes](recipes.md).
- Read [Server](server.md) for the request lifecycle and security defaults, or [Runtimes](runtimes.md) for the full 19-Entry-Point compatibility matrix.
