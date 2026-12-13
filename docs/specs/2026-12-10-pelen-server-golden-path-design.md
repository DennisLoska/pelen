# `@pelen/kit/server` Golden Path: `createPelenServer` Composer, Client Defaults and `pelen create` Scaffold Design

auto-approve: true ("The user has pre-approved all designs, specs and plans for this issue. ... never pause for approval." - PROTOCOL.md; coordinator: "designs and plans are pre-approved")

**Date:** 2026-12-10
**Issue:** [#84](https://github.com/DennisLoska/pelen/issues/84)
**Status:** Approved (`auto-approve: true`)
**Risk Tier:** `T3` (new public Entry Point, security boundary: authorization threading and CSRF Origin Guard)
**ADR:** [ADR-0017](../adr/0017-pelen-server-composer-entry-point.md)

All sections below are `auto-approved`. Draft authored by the designer seat (claudeAgent/claude-opus-5-5, demoted from claude-fable-5-2 on quota), reviewed and amended by the driver in §13, which overrides earlier sections where they conflict.

## 1. Purpose & scope

**Goal.** A new user goes from nothing to a working, secure, themed full-stack AI app in under a minute
(`npx @pelen/kit create my-app && cd my-app && npm run dev`), and an existing app mounts every pelen
server feature with one call (`createPelenServer({...})`) that returns a plain Fetch handler.

**In scope**
- New 15th Entry Point `@pelen/kit/server` (`src/server/`): `createPelenServer`, feature factories, `chatRoute`.
- Uniform auth (one `authorize`), uniform errors (one `onError`, one error body), built-in Origin Guard
  (CSRF), content-type + chat-protocol gates, declared-length cap, health + version endpoints,
  per-feature opt-out, custom-route escape hatch.
- Small backwards-compatible changes in inner handlers: `createChatSessionsHandler({ engine })`,
  `createAiSettingsHandler({ onError })`, `retryable` on settings/system error bodies.
- Client defaults: `apiBase` (default `"/api"`) on `sseTransport`, `createPelenChat`, AI Settings,
  system clients, `createEvalClient`; per-area endpoint helpers; `<PelenApiProvider>` in `ui`.
- `pelen create` CLI (bin in `@pelen/kit`, new non-Entry-Point area `src/cli/`), template, CI scaffold job.
- Demo migration, docs/skills/GLOSSARY/AGENTS/ADR-0017, tests, `verify-package`.

**Out of scope (v1)**
- CORS (cross-origin browser apps put CORS middleware, e.g. Hono `cors()`, in front; see §5).
- Rate limiting, sessions/cookies/auth providers (host owns `authorize`).
- A shipped Node `http` adapter (recommend `@hono/node-server`, §7).
- Publishing a `create-pelen` package (sketch only, follow-up issue; §8.7).
- Interactive CLI prompts, `git init`, multiple templates.
- tRPC inside the composer (escape hatch only).

## 2. Architectural approaches for the composer

### A. Options object, composer statically imports every handler
`createPelenServer({ router, chat: { agent }, settings: {...}, system: { sampler }, eval: { engine } })`.
- + Best one-liner DX; composer sees everything, easy cross-feature wiring.
- − Not tree-shakeable: `src/server/index.ts` statically imports eval HTTP/validation/SSE, system
  HTTP/SSE, settings, sessions even when unused. Every bundle pays for every feature.
- − Feature option types all live in one module; growth makes it a god-object.

### B. Feature-module array
`createPelenServer({ features: [chatFeature({ router }), systemFeature({ sampler })] })`.
- + Tree-shakeable: feature code is reachable only through factories the app imports.
- + Open-ended (custom features).
- − Duplicates must be detected at runtime; no type-level "one chat"; cross-feature wiring
  (settings → chat route, sessions ↔ chat engine) needs an ad-hoc lookup by name.
- − Open-ended feature plugin API is speculative (YAGNI); makes the internal mount contract public.

### C. Hybrid: keyed slots filled by feature factories (**recommended**)
```ts
createPelenServer({
  router,
  authorize,
  chat: chatFeature({ agent }),
  settings: aiSettingsFeature(),
  system: systemFeature({ sampler }),
  eval: evalFeature({ engine }),
  routes: [ /* escape hatch */ ],
});
```
- + Tree-shakeable like B: `createPelenServer` imports only pipeline/guard/error/route-matching code;
  each factory lives in its own module (`src/server/features/*.ts`) importing only its leaf handlers.
- + Keyed slots give type-level single instance, explicit opt-out (omit the key), and a fixed mount order
  for cross-feature wiring (settings mounted before chat so chat can pin the Model Override).
- + Feature objects are opaque (`PelenFeature<Name, Ctx>`); the mount contract stays internal
  (symbol-keyed, not exported), so no public plugin API to maintain.
- − One extra word per feature vs A (`chat: chatFeature(...)`). Accepted.
- Runtime-agnostic by construction: system requires a caller-built `sampler` and eval a caller-built
  `engine`, so host-specific code (native probe, file store, eval engine's crypto) is only loaded by
  modules the *app* imports.

**Recommendation: C.** Sessions are a sub-option of `chatFeature` (`sessions: false` to opt out) because
they must share the Chat Engine (its session locks: deleting a session aborts its active turn). The
requirement's `{ chat, sessions, settings, system, eval }` opt-out set maps to: omit `chat`,
`chatFeature({ sessions: false })`, omit `settings`, omit `system`, omit `eval`.

## 3. Public API

### 3.1 `@pelen/kit/server` (`src/server/index.ts`)

```ts
import type { Router } from "../ai/types.js";
import type { AgentDefinition } from "../ai/agents/define-agent.js";
import type { ChatEngine, CreateChatEngineOptions } from "../chat/server/chat-engine.js";
import type { AiModelOverride, AiQuickPick } from "../chat/protocol.js";
import type { SystemSampler } from "../system/server/types.js";
import type { EvalEngine } from "../eval/server/engine.js";

type MaybePromise<T> = T | Promise<T>;

export type PelenFeatureName = "chat" | "sessions" | "settings" | "system" | "eval";
export type PelenHttpMethod = "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE";

/** Resolves the request principal. `null` or `undefined` → 401; a returned/thrown `Response` is sent as-is (+ no-store). */
export type PelenAuthorize<Ctx> = (req: Request) => MaybePromise<Ctx | null | undefined | Response>;

export interface PelenErrorInfo<Ctx> {
  /** Where the error surfaced. `"route"` = custom route, `"server"` = composer pipeline. */
  feature: PelenFeatureName | "route" | "server";
  /** Principal, when known at the failure point. */
  ctx?: Ctx;
  /** The request, when the composer itself caught the error. */
  request?: Request;
}

export interface PelenCsrfOptions {
  /**
   * Extra exact origins (scheme://host[:port]) allowed to send unsafe requests, e.g. a dev proxy
   * that rewrites Host, or a sibling app origin behind your own CORS layer. Validated at construction.
   * @default []
   */
  allowedOrigins?: readonly string[];
}

export interface PelenHealthOptions {
  /** Extra public fields merged into the health payload (never put secrets here). Reserved keys win. */
  details?: (req: Request) => MaybePromise<Record<string, unknown>>;
}

export interface PelenHealthPayload {
  status: "ok";
  version: string;                         // PELEN_VERSION
  features: readonly PelenFeatureName[];   // mounted features, in mount order
  [key: string]: unknown;                  // from details()
}
export interface PelenVersionPayload { version: string }

export type PelenServerErrorCode = "bad_request" | "unauthorized" | "not_found" | "internal";
export interface PelenErrorBody {
  error: { code: PelenServerErrorCode | string; message: string; retryable: boolean };
}

declare const ctxVariance: unique symbol;
/** Opaque feature created by a `*Feature()` factory; mount it in the matching `createPelenServer` slot. */
export interface PelenFeature<Name extends PelenFeatureName, Ctx = undefined> {
  readonly name: Name;
  readonly [ctxVariance]?: (ctx: Ctx) => Ctx; // invariant in Ctx
}

export interface PelenRouteContext<Ctx> {
  /** Principal from `authorize`; `undefined` on `public` routes. */
  ctx: Ctx | undefined;
  /** Decoded `:param` values and `*` (rest of path) from the route pattern. */
  params: Readonly<Record<string, string>>;
}

/** Custom Route mounted under `basePath` behind the same guards. */
export interface PelenRoute<Ctx = undefined> {
  method: PelenHttpMethod | readonly PelenHttpMethod[];
  /** Pattern relative to `basePath`: literal segments, `:name`, trailing `/*`. E.g. `"/trpc/*"`. */
  path: string;
  handler: (req: Request, route: PelenRouteContext<Ctx>) => MaybePromise<Response>;
  /** Skip `authorize` (Origin Guard still applies to unsafe methods). @default false */
  public?: boolean;
  /** Accepted media types for POST/PUT/PATCH bodies; omitted = not checked. @default undefined */
  contentTypes?: readonly string[];
  /** Declared `Content-Length` cap. @default 1_048_576 */
  maxBodyBytes?: number;
}

export interface PelenRouteManifestEntry {
  feature: PelenFeatureName | "health" | "route";
  methods: readonly PelenHttpMethod[];
  path: string;   // full path incl. basePath, e.g. "/api/chat/sessions/:id"
  public: boolean;
}

interface PelenServerBaseOptions<Ctx> {
  /** Mount prefix for every route. Must start with "/"; trailing "/" stripped; "/" = root. @default "/api" */
  basePath?: string;
  /** Shared Router for `chatFeature`/`aiSettingsFeature` when they don't pass their own. @default undefined */
  router?: Router;
  /** Receives raw (unsanitized) errors from every feature and the pipeline. Throws are swallowed. @default no-op */
  onError?: (err: unknown, info: PelenErrorInfo<Ctx>) => void;
  /** Origin Guard for unsafe methods; `false` disables (token-auth-only APIs). @default {} */
  csrf?: false | PelenCsrfOptions;
  /** SSE keep-alive comment interval for chat, system stream and eval SSE; `0` disables. @default 15_000 */
  heartbeatMs?: number;
  /** Public `GET {basePath}/health` and `GET {basePath}/version`; `false` removes both. @default {} */
  health?: false | PelenHealthOptions;
  chat?: PelenFeature<"chat", Ctx>;
  settings?: PelenFeature<"settings", Ctx>;
  system?: PelenFeature<"system", Ctx>;
  eval?: PelenFeature<"eval", Ctx>;
  /** Custom Routes, matched before feature routes. @default [] */
  routes?: readonly PelenRoute<Ctx>[];
}

/** `authorize` is optional only when `Ctx` admits `undefined`. Omission runs an open server with `ctx: undefined`. */
export type PelenServerOptions<Ctx = undefined> = PelenServerBaseOptions<Ctx> &
  (undefined extends Ctx ? { authorize?: PelenAuthorize<Ctx> } : { authorize: PelenAuthorize<Ctx> });

export interface PelenServer {
  (req: Request): Promise<Response>;
  /** Same function, for `Bun.serve(pelen)`, `export default pelen`, `Deno.serve(pelen.fetch)`. */
  readonly fetch: (req: Request) => Promise<Response>;
  readonly basePath: string;
  readonly routes: readonly PelenRouteManifestEntry[];
}

/** @throws {TypeError} invalid basePath/allowedOrigins/heartbeatMs, feature in wrong slot,
 *  chat/settings without a router, duplicate or conflicting route. */
export function createPelenServer<Ctx = undefined>(options?: PelenServerOptions<Ctx>): PelenServer;
```

Feature factories (each in its own module):

```ts
// src/server/features/chat.ts
interface ChatFeatureCommon {
  /** Mount GET/DELETE {basePath}/chat/sessions[/:id] backed by the same Chat Engine. @default true */
  sessions?: boolean;
  /** Declared + streamed body cap for POST /chat. @default 1_000_000 */
  maxBodyBytes?: number;
}
export type ChatFeatureOptions<Ctx = undefined> =
  | (ChatFeatureCommon & { engine: ChatEngine<Ctx> })
  | (ChatFeatureCommon & { engine?: undefined; router?: Router }
      & Omit<CreateChatEngineOptions<Ctx>, "router" | "onError">);
/**
 * Router mode builds a Chat Engine (`onError` → server `onError`; `route` defaults to the
 * `settings` Model Override when the settings feature is mounted). Engine mode reuses yours
 * (shared with tRPC); its own `onError` stays in charge of engine errors.
 * @throws {TypeError} (at createPelenServer) router mode without `router` here or on the server.
 */
export function chatFeature<Ctx = undefined>(options?: ChatFeatureOptions<Ctx>): PelenFeature<"chat", Ctx>;

// src/server/features/settings.ts
export type AiSettingsFeatureOptions<Ctx = undefined> = {
  router?: Router;
  quickPicks?: readonly AiQuickPick[];
  defaults?: AiModelOverride;
  now?: () => Date;
} & (
  | { getOverride: (ctx: Ctx) => MaybePromise<AiModelOverride | null>;
      setOverride: (ctx: Ctx, o: AiModelOverride | null) => MaybePromise<void> }
  /** Default: one process-wide in-memory override (single-tenant). */
  | { getOverride?: undefined; setOverride?: undefined }
);
export function aiSettingsFeature<Ctx = undefined>(options?: AiSettingsFeatureOptions<Ctx>): PelenFeature<"settings", Ctx>;

// src/server/features/system.ts
export interface SystemFeatureOptions {
  /** Required: no native default, so the composer stays runtime-agnostic. */
  sampler: SystemSampler;
  /** Snapshot interval for GET /system/stream. @default 2_000 */
  intervalMs?: number;
}
export function systemFeature<Ctx = undefined>(options: SystemFeatureOptions): PelenFeature<"system", Ctx>;

// src/server/features/eval.ts
export interface EvalFeatureOptions {
  engine: EvalEngine;
  /** @default 2_097_152 */
  maxBodyBytes?: number;
}
export function evalFeature<Ctx = undefined>(options: EvalFeatureOptions): PelenFeature<"eval", Ctx>;

// src/server/chat-route.ts — escape-hatch helper (eval copilot, second assistant, ...)
export interface ChatRouteOptions<Ctx = undefined> {
  /** Pattern relative to basePath, e.g. "/eval/copilot". */
  path: string;
  engine: ChatEngine<Ctx>;
  /** @default 1_000_000 */
  maxBodyBytes?: number;
}
/** A Custom Route with the chat POST gates (JSON + chat protocol header) and ctx threading. */
export function chatRoute<Ctx = undefined>(options: ChatRouteOptions<Ctx>): PelenRoute<Ctx>;
```

Every symbol gets full TSDoc (summary, `@param`, `@returns`, `@throws`, `@default` per field, a
compiling `@example`); the canonical example is the §7 Bun snippet.

### 3.2 Inner-handler changes (backwards compatible)
- `createChatSessionsHandler` accepts `{ engine: ChatEngine<Ctx> }` as an alternative to `{ store }`
  (uses `listSessions/getSession/deleteSession`; delete goes through engine locks).
- `createAiSettingsHandler` gains `onError?: (err: unknown, ctx: Ctx) => void`.
- Settings (`ai-settings.ts:46`) and system (`system/server/http.ts:27`) error bodies add `retryable`
  (additive JSON field) so every composed route returns `{ error: { code, message, retryable } }`.
- Verify `createAiSettingsHandler` enforces its 16 KiB cap on the *streamed* body (demo pre-buffers at
  app.ts:305-323, suggesting it only checks `Content-Length`); if not, fix inside `ai-settings.ts`
  with a bounded reader. The composer never buffers bodies.

### 3.3 Client route table and defaults
Shared route table = per-area endpoint helpers (each client area stays zero-import), composed in `ui`,
and drift-tested against the server manifest. No new Entry Point.

```ts
// @pelen/kit/chat  (src/chat/endpoints.ts)
export interface ChatEndpoints { chat: string; sessions: string; aiSettings: string }
/** @param apiBase API Base (path or absolute URL; trailing "/" ignored). @default "/api" */
export function chatEndpoints(apiBase?: string): ChatEndpoints;   // "/api/chat", "/api/chat/sessions", "/api/ai/settings"

// @pelen/kit/system  (src/system/endpoints.ts)
export interface SystemEndpoints { snapshot: string; stream: string }
export function systemEndpoints(apiBase?: string): SystemEndpoints; // "/api/system", "/api/system/stream"

// @pelen/kit/eval  (src/eval/endpoints.ts)
export interface EvalEndpoints { base: string }
export function evalEndpoints(apiBase?: string): EvalEndpoints;     // "/api/eval"
```
Join rule (1-line private helper duplicated per area): `apiBase.replace(/\/+$/, "") + path`;
`""`/`"/"` → root. Throws `TypeError` if `apiBase` contains `?` or `#`.

Client default changes (explicit options always win; nothing existing changes meaning):

| API | Before | After |
| --- | --- | --- |
| `sseTransport(opts)` | `url` required | `opts?`, `url?`, `apiBase?`; default `chatEndpoints(apiBase).chat` |
| `createPelenChat(opts)` (ui) | `transport` required | `transport?`; default `sseTransport({ apiBase })` from `opts.apiBase` ?? `PelenApiProvider` ?? `"/api"` (network only on send) |
| `createAiSettings(opts)` (ui) | `{endpoint}` or `{client}` | adds `{ apiBase }` variant; `opts?` resolves provider context; no target + no provider → unchanged (no fetch) |
| `AiSettingsPanel` | `snapshot`/`client`/`endpoint` | adds `apiBase?`; precedence snapshot > client > endpoint > apiBase > provider > unchanged |
| `fetchSystemSnapshot(endpoint, init?)` | endpoint required | `endpoint?` default `"/api/system"` |
| `sseSystemTelemetryClient(endpoint, opts?)` | endpoint required | `endpoint?` default `"/api/system/stream"`; `snapshotEndpoint` semantics unchanged |
| `createSystemTelemetry(opts)` (ui) | client from opts | adds `apiBase?`; provider context supplies default clients; nothing → unchanged |
| `createEvalClient(opts)` | `baseUrl` required (eval root) | `opts?`, `baseUrl?` (eval root, wins), `apiBase?`; default `evalEndpoints(apiBase).base` |
| eval UI components taking a client/baseUrl | — | read provider context the same way (planner to enumerate) |

Rule: low-level clients get defaults (calling them is explicit intent); fetch-on-mount UI controllers
only default when an `apiBase` prop or `<PelenApiProvider>` is present (keeps docs/site renders that
use controlled `snapshot` mode from suddenly fetching).

```ts
// @pelen/kit/ui (src/ui/api/pelen-api.tsx)
export interface PelenApiContextValue { apiBase: string }
/** Supplies the API Base to pelen UI controllers below it. @default apiBase "/api" */
export function PelenApiProvider(props: { apiBase?: string; children: JSX.Element }): JSX.Element;
export function usePelenApi(): PelenApiContextValue | undefined;
export interface PelenEndpoints extends ChatEndpoints, SystemEndpoints { eval: string }
export function pelenEndpoints(apiBase?: string): PelenEndpoints;
```
Name avoids "Provider" ambiguity in GLOSSARY by qualifying it ("Pelen API Context").
Context is read once at controller creation (not reactive) — YAGNI.

## 4. Request pipeline / data flow

### 4.1 Routing table (`basePath` = `/api`)

| Method | Path | Feature | Public | Body gate |
| --- | --- | --- | --- | --- |
| GET | `/api/health` | health | yes | — |
| GET | `/api/version` | health | yes | — |
| POST | `/api/chat` | chat | no | JSON + chat protocol header, 1_000_000 |
| GET | `/api/chat/sessions` | sessions | no | — |
| GET, DELETE | `/api/chat/sessions/:id` | sessions | no | — |
| GET, PUT, DELETE | `/api/ai/settings` | settings | no | PUT: JSON, 16_384 |
| GET | `/api/system` | system | no | — |
| GET | `/api/system/stream` | system (SSE) | no | — |
| GET, POST, PUT, DELETE | `/api/eval/*` | eval (sub-routed by `createEvalHandler({ basePath: "/api/eval" })`) | no | POST/PUT JSON, except `POST /runs/:id/cancel` (no body check) and `POST /datasets/:id/import.jsonl` (json, x-ndjson, jsonl, text/plain); 2_097_152 |
| per route | `routes[]` | route | per route | per route |

Inner handlers receive the **original `Request` object** (no URL rewrite, no re-wrapping): sessions and
eval get `basePath` options; chat/settings/system don't path-check. This keeps `req.signal` (abort) and
the body stream intact and makes the WeakMap ctx lookup exact.

### 4.2 Guard order (first failure wins)
1. **Match** `basePath` prefix, then Custom Routes (first match, in array order), then feature routes.
   No match → **404** `not_found` (also for paths outside `basePath`; mount with a route pattern).
2. **Method** not in route methods → **405** `bad_request` + `Allow` (OPTIONS too; no CORS in v1).
3. **Origin Guard** (unsafe methods only, all routes incl. public/custom; §5) → **403** `unauthorized`.
4. **Content-Type** (POST/PUT/PATCH with a rule) → **415** `bad_request`. Media type = `content-type`
   before `;`, trimmed, lowercased.
5. **Chat protocol header** (`POST /chat`, `chatRoute`): `CHAT_PROTOCOL_HEADER` must equal
   `String(CHAT_PROTOCOL_VERSION)` → else **400** `bad_request`.
6. **Declared length**: `Content-Length` (digits) > route cap → **413** `bad_request`; body cancelled.
   Streamed bodies are capped by the inner handlers.
7. **Authorize** runs **once** when supplied, except for health/version and `public` routes.
   Omission leaves the server open with `ctx: undefined`. For a supplied callback,
   `null` or `undefined` → **401** `unauthorized`; returned/thrown `Response` → sent with `cache-control: no-store`
   added (headers copied into a new Response); other throw → `onError(err, { feature: "server", request })`
   + **500**. Else `ctxByRequest.set(req, ctx)` (module-private `WeakMap<Request, Ctx>`, wrapped in a
   box `{ ctx }` so `undefined` ctx is distinguishable from "missing").
8. **Feature handler**, built once at construction with:
   - chat/settings/sessions: `authorize: (req) => ctxOf(req)`; `ctxOf` throws if the box is missing
     (programming error → 500).
   - system/eval: `authorize: () => true`.
   - `onError: (err, ctx) => report(err, { feature, ctx })`; `heartbeatMs` from server.
9. **Catch**: anything escaping a handler → `onError` + **500** `internal`, fixed message
   `"Something went wrong."`. A thrown `Response` from a Custom Route is returned as-is.
   `onError` throwing is swallowed. Feature responses are never mutated.

Composer-generated JSON: `content-type: application/json; charset=utf-8`, `cache-control: no-store`,
`x-content-type-options: nosniff`.

### 4.3 SSE
Responses stream through untouched; `heartbeatMs` (default 15 000) is passed to chat, system SSE and
eval handlers. Client disconnect aborts via the same `req.signal` (inner handlers already observe it).
Tests cover both through the composer.

### 4.4 Construction-time checks (TypeError)
`basePath` not starting with `/` or containing `?#`; invalid/wildcard `allowedOrigins`; negative or
non-finite `heartbeatMs`; a feature in the wrong slot; router-mode chat/settings with no router;
two routes with identical method + pattern (Custom Route may *shadow* a feature wildcard, e.g.
`/eval/copilot` inside `/eval/*`, which is allowed and intended); invalid route pattern.

## 5. Origin Guard (CSRF) design

Modeled on Go 1.25 `http.CrossOriginProtection` plus the demo's Host check.
Unsafe = any method other than GET, HEAD, OPTIONS. For unsafe requests:

1. `csrf: false` → allow.
2. If `Origin` is present and exactly matches an `allowedOrigins` entry → allow.
3. If `Sec-Fetch-Site` is present: `same-origin` or `none` → allow; anything else (`same-site`,
   `cross-site`) → **403**.
4. Else if `Origin` is absent → allow (non-browser/server-to-server client or pre-2023 browser;
   such clients carry no ambient browser credentials).
5. Else `Origin` must be a well-formed `http(s)://host[:port]` with no path/query/fragment/userinfo
   (demo regex app.ts:44 + URL checks), **not** `"null"`, and its `host` must equal
   `new URL(req.url).host`; if a `Host` header is present it must also equal that host (demo :60-76).
   Scheme is not compared (TLS-terminating proxies make `req.url` `http:`; Go does the same). → else **403**.

Config: `csrf?: false | { allowedOrigins?: readonly string[] }`, default enabled with no extra origins.
`allowedOrigins` entries are normalized via `new URL(o).origin` and must round-trip exactly
(rejects paths, wildcards, `null`). No `trustProxy`/`X-Forwarded-Host` (spoofable): a proxy that
rewrites `Host` (e.g. Vite `changeOrigin: true`) is handled by listing the browser origin.
Defense in depth: JSON content-type + custom chat protocol header force CORS preflight cross-origin;
with no CORS responder, preflight fails.

Body: `{ error: { code: "unauthorized", message: "Cross-origin requests are not allowed.", retryable: false } }`.

## 6. Error handling

- One body shape everywhere: `{ error: { code, message, retryable } }` (after §3.2 additive fixes).
- Composer messages are fixed strings: `"Not found."`, `"Method not allowed."`,
  `"Cross-origin requests are not allowed."`, `"Content-Type must be application/json."`
  (or the list for jsonl import), `"Unsupported chat protocol version."`, `"Request body is too large."`,
  `"Unauthorized."`, `"Something went wrong."`.
- `onError(err, info: PelenErrorInfo<Ctx>)` receives the raw error for logging; `info.feature` says
  where; `ctx` when known (chat/sessions/settings pass ctx; system/eval don't); `request` only when the
  composer caught it. Engine-mode chat: engine-internal errors go to the engine's own `onError`.
- Sanitization: never echo `err.message`, provider bodies, stack, or headers. Feature handlers keep
  their existing sanitizers (`sanitizeChatError`, `sanitizeEvalError`); the composer adds nothing that
  could contain upstream text. Tests inject a provider error containing `sk-test-SECRET` and raw
  upstream JSON and assert it never appears in any response body/SSE frame.

## 7. Runtime adapters (no adapter code shipped)

```ts
// shared: server.ts
import { pelen as createRouter, anthropic } from "@pelen/kit/ai";
import { createPelenServer, chatFeature, aiSettingsFeature } from "@pelen/kit/server";
export const pelen = createPelenServer({
  router: createRouter({ providers: [anthropic({ apiKey: process.env.ANTHROPIC_API_KEY! })] }),
  chat: chatFeature(),
  settings: aiSettingsFeature(),
});

// Bun
Bun.serve({ port: 3000, fetch: pelen });          // or: export default pelen
// Deno
Deno.serve({ port: 3000 }, pelen.fetch);
// Node 22+ (recommended adapter, no pelen-owned node:* code)
import { serve } from "@hono/node-server";
serve({ fetch: pelen.fetch, port: 3000 });
// Hono (any runtime)
app.all("/api/*", (c) => pelen(c.req.raw));
// SolidStart: src/routes/api/[...pelen].ts
import type { APIEvent } from "@solidjs/start/server";
const handle = ({ request }: APIEvent) => pelen(request);
export { handle as GET, handle as POST, handle as PUT, handle as DELETE };
// Cloudflare Workers / edge: export default { fetch: pelen }  (omit system; eval needs #87)
```
Decision: no `@pelen/kit/server/node` adapter in v1. `@hono/node-server` is tiny, maintained, and
also gives `getRequestListener` for Vite middleware (§8.3). Revisit only on demand.

## 8. Scaffold design

### 8.1 Distribution
- `bin` in `@pelen/kit`: `"bin": { "pelen": "./dist/cli/index.js" }` (shebang `#!/usr/bin/env node`).
- New area `src/cli/` (not an Entry Point, no `exports` entry): imports only `node:*` and its own modules.
  All three runtimes provide the needed `node:` built-ins.
- Invocation: `npx @pelen/kit create my-app` · `bunx @pelen/kit create my-app` ·
  `deno run -A npm:@pelen/kit create my-app` (single bin → resolved by all three).

### 8.2 CLI UX
```
pelen create <dir> [--force] [--no-install] [--pm npm|pnpm|yarn|bun|deno]
                   [--runtime node|bun|deno] [--kit <spec>]
pelen --help | --version
```
- `<dir>` required (no prompts; CI-friendly). Package name = basename, validated against npm rules
  (lowercase, url-safe, ≤214 chars, no leading `.`/`_`, not `node_modules`/`favicon.ico`) → exit 1 with reason.
- Refuses an existing non-empty dir (ignores only `.git`, `.DS_Store`) → exit 1. `--force` writes over
  existing files but never deletes anything.
- `--pm`: default detected from `npm_config_user_agent` prefix (npm/pnpm/yarn/bun), else `deno` when
  `globalThis.Deno`, `bun` when `globalThis.Bun`, else `npm`.
- `--runtime`: default = runtime executing the CLI; tailors `start`/`test` scripts and README order.
- `--kit <spec>`: dependency spec for `@pelen/kit` (default `^<own version>` read from the CLI's own
  `package.json` via `import.meta.url`). Relative file paths/tarballs become absolute `file:` specs.
  Used by CI to install the packed tarball.
- `--no-install`: skip install. Otherwise spawn `<pm> install` (`shell: false`; `shell: true` only on
  win32 for `.cmd` shims), inherit stdio, non-zero → exit with hint.
- Prints next steps (`cd`, `cp .env.example .env` optional, `<pm> run dev`). Exit codes: 0 ok,
  1 user error, 2 install failed.

### 8.3 Template storage
Real files under `templates/app/` (reviewable, editable) compiled into a generated data module
`src/cli/template.ts` by `scripts/build-template.mjs` (`--write` via `npm run template:write`,
`--check` in `npm run build`, mirroring `skills:write`). Rationale: no npm dotfile stripping
(`.gitignore` is renamed by npm pack), one module in `dist`, no `templates/` in `files`.
`templates/` is excluded from root tsc/vitest/eslint globs; it is typechecked/tested for real by
the CI scaffold job. Placeholders: `__APP_NAME__`, `__KIT_SPEC__`, `__RUNTIME_SCRIPTS__`. Third-party
versions in the template `package.json` are copied from the root `package.json` ranges at template-build
time (check mode fails on drift).

### 8.4 Generated app
```
my-app/
  package.json        name, "type":"module", engines (node >=22.18), scripts, pinned deps
  README.md           run/build/start for npm|bun|deno, env vars, offline mode, where to add auth
  .env.example        ANTHROPIC_API_KEY=, OPENAI_API_KEY=, OPENCODE_API_KEY= (all optional), HOST, PORT
  .gitignore          node_modules, dist, .env (stored as _gitignore in data)
  index.html          root markup + FOUC-free inline theme script (from @pelen/kit/themes)
  vite.config.ts      solid + @tailwindcss/vite; dev middleware: /api/* → ssrLoadModule("/server/app.ts")
                      via @hono/node-server getRequestListener; env via loadEnv(mode, cwd, "") passed
                      to the server only (no `define`, no VITE_ secrets)
  tsconfig.json       strict, jsx preserve/solid-js, erasableSyntaxOnly, allowImportingTsExtensions, noEmit
  src/main.tsx        render(<App/>) + import "./styles.css"
  src/app.tsx         <PelenApiProvider> + <AppShell> + <ThemeSwitcher> + ChatLauncher/ChatSidebar
                      on createPelenChat() (defaults to /api/chat)
  src/styles.css      @import tailwindcss + @pelen/kit/themes/tailwind.css + @pelen/kit/ui/tailwind.css
  server/app.ts       createApp(env): Hono; createPelenServer({ router, authorize (commented stub),
                      chat, settings, health: { details: () => ({ mode }) } }) at /api; static fallthrough
  server/router.ts    createRouter(env): providers from keys; none → Offline Mode via custom({ id:"offline" })
                      streaming a canned reply ("No API key set — add one to .env") echoing the prompt
  server/main.ts      runtime switch: Bun.serve | Deno.serve | (await import("@hono/node-server")).serve;
                      static from dist/ via hono/bun | hono/deno | @hono/node-server/serve-static;
                      HOST default 127.0.0.1, PORT default 3000 (0 = ephemeral); logs actual URL
  tests/smoke.ts      framework-free (node:assert + fetch) against createApp({}) in-process:
                      health 200 {status:"ok",mode:"offline"}; POST /api/chat with protocol header
                      streams text + terminal event; cross-origin POST → 403; missing header → 400
```
Scripts (Node runtime; `--runtime` swaps the command prefix):
`dev: vite` · `build: vite build` · `typecheck: tsc --noEmit` ·
`start: node --env-file-if-exists=.env server/main.ts` (Bun: `bun server/main.ts` — auto .env;
Deno: `deno run -A --env-file server/main.ts`) · `test: node tests/smoke.ts`.
Relative server imports use `.ts` extensions (type stripping). Dependencies: `@pelen/kit`, `solid-js`,
`@kobalte/core`, `clsx`, `tailwind-merge`, `class-variance-authority`, `hono`, `@hono/node-server`;
dev: `vite`, `vite-plugin-solid`, `tailwindcss`, `@tailwindcss/vite`, `typescript`.
No system/eval features in the template (keeps it runtime-agnostic and small; README links docs).

**Zero-secrets guarantee**: builds, starts, and passes smoke with no env; keys are read only in
`server/router.ts` at runtime.

### 8.5 CI job `scaffold` (`.github/workflows/ci.yml`)
Matrix `runtime: [node, bun, deno]`, no `secrets.*` references:
1. checkout → setup-node 24 (cache npm) → setup-bun / setup-deno (matrix-conditional)
2. `npm ci` → `npm run build` → `npm pack`
3. `node scripts/smoke-scaffold.mjs --runtime ${{ matrix.runtime }} --tarball <glob>`:
   installs the tarball into a temp runner dir; runs the CLI **under the matrix runtime**
   (`node|bun|deno run -A …/dist/cli/index.js create app --kit file:<tgz> --runtime <rt>`);
   installs (npm / bun / deno install); `typecheck`; `build` with `ANTHROPIC_API_KEY` unset and a canary
   `PELEN_CANARY_SECRET=sk-canary-…` in env, then asserts the canary is absent from `dist/`;
   `test` (smoke); `start` with `PORT=0`, parses the logged URL, GETs `/api/health` and `/`, kills the
   process tree; cleans temp dirs. Script is shell-free (spawn with args) per workflows.test.ts:321-332.

### 8.6 Tests for the CLI itself (repo)
See §11 `tests/cli/*`.

### 8.7 `create-pelen` decision
`npm create pelen@latest` is nicer UX, but a second package needs its own release workflow and npm
Trusted Publisher setup. **v1: bin only.** File a follow-up issue with this sketch: `create-pelen`
package (`bin: create-pelen`) whose script resolves `@pelen/kit/package.json` via `import.meta.resolve`,
dynamically imports `dist/cli/index.js` from that directory, and forwards `create` + argv; versioned in
lockstep; published by `release.yml` matrix after one-time manual trusted-publisher setup. No files
created now (avoid unpublished rot).

## 9. Demo migration sketch (`demo/server/app.ts`, ~363 → ~110 lines)

```ts
export function createApp(env: Record<string, string | undefined>): Hono {
  const app = new Hono();
  const detected = detectProviders(env);
  const sampler = createSystemSampler({ probe: createNativeSystemProbe(), minIntervalMs: 1_000 });
  const agent = createDemoAgent({ liveMode: detected.mode === "live", sampler });
  const { getOverride, setOverride } = createOverrideStore();
  const quickPicks = /* unchanged */;
  const logError = (scope: string) => (err: unknown) => console.error(`[${scope}] request failed:`, err instanceof Error ? err.name : "unknown");
  const evalSetup = createDemoEvalSetup({ router: detected.router, mode: detected.mode, onError: logError("eval") });
  const chatEngine = createChatEngine({ router: detected.router, agent, route: () => getOverride() ?? undefined, onError: logError("chat") });
  const aiSettingsService = createAiSettingsService({ router: detected.router, getOverride, setOverride, quickPicks });
  const trpc = createPelenFetchHandler({
    router: createDemoPelenRouter(chatEngine, aiSettingsService, sampler, evalSetup.engine),
    endpoint: "/api/trpc", onError: ({ error }) => logError("trpc")(error),
  });

  const pelen = createPelenServer({
    router: detected.router,
    onError: (err, info) => logError(info.feature)(err),
    health: { details: () => ({ mode: detected.mode, providers: detected.providers }) },
    chat: chatFeature({ engine: chatEngine }),
    settings: aiSettingsFeature({ getOverride, setOverride, quickPicks }),
    system: systemFeature({ sampler, intervalMs: 2_000 }),
    eval: evalFeature({ engine: evalSetup.engine }),
    routes: [
      chatRoute({ path: "/eval/copilot", engine: evalSetup.copilotChatEngine }),
      { method: ["GET", "POST"], path: "/trpc/*", contentTypes: ["application/json"], handler: (req) => trpc(req) },
      { method: "GET", path: "/demo-assets/:name", public: true, handler: (_req, { params }) => demoAssetResponse(params.name!) },
    ],
  });

  app.all("/api/*", async (c) => {
    if (c.req.path.startsWith("/api/eval") || c.req.path.includes("eval.")) await evalSetup.ready();
    return pelen(c.req.raw);
  });
  return app;
}
```
Removed: `isAllowedOrigin`, `readBoundedBody`, the `/api/*` guard middleware, `app.onError`, every
per-route registration. Kept (demo-only): provider detection, override store, eval readiness,
tRPC router, demo assets (`demoAssetResponse` moves into `demo-assets.ts`). Health becomes a superset
(`status`, `version`, `features` + `mode`, `providers`) — demo client compatible. Behavior delta:
Sec-Fetch-Site now enforced too (stricter); session `DELETE /api/chat/sessions` (no id) now 405 via
route table (was forwarded and 405'd inside).

## 10. Docs, skills, glossary, AGENTS, ADR

- `README.md`: Quick Start leads with `npx @pelen/kit create my-app`; "Add to an existing app" shows the
  §7 shared snippet + Hono mount; Entry Points "15 TypeScript/ESM Entry Points (plus 3 CSS subpaths)";
  add `@pelen/kit/server` row; keep `createHonoChatRoute(chatOptions)` + `authorize` mentions for the gate.
- `site/content/getting-started.md`: new first section "Create an app" (npx/bunx/deno), then
  "Mount on an existing server" (`createPelenServer` + runtime table), client `PelenApiProvider`.
  New API page `server` in `scripts/extract-api.mjs` DOC_ORDER after `rpc`? (planner: likely after `chat`).
- `skills/`: `pelen/SKILL.md` core table + server sample → composer; `pelen-chat` server wiring leads
  with `createPelenServer` (low-level handlers kept as "advanced"); `pelen-ui` adds
  `PelenApiProvider`/defaults; `pelen-eval` adds `evalFeature`; new section on Origin Guard. Run
  `npm run skills:write`.
- `AGENTS.md`: 14 → 15 Entry Points; add `@pelen/kit/server` bullet; invariant: "`src/server` imports
  only `chat`, `chat/server`, `ai`, `system`, `system/server`, `eval`, `eval/server` **leaf modules**
  (never `*/server/index.js` barrels, host-specific probe/file-store modules, `rpc`, `ui`, or any
  `node:*`)"; "`src/cli` imports only `node:*`"; Key Commands add `template:write`.
- `GLOSSARY.md` new terms:
  - **Pelen Server** — the Fetch handler returned by `createPelenServer`, mounting all features under one Base Path.
  - **Pelen Feature** — opaque mountable unit (`chatFeature`, `aiSettingsFeature`, `systemFeature`, `evalFeature`) filling one server slot.
  - **Base Path** — server-side mount prefix of a Pelen Server (default `/api`).
  - **API Base** — client-side path or URL where a Pelen Server is mounted (default `/api`); clients derive endpoints from it.
  - **Endpoint Helpers** — `chatEndpoints`/`systemEndpoints`/`evalEndpoints`/`pelenEndpoints`, the client route table.
  - **Pelen API Context** — `PelenApiProvider` value giving UI controllers a default API Base.
  - **Origin Guard** — built-in CSRF check on unsafe methods using `Sec-Fetch-Site`, `Origin`, `Host` and `allowedOrigins`.
  - **Custom Route** — extra Fetch handler mounted under the Base Path behind the same guards (`routes`, `chatRoute`).
  - **Health Endpoint** — public `GET {basePath}/health` (+ `/version`) payload.
  - **Scaffold CLI** — `pelen create`, the bin generating a Starter App.
  - **Starter App** — the generated Vite + Solid + Tailwind v4 + Hono app.
  - **Offline Mode** — Starter App behavior with no API keys: canned streamed replies via a `custom()` provider.
- **ADR-0017 draft** (`docs/adr/0017-pelen-server-composer-entry-point.md`):

  > # ADR-0017: `@pelen/kit/server` Composer Entry Point with Keyed Feature Slots
  > `pelen` composes chat, sessions, AI settings, system and eval Fetch handlers behind one
  > `createPelenServer` in a new runtime-agnostic Entry Point, filled by tree-shakeable feature factories.
  > **Status:** accepted
  > **Context:** Each server handler takes its own `authorize`/`onError` with different signatures and
  > error shapes; apps (incl. `demo/`) hand-wire ~300 lines of routing, CSRF, content-type and body
  > checks. Server bundles must stay free of `@trpc/*`, `zod`, UI peers and, for edge runtimes, `node:*`.
  > **Considered Options:** (1) composer inside `@pelen/kit/chat/server` — rejected: chat/server may not
  > import system/eval (invariant) and non-chat apps would load chat; (2) composer in `rpc/server` —
  > rejected: forces optional tRPC/zod peers; (3) options object importing every handler — rejected: not
  > tree-shakeable; (4) open feature array — rejected: public plugin contract, runtime duplicate checks;
  > (5) **new `@pelen/kit/server` with keyed slots + opaque feature factories (chosen).**
  > **Decision:** `src/server` imports only leaf modules of chat, chat/server, ai, system, system/server,
  > eval, eval/server; no `node:*`, no barrels. One `authorize` (threaded via a per-request WeakMap), one
  > `onError`, one error body, built-in Origin Guard, health/version, Custom Routes for tRPC and others.
  > System and eval require caller-built `sampler`/`engine`. Clients share defaults through per-area
  > Endpoint Helpers (default API Base `/api`) instead of a shared module. The `pelen create` bin lives in
  > a non-Entry-Point `src/cli` area.
  > **Consequences:** + one-call mounting on Bun/Deno/Node/Hono/SolidStart/Workers; + unused features
  > are not bundled; + demo shrinks ~70%. − route paths are now public contract (drift-tested);
  > − in-memory settings override default is single-tenant; − CORS stays the host's job; − Entry Point
  > count 15 requires AGENTS/README/verify-package/public-api updates.

## 11. Testing strategy

New (vitest `node` project unless noted; listening tests bind port 0):
- `tests/server/routing.test.ts` — table §4.1 per method; 404 (unknown + outside basePath); 405 + `Allow`;
  basePath normalization (`"/api/"`, `"/"`); manifest equals table; Custom Route precedence
  (`/eval/copilot` shadows `/eval/*`); duplicate route / bad pattern / bad basePath / wrong-slot feature
  / missing router → TypeError; `:param` decoding; `/*` rest.
- `tests/server/csrf.test.ts` (table-driven) — safe methods pass; same-origin Origin; cross-origin 403;
  `Origin: null` 403; malformed/with-path/userinfo origin 403; `Sec-Fetch-Site` same-origin/none pass,
  same-site/cross-site 403 (even with matching Origin); missing Origin + no SFS passes (server-to-server);
  Host header ≠ URL host 403; scheme-only difference passes; `allowedOrigins` exact match passes,
  near-miss (port/subdomain) 403; invalid `allowedOrigins` throws; `csrf:false`; guard applies to
  public and Custom Routes; guard runs before authorize (spy not called).
- `tests/server/auth.test.ts` — authorize called exactly once per request; `null` or `undefined` → 401 uniform body +
  no-store; returned and thrown `Response` passthrough + no-store; thrown Error → 500 sanitized +
  `onError({feature:"server", request})`; ctx reaches chat engine, sessions, settings get/set, Custom
  Route; concurrent interleaved requests keep distinct ctx; health/version/public routes skip authorize;
  `Ctx` without `authorize` is a type error (`// @ts-expect-error`).
- `tests/server/gates.test.ts` — 415 per route (chat, settings PUT, eval JSON, eval jsonl list, eval
  cancel unchecked, Custom Route contentTypes); chat protocol header 400; declared length 413 before
  authorize; streamed oversize handled by inner handler (settings fix).
- `tests/server/features.test.ts` — each feature omitted → its routes 404 and absent from manifest and
  `health.features`; `sessions:false`; settings→chat auto route (PUT override then chat uses it);
  engine-mode chat + sessions DELETE aborts active turn; `heartbeatMs` forwarded.
- `tests/server/errors.test.ts` — provider error containing `sk-test-SECRET` + raw upstream body never
  appears in chat SSE error frame, settings, sessions, system, eval or composer responses; `onError`
  gets the raw error + correct `feature`; throwing `onError` swallowed; every error body has
  `{code,message,retryable}`.
- `tests/server/sse.test.ts` — over a real listener (node:http + `@hono/node-server` `getRequestListener`
  if a devDependency, else a 15-line test helper): chat SSE streams events + heartbeat comment; client
  abort reaches engine signal; system stream emits snapshot frames with a fake sampler.
- `tests/server/runtime-agnostic.test.ts` (dist) — transitive relative-import closure of
  `dist/server/index.js` contains no `node:` specifier and none of `system/server/{probe,linux,macos,gpu,os-utils}`,
  `eval/server/stores/file`, `eval/server/engine` (value), `*/server/index.js`, `rpc/`, `ui/`; per-feature
  closure: `features/chat.js` closure excludes eval/system modules, etc. (tree-shake proof at graph level).
- `tests/server/routes-drift.test.ts` — server manifest paths == `chatEndpoints`/`systemEndpoints`/`evalEndpoints` for several apiBase values.
- `tests/chat/endpoints.test.ts`, `tests/system/endpoints.test.ts`, `tests/eval/endpoints.test.ts` —
  defaults, trailing slash, `""`/`"/"`, absolute URL, `?`/`#` throws; `sseTransport()` default URL;
  explicit `url`/`endpoint`/`baseUrl` win; `fetchSystemSnapshot()`/`sseSystemTelemetryClient()`/`createEvalClient()` defaults.
- `tests/ui/pelen-api-provider.test.tsx` (jsdom/Solid) — provider feeds `createPelenChat`,
  `createAiSettings`, `AiSettingsPanel`, `createSystemTelemetry`; no provider + no target → no fetch
  (backward compat); explicit props beat provider.
- `tests/cli/create.test.ts` — temp-dir scaffold (`--no-install`): exact file tree, `.gitignore` rename,
  placeholders replaced, `--kit` relative path → absolute `file:`, default `^version`, runtime scripts per
  `--runtime`, pm detection from `npm_config_user_agent`, name validation cases, non-empty refusal,
  `--force` overwrites without deleting, exit codes, `--help`/`--version`.
- `tests/cli/template-sync.test.ts` — `build-template --check` passes; template dep ranges == root ranges.

Updated:
- `tests/boundaries.test.ts` — `Area` += `"server"`, `"cli"`; `areaOf` maps `server/`, `cli/`;
  `bareAllowed.server = () => false`, `bareAllowed.cli = node:*`; `internalAllowed.server =
  ["server","chat","chat/server","ai","system","system/server","eval","eval/server"]`,
  `internalAllowed.cli = ["cli"]`; new rule: server imports of `*/server/index.js` forbidden.
  `FORBIDDEN_RPC_CLIENT_SPECIFIER` add `@pelen/kit/server`.
- `tests/public-api.test.ts` + snapshot — add `server` entry; new client exports.
- `tests/dogfood.test.ts` — demo imports `@pelen/kit/server`.
- `tests/workflows.test.ts` — `scaffold` job: matrix `[node, bun, deno]`, order build → pack →
  smoke-scaffold, no `secrets.`; README gate includes `@pelen/kit/server` + `createPelenServer`.
- `demo/tests/*` — guard behaviors now via composer (keep CSRF/415/413 assertions as regression).
- `scripts/verify-package.mjs` — REQUIRED_FILES += `dist/server/index.{js,d.ts}`,
  `dist/server/features/*.js`, `dist/cli/index.js`; `bin.pelen` exists with shebang; server-only consumer
  (Node + Bun + strict tsc) builds `createPelenServer({ router: offline custom provider, chat })`, hits
  `/api/health`, streams `/api/chat`, asserts 403 cross-origin; bundle check: a consumer importing only
  `createPelenServer` + `chatFeature` bundled via the repo's Vite (SSR lib mode) excludes eval/system
  markers; `npx` the packed tarball's bin `create` into a temp dir with `--no-install` and assert files.
  `dependencies === ["openai"]` unchanged.

## 12. Assumptions, risks, open questions

**Assumptions**
- `dist` is per-file `tsc` output (build script confirms), so leaf imports survive and closure tests are meaningful.
- `ChatEngine` session methods match `createChatSessionsHandler` semantics (scope by principal) — verify.
- `PELEN_VERSION` leaf (`src/ai/providers/opencode-go.ts`) imports nothing host-specific; if the
  closure test says otherwise, move it to `src/ai/version.ts` and update `scripts/sync-version.mjs`
  + the `version` npm script `git add` path.
- Generated app targets Node ≥22.18 (default type stripping), Bun ≥1.2, Deno ≥2.1.
- #87 removes `node:crypto` from eval engine and `Buffer` from `eval/server/http.ts:124,128`. The
  composer never value-imports the engine; `http.ts`'s `Buffer` use still matters for Workers/Deno-core —
  if #87 lands after us, replace it here (TextEncoder/`atob`) or document "eval on Workers needs #87".

**Risks**
- Default in-memory settings override is process-wide: in multi-user apps any authorized user changes
  the model for everyone. Mitigation: TSDoc + skills warning; recommend `getOverride/setOverride` keyed by ctx.
- Default open `authorize` (when `Ctx` is `undefined`): fine on 127.0.0.1 (Starter App binds there by
  default) but dangerous if deployed publicly. Mitigation: Starter App ships a commented `authorize`
  stub and README "before you deploy" section.
- Route paths become public contract; drift test + manifest mitigate.
- Vite dev middleware + `ssrLoadModule` under Deno's npm compat is the least-proven path; CI matrix covers it.
- `sideEffects` not set in package.json: bundlers may keep unused modules. The graph-level test proves
  separation; the Vite bundle check in verify-package proves real elimination. If it fails, add
  `"sideEffects": ["**/*.css"]` (audit `ui`/`themes` runtime for import-time side effects first).
- Stricter CSRF (Sec-Fetch-Site) may reject sibling-subdomain setups that previously worked → documented `allowedOrigins`.

**Open questions (for planner/driver)**
1. Does the site render `AiSettingsPanel`/`createSystemTelemetry` without a target anywhere? (Rule in §3.3 keeps them inert without provider; confirm no implicit fetch regressions.)
2. Which eval UI components accept a client/baseUrl and should read `PelenApiProvider`? (Not explored.)
3. Is `@hono/node-server` already a root devDependency (for SSE listener tests)? If not, add as devDependency or write a test helper.
4. Is there an existing mechanism that compiles TSDoc `@example` blocks? If not, add a `tests/server/examples.test-d.ts`-style compile check or extract examples to `tests/fixtures/` and typecheck them.
5. Deno `--env-file` behavior when `.env` is missing (error vs warn) — if it errors, the Deno `start` script drops the flag and README says `deno run -A --env-file=.env` explicitly.
6. Should tRPC `createContext` get the composer ctx? v1: Custom Route handler receives `{ ctx }`; demo is ctx-less. Add a helper only on demand.
7. Health `features` list: keep public (cheap discovery) or drop? Draft keeps it.
8. DOC_ORDER placement for the new `server` docs page.

## 13. Driver decisions (resolve §12 open questions; override earlier sections on conflict)

1. **Dev server.** The Starter App uses `@hono/vite-dev-server` (already proven in `demo/vite.config.ts`, `exclude` everything outside `/api/`) instead of a custom `ssrLoadModule` middleware. `@hono/node-server` stays a Starter App dependency only for the Node `start` path in `server/main.ts`. Env reaches the server only through `process.env`/runtime env at request time; no `define`, no `VITE_*` secrets.
2. **`sideEffects`.** Root `package.json` already declares `"sideEffects": ["*.css"]`; the §12 risk is resolved. The verify-package bundle check still proves elimination.
3. **CI `scaffold` job.** Matrix `runtime: [node, bun, deno]`, no `secrets.*`. Every leg runs the CLI **under its own runtime** from the installed packed tarball. `node` and `bun` legs: install (npm / bun), `typecheck`, `build` (with the canary-secret absence check), `test` (smoke), `start` on `PORT=0` + `GET /api/health` and `/`. `deno` leg: CLI under Deno, `deno install`, smoke test under Deno, `start` under Deno + `GET /api/health`. Running `vite build` under Deno is out of scope for v1 (tracked in a follow-up issue); the template still builds under Deno-installed `node_modules` via the node leg's identical sources.
4. **Fetch-on-mount UI defaults (§12 Q1/Q2).** UI controllers keep their current no-target behaviour (no fetch) unless an `apiBase` prop or `<PelenApiProvider>` is present. `createEvalLab` keeps its required `client`; only `createEvalClient()` gains defaults. No other eval UI changes.
5. **SSE tests (§12 Q3).** No new root devDependency: composer SSE tests run in-process (`await pelen(new Request(..., { signal }))`, read `response.body`), aborting via the request's `AbortController`. Real listeners are exercised only in `verify-package` consumers and the CI scaffold job (ephemeral ports).
6. **`@example` compile checks (§12 Q4).** No new mechanism here (sibling issues #83/#85 add TSDoc coverage and snippet type-checking). Every `@example` must use only real exported names and compile against the public types; reviewers check this.
7. **Deno `.env` (§12 Q5).** The implementer verifies Deno's behaviour with a missing `--env-file` target. If it errors, the Deno `start` script omits the flag and the README documents `deno run -A --env-file=.env server/main.ts`.
8. **tRPC context (§12 Q6).** v1 as drafted: Custom Route handlers receive `{ ctx, params }`; no tRPC context helper.
9. **Health `features` (§12 Q7).** Kept public. It reveals only feature names, never config.
10. **Docs page (§12 Q8).** New `site/content/server.md` ("Server") placed directly after `getting-started` in `scripts/extract-api.mjs` `DOC_ORDER`.
11. **`PELEN_VERSION` import.** `src/ai/providers/opencode-go.ts` imports only `../config.js`, `../errors.js` and types. The composer imports that leaf (or `src/ai/index.js` is NOT imported); the dist closure test is the arbiter.
12. **Eval `Buffer` use.** If #87 has not landed when this merges, `eval/server/http.ts` keeps its `Buffer` use (works on Node, Bun, Deno); docs say eval on Workers needs #87. The composer adds no `Buffer`.
13. **Template dependency ranges.** `scripts/build-template.mjs` copies ranges from root `package.json` (`dependencies`/`devDependencies`) and, for Hono packages, from `demo/package.json`; packages absent from both (`@hono/node-server`) are pinned in one constant in the script. `--check` fails on drift.
14. **Follow-up issues to file at land time:** (a) `create-pelen` wrapper package + one-time npm Trusted Publisher setup (sketch §8.7); (b) `vite build` of the Starter App under Deno in CI.
15. **Sibling coordination.** #87 (runtime-agnostic core, boundary gate) and #86 (testing kit) may land first. On rebase keep both sides' intent in `package.json` exports, `tests/boundaries.test.ts`, AGENTS.md, README, GLOSSARY, `skills/`, `site/content`, `scripts/verify-package.mjs`, `scripts/lib/site-docs.mjs` and `.github/workflows/*`.
