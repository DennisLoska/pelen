---
name: pelen-chat
description: Use when implementing streaming SSE chat endpoints, tool loops, session stores, AI settings endpoints, or client chat transports with pelen/chat and pelen/chat/server.
---

# pelen/chat & pelen/chat/server

`pelen/chat` defines the isomorphic Chat Protocol (SSE framing, 9 typed Chat Events, pure state reducer, and client transports). `pelen/chat/server` provides Fetch-standard handlers wired to `pelen/ai` with bounded tool execution and safe client errors.

## When to use

Use this skill when building `/api/chat` and `/api/ai-settings` endpoints, integrating Hono or standard Fetch servers, persisting chat histories behind `ChatSessionStore`, consuming SSE streams in any JS client, or driving server-free previews with `scriptedTransport`.

## Install

```bash
npm install pelen
# or: bun add pelen | pnpm add pelen | yarn add pelen
```

`pelen/chat` is isomorphic with zero dependencies. `pelen/chat/server` runs on Node or Bun with zero UI dependencies.

## Core API

### Chat Protocol (`pelen/chat`)

Header: `x-pelen-chat: 1` (`CHAT_PROTOCOL_HEADER`, `CHAT_PROTOCOL_VERSION`).

All 9 Chat Event `type` variants:
1. `session` — `{ type: "session", sessionId, messageId }`
2. `status` — `{ type: "status", phase, label? }`
3. `delta` — `{ type: "delta", text }`
4. `reasoning` — `{ type: "reasoning", text }`
5. `tool_call` — `{ type: "tool_call", id, name, args }`
6. `tool_result` — `{ type: "tool_result", id, ok, summary?, result? }`
7. `done` — `{ type: "done", finishReason, route?, usage? }`
8. `aborted` — `{ type: "aborted" }`
9. `error` — `{ type: "error", code, message, retryable }`

Client transports and pure reducer:

```ts
import {
  initialChatState,
  reduceChat,
  scriptedReply,
  scriptedTransport,
  sseTransport,
  streamChat,
} from "pelen/chat";

// Production SSE transport:
const live = sseTransport({ url: "/api/chat" });

// Deterministic server-free transport for tests & docs:
const demo = scriptedTransport({
  script: scriptedReply("Hello from scripted mode!", { chunkSize: 6 }),
  speed: 1,
});

let state = initialChatState();
const controller = new AbortController();
for await (const event of streamChat({ message: { content: "Hi" } }, { transport: live, signal: controller.signal })) {
  state = reduceChat(state, event);
}
```

### Server Handlers (`pelen/chat/server`)

Fetch-standard chat handler with bounded Tool Loop (`maxToolSteps`, default `8`) and Hono adapter:

```ts
import { openai, pelen } from "pelen/ai";
import {
  createAiSettingsHandler,
  createChatHandler,
  createHonoChatRoute,
  memorySessionStore,
  type ChatSessionStore,
  type ChatTool,
  type CreateChatHandlerOptions,
} from "pelen/chat/server";

interface AuthPrincipal {
  userId: string;
}

// Replace with your app's verified session cookie or signed bearer token authenticator.
declare function verifySessionCookie(
  req: Request,
): Promise<{ id: string; role: "user" | "admin" } | null>;

const router = pelen().use(openai({ defaultModel: "gpt-4o-mini" })).build();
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

const chatHandlerOptions: CreateChatHandlerOptions<AuthPrincipal> = {
  router,
  store,
  authorize: async (req) => {
    const user = await verifySessionCookie(req);
    return user ? { userId: user.id } : null;
  },
  tools: [lookupTool],
  maxToolSteps: 6,
  onError: (err, ctx) => console.error("chat error", ctx.userId, err),
};

export const handleChat = createChatHandler(chatHandlerOptions);

// Hono integration reuses the exact same authorized, bounded options:
// app.post("/api/chat", createHonoChatRoute(chatHandlerOptions))
export const honoChat = createHonoChatRoute(chatHandlerOptions);
```

AI Settings endpoint (`GET`, `PUT`, `DELETE`):

```ts
// Local-dev only: in production, persist model overrides per authenticated principal in your DB.
const devOverrides = new Map<string, { provider: string; model: string }>();

export const handleAiSettings = createAiSettingsHandler({
  router,
  authorize: async (req) => {
    const user = await verifySessionCookie(req);
    return user && user.role === "admin" ? { userId: user.id } : null;
  },
  getOverride: (ctx) => devOverrides.get(ctx.userId) ?? null,
  setOverride: (ctx, next) => {
    if (next === null) devOverrides.delete(ctx.userId);
    else devOverrides.set(ctx.userId, next);
  },
  quickPicks: [
    { id: "fast", label: "Fast", provider: "openai", model: "gpt-4o-mini", capabilities: ["tools", "json"] },
  ],
});
```

## Composition rules

- Verify caller identity inside `authorize` using a signed session cookie or verified bearer token; never trust unverified client-supplied headers such as `x-user-id` for principal identity.
- Implement `ChatSessionStore<Ctx>` (`create`, `load`, `append`, `truncate`, `list`, plus optional `principal`) to back sessions with your own database while scoping every read/write to the authorized principal.
- Guard `createAiSettingsHandler` with `authorize` (for example, an authenticated user or admin check) and persist overrides per authenticated principal in durable storage rather than a shared process-level variable.
- Use `onError` on `createChatHandler` for server-side observability; client responses are automatically sanitized via `toChatError` / `SAFE_CHAT_ERROR_MESSAGES`.
- Pass `route: (ctx) => getOverride(ctx)` into `createChatHandler` to connect saved AI Settings overrides directly to chat turns. Read the optional snapshot `effectiveStatus` for the effective or unavailable pinned route’s own quota scope, not the provider default model’s status.
- Attachment references are metadata only: the default router adapter includes filename, MIME type, and byte size in user model input; it never fetches attachment URLs.
- Keep `maxToolSteps` bounded so tool loops always terminate cleanly with `finishReason: "tool_limit"`.

## Anti-patterns

- Trusting unverified client headers like `x-user-id` in `authorize` instead of verifying a signed session cookie or token.
- Omitting `authorize`, `tools`, or `maxToolSteps` when wiring `createHonoChatRoute` or exposing `createAiSettingsHandler` without authentication and per-principal persistence.
- Importing `pelen/chat/server` in browser bundles; browsers should only import `pelen/chat`.
- Sharing `memorySessionStore()` without a `principal` resolver when `authorize` returns per-request objects.
- Returning raw stack traces or upstream provider error bodies inside `mapError` or tool `summarize` outputs.
- Skipping `AbortSignal` propagation when calling `streamChat` or custom tools inside `ChatTool.execute`.
