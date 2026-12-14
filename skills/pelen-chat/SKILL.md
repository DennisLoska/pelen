---
name: pelen-chat
description: Use when implementing streaming SSE or tRPC chat endpoints, MediaPart or CustomPart events, code highlighting, session stores, AI settings services, or client chat transports with @pelen/kit/chat, @pelen/kit/chat/server, and @pelen/kit/rpc.
---

# @pelen/kit/chat & @pelen/kit/chat/server

`@pelen/kit/chat` defines the isomorphic Chat Protocol (SSE framing, 11 Chat Events including `media`/`custom`, pure reducer, `tokenizeCode`, `safeMediaUrl`, client transports). `@pelen/kit/chat/server` provides `createChatEngine`, `createChatHandler`, `createChatSessionsHandler`, `createAiSettingsService`, `createAiSettingsHandler`, `createUsageService`, `createUsageHandler`, and Hono adapters on `@pelen/kit/ai`. `@pelen/kit/rpc` and `@pelen/kit/rpc/server` add optional tRPC v11 + Zod v4 routers.

## When to use

Use for `/api/chat`, `/api/chat/sessions`, `/api/ai/settings`, `/api/ai/usage`, or `/api/trpc`, Hono/Fetch servers, `ChatSessionStore`, `MediaPart`/`CustomPart` tool outputs, syntax highlighting, or `scriptedTransport` previews.

API reference: `https://pelen.dev/docs/api/chat.md` and `https://pelen.dev/docs/api/chat-server.md`.

## Install

```bash
npm install @pelen/kit
# optional for @pelen/kit/rpc and @pelen/kit/rpc/server:
npm install zod @trpc/client @trpc/server
```

`@pelen/kit/chat` is isomorphic (zero deps); `@pelen/kit/chat/server` uses Web-standard APIs on Node, Bun and Deno. On Bun use `Bun.serve({ idleTimeout: 30, fetch })` (default 10 s < 15 s heartbeat). Use Node.js on Vercel; see https://pelen.dev/runtimes for Cloudflare Workers and coverage.

## Core API

### Chat Protocol (`@pelen/kit/chat`)

Header: `x-pelen-chat: 1` (`CHAT_PROTOCOL_HEADER`, `CHAT_PROTOCOL_VERSION`).

All 11 Chat Event `type` variants

1. `session` — `{ type: "session", sessionId, messageId }`
2. `status` — `{ type: "status", phase, label? }`
3. `delta` — `{ type: "delta", text }`
4. `reasoning` — `{ type: "reasoning", text }`
5. `tool_call` — `{ type: "tool_call", id, name, args, activityLabel? }`
6. `tool_result` — `{ type: "tool_result", id, ok, summary?, result? }`
7. `media` — `{ type: "media", media: MediaPart }` (`kind: "image" | "video" | "audio"`, validated `url`, optional metadata)
8. `custom` — `{ type: "custom", part: CustomPart }`
9. `done` — `{ type: "done", finishReason, route?, usage? }` (`ChatUsage`/`isChatUsage`: `cachedInputTokens`, `estimatedCostUsd`, `costIncomplete`; `reduceChat` rolls into `ChatState.sessionUsage`, opt-in `showUsage` on `<ChatPanel>`/`<ChatSidebar>`)
10. `aborted` — `{ type: "aborted" }`
11. `error` — `{ type: "error", code, message, retryable }`

`CustomPart` (`{ type: "custom", id, kind, data }`): `id` 1–200 ASCII; `kind` ≤ 128 ASCII dot-separated (`demo.job`); ≤ 64 KiB JSON, depth ≤ 16, ≤ 4,096 values; rejects cycles, non-finite numbers, and prototype keys. Max 64 IDs/message; same-ID + same-kind updates in place.

Client transports, reducer, syntax highlighting, and media URL sanitization:

```ts
import { aiSettingsLadderEndpoints, initialChatState, reduceChat, safeMediaUrl, scriptedReply, scriptedTransport, sseTransport, streamChat, tokenizeCode } from "@pelen/kit/chat";

const live = sseTransport({ url: "/api/chat" });
const ladderUrls = aiSettingsLadderEndpoints("/api/ai/settings"); // { ladder, models }
const demo = scriptedTransport({ script: scriptedReply("Hello!", { chunkSize: 6 }), speed: 1 });
const tokens = tokenizeCode("const ok = true;", "ts");
const safeUrl = safeMediaUrl("https://cdn.example.com/plot.png"); // rejects javascript:/data:text/html

let state = initialChatState();
for await (const event of streamChat({ message: { content: "Hi" } }, { transport: live, signal: new AbortController().signal })) {
  state = reduceChat(state, event);
}
```

### Mount a Pelen Server

```ts
import { openai, pelen } from "@pelen/kit/ai";
import { aiSettingsFeature, chatFeature, createPelenServer } from "@pelen/kit/server";

const router = pelen().use(openai({ defaultModel: "gpt-6-luna" })).build();
// Local development only
export const server = createPelenServer({ router, chat: chatFeature(), settings: aiSettingsFeature() });
```

Mount `server.fetch` at `/api` (prefix intact); Base Path matches percent-decoded segments (encoded separators/malformed stay invalid). `chatFeature` shares one engine with sessions unless `sessions: false`, honoring overrides and `aiSettingsFeature({ ladder: true | { store } })` Ladder Overrides unless `route`/`resolveRouting`/`agent.route` is set. Omitting `authorize` runs open (`ctx: undefined`); configured `authorize` rejects `null`/`undefined` (401); `public: true` Custom Routes skip `authorize` while Origin Guard still applies. Scope `memorySessionStore({ principal })`, `AiLadderStore<Ctx>`, and overrides per principal.

### Origin Guard

With `csrf.allowedHosts`, Origin Guard checks `req.url` and `Host` (ignoring `X-Forwarded-Host`) on all methods (`GET`/`HEAD`/`OPTIONS` too): host-only matches any port, `host:port` matches HTTP `80`/HTTPS `443`, case-insensitive, bracketed IPv6, `[]` rejects all, invalid entries/wildcards/schemes throw `TypeError`; proxies must preserve original `Host`. Safe methods then pass; unsafe methods check exact `csrf.allowedOrigins`, `Sec-Fetch-Site` (`same-origin`/`none`), or `Origin` + URL/`Host` (403). Host owns CORS; `csrf: false` disables both checks.

### Advanced: low-level handlers

Enforce CSRF yourself. Direct handlers (`createChatHandler`, `createChatSessionsHandler`, `createAiSettingsHandler`, `createAiSettingsLadderHandlers`, `createUsageHandler`) accept anonymous requests when `authorize` is omitted and reject `null`/`undefined` (401) when configured. AI Settings handlers return sanitized HTTP 499 (`cache-control: no-store`) and skip `onError` on confirmed client disconnect or already-aborted requests, while internal aborts on active requests follow normal error handling. Share one `ChatEngine` with `createChatSessionsHandler({ engine })` so deletion aborts active turns:

```ts
import { openai, pelen } from "@pelen/kit/ai";
import { createAiSettingsHandler, createAiSettingsLadderHandlers, createAiSettingsService, createChatEngine, createChatHandler, createChatSessionsHandler, createHonoChatRoute, createUsageHandler, createUsageService, memoryLadderStore, memorySessionStore, type ChatSessionStore, type ChatTool } from "@pelen/kit/chat/server";

type Principal = { userId: string };
declare function verifySession(req: Request): Promise<{ id: string; role: "user" | "admin" } | null>;
declare function loadOverride(id: string): { provider: string; model: string } | null;
declare function saveOverride(id: string, next: { provider: string; model: string } | null): void;

const router = pelen().use(openai({ defaultModel: "gpt-6-luna" })).build();
const store: ChatSessionStore<Principal> = memorySessionStore({ principal: (c) => c.userId });
export const aiSettings = createAiSettingsService<Principal>({ router, getOverride: (c) => loadOverride(c.userId), setOverride: (c, n) => saveOverride(c.userId, n), ladderStore: memoryLadderStore<Principal>() });
export const usage = createUsageService<Principal>({ router, resolveQuery: (c, q) => ({ ...q, tags: { user: c.userId } }) });
const tool: ChatTool<Principal> = { name: "lookup_status", parameters: { type: "object", properties: {} }, execute: async () => ({ ok: true }) };
const engine = createChatEngine<Principal>({ router, store, tools: [tool], maxToolSteps: 6, resolveRouting: aiSettings.ladder!.resolveRouting, usageAttribution: (c, { sessionId }) => ({ scope: "chat", sessionId, tags: { user: c.userId } }) });
const auth = async (req: Request) => { const u = await verifySession(req); return u ? { userId: u.id } : null; };
const adminAuth = async (req: Request) => { const u = await verifySession(req); return u?.role === "admin" ? { userId: u.id } : null; };

export const handleChat = createChatHandler({ engine, authorize: auth });
export const honoChat = createHonoChatRoute({ engine, authorize: auth });
export const handleSessions = createChatSessionsHandler({ engine, authorize: auth });
export const handleAiSettings = createAiSettingsHandler({ service: aiSettings, authorize: adminAuth });
export const handleAiSettingsLadder = createAiSettingsLadderHandlers({ service: aiSettings, authorize: adminAuth });
export const handleUsage = createUsageHandler({ service: usage, authorize: auth });
```

### Publish and persist Custom Parts

Return `toolCustomResult(data, parts, summary?)` (compose with `toolMediaResult(data, media)`): media/cards stream after guardrails; only `data` reaches the model. Stream live updates via `emitCustomPart` in `ChatTool.execute(args, { signal, emitCustomPart })` or `onTurnStart` (return cleanup; stop when `signal.aborted` or `emitCustomPart` returns `false`). Persist `StoredChatMessage.displayParts`; display-only assistant rows are excluded from model history.

### Usage Reporting (`@pelen/kit/chat` & `@pelen/kit/chat/server`)

- **Attribution:** `createChatEngine` and `runToolLoop` attach `UsageAttribution` (`scope: "chat"`, `sessionId`) per model turn.
- **Service & HTTP:** `createUsageService({ router, resolveQuery?, includeBudget? })` projects `router.usage` into `UsageSnapshot` (`UsageServiceError`); with `resolveQuery`, `includeBudget` defaults to `false`. Mount via `usageFeature()` (`GET {basePath}/ai/usage`, `cache-control: no-store`, `405` + `Allow: GET`) or `createUsageHandler`.
- **Client:** `usageEndpoints(apiBase)` returns `{ usage }`; `createUsageClient` validates with `isUsageSnapshot`.

### Optional tRPC v11 Layer (`@pelen/kit/rpc` & `@pelen/kit/rpc/server`)

- Server: `createPelenRouter`, `createChatTrpcRouter`, `createAiSettingsTrpcRouter` (`get`, `setOverride`, `resetOverride`, `ladder.{save,models,refreshModels}`), `createUsageTrpcRouter` (`get`), `createSystemTrpcRouter`, `createPelenFetchHandler`, `createHonoTrpcRoute`, `zodChatTool`.
- Client: `createPelenClient`, `trpcChatTransport`, `trpcAiSettingsClient` (`ladder: AiLadderClient`), `trpcUsageClient`, `trpcSystemTelemetryClient`, `zodStructuredSchema`, Zod v4 schemas (`ChatRequestSchema`, `ChatEventSchema`, `ChatUsageSchema`, `MediaPartSchema`, `CustomPartSchema`, `UiMessagePartSchema`, `AiSettingsSnapshotSchema`, `AiLadderStateSchema`, `AiLadderWriteSchema`, `AiProviderModelsInputSchema`, `AiProviderModelOptionSchema`, `AiProviderModelsSchema`, `AiProviderModelSourceSchema`, `AiProviderModelDiscoveryIssueSchema`, `UsageSnapshotQuerySchema`, `UsageSnapshotTotalsSchema`, `UsageSnapshotRowSchema`, `UsageSnapshotCapSchema`, `UsageSnapshotBudgetSchema`, `UsageSnapshotSchema`, `SystemSnapshotSchema`).
- Ladder types (`@pelen/kit/chat`): `AiLadderState`, `AiLadderWrite`, `AiProviderModels`, `AiLadderClient`, `aiSettingsLadderEndpoints`. `AiSettingsService.ladder` backs both HTTP and tRPC.

## Composition rules

- Verify identity in `authorize` (signed cookie/token); never trust `x-user-id`.
- Back `ChatSessionStore<Ctx>` and `AiLadderStore<Ctx>` per principal in your DB; share `createChatEngine`/`createAiSettingsService` across Fetch and tRPC.
- Pass `agent` (`defineAgent`) or `tools` (`defineTool`/`zodChatTool`) for guardrails, `toolMediaResult`, and `toolCustomResult`; keep `maxToolSteps` bounded.
- Log raw errors in `onError` (`toChatError` sanitizes client text); wire `resolveRouting: aiSettingsService.ladder.resolveRouting` (or `route` for overrides).
- On Workers, build the router per `env` with a durable `ChatSessionStore`, and keep Host Entry Points (`@pelen/kit/ai/fs`, `https://pelen.dev/docs/api/ai-fs.md`, Node/Bun/Deno) out of edge bundles.

## Anti-patterns

- Trusting `x-user-id` or importing `@pelen/kit/chat/server`/`@pelen/kit/rpc/server` in browser bundles.
- Sharing `memorySessionStore()` without `principal` when `authorize` returns per-request objects.
- Leaking raw errors/stacks in `mapError`/`summarize`, skipping `safeMediaUrl`, or ignoring `AbortSignal`.
