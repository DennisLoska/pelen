---
name: pelen-chat
description: Use when implementing streaming SSE or tRPC chat endpoints, MediaPart/CustomPart events, managed attachments, usage reporting, session stores, AI settings, or transports with @pelen/kit/chat, @pelen/kit/chat/server, @pelen/kit/chat/fs, and @pelen/kit/rpc.
---

# @pelen/kit/chat & @pelen/kit/chat/server

`@pelen/kit/chat`: isomorphic Chat Protocol (11 events incl. `media`/`custom`, reducer, `tokenizeCode`, `safeMediaUrl`, clients, transports). `@pelen/kit/chat/server`: engine, HTTP/Hono handlers, settings/usage. `@pelen/kit/chat/fs`: `fileAttachmentStore`. `@pelen/kit/rpc*`: tRPC v11 + Zod v4.

## When to use

For `/api/chat`, `/chat/transcribe`, `/chat/attachments`, `/chat/sessions`, `/ai/settings` (`/voice`), `/ai/usage`, `/trpc`, `ChatSessionStore`/`ChatAttachmentStore`, `MediaPart`/`CustomPart`, or `scriptedTransport`.

API: `https://pelen.dev/docs/api/chat.md`, `https://pelen.dev/docs/api/chat-server.md`, `https://pelen.dev/docs/api/chat-fs.md`.

## Install

```bash
npm install @pelen/kit
# optional RPC: npm install zod @trpc/client @trpc/server
```

`@pelen/kit/chat` is isomorphic; `@pelen/kit/chat/server` is Web-standard (Node, Bun, Deno, edge). On Bun set `idleTimeout: 30` on `Bun.serve` (10s default < 15s heartbeat); use Node.js on Vercel (https://pelen.dev/runtimes).

## Core API

### Chat Protocol (`@pelen/kit/chat`)

Header: `x-pelen-chat: 1` (`CHAT_PROTOCOL_HEADER`, `CHAT_PROTOCOL_VERSION`). All 11 Chat Event `type` variants:

1. `session`: `{ type: "session", sessionId, messageId }`
2. `status`: `{ type: "status", phase, label? }`
3. `delta`: `{ type: "delta", text }`
4. `reasoning`: `{ type: "reasoning", text }`
5. `tool_call`: `{ type: "tool_call", id, name, args, activityLabel? }`
6. `tool_result`: `{ type: "tool_result", id, ok, summary?, result? }`
7. `media`: `{ type: "media", media: MediaPart }` (`image` | `video` | `audio`, validated `url`, optional metadata)
8. `custom`: `{ type: "custom", part: CustomPart }`
9. `done`: `{ type: "done", finishReason, route?, usage? }` (`ChatUsage`/`isChatUsage`: `cachedInputTokens`, `estimatedCostUsd`, `costIncomplete`; `reduceChat` -> `ChatState.sessionUsage`, opt-in `showUsage`)
10. `aborted`: `{ type: "aborted" }`
11. `error`: `{ type: "error", code, message, retryable }`

`CustomPart` (`{ type: "custom", id, kind, data }`): `id` 1-200 ASCII, `kind` <= 128 dot-separated (`demo.job`), <= 64 KiB JSON, <= 16 depth, <= 4,096 values, no cycles/non-finite/`__proto__`. Max 64/msg; same ID+kind updates in place.

```ts
import {
  aiSettingsLadderEndpoints, chatEndpoints, createUsageClient, deleteChatAttachment,
  initialChatState, reduceChat, safeMediaUrl, scriptedReply, scriptedTransport,
  sseTransport, streamChat, tokenizeCode, uploadChatAttachment, usageEndpoints,
  ChatAttachmentUploadError,
} from "@pelen/kit/chat";

const live = sseTransport({ url: chatEndpoints("/api").chat });
const ladderUrls = aiSettingsLadderEndpoints("/api/ai/settings");
const usageClient = createUsageClient({ endpoint: usageEndpoints("/api").usage });
const demo = scriptedTransport({ script: scriptedReply("Hello!") });
const tokens = tokenizeCode("const ok = true;", "ts");
const safeUrl = safeMediaUrl("https://cdn.example.com/plot.png");
let state = initialChatState();
for await (const ev of streamChat({ message: { content: "Hi" } }, { transport: live, signal: new AbortController().signal })) state = reduceChat(state, ev);
export async function uploadOnce(file: File): Promise<void> {
  try {
    const ref = await uploadChatAttachment(file, { apiBase: "/api" });
    await deleteChatAttachment(ref.id, { apiBase: "/api" });
  } catch (e) { if (e instanceof ChatAttachmentUploadError) console.error(e.code, e.status, e.retryable); }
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
  router,
  authorize: verifySession,
  chat: chatFeature<Principal>({
    store: memorySessionStore<Principal>({ principal: (ctx) => ctx.userId }),
    attachments: { principal: (ctx) => ctx.userId, store: fileAttachmentStore({ directory: "./.pelen/chat-attachments" }) },
  }),
  settings: aiSettingsFeature<Principal>({ ladder: true }),
  usage: usageFeature<Principal>({ resolveQuery: (ctx, q) => ({ ...q, tags: { user: ctx.userId } }) }),
});
```

Mount `server.fetch` at `/api` (Base Path decodes segments, rejects encoded separators). `chatFeature` shares one engine for sessions (unless `sessions: false`), attachments, and voice, honoring overrides unless `route`/`resolveRouting`/`agent.route` is set. Omitting `authorize` runs open; `null`/`undefined` -> 401; `public: true` Custom Routes skip `authorize`.

**Origin Guard:** `csrf.allowedHosts` checks `req.url` + `Host` (ignores `X-Forwarded-Host`) on all methods (`[]` rejects all). Unsafe methods check `csrf.allowedOrigins`, `Sec-Fetch-Site`, or `Origin` (403); `csrf: false` disables both.

### Attachments, Live Models & Usage

- **Stores:** `ChatAttachmentStore` (`put`/`stat`/`read`/`delete`) keeps bytes out of sessions/SSE/tRPC: `memoryAttachmentStore` (64 MiB/256, `ChatAttachmentCapacityError`), `fileAttachmentStore({ directory })` (`@pelen/kit/chat/fs`, `PELENAT1`).
- **Security & Hydration:** Origin Guard (`POST`/`DELETE`), `authorize`, principal scoping (404), `ALLOWED_ATTACHMENT_MIME_TYPES`, `X-Pelen-Filename`, magic bytes (no SVG/HTML). Downloads: `attachment`, `nosniff`, `private, no-store`, `sandbox` CSP, `same-origin` CORP, `Range` (`206`/`416`). Hydrates `att_<32 hex>` within `ChatAttachmentLimits` (10 MiB/file, 4/msg, 20 MiB/msg, 32 MiB/16) into `ContentPart`s (OpenAI: images+`audio/wav`/`mpeg`; Anthropic: images+PDF; Gemini: media/files; unsupported -> `bad_request`). Helpers: `uploadChatAttachment`, `deleteChatAttachment`, `ChatAttachmentUploadError`, `DEFAULT_ATTACHMENT_ACCEPT`, `chatEndpoints(apiBase?).attachments`.
- **Ladders & Live models:** Route Ladders allow repeated providers with unique `(provider, model)` pairs (64-step cap). `snapshot.ladder` lists unique providers; `snapshot.ladderRoutes` (`AiLadderRouteStatus[]`) holds step status. `createAiSettingsModelsHandler` (`aiSettingsModelsEndpoint`) serves `GET`/`POST`/`PUT`; pass `AiDisabledModelStore` (`memoryDisabledModelStore()`) for `snapshot.modelSettings` (UI gate; keep `allow`).
- **Voice STT:** Mount `chatFeature({ voice: true })` (`POST /chat/transcribe`) and `aiSettingsFeature({ voice: true })` (`PUT`/`DELETE /ai/settings/voice`), or `createChatTranscribeHandler` / `createAiSettingsVoiceHandler`. Client: `transcribeChatAudio`, `createVoiceSettingsClient`, `chatTranscribeEndpoint`, `aiSettingsVoiceEndpoint`, `ChatTranscribeError`.
- **Usage:** `createChatEngine`/`runToolLoop` attach `UsageAttribution` (`scope: "chat"`, `sessionId`). `createUsageService({ router, resolveQuery?, includeBudget? })` serves `UsageSnapshot` (`UsageServiceError`; `includeBudget` defaults `false` with `resolveQuery`) via `usageFeature()` (`GET /ai/usage`, `no-store`) or `createUsageHandler`. Client: `usageEndpoints`, `createUsageClient`, `isUsageSnapshot`.

### Direct Handlers & Custom Parts

Enforce CSRF on direct handlers (`createChatAttachmentsHandler` includes Origin Guard). No `authorize` runs open; `null`/`undefined` -> 401; AI Settings -> 499 (`no-store`) on disconnect. Share one `ChatEngine` across Fetch/tRPC; return `toolCustomResult` or call `emitCustomPart`; persist `StoredChatMessage.displayParts`.

```ts
import { openai, pelen } from "@pelen/kit/ai";
import {
  createAiSettingsHandler, createAiSettingsLadderHandlers, createAiSettingsService,
  createChatAttachmentsHandler, createChatEngine, createChatHandler, createChatSessionsHandler,
  createHonoChatRoute, createUsageHandler, createUsageService, memoryAttachmentStore,
  memoryLadderStore, memorySessionStore,
} from "@pelen/kit/chat/server";

type Principal = { userId: string };
declare function auth(req: Request): Promise<Principal | null>;
declare function adminAuth(req: Request): Promise<Principal | null>;

const router = pelen().use(openai({ defaultModel: "gpt-6-luna" })).build();
const aiSettings = createAiSettingsService<Principal>({ router, ladderStore: memoryLadderStore<Principal>() });
const usage = createUsageService<Principal>({ router, resolveQuery: (c, q) => ({ ...q, tags: { user: c.userId } }) });
const engine = createChatEngine<Principal>({
  router, store: memorySessionStore<Principal>({ principal: (c) => c.userId }),
  attachments: { principal: (c) => c.userId, store: memoryAttachmentStore() },
  maxToolSteps: 6, resolveRouting: aiSettings.ladder!.resolveRouting,
  usageAttribution: (c, { sessionId }) => ({ scope: "chat", sessionId, tags: { user: c.userId } }),
  onTurnStart({ emitCustomPart }) { emitCustomPart({ type: "custom", id: "req", kind: "app.status", data: "Queued" }); },
});
export const handleChat = createChatHandler({ engine, authorize: auth });
export const honoChat = createHonoChatRoute({ engine, authorize: auth });
export const handleSessions = createChatSessionsHandler({ engine, authorize: auth });
export const handleAttachments = createChatAttachmentsHandler({ engine, authorize: auth });
export const handleAiSettings = createAiSettingsHandler({ service: aiSettings, authorize: adminAuth });
export const handleAiSettingsLadder = createAiSettingsLadderHandlers({ service: aiSettings, authorize: adminAuth });
export const handleUsage = createUsageHandler({ service: usage, authorize: auth });
```

### Optional tRPC v11 (`@pelen/kit/rpc` & `@pelen/kit/rpc/server`)

- Server: `createPelenRouter`, `createChatTrpcRouter`, `createAiSettingsTrpcRouter` (`get`, `setOverride`, `resetOverride`, `ladder.*`, `models.*`), `createUsageTrpcRouter` (`get`), `createSystemTrpcRouter`, `createPelenFetchHandler`, `createHonoTrpcRoute`, `zodChatTool`.
- Client: `createPelenClient`, `trpcChatTransport`, `trpcAiSettingsClient`, `trpcUsageClient`, `trpcSystemTelemetryClient`, `zodStructuredSchema`, Zod schemas (`ChatRequestSchema`, `ChatEventSchema`, `ChatUsageSchema`, `MediaPartSchema`, `CustomPartSchema`, `UiMessagePartSchema`, `AiSettingsSnapshotSchema`, `AiModelSettingsSchema`, `AiLadderRouteStatusSchema`, `AiLadderStateSchema`, `AiLadderWriteSchema`, `UsageSnapshotSchema`, `SystemSnapshotSchema`).
- Ladder & models (`@pelen/kit/chat`): `AiLadderRouteStatus`, `AiLadderState`, `AiLadderWrite`, `AiProviderModels`, `AiLadderClient`, `aiSettingsLadderEndpoints`, `aiSettingsModelsEndpoint`.

## Composition rules

- Verify identity in `authorize` (signed cookie/token); never trust `x-user-id`.
- Scope stores (`ChatSessionStore`, `ChatAttachmentStore`, `AiLadderStore`, `AiDisabledModelStore`) per principal; share `createChatEngine` across Fetch/tRPC (uploads stay on Fetch). `ChatSessionStore.rename` backs `PATCH /chat/sessions/:id` (1-200 chars, else 501) and tRPC `renameSession`.
- Use `agent`/`tools` (`defineTool`/`zodChatTool`) for guardrails, `toolMediaResult`, `toolCustomResult`; bound `maxToolSteps`.
- Log raw errors in `onError` (`toChatError` sanitizes client text); wire `resolveRouting: aiSettings.ladder.resolveRouting`.
- On Cloudflare Workers, build the router per `env` with durable stores; keep Host Entry Points (`@pelen/kit/ai/fs`, `https://pelen.dev/docs/api/ai-fs.md`, `@pelen/kit/chat/fs`) out of edge bundles.

## Anti-patterns

- Trusting `x-user-id` or importing server/fs Entry Points in browser/edge bundles.
- Sharing `memorySessionStore()` without `principal`; leaking errors; skipping `safeMediaUrl` or `AbortSignal`.
