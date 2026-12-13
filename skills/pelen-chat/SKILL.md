---
name: pelen-chat
description: Use when implementing streaming SSE or tRPC chat endpoints, MediaPart events, code highlighting, session stores, AI settings services, or client chat transports with @pelen/kit/chat, @pelen/kit/chat/server, and @pelen/kit/rpc.
---

# @pelen/kit/chat & @pelen/kit/chat/server

`@pelen/kit/chat` defines the isomorphic Chat Protocol (SSE framing, 10 typed Chat Events including `media` / `MediaPart`, pure state reducer, zero-dependency syntax tokenizer `tokenizeCode`, `safeMediaUrl`, and client transports). `@pelen/kit/chat/server` provides `createChatEngine`, `createChatHandler`, `createChatSessionsHandler`, `createAiSettingsService`, `createAiSettingsHandler`, and Hono adapters wired to `@pelen/kit/ai`. `@pelen/kit/rpc` + `@pelen/kit/rpc/server` layer optional typed tRPC v11 + Zod v4 routers over the same services.

## When to use

Use this skill when building `/api/chat`, `/api/chat/sessions`, `/api/ai/settings`, or `/api/trpc` endpoints, integrating Hono or Fetch servers, persisting histories behind `ChatSessionStore`, emitting rich `MediaPart` tool outputs, syntax-highlighting fenced code blocks, or driving server-free previews with `scriptedTransport`.

## Install

```bash
npm install @pelen/kit
# optional for @pelen/kit/rpc and @pelen/kit/rpc/server:
npm install zod @trpc/client @trpc/server
```

`@pelen/kit/chat` is isomorphic with zero dependencies. `@pelen/kit/chat/server` runs on Node, Bun, Deno, Cloudflare Workers and Vercel Edge with zero UI or RPC dependencies (Web-standard APIs only; no `nodejs_compat` flag). Serve handlers with `Bun.serve({ idleTimeout: 30, fetch: handleChat })` (Bun's 10 s default idle timeout is shorter than the 15 s chat heartbeat), `Deno.serve(handleChat)`, or a Workers `fetch` export; on Workers build the router with `pelen({ env, providers })` once per `env`, not per request.

## Core API

### Chat Protocol (`@pelen/kit/chat`)

Header: `x-pelen-chat: 1` (`CHAT_PROTOCOL_HEADER`, `CHAT_PROTOCOL_VERSION`).

All 10 Chat Event `type` variants:
1. `session` — `{ type: "session", sessionId, messageId }`
2. `status` — `{ type: "status", phase, label? }`
3. `delta` — `{ type: "delta", text }`
4. `reasoning` — `{ type: "reasoning", text }`
5. `tool_call` — `{ type: "tool_call", id, name, args, activityLabel? }`
6. `tool_result` — `{ type: "tool_result", id, ok, summary?, result? }`
7. `media` — `{ type: "media", media: MediaPart }` (`type: "media"`, `kind: "image" | "video" | "audio"`, validated `url`, optional `id`, `alt`, `title`, `mimeType`, `poster`, `width`, `height`, `durationSec`, `meta`)
8. `done` — `{ type: "done", finishReason, route?, usage? }`
9. `aborted` — `{ type: "aborted" }`
10. `error` — `{ type: "error", code, message, retryable }`

Client transports, reducer, syntax highlighting, and media URL sanitization:

```ts
import {
  initialChatState,
  reduceChat,
  safeMediaUrl,
  scriptedReply,
  scriptedTransport,
  sseTransport,
  streamChat,
  tokenizeCode,
} from "@pelen/kit/chat";

const live = sseTransport({ url: "/api/chat" });
const demo = scriptedTransport({
  script: scriptedReply("Hello from scripted mode!", { chunkSize: 6 }),
  speed: 1,
});

const tokens = tokenizeCode("const ok = true;", "ts");
const safeUrl = safeMediaUrl("https://cdn.example.com/plot.png"); // rejects javascript:/data:text/html

let state = initialChatState();
const controller = new AbortController();
for await (const event of streamChat({ message: { content: "Hi" } }, { transport: live, signal: controller.signal })) {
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

Mount `server.fetch` at `/api` with the prefix intact. `chatFeature` shares one engine with sessions unless you pass `sessions: false`. On the same Router, an explicit settings override pins chat unless `route` or `agent.route` is set. Otherwise the fallback ladder applies.

Before deployment set `authorize` to verify each caller. Pelen Server rejects `null` or `undefined` with 401 `unauthorized`. Omitting `authorize` leaves it open with `ctx: undefined` and requires that `Ctx` admit `undefined`. For object principals use `memorySessionStore({ principal: (ctx) => ctx.userId })` or another principal-scoped store. Provide `getOverride` and `setOverride` keyed by principal to avoid sharing the single-tenant default.

### Origin Guard

For unsafe methods the Pelen Server first allows exact `csrf.allowedOrigins` matches. With `Sec-Fetch-Site` present only `same-origin` and `none` pass. Otherwise a supplied `Origin` must match the request URL host and any `Host` header. Handle CORS and preflights in the host. Reserve `csrf: false` for token-only APIs.

### Advanced: low-level handlers

When mounting handlers directly, enforce CSRF protection yourself. Use `createChatSessionsHandler({ engine })` with the same Chat Engine as chat so deletion aborts an active turn. Pass `authorize` to each protected handler.

`createChatEngine` and `createAiSettingsService` power both Fetch/Hono routes and `@pelen/kit/rpc/server`:

```ts
import { openai, pelen } from "@pelen/kit/ai";
import {
  createAiSettingsHandler,
  createAiSettingsService,
  createChatEngine,
  createChatHandler,
  createChatSessionsHandler,
  createHonoChatRoute,
  memorySessionStore,
  type ChatSessionStore,
  type ChatTool,
} from "@pelen/kit/chat/server";

interface AuthPrincipal {
  userId: string;
}

declare function verifySessionCookie(req: Request): Promise<{ id: string; role: "user" | "admin" } | null>;

const router = pelen().use(openai({ defaultModel: "gpt-6-luna" })).build();
const store: ChatSessionStore<AuthPrincipal> = memorySessionStore({
  principal: (ctx) => ctx.userId,
});

const lookupTool: ChatTool<AuthPrincipal> = {
  name: "lookup_status",
  description: "Return system health",
  parameters: { type: "object", properties: {} },
  execute: async () => ({ healthy: true }),
  summarize: () => "System healthy",
};

const engine = createChatEngine<AuthPrincipal>({
  router,
  store,
  tools: [lookupTool],
  maxToolSteps: 6,
});

const authorize = async (req: Request): Promise<AuthPrincipal | null> => {
  const user = await verifySessionCookie(req);
  return user ? { userId: user.id } : null;
};

export const handleChat = createChatHandler({ engine, authorize });
export const honoChat = createHonoChatRoute({ engine, authorize });
export const handleSessions = createChatSessionsHandler({ engine, authorize });

// Local-dev only; persist overrides per authenticated principal in your DB in production.
const devOverrides = new Map<string, { provider: string; model: string }>();
const aiSettingsOptions = {
  router,
  getOverride: (ctx: AuthPrincipal) => devOverrides.get(ctx.userId) ?? null,
  setOverride: (ctx: AuthPrincipal, next: { provider: string; model: string } | null) => {
    if (next === null) devOverrides.delete(ctx.userId);
    else devOverrides.set(ctx.userId, next);
  },
  quickPicks: [{ id: "fast", label: "Fast", provider: "openai", model: "gpt-6-luna", capabilities: ["tools" as const] }],
};

// Transport-neutral service (pass `{ service: aiSettingsService }` to `createAiSettingsTrpcRouter`):
export const aiSettingsService = createAiSettingsService<AuthPrincipal>(aiSettingsOptions);

export const handleAiSettings = createAiSettingsHandler<AuthPrincipal>({
  ...aiSettingsOptions,
  authorize: async (req) => {
    const user = await verifySessionCookie(req);
    return user && user.role === "admin" ? { userId: user.id } : null;
  },
});
```

### Optional tRPC v11 Layer (`@pelen/kit/rpc` & `@pelen/kit/rpc/server`)

- Server (`@pelen/kit/rpc/server`): `createPelenRouter({ chat, aiSettings, system })`, `createChatTrpcRouter({ engine })`, `createAiSettingsTrpcRouter({ service })`, `createSystemTrpcRouter({ sampler })`, `createPelenFetchHandler`, `createHonoTrpcRoute`, `zodChatTool`.
- Client (`@pelen/kit/rpc`): `createPelenClient({ url: "/api/trpc" })`, `trpcChatTransport(client)`, `trpcAiSettingsClient(client)`, `trpcSystemTelemetryClient(client)`, `zodStructuredSchema`, and Zod v4 schemas (`ChatRequestSchema`, `ChatEventSchema`, `MediaPartSchema`, `AiSettingsSnapshotSchema`, `SystemSnapshotSchema`).

## Composition rules

- Verify caller identity inside `authorize` using a signed session cookie or verified bearer token; never trust unverified client-supplied headers like `x-user-id`.
- Implement `ChatSessionStore<Ctx>` (`create`, `load`, `append`, `truncate`, `list`, `delete`, plus optional `principal`) to back sessions with your database while scoping every read/write to the authorized principal.
- Use `createChatEngine` and `createAiSettingsService` when sharing logic across Fetch handlers and `@pelen/kit/rpc/server` tRPC routers.
- Pass `agent` (from `defineAgent`) or `tools` (from `defineTool` / `zodChatTool`) into `createChatEngine` / `createChatHandler` to enable guardrails and `toolMediaResult` `media` event emission.
- Use `onError` for server-side observability; client responses are sanitized via `toChatError` / `SAFE_CHAT_ERROR_MESSAGES`.
- Pass `route: (ctx) => getOverride(ctx)` to connect saved AI Settings overrides to chat turns, and read snapshot `effectiveStatus` for the active or pinned route's quota scope.
- Keep `maxToolSteps` bounded so tool loops terminate cleanly with `finishReason: "tool_limit"`.
- On Cloudflare Workers / Vercel Edge, keep `memorySessionStore()` at module scope for demos and use a durable `ChatSessionStore` (KV, D1, Durable Objects) in production; never import Host Entry Points (`@pelen/kit/ai/fs`) there.

## Anti-patterns

- Trusting unverified client headers like `x-user-id` in `authorize` instead of verifying a signed session cookie or token.
- Importing `@pelen/kit/chat/server` or `@pelen/kit/rpc/server` in browser bundles; browsers should only import `@pelen/kit/chat` or `@pelen/kit/rpc`.
- Sharing `memorySessionStore()` without a `principal` resolver when `authorize` returns per-request objects.
- Returning raw stack traces or upstream provider error bodies inside `mapError` or tool `summarize` outputs.
- Skipping `safeMediaUrl` when rendering user- or tool-supplied media URLs, or skipping `AbortSignal` propagation in `streamChat` and `ChatTool.execute`.
