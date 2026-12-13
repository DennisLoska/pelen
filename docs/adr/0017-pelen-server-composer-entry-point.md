# ADR-0017: `@pelen/kit/server` Composer Entry Point with Keyed Feature Slots

`pelen` composes the chat, chat sessions, AI settings, system and eval Fetch handlers behind one `createPelenServer` call in a new runtime-agnostic Entry Point, `@pelen/kit/server`. Keyed slots are filled by tree-shakeable feature factories, and the `pelen create` scaffold ships as a `bin` in `@pelen/kit`.

**Status:** accepted

**Context:** Each server handler takes its own `authorize` and `onError`, with different signatures and error-body shapes. Apps, including `demo/`, hand-wire about 300 lines of routing, CSRF, content-type and body-size checks, and every consumer must re-implement the security-relevant cross-origin check. Server bundles must stay free of `@trpc/*`, `zod` and UI peers, and, for edge runtimes, of `node:*`.

**Considered Options:**
- **Composer inside `@pelen/kit/chat/server`:** Rejected. `chat/server` may not import `system` or `eval` (import-direction invariant), and non-chat apps would load chat code.
- **Composer inside `@pelen/kit/rpc/server`:** Rejected. It would force the optional tRPC and `zod` peers on every server.
- **One options object whose module statically imports every handler:** Rejected. Not tree-shakeable; every bundle pays for every feature.
- **Open feature array (`features: [...]`):** Rejected. It makes the internal mount contract a public plugin API and needs runtime duplicate detection.
- **New `@pelen/kit/server` with keyed slots and opaque feature factories (chosen):** `chat: chatFeature()`, `settings: aiSettingsFeature()`, `system: systemFeature({ sampler })`, `eval: evalFeature({ engine })`, plus `routes` for Custom Routes.

**Decision:**
- `src/server` imports only leaf modules of `chat`, `chat/server`, `ai`, `system`, `system/server`, `eval` and `eval/server`: never `*/server/index.js` barrels, host-specific modules (native system probe, file stores), `rpc`, `ui`, or any `node:*`.
- An optional `authorize` runs once per non-public request. Returning `null` or `undefined` rejects the request with 401 `unauthorized`. Omitting the callback leaves the server open with `ctx: undefined` and requires that `Ctx` admit `undefined`. The principal reaches the inner handlers through a module-private per-request `WeakMap`. One `onError`, one error body (`{ error: { code, message, retryable } }`).
- A built-in Origin Guard (CSRF), modeled on Go's `http.CrossOriginProtection`, protects every unsafe method. Content-type, chat-protocol-header and declared-length gates, plus public health and version endpoints, are built in.
- System and eval require a caller-built `sampler` and `engine`, so host-specific code loads only when the app imports it.
- Clients share defaults through per-area Endpoint Helpers (`chatEndpoints`, `systemEndpoints`, `evalEndpoints`; default API Base `/api`) and the UI's `PelenApiProvider`, instead of a new shared module.
- The `pelen create` scaffold is a `bin` in `@pelen/kit` (non-Entry-Point area `src/cli`, `node:*` only, which Node, Bun and Deno all provide). A dedicated `create-pelen` package is deferred to a follow-up issue because it needs a one-time manual npm Trusted Publisher setup.

**Consequences:**
- One call mounts every feature on Bun, Deno, Node 22+ (via `@hono/node-server`), Hono, SolidStart and edge runtimes. No runtime adapter code is shipped.
- Unused features are not bundled; tests prove the import closure of each feature module.
- Route paths become public contract, drift-tested between the server manifest and the client Endpoint Helpers.
- The default in-memory AI settings override is single-tenant; multi-user apps pass `getOverride`/`setOverride` keyed by context.
- CORS stays the host's job; cross-origin browser apps add CORS middleware in front.
- The Entry Point count rises from 14 to 15, which updates AGENTS.md, README, `scripts/verify-package.mjs` and the public-API snapshot.
