# Chat

`pelen/chat` defines Chat Protocol v1: a small, typed Server-Sent Events protocol for streaming assistant replies, plus a pure reducer and client transports. It is isomorphic and has zero dependencies. `pelen/chat/server` implements the protocol on the server with Fetch-standard handlers wired to `pelen/ai`.

## Chat Protocol v1

Requests are `POST`ed as JSON (`{ sessionId?, message: { content, attachments? }, regenerate?, clientMessageId? }`) with the `x-pelen-chat: 1` header (`CHAT_PROTOCOL_HEADER`, `CHAT_PROTOCOL_VERSION`). The response is a `text/event-stream` of Chat Events, one JSON object per `data:` frame:

| Event | Shape | Meaning |
| --- | --- | --- |
| `session` | `{ type, sessionId, messageId }` | The server accepted the turn and names the session and reply. |
| `status` | `{ type, phase, label? }` | Human-readable progress, for example "Searching docs…". |
| `delta` | `{ type, text }` | Next chunk of assistant text. |
| `reasoning` | `{ type, text }` | Next chunk of model reasoning, shown in a disclosure. |
| `tool_call` | `{ type, id, name, args }` | The model called a tool. |
| `tool_result` | `{ type, id, ok, summary?, result? }` | The tool finished. |
| `done` | `{ type, finishReason, route?, usage? }` | The turn completed (`stop`, `length`, or `tool_limit`). |
| `aborted` | `{ type }` | The client stopped the turn. |
| `error` | `{ type, code, message, retryable }` | A sanitized, user-safe failure. |

## Server: `createChatHandler`

`createChatHandler` and `createAiSettingsHandler` return Fetch-standard `(req: Request) => Promise<Response>` handlers (for Node 22+ via Hono or any Fetch adapter, Bun, and Next.js route handlers), whereas `createSSEResponse` returns a Fetch `Response` directly, streaming SSE events via a `ReadableStream`. Because `pelen/chat/server` integrates with `pelen/ai`—which relies on Node.js built-ins such as `node:crypto` and `node:fs`—`pelen/chat/server` targets Node 22+ and Bun; edge and Workers runtimes require Node.js compatibility enabled (for example, `nodejs_compat`) together with `memoryCooldownStore` or a custom `CooldownStore` instead of `fileCooldownStore`.

```ts
import { openai, pelen } from "pelen/ai";
import { createChatHandler, createHonoChatRoute, memorySessionStore, type ChatTool } from "pelen/chat/server";

const router = pelen().use(openai({ defaultModel: "gpt-4o-mini" })).build();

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
  // Verify a signed session cookie or bearer token here; never trust raw client headers.
  authorize: async (req: Request) => {
    const session = await verifySession(req);
    return session ? { userId: session.userId } : null;
  },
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

What you get for free:

- A bounded tool loop (`maxToolSteps`, default `8`) that ends with `finishReason: "tool_limit"`.
- Request size and message length limits, per-session turn locking, heartbeats, and abort propagation.
- Sanitized errors: upstream provider bodies never reach the client (`toChatError`, `SAFE_CHAT_ERROR_MESSAGES`, or your own `mapError`).
- `route: (ctx) => …` to apply a saved AI Settings override to each turn.

## Session storage

Sessions sit behind the `ChatSessionStore<Ctx>` interface, so any database works:

```ts
interface ChatSessionStore<Ctx> {
  principal?(ctx: Ctx): string | symbol;
  create(ctx: Ctx, init?: { title?: string }): Promise<{ id: string }>;
  load(ctx: Ctx, id: string): Promise<StoredChatMessage[] | null>;
  append(ctx: Ctx, id: string, messages: readonly StoredChatMessage[]): Promise<void>;
  truncate(ctx: Ctx, id: string, keepCount: number): Promise<void>;
  list(ctx: Ctx): Promise<ChatSessionSummary[]>;
}
```

`memorySessionStore()` is the in-memory default for development and tests. Scope every read and write to the authorized principal.

## AI Settings endpoint

`createAiSettingsHandler` serves the AI Settings Snapshot (`GET`), saves a Model Override (`PUT`), and resets to Deployment Defaults (`DELETE`). `<AiSettingsPanel endpoint="/api/ai/settings" />` talks to it directly.

```ts
import { createAiSettingsHandler } from "pelen/chat/server";

export const handleAiSettings = createAiSettingsHandler({
  router,
  authorize: async (req) => {
    const admin = await verifyAdmin(req);
    return admin ? { userId: admin.userId } : null;
  },
  getOverride: (ctx) => db.getOverride(ctx.userId),
  setOverride: (ctx, next) => db.setOverride(ctx.userId, next),
  quickPicks: [{ id: "fast", label: "Fast", provider: "openai", model: "gpt-4o-mini", capabilities: ["tools", "json"] }],
});
```

## Custom streams: `createSSEResponse`

Build your own SSE endpoint with heartbeats and disconnect handling:

```ts
import { createSSEResponse } from "pelen/chat/server";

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

A Chat Transport is a function `(request, signal) => AsyncIterable<ChatEvent>`.

```ts
import { scriptedReply, scriptedTransport, sseTransport } from "pelen/chat";

// Production: POSTs to your createChatHandler endpoint.
const live = sseTransport({ url: "/api/chat" });

// Docs, demos, and tests: deterministic replies with no backend and no API keys.
const demo = scriptedTransport({
  script: (req) => scriptedReply(`You asked: ${req.message.content}`, { chunkSize: 6, statusLabel: "Thinking…" }),
});
```

Every live chat preview on this site runs on `scriptedTransport`.

## Reducer

`reduceChat(state, event)` is a pure function that turns Chat Events into `UiMessage[]`. Use it from any framework; SolidJS apps get it wrapped by `createPelenChat` from `pelen/ui`.

```ts
import { initialChatState, reduceChat, streamChat } from "pelen/chat";

let state = initialChatState();
for await (const event of streamChat({ message: { content: "Hi" } }, { transport: live, signal: new AbortController().signal })) {
  state = reduceChat(state, event);
}
```

## SolidJS

```tsx
import { sseTransport } from "pelen/chat";
import { ChatPanel, createPelenChat } from "pelen/ui";

export function Assistant() {
  const chat = createPelenChat({ transport: sseTransport({ url: "/api/chat" }) });
  return <ChatPanel chat={chat} title="Assistant" suggestions={["What can you do?"]} />;
}
```
