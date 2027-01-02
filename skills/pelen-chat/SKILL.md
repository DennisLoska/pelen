---
name: pelen-chat
description: Use when implementing streaming SSE or tRPC chat endpoints, MediaPart/CustomPart events, managed attachments, usage reporting, session stores, AI settings, or transports with @pelen/kit/chat, @pelen/kit/chat/server, @pelen/kit/chat/fs, and @pelen/kit/rpc.
---

# @pelen/kit/chat & @pelen/kit/chat/server

`@pelen/kit/chat`: isomorphic Chat Protocol (events, reducer, clients, transports). `@pelen/kit/chat/server`: engine, HTTP/Hono handlers, settings/usage. `@pelen/kit/chat/fs`: `fileAttachmentStore`. `@pelen/kit/rpc*`: tRPC v11 + Zod v4.

## When to use

For `/api/chat` (`/transcribe`, `/attachments`, `/sessions`), `/ai/settings` (`/ladders`, `/models`), `/ai/usage`, `/trpc`, `ChatSessionStore`/`ChatAttachmentStore`, `MediaPart`/`CustomPart`, or `scriptedTransport`.
API: `https://pelen.dev/docs/api/chat.md`, `https://pelen.dev/docs/api/chat-server.md`.

## Install

```bash
npm install @pelen/kit # optional RPC: zod @trpc/client @trpc/server
```

`@pelen/kit/chat/server` is Web-standard (Node, Bun, Deno, edge). On Bun set `idleTimeout: 30` on `Bun.serve` (10s default < 15s heartbeat); Node.js on Vercel (https://pelen.dev/runtimes).

## Core API

### Chat Protocol (`@pelen/kit/chat`)

Header: `x-pelen-chat: 1` (`CHAT_PROTOCOL_HEADER`, `CHAT_PROTOCOL_VERSION`). 11 Chat Event `type` variants:
1. `session`: `{ type: "session", sessionId, messageId }`
2. `status`: `{ type: "status", phase, label? }`
3. `delta`: `{ type: "delta", text }`
4. `reasoning`: `{ type: "reasoning", text }`
5. `tool_call`: `{ type: "tool_call", id, name, args, activityLabel? }`
6. `tool_result`: `{ type: "tool_result", id, ok, summary?, result? }`
7. `media`: `{ type: "media", media: MediaPart }` (`image` | `video` | `audio`, validated `url`)
8. `custom`: `{ type: "custom", part: CustomPart }`
9. `done`: `{ type: "done", finishReason, route?, usage? }` (`ChatUsage`/`isChatUsage`: `cachedInputTokens`, `cacheWriteInputTokens`, `estimatedCostUsd`, `costIncomplete`; `reduceChat` -> `ChatState.sessionUsage`, opt-in `showUsage`)
10. `aborted`: `{ type: "aborted" }`
11. `error`: `{ type: "error", code, message, retryable }`

`CustomPart` (`{ type: "custom", id, kind, data }`): `id` 1-200 ASCII, `kind` <= 128 dot-separated (`demo.job`), <= 64 KiB JSON, <= 16 depth, <= 4,096 values, no cycles/non-finite/`__proto__`; max 64/msg; same ID+kind updates in place.

```ts
import {
  aiSettingsEndpoints, chatEndpoints, createUsageClient, deleteChatAttachment,
  initialChatState, reduceChat, safeMediaUrl, scriptedReply, scriptedTransport,
  sseTransport, streamChat, tokenizeCode, uploadChatAttachment, usageEndpoints, ChatAttachmentUploadError,
} from "@pelen/kit/chat";

const live = sseTransport({ url: chatEndpoints("/api").chat });
const demo = scriptedTransport({ script: scriptedReply("Hello!") });
void [aiSettingsEndpoints("/api/ai/settings"), createUsageClient({ endpoint: usageEndpoints("/api").usage }), tokenizeCode("const ok = true;", "ts"), safeMediaUrl("https://cdn.example.com/plot.png"), demo];
let state = initialChatState();
for await (const ev of streamChat({ message: { content: "Hi" } }, { transport: live, signal: new AbortController().signal })) state = reduceChat(state, ev);
export async function uploadOnce(file: File): Promise<void> {
  try { const ref = await uploadChatAttachment(file, { apiBase: "/api" }); await deleteChatAttachment(ref.id, { apiBase: "/api" }); }
  catch (e) { if (e instanceof ChatAttachmentUploadError) console.error(e.code, e.status); }
}
```

### Pelen Server & Origin Guard

```ts
import { openai, pelen } from "@pelen/kit/ai";
import { fileAttachmentStore } from "@pelen/kit/chat/fs";
import { memorySessionStore } from "@pelen/kit/chat/server";
import { aiSettingsFeature, chatFeature, createPelenServer, usageFeature } from "@pelen/kit/server";

type Principal = { userId: string };
declare function verifySession(req: Request): Promise<Principal | null>;

const router = pelen().use(openai({ defaultModel: "gpt-6-luna" })).build();
export const server = createPelenServer<Principal>({
  router, authorize: verifySession,
  chat: chatFeature<Principal>({
    store: memorySessionStore<Principal>({ principal: (ctx) => ctx.userId }),
    attachments: { principal: (ctx) => ctx.userId, store: fileAttachmentStore({ directory: "./.pelen/chat-attachments" }) },
  }),
  settings: aiSettingsFeature<Principal>(),
  usage: usageFeature<Principal>({ resolveQuery: (ctx, q) => ({ ...q, tags: { user: ctx.userId } }) }),
});
```

Mount `server.fetch` at `/api` (Base Path decodes segments, rejects encoded separators). `chatFeature` shares one engine for sessions (unless `sessions: false`), attachments, and voice, following the ladders saved in AI settings unless `route`/`resolveLadder`/`agent.route` is set. No `authorize` runs open; `null`/`undefined` -> 401; `public: true` Custom Routes skip `authorize`.
**Origin Guard:** `csrf.allowedHosts` checks `req.url` + `Host` (ignores `X-Forwarded-Host`) on all methods (`[]` rejects all). Unsafe methods check `csrf.allowedOrigins`, `Sec-Fetch-Site`, or `Origin` (403); `csrf: false` disables both.

### Attachments, Caching, Models & Usage

- **Stores:** `ChatAttachmentStore` (`put`/`stat`/`read`/`delete`) keeps bytes out of sessions/SSE/tRPC: `memoryAttachmentStore` (64 MiB/256, `ChatAttachmentCapacityError`), `fileAttachmentStore({ directory })` (`@pelen/kit/chat/fs`, `PELENAT1`).
- **Security & Hydration:** Origin Guard (`POST`/`DELETE`), `authorize`, principal scoping (404), `ALLOWED_ATTACHMENT_MIME_TYPES`, `X-Pelen-Filename`, magic bytes (no SVG/HTML). Downloads: `attachment`, `nosniff`, `private, no-store`, `sandbox` CSP, `same-origin` CORP, `Range` (`206`/`416`). Hydrates `att_<32 hex>` within `ChatAttachmentLimits` (10 MiB/file, 4/msg, 20 MiB/msg, 32 MiB/16) into `ContentPart`s (OpenAI: images+`audio/wav`/`mpeg`; Anthropic: images+PDF; Gemini: media/files; unsupported -> `bad_request`). Helpers: `uploadChatAttachment`, `deleteChatAttachment`, `ChatAttachmentUploadError`, `DEFAULT_ATTACHMENT_ACCEPT`, `chatEndpoints(apiBase?).attachments`.
- **Prompt caching:** `createChatEngine` auto-derives an opaque SHA-256 `pelen-chat-<32-hex>` `promptCacheKey` per `(principal, sessionId)` across turns & Tool Loop steps and respects `promptCache: false`. `CreateChatEngineOptions.promptCache` (also `createChatHandler`/`chatFeature`) takes `PromptCacheOption` or `(ctx, { sessionId }) => ...` overriding `agent.promptCache`. Keep system prompt & tools stable; put volatile state in the user turn.
- **AI settings:** each AI Capability (`chat`, `embedding`, `image`, `transcription`) has one fallback ladder, and its first step is the chosen model. `createAiSettingsService({ router, store?, capabilities? })` -> `get`, `saveLadder`, `models`, `setModelEnabled`, `routes(ctx, capability)`. `createAiSettingsHandler` (base path `/api/ai/settings`) serves `GET` (snapshot), `PUT /ladders` (`{ capability, expectedRevision, routes | null }`, 409 when stale) and `GET`/`POST`/`PUT /models`. Read `snapshot.capabilities.chat` (`AiCapabilityState`). Up to 64 unique `(provider, model)` steps. Saved steps of a removed provider are skipped, not lost.
- **Store & capabilities:** `AiSettingsStore` (default `memoryAiSettingsStore()`, shared by all users) keeps saved ladders and Disabled Models (UI gate only; keep `allow`). `capabilities` defaults to `["chat", "transcription"]`, which the Pelen Server applies itself. Add `"embedding"`/`"image"` only when you pass the routes yourself: `router.embed({ input, routes: await service.routes(ctx, "embedding") })`; mixed Embedding Spaces -> 400, new `space` -> re-index.
- **Voice STT:** `chatFeature({ voice: true })` (`POST /chat/transcribe`) follows the saved transcription ladder; standalone `createChatTranscribeHandler({ routes: (ctx) => service.routes(ctx, "transcription") })`. Client: `transcribeChatAudio`, `chatTranscribeEndpoint`, `ChatTranscribeError`.
- **Usage:** `createChatEngine`/`runToolLoop` attach `UsageAttribution` (`scope: "chat"`, `sessionId`). `createUsageService({ router, resolveQuery?, includeBudget? })` serves `UsageSnapshot` (`UsageServiceError`; `includeBudget` defaults `false` with `resolveQuery`) via `usageFeature()` (`GET /ai/usage`, `no-store`) or `createUsageHandler`. Client: `usageEndpoints`, `createUsageClient`, `isUsageSnapshot`.

### Direct Handlers & Custom Parts

Standalone mounts: set `authorize` (none = open; tRPC: `createContext` + procedure checks) and `csrf: {}` (opt-in Origin Guard, also on `createPelenFetchHandler`; omitted = none; same lists; add the public origin behind `Host`-rewriting proxies). Omit `csrf` in `createPelenServer`. Attachments/transcribe always guard. AI Settings -> 499 (`no-store`) on disconnect. Return `toolCustomResult` or `emitCustomPart`; persist `StoredChatMessage.displayParts`.

```ts continue
import {
  createAiSettingsHandler, createAiSettingsService,
  createChatAttachmentsHandler, createChatEngine, createChatHandler, createChatSessionsHandler,
  createHonoChatRoute, createUsageHandler, createUsageService, memoryAiSettingsStore, memoryAttachmentStore,
} from "@pelen/kit/chat/server";

const aiSettings = createAiSettingsService<Principal>({ router, store: memoryAiSettingsStore<Principal>() });
const usage = createUsageService<Principal>({ router, resolveQuery: (c, q) => ({ ...q, tags: { user: c.userId } }) });
const engine = createChatEngine<Principal>({
  router, store: memorySessionStore<Principal>({ principal: (c) => c.userId }),
  attachments: { principal: (c) => c.userId, store: memoryAttachmentStore() },
  resolveLadder: (c) => aiSettings.routes(c, "chat"),
  usageAttribution: (c, { sessionId }) => ({ scope: "chat", sessionId, tags: { user: c.userId } }),
  onTurnStart({ emitCustomPart }) { emitCustomPart({ type: "custom", id: "req", kind: "app.status", data: "Queued" }); },
});
const guarded = { authorize: verifySession, csrf: {} };
export const handlers = [
  createChatHandler({ engine, ...guarded }),
  createHonoChatRoute({ engine, ...guarded }),
  createChatSessionsHandler({ engine, ...guarded }),
  createChatAttachmentsHandler({ engine, authorize: verifySession }),
  createAiSettingsHandler({ service: aiSettings, ...guarded }),
  createUsageHandler({ service: usage, authorize: verifySession }),
];
```

### Optional tRPC v11 (`@pelen/kit/rpc` & `@pelen/kit/rpc/server`)

- Server: `createPelenRouter`, `createChatTrpcRouter`, `createAiSettingsTrpcRouter` (`get`, `saveLadder`, `models`, `setModelEnabled`), `createUsageTrpcRouter`, `createSystemTrpcRouter`, `createPelenFetchHandler`, `createHonoTrpcRoute`, `zodChatTool`.
- Client: `createPelenClient`, `trpcChatTransport`, `trpcAiSettingsClient`, `trpcUsageClient`, `trpcSystemTelemetryClient`, `zodStructuredSchema`, schemas (`ChatRequestSchema`, `ChatEventSchema`, `ChatUsageSchema`, `MediaPartSchema`, `CustomPartSchema`, `UiMessagePartSchema`, `AiSettingsSnapshotSchema`, `AiLadderWriteSchema`, `AiModelsQuerySchema`, `UsageSnapshotSchema`, `SystemSnapshotSchema`).

## Composition rules

- Verify identity in `authorize` (signed cookie/token, never `x-user-id`).
- Scope stores (`ChatSessionStore`, `ChatAttachmentStore`, `AiSettingsStore`) per principal; share one engine across Fetch/tRPC (uploads stay Fetch). `ChatSessionStore.rename` backs `PATCH /chat/sessions/:id` (1-200 chars, else 501) and `renameSession`.
- Use `agent`/`tools` (`defineTool`/`zodChatTool`), `toolMediaResult`, `toolCustomResult`; bound `maxToolSteps`; log raw errors in `onError` (`toChatError` sanitizes client text).
- On Cloudflare Workers, build the router per `env`; keep Host Entry Points (`@pelen/kit/ai/fs`, `https://pelen.dev/docs/api/ai-fs.md`, `@pelen/kit/chat/fs`) out of edge bundles.

## Anti-patterns

- Importing server/fs Entry Points in browser/edge bundles; sharing `memorySessionStore()` without `principal`; skipping `safeMediaUrl` or `AbortSignal`.
