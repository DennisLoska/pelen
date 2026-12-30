# Server

Combine chat, sessions, AI settings, usage reporting, telemetry, and evaluations in one Fetch handler. Pick a Base Path, mount only the features you need, and share one auth and Origin Guard policy.

```ts
import { openai, pelen as buildRouter } from "@pelen/kit/ai";
import { aiSettingsFeature, chatFeature, createPelenServer } from "@pelen/kit/server";

const router = buildRouter().use(openai({ defaultModel: "gpt-6-luna" })).build();

// Local dev only. Set OPENAI_API_KEY on the server.
export const pelen = createPelenServer({
  basePath: "/api",
  router,
  chat: chatFeature(),
  settings: aiSettingsFeature(),
});

const health = await pelen(new Request("http://localhost/api/health"));
console.log(await health.json());
```

`pelen(request)` and `pelen.fetch(request)` invoke the same handler. `basePath` defaults to `/api`, strips trailing slashes, accepts `/`, and matches percent-decoded segments (encoded separators fail). Forward the full path from your host; omitting `authorize` is open to all callers for local dev only.

## Compose features

Mount each **Pelen Feature** in its slot or omit it to skip its routes. `createPelenServer()` with no features serves only health and version.

- **`chat: chatFeature(options?)`**: mounts streaming chat, session CRUD, and optional attachment routes.
  - **Router or engine mode**: builds a Chat Engine from the shared Router by default, or reuses an existing one via `chatFeature({ engine })`.
  - **Sessions**: mounted by default; pass `sessions: false` to omit session routes.
  - **Attachments**: pass `attachments: { principal, store?, limits? }` to mount `/chat/attachments` under `authorize` and Origin Guard (engine mode mounts them automatically when enabled and fails fast on a `basePath` mismatch).
- **`settings: aiSettingsFeature(options?)`**: serves model discovery, overrides, Disabled Models, and Route Ladders from the Router's catalog.
  - **Overrides**: default in-memory overrides are single-tenant and ephemeral; supply `getOverride` and `setOverride` for per-user storage.
  - **Disabled Models**: pass `models: { store }` to enable editable Disabled Models.
  - **Route Ladders**: pass `ladder: true` or `ladder: { store }` (`AiLadderStore`) to mount `/ai/settings/ladder` and `/ai/settings/ladder/models`.
  - **Capability Ladders**: pass `capabilities: { embedding, image, transcription }`, each `true` or `{ store }` with its own store, to mount `/ai/settings/capabilities`. `chatFeature({ voice: true })` follows the saved transcription ladder when no voice override is set. See [Chat](chat.md#embedding-image-and-transcription-ladders).
- **`usage: usageFeature(options?)`**: mounts read-only usage at `GET {basePath}/ai/usage` (`cache-control: no-store`) independently so spend metrics can use separate auth.
  - **Router mode** (default): wraps `router` with optional `resolveQuery(ctx, query)` and `includeBudget` (`true` without `resolveQuery`; `false` with `resolveQuery` so deployment-wide Budget Policy state never leaks to scoped tenants unless opted in).
  - **Service mode**: pass `usageFeature({ service })` to share a `UsageService` (e.g. with `createUsageTrpcRouter`).
  - Errors: `400` (`bad_request` / `unsupported_usage_query`), `503` (`usage_unavailable`), `405` (`Allow: GET`).
- **`system: systemFeature({ sampler })`**: wraps `createSystemSampler` (`@pelen/kit/system/server`); restrict to callers allowed host telemetry.
- **`eval: evalFeature({ engine })`**: wraps `createEvalEngine` (`@pelen/kit/eval/server`); restrict dataset, run, and tool access at the host boundary.

When `chat` and `settings` share a Router in router mode, chat honors an explicit Model Override (or saved Ladder Override) unless `route`, `resolveRouting`, or `agent.route` is set. Otherwise the Router uses its deployment ladder; to pin settings `defaults` too, pass `route: async (ctx) => (await getOverride(ctx)) ?? defaults`.

Scope `usageFeature` per tenant in router mode, or share a pre-built `UsageService` across HTTP and tRPC:

```ts
import type { Router, UsageQuery } from "@pelen/kit/ai";
import { createUsageService } from "@pelen/kit/chat/server";
import { createPelenServer, usageFeature } from "@pelen/kit/server";

type Tenant = { tenantId: string };
declare const router: Router;
declare function verifyTenant(req: Request): Promise<Tenant | null>;
const resolveQuery = (ctx: Tenant, q: UsageQuery): UsageQuery => ({ ...q, tags: { tenant: ctx.tenantId } });

// Router mode (`includeBudget` defaults to `false` when `resolveQuery` is set):
export const tenantUsage = createPelenServer<Tenant>({
  router, authorize: verifyTenant, usage: usageFeature<Tenant>({ resolveQuery }),
});

// Service mode (reuse a pre-built UsageService, e.g. shared with tRPC):
const service = createUsageService<Tenant>({ router, resolveQuery });
export const sharedUsage = createPelenServer<Tenant>({
  authorize: verifyTenant, usage: usageFeature<Tenant>({ service }),
});
```

## Authentication and context

`authorize(request)` runs once per matched, non-public request after Origin Guard and passes `ctx` to feature callbacks, stores, and Custom Routes (required by TypeScript when `Ctx` excludes `undefined`).

- Returning `null` or `undefined` rejects with `401` `unauthorized` (missing lookups fail closed).
- Returning or throwing a `Response` sends it with `Cache-Control: no-store`.
- Object principals need a store key extractor (`principal: (ctx) => ctx.userId`), and multi-process deployments need a shared persistent `ChatSessionStore`.
- Shared system samplers and Eval Engines serve the same data to every authorized caller; isolate access at the host boundary when tenants differ.

```ts
import type { Router } from "@pelen/kit/ai";
import type { AiModelOverride } from "@pelen/kit/chat";
import { memorySessionStore } from "@pelen/kit/chat/server";
import { aiSettingsFeature, chatFeature, createPelenServer } from "@pelen/kit/server";

type User = { userId: string };
declare const router: Router;
declare function verifySession(req: Request): Promise<User | undefined>;
declare function getOverride(ctx: User): Promise<AiModelOverride | null>;
declare function setOverride(ctx: User, value: AiModelOverride | null): Promise<void>;

export const server = createPelenServer<User>({
  router,
  authorize: verifySession,
  chat: chatFeature<User>({
    store: memorySessionStore<User>({ principal: (ctx) => ctx.userId }),
    attachments: { principal: (ctx) => ctx.userId },
  }),
  settings: aiSettingsFeature<User>({ getOverride, setOverride }),
  onError: (err, info) => console.error(info.feature, err instanceof Error ? err.name : "unknown"),
});
```

## Origin Guard

The built-in **Origin Guard** runs on **every** matched route, including `public: true` and Custom Routes, rejecting with `403`. Invalid `csrf`, `allowedHosts`, or `allowedOrigins` options throw `TypeError` at construction time.

- **`csrf.allowedHosts`**: enforced on **every** HTTP method (`GET`, `HEAD`, `OPTIONS`, and writes) to prevent DNS rebinding.
  - **Matching**: exact `host` or `host:port` (case-insensitive hostname, IPv4, or bracketed IPv6 such as `[::1]:3000`). A host-only entry matches any port; `host:port` matches effective ports `80` and `443`.
  - **Strict headers**: `req.url` and `Host` must agree, `X-Forwarded-Host` is ignored, and `allowedHosts: []` rejects all requests.
  - **Reverse proxies**: behind a `Host`-rewriting proxy, validate the original authority at the proxy or preserve `Host`, and list trusted browser origins in `allowedOrigins`.
- **Unsafe methods (`POST`, `PUT`, `PATCH`, `DELETE`)**: safe methods pass after the host check; unsafe methods use the first match:
  1. Exact match in `csrf.allowedOrigins` (canonical `http://` or `https://`, no paths, wildcards, or trailing slashes) passes.
  2. With `Sec-Fetch-Site`, only `same-origin` and `none` pass (`same-site` and `cross-site` fail).
  3. With neither header, non-browser clients pass.
  4. Otherwise `Origin` must be a valid HTTP(S) origin matching `req.url` and `Host` host/port (scheme ignored for TLS proxies; malformed or `null` fails).

```ts
import { createPelenServer } from "@pelen/kit/server";

export const guarded = createPelenServer({
  csrf: {
    allowedHosts: ["app.example.com", "localhost:3000", "[::1]:3000"],
    allowedOrigins: ["https://app.example.com"],
  },
});
```

Disable via `csrf: false` only for token-authenticated APIs that never accept ambient browser credentials (cookies). Handle CORS and `OPTIONS` preflights at the host.

### Standalone handlers

Handlers mounted without `createPelenServer` can opt in to the same guard. Pass `csrf: {}` to `createChatHandler`, `createChatSessionsHandler`, the AI Settings handlers, `createEvalHandler`, or `createPelenFetchHandler` (and their Hono wrappers):

| `csrf` | Standalone handler | `createPelenServer` |
| --- | --- | --- |
| omitted | No guard | Same-origin guard |
| `{}` | Same-origin guard | Same-origin guard |
| `{ allowedOrigins, allowedHosts }` | Guard with your lists | Guard with your lists |
| `false` | No guard | No guard |

- **Order**: it runs before `authorize` (or `createContext`) and before the body is read. Invalid options throw `TypeError` at construction time.
- **Rejections** are `403` in the handler's own error shape: `unauthorized` for chat and AI Settings, `forbidden` for evaluations, and a `FORBIDDEN` tRPC error.
- **Local development**: a frontend on another `localhost` port is `same-site`, not `same-origin`, so list it in `allowedOrigins`.
- **TLS proxies**: when the proxy rewrites `Host`, list the public origin, such as `https://app.example.com`, in `allowedOrigins`.
- **Custom Routes**: leave `csrf` unset on handlers mounted inside `createPelenServer`. Its own guard already ran, and a second one ignores the server's `allowedOrigins`.

`createChatAttachmentsHandler` and `createChatTranscribeHandler` always run the guard and take a flat `allowedOrigins` option.

## Health, errors, and streaming

- **Health and version**: public `GET /api/health` returns `{ status: "ok", version, features }` (`chat`, `sessions`, `settings`, `usage`, `system`, `eval`) without probing LLMs, and `GET /api/version` returns `{ version }`. Add extra fields with `health: { details: () => ({ mode: "offline" }) }` (reserved keys take precedence; never return secrets or user data), or disable both endpoints with `health: false`.
- **Uniform errors**: `{ error: { code, message, retryable } }` with sanitized messages (`500` `internal` for unexpected exceptions, `405` + `Allow` for unsupported methods). Handle unknown feature codes gracefully.
- **`onError(err, info)`**: receives the raw error, feature name, principal, and request (redact sensitive details before logging). A pre-built `ChatEngine` keeps its own `onError` callback, and thrown or returned custom `Response` objects pass through unchanged.
- **SSE streaming**: chat turns require JSON + `x-pelen-chat: 1` (`sseTransport` sets both); mid-stream errors arrive as [Chat Events](chat.md). Streams send 15s keep-alive comments (`heartbeatMs`, `0` disables); forward without buffering.

## Custom Routes

Register extra endpoints in `routes` when you need custom handlers alongside built-in features:

- **Match order**: health endpoints first, then Custom Routes in array order, then mounted features.
- **Handler signature**: handlers receive `(request, { ctx, params })`; validate decoded `:name` and `/*` path parameters before use.
- **Auth and safety**: set `public: true` to skip `authorize` (`ctx` is `undefined`) while keeping Origin Guard active. Guard request payloads with `contentTypes` and `maxBodyBytes` (defaults to 1 MiB on `Content-Length`; enforce the limit on streamed reads as well).

Use `chatRoute` to mount an extra `POST` chat endpoint with protocol checks, body limits, and SSE heartbeats (matched before `/eval/*`), or add a `/trpc/*` route with [RPC peers](rpc.md) to share one `ChatEngine` across SSE and tRPC:

```ts
import type { ChatEngine } from "@pelen/kit/chat/server";
import type { EvalEngine } from "@pelen/kit/eval/server";
import { createChatTrpcRouter, createPelenFetchHandler, createPelenRouter } from "@pelen/kit/rpc/server";
import { chatFeature, chatRoute, createPelenServer, evalFeature } from "@pelen/kit/server";

type User = { userId: string };
declare const evalEngine: EvalEngine;
declare const chatEngine: ChatEngine<User>;
declare const copilotEngine: ChatEngine<User>;
declare function verifySession(req: Request): Promise<User | null>;

const trpcRouter = createPelenRouter({ chat: createChatTrpcRouter({ engine: chatEngine }) });
export const server = createPelenServer<User>({
  authorize: verifySession,
  chat: chatFeature<User>({ engine: chatEngine }),
  eval: evalFeature<User>({ engine: evalEngine }),
  routes: [
    chatRoute<User>({ path: "/eval/copilot", engine: copilotEngine }),
    {
      method: ["GET", "POST"],
      path: "/trpc/*",
      handler(req, { ctx }) {
        if (!ctx) return new Response(null, { status: 401 });
        return createPelenFetchHandler({ router: trpcRouter, endpoint: "/api/trpc", createContext: () => ctx })(req);
      },
    },
  ],
});
```

## Runtime adapters

Forward requests with the Base Path intact:

| Host | Mount |
| --- | --- |
| Bun | `Bun.serve({ idleTimeout: 30, fetch: pelen.fetch })` (beats Bun's 10s default before the 15s SSE heartbeat) |
| Deno | `Deno.serve(pelen.fetch)` |
| Node 22.13+ | `serve({ fetch: pelen.fetch })` from `@hono/node-server` |
| Hono | `app.all("/api/*", (c) => pelen(c.req.raw))` |
| SolidStart | Export `GET`, `POST`, `PUT`, `DELETE` in `src/routes/api/[...path].ts` returning `pelen(event.request)` |
| Cloudflare Workers | `pelen.fetch(request)` + `buildRouter({ env, providers })` ([runtime coverage](runtimes.md#how-support-is-verified)) |

## Client defaults

Wrap your SolidJS tree in `PelenApiProvider` with your public Base Path (defaults to `/api`, strips trailing slashes, and rejects queries or fragments). Use `pelenEndpoints` (`@pelen/kit/ui`) to resolve `chatEndpoints`, `usageEndpoints`, `systemEndpoints`, and `evalEndpoints` together; `createEvalClient()` defaults to `/api/eval`.

```tsx
import { ChatPanel, PelenApiProvider, createPelenChat, pelenEndpoints, usePelenApi } from "@pelen/kit/ui";

function Assistant() {
  const endpoints = pelenEndpoints(usePelenApi()?.apiBase);
  return <ChatPanel chat={createPelenChat()} title={endpoints.chat} />;
}

export function App() {
  return <PelenApiProvider apiBase="/api"><Assistant /></PelenApiProvider>;
}
```

Create UI controllers inside a descendant component so they read `usePelenApi()` once (explicit per-call options override the provider). `createPelenChat()` and `createAiSettings()` fall back to `/api`, while `createSystemTelemetry` and `AiSettingsPanel` stay idle unless given a provider or explicit endpoint (pass a defined `snapshot` to run `AiSettingsPanel` in controlled mode).

## Route reference

`pelen.routes` is a frozen manifest of methods, patterns, features, and public flags (paths relative to `basePath`):

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health`, `/version` | Public status + mounted features, package version |
| POST | `/chat` | Stream chat turn over SSE |
| POST / GET, HEAD, DELETE | `/chat/attachments`, `/chat/attachments/:id` | Upload, range-stream, probe, or delete attachments |
| GET / GET, PATCH, DELETE | `/chat/sessions`, `/chat/sessions/:id` | List, load, rename (`{ title }`), delete + abort |
| GET, PUT, DELETE | `/ai/settings` | Read snapshot, set Model Override, or reset |
| GET, POST, PUT | `/ai/settings/models` | Discover models or toggle enabled state |
| PUT / GET, POST | `/ai/settings/ladder`, `/ai/settings/ladder/models` | Save/reset Ladder Override; list/refresh Eligible Models |
| GET, PUT, POST | `/ai/settings/capabilities` | List/refresh a capability's models; save/reset the embedding, image or transcription ladder |
| GET | `/ai/usage` | Client-safe Usage Snapshot (`cache-control: no-store`) |
| GET | `/system`, `/system/stream` | Telemetry snapshot and SSE stream |
| GET, POST, PUT, DELETE | `/eval/*` | Datasets, cases, JSONL, scorers, targets, runs, streams, reviews, concordance, compare (no slashes in IDs; [Evaluation](eval.md)) |
