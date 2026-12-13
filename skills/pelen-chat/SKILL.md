---
name: pelen-chat
description: Use when implementing streaming SSE or tRPC chat endpoints, MediaPart or CustomPart events, code highlighting, session stores, AI settings services, or client chat transports with @pelen/kit/chat, @pelen/kit/chat/server, and @pelen/kit/rpc.
---

# @pelen/kit/chat & @pelen/kit/chat/server

`@pelen/kit/chat` defines the isomorphic Chat Protocol (SSE framing, 11 typed Chat Events including `media` and `custom`, pure state reducer, zero-dependency syntax tokenizer `tokenizeCode`, `safeMediaUrl`, and client transports). `@pelen/kit/chat/server` provides `createChatEngine`, `createChatHandler`, `createChatSessionsHandler`, `createAiSettingsService`, `createAiSettingsHandler`, and Hono adapters wired to `@pelen/kit/ai`. `@pelen/kit/rpc` + `@pelen/kit/rpc/server` layer optional typed tRPC v11 + Zod v4 routers over the same services.

## When to use

Use this skill when building `/api/chat`, `/api/chat/sessions`, `/api/ai/settings`, or `/api/trpc` endpoints, integrating Hono or Fetch servers, persisting histories behind `ChatSessionStore`, emitting rich `MediaPart` tool outputs, syntax-highlighting fenced code blocks, or driving server-free previews with `scriptedTransport`.

API reference: `https://pelen.dev/docs/api/chat.md` and `https://pelen.dev/docs/api/chat-server.md`.

## Install

```bash
npm install @pelen/kit
# optional for @pelen/kit/rpc and @pelen/kit/rpc/server:
npm install zod @trpc/client @trpc/server
```

`@pelen/kit/chat` is isomorphic with zero deps. `@pelen/kit/chat/server` uses Web-standard APIs and runs on Node, Bun and Deno. On Bun use `Bun.serve({ idleTimeout: 30, fetch })` (default 10 s undercuts the 15 s heartbeat). Use the Node.js runtime on Vercel. See https://pelen.dev/runtimes for the Cloudflare Workers example and local test coverage.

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

Mount `server.fetch` at `/api` (prefix intact). `chatFeature` shares one engine with sessions unless `sessions: false`, and honors settings overrides unless `route`/`agent.route` is set. Set `authorize` before deployment (returning `null`/`undefined` yields 401; omitting it leaves `ctx: undefined`). Scope `memorySessionStore({ principal: (ctx) => ctx.userId })` and `getOverride`/`setOverride` per principal.

### Origin Guard

Unsafe methods allow exact `csrf.allowedOrigins` matches, `Sec-Fetch-Site` (`same-origin`/`none`), or matching `Origin` + URL/`Host`. Handle CORS/preflights in the host; use `csrf: false` only for token-only APIs.

### Advanced: low-level handlers

Enforce CSRF yourself when mounting handlers directly. Share one `ChatEngine` with `createChatSessionsHandler({ engine })` so deletion aborts active turns. `createChatEngine` and `createAiSettingsService` power Fetch/Hono routes and `@pelen/kit/rpc/server`:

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

### Publish and persist Custom Parts

Return `toolCustomResult(data, parts, summary?)` from a tool (compose media via `toolCustomResult(toolMediaResult(data, media), parts, summary)`): media and cards stream after tool guardrails pass; only inner `data` reaches the model. Live updates reach clients before result guardrails run. Send only client-safe data with `emitCustomPart` inside `ChatTool.execute(args, { signal, emitCustomPart })` or `onTurnStart` on `createChatEngine` / `createChatHandler` / `chatFeature` (runs after `session`, before the Tool Loop; return a cleanup callback). Stop when `signal.aborted` or `emitCustomPart` returns `false`.

```ts
import type { Router } from "@pelen/kit/ai";
import { createChatEngine } from "@pelen/kit/chat/server";

export function createQueuedChat(router: Router) {
  return createChatEngine({
    router,
    onTurnStart({ signal, emitCustomPart }) {
      if (!emitCustomPart({ type: "custom", id: "request", kind: "app.status", data: { label: "Queued" } })) {
        return;
      }
      const timer = setTimeout(() => {
        if (!signal.aborted) {
          emitCustomPart({ type: "custom", id: "request", kind: "app.status", data: { label: "Waiting for reply" } });
        }
      }, 500);
      return () => clearTimeout(timer);
    },
  });
}
```

Persist optional `StoredChatMessage.displayParts` in custom session stores so reloads restore cards in order; display-only assistant rows are excluded from model history.

### Optional tRPC v11 Layer (`@pelen/kit/rpc` & `@pelen/kit/rpc/server`)

- Server (`@pelen/kit/rpc/server`): `createPelenRouter`, `createChatTrpcRouter`, `createAiSettingsTrpcRouter`, `createSystemTrpcRouter`, `createPelenFetchHandler`, `createHonoTrpcRoute`, `zodChatTool`.
- Client (`@pelen/kit/rpc`): `createPelenClient`, `trpcChatTransport`, `trpcAiSettingsClient`, `trpcSystemTelemetryClient`, `zodStructuredSchema`, and Zod v4 schemas (`ChatRequestSchema`, `ChatEventSchema`, `MediaPartSchema`, `CustomPartSchema`, `UiMessagePartSchema`, `AiSettingsSnapshotSchema`, `SystemSnapshotSchema`).

## Composition rules

- Verify caller identity in `authorize` (signed cookie/token); never trust client headers like `x-user-id`.
- Back `ChatSessionStore<Ctx>` with your DB, scoped to the authorized principal; share `createChatEngine` / `createAiSettingsService` across Fetch and tRPC.
- Pass `agent` (`defineAgent`) or `tools` (`defineTool`/`zodChatTool`) for guardrails, `toolMediaResult`, and `toolCustomResult`; keep `maxToolSteps` bounded.
- Use `onError` for observability (clients see sanitized `toChatError` messages); wire `route: (ctx) => getOverride(ctx)` for AI Settings overrides.
- For Workers, build the router once per `env` and use a durable `ChatSessionStore` in production. Keep Host Entry Points such as `@pelen/kit/ai/fs` out of edge bundles. See `https://pelen.dev/docs/api/ai-fs.md` for the filesystem helpers available on Node, Bun and Deno.

## Anti-patterns

- Trusting `x-user-id`, or importing `@pelen/kit/chat/server` / `@pelen/kit/rpc/server` in browser bundles.
- Sharing `memorySessionStore()` without `principal` when `authorize` returns per-request objects.
- Leaking raw errors/stacks in `mapError` or `summarize`, skipping `safeMediaUrl`, or ignoring `AbortSignal`.
