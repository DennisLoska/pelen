---
name: pelen-chat
description: Use when implementing streaming SSE or tRPC chat endpoints, MediaPart or CustomPart events, code highlighting, session stores, AI settings services, or client chat transports with @pelen/kit/chat, @pelen/kit/chat/server, and @pelen/kit/rpc.
---

# @pelen/kit/chat & @pelen/kit/chat/server

`@pelen/kit/chat` defines the isomorphic Chat Protocol (SSE framing, 11 typed Chat Events including `media` and `custom`, pure reducer, `tokenizeCode`, `safeMediaUrl`, client transports). `@pelen/kit/chat/server` provides `createChatEngine`, `createChatHandler`, `createChatSessionsHandler`, `createAiSettingsService`, `createAiSettingsHandler`, and Hono adapters wired to `@pelen/kit/ai`. `@pelen/kit/rpc` and `@pelen/kit/rpc/server` layer optional tRPC v11 + Zod v4 routers over the same services.

## When to use

Use for `/api/chat`, `/api/chat/sessions`, `/api/ai/settings`, or `/api/trpc` endpoints, Hono/Fetch servers, `ChatSessionStore` persistence, `MediaPart`/`CustomPart` tool outputs, fenced code highlighting, or server-free `scriptedTransport` previews.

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
7. `media` — `{ type: "media", media: MediaPart }` (`type: "media"`, `kind: "image" | "video" | "audio"`, validated `url`, optional `id`, `alt`, `title`, `mimeType`, `poster`, `width`, `height`, `durationSec`, `meta`)
8. `custom` — `{ type: "custom", part: CustomPart }`
9. `done` — `{ type: "done", finishReason, route?, usage? }`
10. `aborted` — `{ type: "aborted" }`
11. `error` — `{ type: "error", code, message, retryable }`

`CustomPart` (`{ type: "custom", id, kind, data }`): `id` 1–200 ASCII (`[A-Za-z0-9][A-Za-z0-9._:-]*`); `kind` ≤ 128 ASCII characters across at least two dot-separated segments (`[a-z][a-z0-9_-]*`, e.g. `demo.job`); ≤ 65,536 UTF-8 bytes compact JSON, ≤ 16 container depth, ≤ 4,096 JSON values; rejects cycles, accessors, non-finite numbers, and `__proto__`/`constructor`/`prototype`. Max 64 distinct IDs per assistant message; same-ID + same-kind updates replace `data` in place (kind conflicts ignored).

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

Mount `server.fetch` at `/api` (prefix intact); Base Path matches segments after percent-decoding (upper/lowercase hex escapes match; encoded separators/malformed segments stay invalid). `chatFeature` shares one engine with sessions unless `sessions: false`, honoring overrides (and saved Ladder Overrides when `aiSettingsFeature({ ladder: true | { store } })` is enabled) unless `route`/`resolveRouting`/`agent.route` is set. Omitting `authorize` runs open (`ctx: undefined`); configured `authorize` rejects `null`/`undefined` with 401; `public: true` Custom Routes skip `authorize` while Origin Guard still applies. Scope `memorySessionStore({ principal: (ctx) => ctx.userId })`, `AiLadderStore<Ctx>`, and `getOverride`/`setOverride` per principal.

### Origin Guard

With `csrf.allowedHosts`, Origin Guard checks `req.url` and `Host` (ignoring `X-Forwarded-Host`) on every method (including `GET`, `HEAD`, `OPTIONS`): host-only matches any port, `host:port` matches effective HTTP `80`/HTTPS `443`, hostnames are case-insensitive, IPv6 is bracketed, `[]` rejects all, and invalid config/entries/wildcards/schemes throw `TypeError`. Afterward, safe methods pass and unsafe methods enforce exact `csrf.allowedOrigins`, `Sec-Fetch-Site` (`same-origin`/`none`), or matching `Origin` + URL/`Host` (403). Handle CORS/preflights in the host; `csrf: false` disables both checks (token-only APIs).

### Advanced: low-level handlers

Enforce CSRF yourself on direct handlers. Standalone Chat (`createChatHandler`), Chat Sessions (`createChatSessionsHandler`), and AI Settings (`createAiSettingsHandler`, `createAiSettingsLadderHandlers`) handlers accept anonymous requests when `authorize` is omitted and reject both `null` and `undefined` with 401 when configured. AI Settings handlers return sanitized HTTP 499 (`cache-control: no-store`) and skip `onError` on confirmed client disconnect or already-aborted requests, while internal aborts on active requests follow normal error handling. Share one `ChatEngine` with `createChatSessionsHandler({ engine })` so deletion aborts active turns:

```ts
import { openai, pelen } from "@pelen/kit/ai";
import { createAiSettingsHandler, createAiSettingsLadderHandlers, createAiSettingsService, createChatEngine, createChatHandler, createChatSessionsHandler, createHonoChatRoute, memoryLadderStore, memorySessionStore, type ChatSessionStore, type ChatTool } from "@pelen/kit/chat/server";

type Principal = { userId: string };
declare function verifySession(req: Request): Promise<{ id: string; role: "user" | "admin" } | null>;
declare function loadOverride(id: string): { provider: string; model: string } | null;
declare function saveOverride(id: string, next: { provider: string; model: string } | null): void;

const router = pelen().use(openai({ defaultModel: "gpt-6-luna" })).build();
const store: ChatSessionStore<Principal> = memorySessionStore({ principal: (c) => c.userId });
export const aiSettingsService = createAiSettingsService<Principal>({
  router,
  getOverride: (c) => loadOverride(c.userId),
  setOverride: (c, next) => saveOverride(c.userId, next),
  ladderStore: memoryLadderStore<Principal>(),
});
const lookupTool: ChatTool<Principal> = { name: "lookup_status", parameters: { type: "object", properties: {} }, execute: async () => ({ ok: true }) };
const engine = createChatEngine<Principal>({ router, store, tools: [lookupTool], maxToolSteps: 6, resolveRouting: aiSettingsService.ladder!.resolveRouting });
const authorize = async (req: Request): Promise<Principal | null> => { const u = await verifySession(req); return u ? { userId: u.id } : null; };
const adminAuth = async (req: Request): Promise<Principal | null> => { const u = await verifySession(req); return u?.role === "admin" ? { userId: u.id } : null; };

export const handleChat = createChatHandler({ engine, authorize });
export const honoChat = createHonoChatRoute({ engine, authorize });
export const handleSessions = createChatSessionsHandler({ engine, authorize });
export const handleAiSettings = createAiSettingsHandler({ service: aiSettingsService, authorize: adminAuth });
export const handleAiSettingsLadder = createAiSettingsLadderHandlers({ service: aiSettingsService, authorize: adminAuth });
```

### Publish and persist Custom Parts

Return `toolCustomResult(data, parts, summary?)` from a tool (compose media with `toolMediaResult(data, media)`): media and cards stream after tool guardrails pass; only inner `data` reaches the model. Send client-safe live updates with `emitCustomPart` inside `ChatTool.execute(args, { signal, emitCustomPart })` or `onTurnStart` (runs after `session`, before the Tool Loop; return cleanup). Stop when `signal.aborted` or `emitCustomPart` returns `false`.

```ts
import type { Router } from "@pelen/kit/ai";
import { createChatEngine } from "@pelen/kit/chat/server";

export function createQueuedChat(router: Router) {
  return createChatEngine({
    router,
    onTurnStart({ signal, emitCustomPart }) {
      if (!emitCustomPart({ type: "custom", id: "req", kind: "app.status", data: { label: "Queued" } })) return;
      const timer = setTimeout(() => { if (!signal.aborted) emitCustomPart({ type: "custom", id: "req", kind: "app.status", data: { label: "Waiting" } }); }, 500);
      return () => clearTimeout(timer);
    },
  });
}
```

Persist `StoredChatMessage.displayParts` in custom session stores to restore cards in order; display-only assistant rows are excluded from model history.

### Optional tRPC v11 Layer (`@pelen/kit/rpc` & `@pelen/kit/rpc/server`)

- Server: `createPelenRouter`, `createChatTrpcRouter`, `createAiSettingsTrpcRouter` (`get`, `setOverride`, `resetOverride`, `ladder.{save,models,refreshModels}`), `createSystemTrpcRouter`, `createPelenFetchHandler`, `createHonoTrpcRoute`, `zodChatTool`.
- Client: `createPelenClient`, `trpcChatTransport`, `trpcAiSettingsClient` (with `ladder: AiLadderClient`), `trpcSystemTelemetryClient`, `zodStructuredSchema`, Zod v4 schemas (`ChatRequestSchema`, `ChatEventSchema`, `MediaPartSchema`, `CustomPartSchema`, `UiMessagePartSchema`, `AiSettingsSnapshotSchema`, `AiLadderStateSchema`, `AiLadderWriteSchema`, `AiProviderModelsInputSchema`, `AiProviderModelOptionSchema`, `AiProviderModelsSchema`, `AiProviderModelSourceSchema`, `AiProviderModelDiscoveryIssueSchema`, `SystemSnapshotSchema`).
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
