# Chat

`@pelen/kit/chat` defines Chat Protocol v1: an isomorphic SSE streaming protocol, pure reducer, and client transports. `@pelen/kit/chat/server` adds Fetch-standard handlers wired to `@pelen/kit/ai`.

> **Want everything mounted in one step?** [`createPelenServer`](server.md) mounts chat, sessions, attachments, AI settings, and usage reporting behind one Fetch handler with shared `authorize` and Origin Guard. Use the standalone handlers below when composing routes yourself, and pass them [`csrf: {}`](server.md#standalone-handlers) to opt in to the same Origin Guard.

## Server setup & SolidJS

`createChatHandler` and `createAiSettingsHandler` return Fetch-standard `(req: Request) => Promise<Response>` handlers, whereas `createSSEResponse` returns a Fetch `Response` directly, streaming SSE events via a `ReadableStream`.

Run on Node.js 22.13+ (Hono, Next.js), Bun (`idleTimeout: 30` on `Bun.serve` so its 10s default does not close streams between 15s heartbeats), or Deno; see [Runtimes](/runtimes) for Cloudflare Workers. Persist cooldowns via `memoryCooldownStore`, a custom `CooldownStore`, or `fileCooldownStore` (`@pelen/kit/ai/fs`).

```ts
import { openai, pelen } from "@pelen/kit/ai";
import { createChatHandler, createHonoChatRoute, memorySessionStore, type ChatTool } from "@pelen/kit/chat/server";

const router = pelen().use(openai({ defaultModel: "gpt-6-luna" })).build();

const statusTool: ChatTool<{ userId: string }> = {
  name: "lookup_status",
  description: "Return system health",
  parameters: { type: "object", properties: {} },
  execute: async () => ({ healthy: true }),
  summarize: () => "System healthy",
};

const options = {
  router,
  store: memorySessionStore({ principal: (ctx: { userId: string }) => ctx.userId }),
  // Verify a signed cookie or bearer token; never trust raw client headers.
  authorize: async (req: Request) => {
    const session = await verifySession(req);
    return session ? { userId: session.userId } : null;
  },
  // Opt in to the Origin Guard: 403 for cross-origin writes. Omitted means no guard.
  csrf: {},
  system: "You are a concise assistant.",
  tools: [statusTool],
  maxToolSteps: 6,
  onError: (err: unknown) => console.error("chat error", err),
};

export const handleChat = createChatHandler(options);
// Hono: app.post("/api/chat", createHonoChatRoute(options));
export const honoChat = createHonoChatRoute(options);

declare function verifySession(req: Request): Promise<{ userId: string } | null>;
```

Connect SolidJS with `createPelenChat` and `<ChatPanel>` (or `<ChatSidebar>`). Pass `showUsage` (default `false`) for per-message `<CostBadge>` pills and a session usage summary:

```tsx
import { sseTransport } from "@pelen/kit/chat";
import { ChatPanel, createPelenChat } from "@pelen/kit/ui";

export function Assistant() {
  const chat = createPelenChat({ transport: sseTransport({ url: "/api/chat" }) });
  return <ChatPanel chat={chat} title="Assistant" showUsage suggestions={["What can you do?"]} />;
}
```

**Built-in server defaults:**

- **Safety & limits:** Bounded tool loop (`maxToolSteps`, default `8`, ends with `finishReason: "tool_limit"`), body/message caps, per-session turn locking, heartbeats, and abort propagation.
- **Sanitized errors:** Provider bodies never reach clients (`toChatError`, `SAFE_CHAT_ERROR_MESSAGES`, or `mapError`).
- **Auth:** Omitting `authorize` allows anonymous requests; returning `null` or `undefined` returns `401` across chat, session, and AI settings handlers.
- **Routing:** Pass `route: (ctx) => ...` for a Model Override, or `resolveRouting: aiSettingsService.ladder.resolveRouting` for Model and Ladder Overrides.
- **Non-HTTP engine:** Use `createChatEngine(options)` directly in `@pelen/kit/rpc/server`, WebSockets, or workers to access `streamTurn`, session CRUD, optional `agent?: AgentDefinition<Ctx>`, and `ChatEngineError`.

### Prompt caching

Prompt caching works out of the box across multi-turn chats and Tool Loops:

- **Privacy-safe session keys:** `createChatEngine` automatically derives an opaque SHA-256 `pelen-chat-<32-hex>` `promptCacheKey` per `(principal, sessionId)` and forwards it identically on every turn and Tool Loop step. Raw user or session IDs are never sent to LLM providers, and the derived key never overrides Router or Provider `promptCache: false` settings.
- **Engine and handler overrides:** pass `CreateChatEngineOptions.promptCache` (also accepted by `createChatHandler` and `chatFeature`) as a static `PromptCacheOption` or a per-request `(ctx, { sessionId }) => ...` callback to override `agent.promptCache` or opt out (`false` / `"off"`).
- **Prefix stability:** keep the system prompt, tool list and order, and static context stable across turns; place volatile timestamps, turn counters, or per-turn state in the latest user message so provider caches stay warm.
- **Usage reporting:** `ChatUsage.cacheWriteInputTokens` is surfaced alongside `cachedInputTokens` in `done` events, persisted on `StoredChatMessage.usage`, rolled into `ChatState.sessionUsage`, and validated by `isChatUsage` and `ChatUsageSchema`.

```ts
import type { Router } from "@pelen/kit/ai";
import { createChatEngine, memorySessionStore } from "@pelen/kit/chat/server";

type Principal = { userId: string; plan: "free" | "pro" };
declare const router: Router;

export const cachedChatEngine = createChatEngine<Principal>({
  router,
  store: memorySessionStore<Principal>({ principal: (ctx) => ctx.userId }),
  // Overrides agent.promptCache; omit to inherit Router/Provider defaults with the auto-derived session key.
  promptCache: (ctx) => (ctx.plan === "pro" ? { mode: "auto", retention: "extended" } : "auto"),
});
```

## Chat Protocol v1

`POST` JSON (`{ sessionId?, message: { content, attachments? }, regenerate?, clientMessageId? }`) with header `x-pelen-chat: 1` (`CHAT_PROTOCOL_HEADER`, `CHAT_PROTOCOL_VERSION`). Responses stream `text/event-stream`, one JSON Chat Event per `data:` frame:

| Event | Shape | Meaning |
| --- | --- | --- |
| `session` | `{ type, sessionId, messageId }` | Turn accepted; names session and reply. |
| `status` | `{ type, phase, label? }` | Progress label, e.g. `"Searching docs..."`. |
| `delta` | `{ type, text }` | Next assistant text chunk. |
| `reasoning` | `{ type, text }` | Next reasoning chunk (shown in a disclosure). |
| `tool_call` | `{ type, id, name, args, activityLabel? }` | Tool call started (optional activity label). |
| `tool_result` | `{ type, id, ok, summary?, result? }` | Tool call finished. |
| `media` | `{ type: "media", media: MediaPart }` | `image`, `video`, or `audio` produced in the turn. |
| `custom` | `{ type: "custom", part: CustomPart }` | Adds or updates a custom card on the message. |
| `done` | `{ type, finishReason, route?, usage? }` | Turn completed (`stop`, `length`, or `tool_limit`). |
| `aborted` | `{ type }` | Client stopped the turn. |
| `error` | `{ type, code, message, retryable }` | Sanitized, user-safe failure. |

## Session storage

Sessions sit behind `ChatSessionStore<Ctx>` (`memorySessionStore()` is the dev default; scope every call to the authorized principal):

```ts
import type { ChatSessionSummary } from "@pelen/kit/chat";
import type { StoredChatMessage } from "@pelen/kit/chat/server";

interface ChatSessionStore<Ctx> {
  principal?(ctx: Ctx): string | symbol;
  create(ctx: Ctx, init?: { title?: string }): Promise<{ id: string }>;
  load(ctx: Ctx, id: string): Promise<StoredChatMessage[] | null>;
  append(ctx: Ctx, id: string, messages: readonly StoredChatMessage[]): Promise<void>;
  truncate(ctx: Ctx, id: string, keepCount: number): Promise<void>;
  list(ctx: Ctx): Promise<ChatSessionSummary[]>;
  delete(ctx: Ctx, id: string): Promise<boolean>;
  rename?(ctx: Ctx, id: string, title: string): Promise<boolean>;
}
```

Mount `createChatSessionsHandler({ store, authorize, csrf?, basePath?, onError? })` for HTTP CRUD (all responses set `cache-control: no-store`; with cookie auth, pass `csrf: {}` to guard `PATCH` and `DELETE`, or use `createPelenServer`):

| Method & path | Body / response | Notes |
| --- | --- | --- |
| `GET /` | `{ sessions }` | Lists caller's sessions. |
| `GET /:id` | `{ id, messages }` | Loads session (`404` if missing or foreign). |
| `PATCH /:id` | `{ title }` -> `{ renamed: true }` | `400` bad title, `404` missing/foreign, `413` > 8 KiB, `415` non-JSON, `501` if `rename` omitted. |
| `DELETE /:id` | `{ deleted: true }` | Deletes session and aborts active turn. |

- **Titles:** `rename` updates the title without changing `updatedAt` or list order (return `false` if missing or foreign). `normalizeChatSessionTitle` normalizes titles and rejects (never truncates) values outside 1 to `MAX_CHAT_SESSION_TITLE_CHARS` (200) UTF-16 code units.
- **Display parts:** Persist `StoredChatMessage.displayParts` so Custom Parts survive reloads (excluded from model history; validated by `CustomPartSchema` and `UiMessagePartSchema` in tRPC).

## Managed attachments & multimodal hydration

`ChatAttachmentStore` (`put`, `stat`, `read`, `delete`) keeps binary images, audio, and video out of `ChatSessionStore` and Chat Events, hydrating them into `@pelen/kit/ai` `ContentPart`s per turn across reloads and regenerations.

| Route (`createChatAttachmentsHandler` / `chatFeature`) | Behavior |
| --- | --- |
| `POST /chat/attachments` | Origin Guard before body read; validates `ALLOWED_ATTACHMENT_MIME_TYPES`, `X-Pelen-Filename`, magic bytes, and byte caps. |
| `GET`, `HEAD /chat/attachments/:id` | Single byte-`Range` (`206`/`416`) with `Content-Disposition: attachment`, `nosniff`, `private, no-store`, `sandbox` CSP, and `same-origin` CORP (`404` if missing/foreign). |
| `DELETE /chat/attachments/:id` | Origin Guard; deletes principal-owned attachment (`404` if missing/foreign). |

- **Stores:** Use `memoryAttachmentStore({ maxBytes?, maxEntries?, now? })` in dev (64 MiB / 256 entries; throws `ChatAttachmentCapacityError`) or `fileAttachmentStore({ directory, now? })` (`@pelen/kit/chat/fs` on Node, Bun, and Deno; atomic `PELENAT1` containers with constant-time principal checks and symlink rejection).
- **Hydration budget (`ChatAttachmentLimits`):** Defaults cap files at 10 MiB (`maxFileBytes`), messages at 4 attachments (`maxAttachmentsPerMessage`) and 20 MiB (`maxMessageBytes`), and turns at 16 attachments (`maxHydrationAttachments`) and 32 MiB (`maxHydrationBytes`). Each managed ID (`att_<32 hex>`) hydrates once per turn and survives session deletion.
- **MIME and provider limits:** `ALLOWED_ATTACHMENT_MIME_TYPES` allows `image/{jpeg,png,gif,webp}`, `audio/{mpeg,wav,ogg,webm}`, and `video/{mp4,webm}` (narrow with `limits.allowedMimeTypes`; SVG and HTML are never allowed). OpenAI (`openai-chat`) accepts images plus `audio/wav` and `audio/mpeg`, while Anthropic (`anthropic-messages`) accepts images and PDFs; unsupported types raise `PelenError("unsupported_capability")`, mapped to a client-safe `bad_request`.
- **Client (`@pelen/kit/chat`):** Upload and delete with `uploadChatAttachment`, `deleteChatAttachment`, `ChatAttachmentUploadError`, `DEFAULT_ATTACHMENT_ACCEPT`, and `chatEndpoints(apiBase?).attachments`, or enable `uploads: true` on `createPelenChat`.

Configure attachment storage on `createChatEngine`, mount the attachment handler, and call the client helpers:

```ts
import { openai, pelen } from "@pelen/kit/ai";
import { chatEndpoints, deleteChatAttachment, uploadChatAttachment } from "@pelen/kit/chat";
import {
  createChatAttachmentsHandler,
  createChatEngine,
  memoryAttachmentStore,
  memorySessionStore,
} from "@pelen/kit/chat/server";

type Principal = { userId: string };
declare function verifySession(req: Request): Promise<Principal | null>;

const router = pelen().use(openai({ defaultModel: "gpt-6.2-sol" })).build();
const engine = createChatEngine<Principal>({
  router,
  store: memorySessionStore({ principal: (ctx) => ctx.userId }),
  attachments: {
    principal: (ctx) => ctx.userId,
    store: memoryAttachmentStore({ maxBytes: 32 * 1024 * 1024 }),
    limits: { maxFileBytes: 5 * 1024 * 1024, maxAttachmentsPerMessage: 4 },
  },
});

export const handleAttachments = createChatAttachmentsHandler<Principal>({
  engine,
  authorize: verifySession,
});

export const endpoints = chatEndpoints("/api"); // "/api/chat/attachments"

export async function roundTripUpload(file: File): Promise<void> {
  const ref = await uploadChatAttachment(file, { url: endpoints.attachments });
  await deleteChatAttachment(ref.id, { url: endpoints.attachments });
}
```

## Custom Parts

A `CustomPart` has the shape `{ type: "custom", id, kind, data }`, with an ASCII `id` starting with a letter or digit (`.`, `_`, `:`, `-` allowed) and a lowercase dot-separated `kind` (for example `demo.job`).

Validate payloads with `parseCustomPart` or `isCustomPart`, which reject cycles, accessors, non-finite numbers, and prototype keys. Emitting the same `id` and `kind` updates the card in place; use a new `id` to change `kind`.

| Limit | Export | Maximum |
| --- | --- | --- |
| ID length | `MAX_CUSTOM_PART_ID_LEN` | 200 ASCII chars |
| Kind length | `MAX_CUSTOM_PART_KIND_LEN` | 128 ASCII chars |
| Part size | `MAX_CUSTOM_PART_BYTES` | 65,536 bytes UTF-8 JSON |
| Nesting depth | `MAX_CUSTOM_PART_DEPTH` | 16 containers |
| JSON values | `MAX_CUSTOM_PART_NODES` | 4,096 values |
| IDs per message | `MAX_CUSTOM_PARTS_PER_MESSAGE` | 64 |

Return `toolCustomResult(data, parts, summary?)` (checked with `isToolCustomResult`) from a tool to emit cards after guardrails pass; wrap `toolMediaResult(data, media)` as the first argument to include built-in media:

```ts
import { toolMediaResult } from "@pelen/kit/ai";
import { toolCustomResult, type ChatTool } from "@pelen/kit/chat/server";

export const reportTool: ChatTool = {
  name: "open_report",
  parameters: { type: "object", properties: {} },
  execute: () =>
    toolCustomResult(
      toolMediaResult({ ready: true }, [{ kind: "image", url: "/reports/chart.png", alt: "Report chart" }]),
      [{ type: "custom", id: "report", kind: "demo.report", data: { title: "Report ready" } }],
      "Report ready",
    ),
};
```

For live progress, call `emitCustomPart` inside a tool context or `onTurnStart` (runs after `session`; return a cleanup function to unsubscribe). It returns `false` if invalid or closed; check `signal.aborted`.

```ts
import type { Router } from "@pelen/kit/ai";
import { createChatEngine } from "@pelen/kit/chat/server";

declare function subscribeToProgress(listener: (pct: number) => void): () => void;

export function createProgressChat(router: Router) {
  return createChatEngine({
    router,
    onTurnStart({ signal, emitCustomPart }) {
      return subscribeToProgress((pct) => {
        if (!signal.aborted) {
          emitCustomPart({ type: "custom", id: "job", kind: "demo.job", data: { pct } });
        }
      });
    },
  });
}
```

Render cards with the Chat Renderer Registry ([SolidJS renderer example](components.md#chat-renderer-registry)).

## AI Settings endpoint

`createAiSettingsService` backs HTTP handlers, `@pelen/kit/rpc/server`, and `<AiSettingsPanel endpoint="/api/ai/settings" />`.

| Handler & path helper | Routes | Purpose |
| --- | --- | --- |
| `createAiSettingsHandler` (`/api/ai/settings`) | `GET`, `PUT`, `DELETE` | Read snapshot, save Model Override, or reset to Deployment Defaults. |
| `createAiSettingsLadderHandlers` (`aiSettingsLadderEndpoints`) | `PUT .../ladder`, `GET`/`POST .../ladder/models` | Save/reset Ladder Override and list/refresh Eligible Models. |
| `createAiSettingsCapabilitiesHandler` (`aiSettingsCapabilitiesEndpoint`) | `GET ?capability=<id>&provider=<id>`, `POST { capability, provider }`, `PUT { capability, expectedRevision, routes }` | List/refresh a capability's models and save/reset its ladder. |
| `createAiSettingsModelsHandler` (`aiSettingsModelsEndpoint`) | `GET ?provider=<id>`, `POST { provider }`, `PUT { provider, model, enabled }` | List/refresh discovered models and toggle Disabled Models. |

- **Client disconnects:** Confirmed client aborts return `499` (`cache-control: no-store`) and skip `onError`; internal aborts follow normal error handling.
- **Route Ladders:** Supply `AiLadderStore<Ctx>` (`memoryLadderStore()` in dev) and wire `resolveRouting: service.ladder!.resolveRouting` into `createChatEngine`. Providers may repeat with unique `(provider, model)` pairs (up to 64 steps). `snapshot.ladder` lists unique provider IDs; `snapshot.ladderRoutes` (`AiLadderRouteStatus[]`) reports per-step `state` and `cooldownUntil`.

Wire `createAiSettingsService` into `createChatEngine` and mount the settings and ladder HTTP handlers:

```ts
import type { Router } from "@pelen/kit/ai";
import { aiSettingsLadderEndpoints, type AiModelOverride } from "@pelen/kit/chat";
import {
  createAiSettingsHandler,
  createAiSettingsLadderHandlers,
  createAiSettingsService,
  createChatEngine,
  memoryLadderStore,
} from "@pelen/kit/chat/server";

// Host-provided: your router, admin check, and settings table.
declare const router: Router;
declare function verifyAdmin(req: Request): Promise<{ userId: string } | null>;
declare const db: {
  getOverride(userId: string): Promise<AiModelOverride | null>;
  setOverride(userId: string, next: AiModelOverride | null): Promise<void>;
};

// Single-tenant dev default; supply a principal-keyed AiLadderStore in production.
const ladderStore = memoryLadderStore<{ userId: string }>();

export const aiSettingsService = createAiSettingsService({
  router,
  getOverride: (ctx) => db.getOverride(ctx.userId),
  setOverride: (ctx, next) => db.setOverride(ctx.userId, next),
  ladderStore,
  quickPicks: [{ id: "fast", label: "Fast", provider: "openai", model: "gpt-6-luna", capabilities: ["tools", "json"] }],
});

export const chatEngine = createChatEngine({
  router,
  resolveRouting: aiSettingsService.ladder!.resolveRouting,
});

const authorize = async (req: Request) => {
  const admin = await verifyAdmin(req);
  return admin ? { userId: admin.userId } : null;
};

export const handleAiSettings = createAiSettingsHandler({ service: aiSettingsService, authorize });
export const handleAiSettingsLadder = createAiSettingsLadderHandlers({ service: aiSettingsService, authorize });
export const ladderPaths = aiSettingsLadderEndpoints("/api/ai/settings");
```

### Live models and Disabled Models

With `router.modelSettings`, pass `disabledModelStore` to hide models from pickers:

```ts
import type { Router } from "@pelen/kit/ai";
import { createAiSettingsModelsHandler, createAiSettingsService, memoryDisabledModelStore } from "@pelen/kit/chat/server";

declare const router: Router;

const service = createAiSettingsService({ router, disabledModelStore: memoryDisabledModelStore() });
export const models = createAiSettingsModelsHandler({ service });
```

New models start enabled. Active overrides and ladder steps cannot be disabled (`409`), and disabled models cannot be selected (`400`). Because Disabled Models only hide choices in the UI, keep provider `allow` lists as the security boundary and implement a principal-scoped `AiDisabledModelStore` for multi-user apps (`memoryDisabledModelStore()` is shared).

### Embedding, image and transcription ladders

Chat, embedding, image and transcription each have their own ladder. Pass one `AiLadderStore` per capability to make the last three editable, and pass the resolved routes to the Router:

```ts
import { createRouter, openai } from "@pelen/kit/ai";
import { capabilityState } from "@pelen/kit/chat";
import { createAiSettingsCapabilitiesHandler, createAiSettingsService, memoryLadderStore } from "@pelen/kit/chat/server";

const router = createRouter({ providers: [openai({ defaultModel: "gpt-6-luna" })] });
const service = createAiSettingsService({
  router,
  capabilityLadders: { embedding: memoryLadderStore(), image: memoryLadderStore(), transcription: memoryLadderStore() },
  onCapabilityError: (error, _ctx, capability) => console.error(capability, error),
});
export const capabilities = createAiSettingsCapabilitiesHandler({ service });

const embedding = capabilityState(await service.get(undefined), "embedding");
console.log(embedding?.effective, embedding?.ladder?.revision);

const routes = await service.capabilities!.resolveRoutes(undefined, "embedding");
const { embeddings, space } = await router.embed({ input: "Hello", routes });
console.log(embeddings.length, space);
```

- **One shape for every capability:** `capabilityState(snapshot, capability)` returns the same `AiCapabilityState` for all four. Chat and transcription are read from the existing snapshot fields; embedding and image live in `snapshot.capabilities`, only when they have a store.
- **Embedding Space:** a ladder that mixes Embedding Spaces is rejected (`400`). Saving a ladder in another space requires re-indexing, so store `space` next to your index and compare it. An invalid saved ladder (`ladder.invalid`) falls back to the deployment ladder.
- **Isolated failures:** when one store cannot be read, only that capability becomes read-only and `onCapabilityError` receives the error. `resolveRoutes()` rejects instead of guessing.
- **Speech-to-text:** pass `routes: (ctx) => service.capabilities!.resolveRoutes(ctx, "transcription")` to `createChatTranscribeHandler`. `chatFeature({ voice: true })` does this for you. A voice override wins over the ladder.
- **Disabled Models:** a model on any active ladder cannot be disabled (`409`), and a disabled model cannot be added to one (`400`).
- **Images:** the Router validates and reports the image ladder; your application generates the images.

### Voice transcription & voice overrides

Mount `chatFeature({ voice: true })` and `aiSettingsFeature({ voice: true })` (or standalone `createChatTranscribeHandler` and `createAiSettingsVoiceHandler`) to serve `POST {basePath}/chat/transcribe` and `PUT`/`DELETE {basePath}/ai/settings/voice`:

- **Client helpers (`@pelen/kit/chat`):** `transcribeChatAudio(audio, options)` uploads audio (`multipart/form-data` or raw bytes), `createVoiceSettingsClient(options)` saves/resets server voice overrides, and `chatTranscribeEndpoint` / `aiSettingsVoiceEndpoint` derive endpoint URLs from `apiBase` or `settingsEndpoint`.
- **UI integration (`@pelen/kit/ui`):** `createVoiceController()` automatically reads `<PelenApiProvider>` to wire Provider API mode to `transcribeChatAudio`, drives the inline mic/stop/transcribing control and compact flowing waveform pill in `<ChatComposer>`, and pairs with `<VoiceSettingsCard>` (embedded inside `<ChatSettingsPanel>` while speech-to-text is enabled, or usable standalone). Wrap your app in `<ChatSettingsProvider>` (backed by `createChatSettings()` and `useChatSettings()`) so floating button, attachment upload, and speech-to-text toggles propagate automatically to `<ChatLauncher>` and `<ChatPanel>`.

```ts
import {
  aiSettingsVoiceEndpoint,
  chatTranscribeEndpoint,
  createVoiceSettingsClient,
  transcribeChatAudio,
} from "@pelen/kit/chat";

declare const recording: Blob;

export const transcribeUrl = chatTranscribeEndpoint("/api"); // "/api/chat/transcribe"
export const voiceSettingsUrl = aiSettingsVoiceEndpoint("/api/ai/settings"); // "/api/ai/settings/voice"

export async function runVoiceDemo(): Promise<string> {
  const voiceSettings = createVoiceSettingsClient({ apiBase: "/api" });
  await voiceSettings.save({ provider: "openai", model: "gpt-4o-mini-transcribe" });
  const transcript = await transcribeChatAudio(recording, { apiBase: "/api", language: "en" });
  return transcript.text;
}
```

## Usage reporting & turn cost accounting

Stream per-turn token and cost totals to the UI, attribute multi-step tool loops to sessions, and expose a read-only usage endpoint for dashboards:

- **Turn and session usage:** `done.usage` (`ChatUsage`, validated by `isChatUsage` and `ChatUsageSchema`) carries optional `cachedInputTokens`, `cacheWriteInputTokens`, `estimatedCostUsd`, and `costIncomplete`. `reduceChat` rolls them into `ChatState.sessionUsage`, persisted on `StoredChatMessage.usage` and `ChatSessionSummary.usage`.
- **Tool-loop attribution:** `createChatEngine` and `runToolLoop` attach `UsageAttribution` (`scope: "chat"`, `sessionId`) to each call so the router's `UsageLedger` tracks multi-step turns.
- **Usage service:** `createUsageService({ router, resolveQuery?, includeBudget? })` returns validated `UsageSnapshot` payloads and sanitized `UsageServiceError`s. Passing `resolveQuery(ctx, query)` scopes queries by tenant and defaults `includeBudget` to `false` so deployment-wide `BudgetPolicy` caps stay private.
- **HTTP endpoint:** Mount `GET /api/ai/usage` (`cache-control: no-store`, `405` + `Allow: GET` for other methods) via `createUsageHandler` or `usageFeature`.
- **Client (`@pelen/kit/chat`):** `usageEndpoints(apiBase)` resolves `{ usage: "{apiBase}/ai/usage" }`, and `createUsageClient` validates responses (`isUsageSnapshot`) with bounded filters and `AbortSignal`.

Scope a usage handler per tenant and configure the matching client:

```ts
import type { Router } from "@pelen/kit/ai";
import { createUsageClient, isUsageSnapshot, usageEndpoints } from "@pelen/kit/chat";
import { createUsageHandler, createUsageService } from "@pelen/kit/chat/server";

type User = { tenantId: string };
declare const router: Router;
declare function verifySession(req: Request): Promise<User | null>;

const usageService = createUsageService<User>({
  router,
  resolveQuery: (ctx, query) => ({
    ...query,
    tags: { tenant: ctx.tenantId },
  }),
  // includeBudget defaults to false whenever resolveQuery is configured.
});

export const handleUsage = createUsageHandler({
  service: usageService,
  authorize: verifySession,
});

export const usageClient = createUsageClient({
  endpoint: usageEndpoints("/api").usage,
});
export { isUsageSnapshot };
```

## Custom SSE streams

Use `createSSEResponse` for custom SSE endpoints with heartbeats and disconnect handling:

```ts
import { createSSEResponse } from "@pelen/kit/chat/server";

export function GET(request: Request) {
  return createSSEResponse({
    signal: request.signal,
    onStream: async (writer) => {
      writer.send({ type: "delta", text: "Hello" });
      writer.send({ type: "done", finishReason: "stop" });
    },
  });
}
```

## Client transports

A Chat Transport is `(request, signal) => AsyncIterable<ChatEvent>`:

```ts
import { scriptedReply, scriptedTransport, sseTransport } from "@pelen/kit/chat";

// Production: POSTs to your createChatHandler endpoint.
const live = sseTransport({ url: "/api/chat" });

// Docs, demos, and tests: deterministic replies with zero API keys.
const demo = scriptedTransport({
  script: (req) => scriptedReply(`You asked: ${req.message.content}`, { chunkSize: 6, statusLabel: "Thinking..." }),
});
```

Every live chat preview on this site uses `scriptedTransport`. Test `createChatHandler` end to end against a real Router with `runChatTurn` from the [Testing kit](testing.md).

## Reducer

`reduceChat(state, event)` turns Chat Events into `UiMessage[]` in any framework (`createPelenChat` wraps it for SolidJS):

```ts
import { initialChatState, reduceChat, sseTransport, streamChat } from "@pelen/kit/chat";

const transport = sseTransport({ url: "/api/chat" });
let state = initialChatState();
for await (const event of streamChat({ message: { content: "Hi" } }, { transport, signal: new AbortController().signal })) {
  state = reduceChat(state, event);
}
```
