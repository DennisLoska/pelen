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
} from "pelen/chat/server";

const router = pelen().use(openai({ defaultModel: "gpt-4o-mini" })).build();
const store: ChatSessionStore<string> = memorySessionStore({ principal: (userId) => userId });

const lookupTool: ChatTool<string> = {
  name: "lookup_status",
  description: "Return system health",
  parameters: { type: "object", properties: {} },
  execute: async () => ({ healthy: true }),
  summarize: () => "System healthy",
};

export const handleChat = createChatHandler({
  router,
  store,
  authorize: (req) => req.headers.get("x-user-id"),
  tools: [lookupTool],
  maxToolSteps: 6,
  onError: (err, userId) => console.error("chat error", userId, err),
});

// Hono integration: app.post("/api/chat", createHonoChatRoute({ router, store }))
export const honoChat = createHonoChatRoute({ router, store });
```

AI Settings endpoint (`GET`, `PUT`, `DELETE`):

```ts
let activeOverride: { provider: string; model: string } | null = null;

export const handleAiSettings = createAiSettingsHandler({
  router,
  getOverride: () => activeOverride,
  setOverride: (_ctx, next) => {
    activeOverride = next;
  },
  quickPicks: [
    { id: "fast", label: "Fast", provider: "openai", model: "gpt-4o-mini", capabilities: ["tools", "json"] },
  ],
});
```

## Composition rules

- Implement `ChatSessionStore<Ctx>` (`create`, `load`, `append`, `truncate`, `list`, plus optional `principal`) to back sessions with your own database while scoping every read/write to the authorized principal.
- Use `onError` on `createChatHandler` for server-side observability; client responses are automatically sanitized via `toChatError` / `SAFE_CHAT_ERROR_MESSAGES`.
- Pass `route: (ctx) => getOverride(ctx)` into `createChatHandler` to connect saved AI Settings overrides directly to chat turns.
- Keep `maxToolSteps` bounded so tool loops always terminate cleanly with `finishReason: "tool_limit"`.

## Anti-patterns

- Importing `pelen/chat/server` in browser bundles; browsers should only import `pelen/chat`.
- Sharing `memorySessionStore()` without a `principal` resolver when `authorize` returns per-request objects.
- Returning raw stack traces or upstream provider error bodies inside `mapError` or tool `summarize` outputs.
- Skipping `AbortSignal` propagation when calling `streamChat` or custom tools inside `ChatTool.execute`.
