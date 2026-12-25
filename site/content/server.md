# Server

A **Pelen Server** combines chat, sessions, AI settings, usage reporting, telemetry and evaluations in one Fetch handler. Choose a **Base Path** and mount only the features you need. The same `authorize`, Origin Guard and error handling apply across routes.

```ts
import { openai, pelen as buildRouter } from "@pelen/kit/ai";
import { aiSettingsFeature, chatFeature, createPelenServer } from "@pelen/kit/server";

const router = buildRouter().use(openai({ defaultModel: "gpt-6-luna" })).build();

// Local development only. Set OPENAI_API_KEY on the server.
export const pelen = createPelenServer({
  basePath: "/api",
  router,
  chat: chatFeature(),
  settings: aiSettingsFeature(),
});

const health = await pelen(new Request("http://localhost/api/health"));
console.log(await health.json());
```

`pelen(request)` and `pelen.fetch(request)` invoke the same handler. `pelen.basePath` defaults to `/api`, strips trailing slashes, and accepts `/` for a root mount. Base Path matching compares path segments after percent-decoding each segment, so uppercase and lowercase hex escapes match the same route while encoded path separators and malformed segments remain invalid. Forward the full request path from your host. Leaving `authorize` unset is open to all callers and meant for local development only.

## Routes

`pelen.routes` is a frozen manifest of methods, full path patterns, owning features and public flags. The following paths are relative to the Base Path.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | Public status, version, mounted features and optional details |
| GET | `/version` | Public package version |
| POST | `/chat` | Stream a chat turn over SSE |
| POST | `/chat/attachments` | Upload a binary Chat Attachment and issue a canonical `ChatAttachmentRef` (mounted when `attachments` is enabled) |
| GET, HEAD, DELETE | `/chat/attachments/:id` | Stream (with single byte `Range`), probe, or delete a principal-owned Chat Attachment (mounted when `attachments` is enabled) |
| GET | `/chat/sessions` | List the caller’s sessions |
| GET, PATCH, DELETE | `/chat/sessions/:id` | Load a session, rename it (`{ title }`), or delete it and abort its active turn |
| GET, PUT, DELETE | `/ai/settings` | Read the snapshot, set a Model Override or reset it |
| GET, POST, PUT | `/ai/settings/models` | Discover models; enable or disable one (`models`) |
| PUT | `/ai/settings/ladder` | Save or reset a principal Ladder Override (mounted when `ladder` is enabled) |
| GET, POST | `/ai/settings/ladder/models` | List or refresh Eligible Models for a configured provider (mounted when `ladder` is enabled) |
| GET | `/ai/usage` | Read a client-safe Usage Snapshot (`cache-control: no-store`; `405` with `Allow: GET` on other methods) |
| GET | `/system` | Read a telemetry snapshot |
| GET | `/system/stream` | Stream telemetry over SSE |
| GET, POST, PUT, DELETE | `/eval/*` | Dispatch to the [evaluation](eval.md) handler |

### Evaluation routes

The evaluation handler matches the following paths under `/eval`. Use IDs without slashes or backslashes, including encoded separators.

| Method | Path | Purpose |
| --- | --- | --- |
| GET, POST | `/datasets` | List or create datasets |
| GET, PUT, DELETE | `/datasets/:id` | Read, update or delete a dataset |
| GET, POST | `/datasets/:id/cases` | List or add cases |
| DELETE | `/datasets/:id/cases/:caseId` | Remove a case |
| POST | `/datasets/:id/import.jsonl` | Import JSONL |
| GET | `/datasets/:id/export.jsonl` | Download JSONL |
| POST | `/datasets/:id/ingest/:adapterId` | Run an ingestion adapter |
| PUT | `/datasets/:id/baseline` | Set the baseline |
| GET, POST | `/scorers` | List or create scorers |
| GET, PUT, DELETE | `/scorers/:id` | Read, update or delete a scorer |
| POST | `/scorers/preview` | Preview a scorer |
| GET | `/targets` | List targets |
| GET, POST | `/runs` | List or start runs |
| GET, DELETE | `/runs/:id` | Read or delete a run |
| POST | `/runs/:id/cancel` | Cancel a run |
| GET | `/runs/:id/stream` | Stream run events over SSE |
| GET, POST | `/runs/:id/reviews` | List or save human reviews |
| GET | `/runs/:id/concordance` | Measure agreement with human reviews |
| GET | `/compare` | Compare runs |

## Choose features

A **Pelen Feature** goes in its matching options slot. Omit a slot to remove its routes. With no features or Custom Routes, `createPelenServer()` serves only health and version.

- `chat: chatFeature()` builds a Chat Engine from the shared Router. Pass `chatFeature({ engine })` to reuse an existing engine, `chatFeature({ sessions: false })` to omit session management endpoints, or `chatFeature({ attachments: { principal, store?, limits? } })` to mount the binary `/chat/attachments` and `/chat/attachments/:id` routes under the server's `authorize` and Origin Guard. In engine mode, attachment routes mount automatically whenever the engine has `attachments` enabled (and fail fast at mount time if the engine's attachment `basePath` disagrees with `${basePath}/chat/attachments`).
- `settings: aiSettingsFeature()` uses the shared Router’s catalog. The default in-memory override is single-tenant, shared by all users and lost on restart. Supply both storage callbacks for per-user settings. Model discovery is mounted automatically. Disabled Models are kept in memory when you omit `getOverride` and `setOverride`; with custom overrides, pass `models: { store }` to make them editable. Pass `ladder: true` (in-memory) or `ladder: { store }` (a principal-scoped `AiLadderStore` from `@pelen/kit/chat/server`) to enable editable Route Ladders, add `ladderSettings` to snapshots, and mount the `/ai/settings/ladder` and `/ai/settings/ladder/models` routes.
- `usage: usageFeature()` mounts read-only usage reporting at `GET {basePath}/ai/usage` as an independent feature so you can authorize spend metrics separately from chat and AI settings (omit the slot when callers should not see usage, or mount it on an admin server). In **router mode** (default), it builds a `UsageService` from the feature's or server's `router`, accepting optional `resolveQuery(ctx, query)` for tenant/principal scoping and `includeBudget` (defaults to `true` when `resolveQuery` is omitted, and `false` when `resolveQuery` is provided so deployment-wide Budget Policy state is never leaked to scoped tenants unless opted in). In **service mode**, pass `usageFeature({ service })` to reuse an existing `UsageService` (for example one shared with `createUsageTrpcRouter`). Invalid filters return `400` (`bad_request` or `unsupported_usage_query`), missing usage reporting returns `503` (`usage_unavailable`), and unsupported methods return `405` with `Allow: GET`.
- `system: systemFeature({ sampler })` takes a sampler from `createSystemSampler` in `@pelen/kit/system/server`. Enable it only for callers allowed to see host data.
- `eval: evalFeature({ engine })` takes an engine from `createEvalEngine` in `@pelen/kit/eval/server`. Restrict access to the engine’s datasets, runs and tools at the host boundary.

When chat and settings use the same Router instance, chat in router mode honors an explicit Model Override (or a saved Ladder Override when `ladder` is enabled) unless `route`, `resolveRouting`, or `agent.route` is set. Without an override or saved Ladder the Router uses its deployment fallback ladder, so the snapshot’s `effective` route may differ from the actual route. To pin the settings `defaults` too, pass `route: async (ctx) => (await getOverride(ctx)) ?? defaults` to `chatFeature`.

```ts
import type { Router } from "@pelen/kit/ai";
import { createUsageService } from "@pelen/kit/chat/server";
import { createPelenServer, usageFeature } from "@pelen/kit/server";

type TenantPrincipal = { tenantId: string };
declare const router: Router;
declare function verifyTenant(req: Request): Promise<TenantPrincipal | null>;

// Router mode: scoped to the authenticated tenant (`includeBudget` defaults to `false`).
export const tenantUsageServer = createPelenServer<TenantPrincipal>({
  router,
  authorize: verifyTenant,
  usage: usageFeature<TenantPrincipal>({
    resolveQuery: (ctx, query) => ({
      ...query,
      tags: { tenant: ctx.tenantId },
    }),
  }),
});

// Service mode: reuse a pre-built, tenant-scoped UsageService (for example shared with tRPC).
const usageService = createUsageService<TenantPrincipal>({
  router,
  resolveQuery: (ctx, query) => ({
    ...query,
    tags: { tenant: ctx.tenantId },
  }),
});
export const sharedUsageServer = createPelenServer<TenantPrincipal>({
  authorize: verifyTenant,
  usage: usageFeature<TenantPrincipal>({ service: usageService }),
});
```

## Authentication and request context

When supplied, the server calls `authorize(request)` once per matched, non-public request after the Origin Guard and request checks. It passes the result as `ctx` to chat callbacks, session storage, settings callbacks and Custom Routes. TypeScript requires `authorize` in `PelenServerOptions<Ctx>` when `Ctx` excludes `undefined`.

Omitting `authorize` runs an open server with `ctx: undefined`. A configured `authorize` callback must return an identity: returning either `null` or `undefined` rejects the request with a uniform 401 `unauthorized` (so a missing session lookup is rejected safely). Returning or throwing a `Response` from `authorize` sends your response with `Cache-Control: no-store`.

The default session store accepts string principals or `undefined`. Object principals need a stable key, for example `memorySessionStore({ principal: (ctx) => ctx.userId })`. Here the host verifies the session and supplies persistent override storage.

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
  onError: (err, info) => {
    console.error(info.feature, err instanceof Error ? err.name : "unknown");
  },
});
```

Use a shared, principal-scoped `ChatSessionStore` when multiple processes serve requests. A shared system sampler or Eval Engine still serves the same underlying data to every authorized caller.

## Origin Guard

The built-in **Origin Guard** protects every matched route, including public and Custom Routes.

When `csrf.allowedHosts` is configured, the guard enforces the request authority on **every** HTTP method (including `GET`, `HEAD`, and `OPTIONS`) before checking whether the method is unsafe, defending both reads and writes against DNS rebinding:

- Each entry is an exact `host` or `host:port` authority (hostname, IPv4 address, or bracketed IPv6 literal such as `[::1]` or `[::1]:3000`). Hostnames are compared case-insensitively.
- A host-only entry matches any port. An explicit `host:port` entry matches the request's effective port (defaulting to `80` for HTTP and `443` for HTTPS).
- The guard validates both the `req.url` authority and the `Host` header when present (requiring them to agree) and ignores `X-Forwarded-Host`.
- An empty `allowedHosts: []` array rejects every request.
- Invalid `csrf` options (anything other than `false`, `undefined`, or a plain object), invalid `allowedHosts` entries (schemes, paths, wildcards, userinfo, or malformed ports), and invalid `allowedOrigins` entries (anything other than an exact `http://` or `https://` origin) throw `TypeError` at construction time.

After the authority check passes (or when `allowedHosts` is omitted), safe methods (`GET`, `HEAD`, `OPTIONS`) pass. For unsafe methods, including `DELETE`, the first applicable rule wins:

1. An `Origin` matching `csrf.allowedOrigins` exactly passes. Use canonical HTTP(S) origins such as `https://app.example.com` without paths, wildcards or trailing slashes.
2. If `Sec-Fetch-Site` is present, only `same-origin` and `none` pass. Both `same-site` and `cross-site` fail.
3. With neither header the request passes, allowing non-browser clients.
4. Otherwise, `Origin` must be a valid HTTP(S) origin whose host and port match the request URL and the `Host` header when present. This comparison ignores the scheme for TLS-terminating proxies. Malformed or `null` origins fail.

Rejections return 403. If a proxy rewrites `Host`, list the trusted browser origin in `csrf.allowedOrigins`. Allowlisting a rewritten backend authority in `csrf.allowedHosts` cannot protect against DNS rebinding if the proxy accepts arbitrary incoming `Host` headers: configure a trusted proxy or adapter to validate the original incoming authority before rewriting `Host`, or preserve the original `Host` for the guard:

```ts
import { createPelenServer } from "@pelen/kit/server";

export const guarded = createPelenServer({
  csrf: {
    allowedHosts: ["app.example.com", "localhost:3000", "[::1]:3000"],
    allowedOrigins: ["https://app.example.com"],
  },
});
```

Use `csrf: false` to disable both host and cross-origin checks only for token-authenticated APIs that never accept ambient browser credentials such as cookies. Your host handles CORS headers and `OPTIONS` preflights before dispatch. The server returns 405 with `Allow` for unsupported methods on known paths.

## Health Endpoint

The public **Health Endpoint** at `GET /api/health` returns `status: "ok"`, the installed kit `version` and a `features` array in canonical order (chat, sessions, settings, usage, system, eval). It reports the mounted features, without testing upstream provider availability. `GET /api/version` returns only `{ version }`.

Add public fields with `health: { details: () => ({ mode: "offline" }) }`. The three reserved fields always win. Keep secrets and user data out of `details`. Set `health: false` to remove both public endpoints.

## Errors and streaming

Composer errors return `{ error: { code, message, retryable } }` with sanitized messages (for example, an unexpected exception returns `500` with `code: "internal"`). Features may add codes, so handle unknown values gracefully. `onError(err, info)` receives the raw server-side error, feature name, and (when available) principal and request; redact sensitive details before logging. A supplied Chat Engine keeps its own error callback, and custom `Response` values pass through as-is.

Send JSON with `x-pelen-chat: 1` for chat turns (`sseTransport` sets both). Once streaming starts, handle errors as [Chat Events](chat.md). Chat, system, and evaluation streams emit SSE keep-alive comments every 15 seconds (`heartbeatMs`, or `0` to disable). Forward streaming bodies without buffering.

## Custom Routes

The server matches health routes first, then Custom Routes in array order, then features. Each Custom Route declares a `method` or method list and a `path` relative to the Base Path. Handlers receive `(request, { ctx, params })`. Validate decoded `:name` and trailing `/*` parameters before use. A `public: true` route skips `authorize` and receives `ctx: undefined`, while the Origin Guard still applies.

Use `contentTypes` to restrict POST, PUT and PATCH bodies. For a plain Custom Route, `maxBodyBytes` limits declared `Content-Length` (default 1 MiB). Enforce a limit while reading streamed bodies too.

### A second chat engine

`chatRoute` adds a POST route with the chat protocol checks, body limits and SSE heartbeat. Here the copilot matches before the `/eval/*` wildcard.

```ts
import type { ChatEngine } from "@pelen/kit/chat/server";
import type { EvalEngine } from "@pelen/kit/eval/server";
import { chatRoute, createPelenServer, evalFeature } from "@pelen/kit/server";

declare const engine: EvalEngine;
declare const copilotEngine: ChatEngine<string>;
declare function verifyReviewer(req: Request): Promise<string | null>;

export const server = createPelenServer<string>({
  authorize: verifyReviewer,
  eval: evalFeature<string>({ engine }),
  routes: [chatRoute({ path: "/eval/copilot", engine: copilotEngine })],
});
```

### Mount tRPC

With the [RPC peers](rpc.md) installed, share a Chat Engine between SSE and tRPC. Pass the authenticated principal through `createContext`. The adapter’s `endpoint` includes the Base Path.

```ts
import type { ChatEngine } from "@pelen/kit/chat/server";
import { createChatTrpcRouter, createPelenFetchHandler, createPelenRouter } from "@pelen/kit/rpc/server";
import { chatFeature, createPelenServer } from "@pelen/kit/server";

type User = { userId: string };
declare const engine: ChatEngine<User>;
declare function verifySession(req: Request): Promise<User | null>;

const router = createPelenRouter({ chat: createChatTrpcRouter({ engine }) });
export const server = createPelenServer<User>({
  authorize: verifySession,
  chat: chatFeature<User>({ engine }),
  routes: [{
    method: ["GET", "POST"],
    path: "/trpc/*",
    handler(req, { ctx }) {
      if (!ctx) return new Response(null, { status: 401 });
      return createPelenFetchHandler({
        router,
        endpoint: "/api/trpc",
        createContext: () => ctx,
      })(req);
    },
  }],
});
```

## Runtime adapters

Use the `pelen` handler from the first example. Keep the Base Path intact.

| Host | Mount the handler |
| --- | --- |
| Bun | `Bun.serve({ idleTimeout: 30, fetch: pelen.fetch })`. Bun's 10-second default idle timeout expires before the 15-second chat heartbeat. |
| Deno | `Deno.serve(pelen.fetch)` |
| Node 22.13+ | Import `serve` from `@hono/node-server` and call `serve({ fetch: pelen.fetch })`. |
| Hono | `app.all("/api/*", (c) => pelen(c.req.raw))` |
| SolidStart | In `src/routes/api/[...path].ts`, export a handler for each supported method (`GET`, `POST`, `PUT`, `DELETE`) that returns `pelen(event.request)`. |
| Cloudflare Workers | Forward `request` to `pelen.fetch(request)` and pass bindings with `buildRouter({ env, providers })`. Use Web Entry Points and a store that fits your deployment. See [local runtime test coverage](/runtimes#how-support-is-verified). |

## Client defaults

Match the client **API Base** to the public mount path or absolute URL. The **Endpoint Helpers** `chatEndpoints` (`chat`, `sessions`, `aiSettings`, `attachments`), `usageEndpoints`, `systemEndpoints` and `evalEndpoints` come from their respective client Entry Points. `pelenEndpoints` combines them in `@pelen/kit/ui`. All default to `/api`, ignore trailing slashes and reject queries and fragments. `createEvalClient()` uses `/api/eval` by default.

```tsx
import { ChatPanel, PelenApiProvider, createPelenChat, pelenEndpoints, usePelenApi } from "@pelen/kit/ui";

function Assistant() {
  const endpoints = pelenEndpoints(usePelenApi()?.apiBase);
  const chat = createPelenChat();
  return <ChatPanel chat={chat} title={endpoints.chat} />;
}

export function App() {
  return <PelenApiProvider apiBase="/api"><Assistant /></PelenApiProvider>;
}
```

`usePelenApi()` reads the nearest **Pelen API Context**, or returns `undefined` outside a provider. Create controllers in a descendant component. They read the API Base once. Explicit transports, clients, endpoints and `apiBase` options take precedence.

`createPelenChat()` and `createAiSettings()` fall back to `/api`. Without a provider or explicit target, `createSystemTelemetry` and `AiSettingsPanel` stay idle. For controlled `AiSettingsPanel` mode inside `PelenApiProvider`, pass a defined `snapshot`. Rendering with `snapshot={undefined}` lets the panel fetch from the provider.
