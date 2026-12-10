# @pelen/kit/server Golden Path Implementation Plan

> **For agentic workers:** REQUIRED SKILL: invoke the dispatch skill via the skill tool to implement this plan task-by-task. Execution is subagent-driven only: never execute inline. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the 14th Entry Point `@pelen/kit/server` (`createPelenServer` + `chatFeature`/`aiSettingsFeature`/`systemFeature`/`evalFeature` + `chatRoute`) with one `authorize`, one `onError`, one error body, a built-in Origin Guard, health/version endpoints and Custom Routes; give every client an API Base default (`/api`) through per-area Endpoint Helpers and `<PelenApiProvider>`; ship the `pelen create` Scaffold CLI with a Starter App template that runs on Node, Bun and Deno; migrate `demo/` and the docs (issue #84, spec `docs/specs/2026-12-10-pelen-server-golden-path-design.md`, ADR-0014).
**Auto-approved:** auto-approve: true
**Architecture:** `src/server/` is a runtime-agnostic composer. It imports only leaf modules of `chat`, `chat/server`, `ai`, `system`, `system/server`, `eval` and `eval/server`. It never imports `*/server/index.js` barrels, host-specific modules or `node:*`. `create-pelen-server.ts` holds the pipeline (match, method, Origin Guard, Content-Type, chat protocol, declared length, authorize, handler, catch) and imports no feature code. Each feature factory (`src/server/features/*.ts`) returns an opaque `PelenFeature` that carries a symbol-keyed internal mount function, which keeps unused features out of the bundle. Per-request state (`ctx`, reporter, heartbeat) is threaded through a module-private `WeakMap<Request, RequestState>`. Clients get zero-import Endpoint Helpers per area, which `ui` composes. `src/cli/` is a non-Entry-Point area: `node:*` plus a generated template data module built from `templates/app/` by `scripts/build-template.mjs`.
**Tech Stack:** TypeScript 6 (NodeNext, strict, per-file `tsc` output), Fetch API, SolidJS 1.9 + `@kobalte/core` + Tailwind v4 (ui), Vitest 5 (`node`, `dom`, `ui` projects), Hono + `@hono/vite-dev-server` + `@hono/node-server` (Starter App and demo only), GitHub Actions (Node 24, Bun, Deno 2).

---

## Global constraints (apply to every task)

- Driver decisions in spec §13 override everything else. The GLOSSARY terms (Pelen Server, Pelen Feature, Base Path, API Base, Endpoint Helpers, Pelen API Context, Origin Guard, Custom Route, Health Endpoint, Scaffold CLI, Starter App, Offline Mode) already exist at the end of `GLOSSARY.md`. Use them verbatim in TSDoc and docs, and do not redefine them.
- No `node:*` import in `src/server/**`, `src/chat/*.ts` (client), `src/system/*.ts` (client), `src/eval/*.ts` (client) or `src/ui/**`. `src/cli/**` may import only `node:*` and `src/cli/**`.
- Every new public API needs full TSDoc: a summary, `@param`, `@returns`, `@throws` where it applies, `@default` on every optional option field, and an `@example` that uses only real exported names and compiles against the public types (spec §13.6).
- Tests that listen on a socket use port `0`. Never kill a process you did not start: five agent threads share this machine. Clean up the temp dirs you create (`mkdtemp` + `rm` in `afterEach`/`finally`).
- Never add npm or Cloudflare tokens, `secrets.*` references or real keys. Test secrets look like `sk-test-SECRET` or `sk-canary-…`.
- `npm run test`, `npm run typecheck` and `npm run verify:package` all run `npm run build` first. Dist-based tests (`tests/public-api.test.ts`, `tests/boundaries.test.ts` dist cases, `tests/server/runtime-agnostic.test.ts`, every `tests/ui/**` test, because the `ui` project aliases `@pelen/kit/{themes,chat,system,eval}` to `dist/`) need `npm run build` before `npx vitest run …`.
- Vitest coverage thresholds are 90% lines and 85% branches over `src/**`. New modules must be covered by their task's tests.
- Commit on branch `dx/84-golden-path` and never on `main`. Use conventional commits.

---

## File Structure

### Created
| Path | Responsibility |
| --- | --- |
| `src/chat/endpoints.ts` | `chatEndpoints(apiBase?)` Endpoint Helper (chat, sessions, aiSettings) |
| `src/system/endpoints.ts` | `systemEndpoints(apiBase?)` Endpoint Helper (snapshot, stream) |
| `src/eval/endpoints.ts` | `evalEndpoints(apiBase?)` Endpoint Helper (base) |
| `src/server/types.ts` | All public `@pelen/kit/server` types (spec §3.1) |
| `src/server/internal.ts` | Internal mount contract: `MOUNT` symbol, `CHAT_PROTOCOL_GATE` symbol, `InternalRoute`, `MountEnv`, `MountResult`, `InternalFeature` (not exported publicly) |
| `src/server/context.ts` | Module-private `WeakMap<Request, RequestState>`: `setRequestState`, `requestState` |
| `src/server/responses.ts` | Uniform JSON/error responses, `withNoStore`, `cancelBody`, `mediaTypeOf`, fixed `SERVER_MESSAGES` |
| `src/server/origin-guard.ts` | Origin Guard (CSRF) per spec §5: `createOriginGuard`, `normalizeAllowedOrigins`, `isUnsafeMethod` |
| `src/server/route-pattern.ts` | Base Path normalization, route pattern compile/match, duplicate keys |
| `src/server/create-pelen-server.ts` | `createPelenServer`: construction checks, route table, manifest, request pipeline |
| `src/server/chat-route.ts` | `chatRoute` Custom Route helper |
| `src/server/features/chat.ts` | `chatFeature` (chat + sessions, router/engine mode, settings auto-route) |
| `src/server/features/settings.ts` | `aiSettingsFeature` (default in-memory override) |
| `src/server/features/system.ts` | `systemFeature` (snapshot + SSE stream) |
| `src/server/features/eval.ts` | `evalFeature` (`/eval/*`, jsonl/cancel content-type rules) |
| `src/server/index.ts` | `@pelen/kit/server` barrel |
| `src/ui/api/pelen-api.tsx` | `PelenApiProvider`, `usePelenApi`, `pelenEndpoints` |
| `src/cli/args.ts` | CLI argument parser + `CliUsageError` |
| `src/cli/validate-name.ts` | npm package-name validation |
| `src/cli/detect.ts` | Package-manager and runtime detection |
| `src/cli/render.ts` | Template rendering: placeholders, `_gitignore` rename, runtime scripts, `--kit` normalization |
| `src/cli/scaffold.ts` | Target-dir checks (non-empty refusal, `--force`) and file writing |
| `src/cli/main.ts` | `runCli` orchestration, help/version, install spawn, exit codes |
| `src/cli/index.ts` | `#!/usr/bin/env node` bin entry |
| `src/cli/template.ts` | GENERATED by `scripts/build-template.mjs` (`TEMPLATE_FILES`) |
| `scripts/build-template.mjs` | `--write`/`--check`: dep-range sync + template data module generation |
| `scripts/smoke-scaffold.mjs` | CI scaffold smoke (shell-free, ephemeral port, canary secret, cleanup) |
| `templates/app/**` | Starter App sources (see Task 8) |
| `site/content/server.md` | New "Server" docs page |
| `site/src/routes/server.tsx` | Site route for the Server page |
| `tests/chat/endpoints.test.ts`, `tests/system/endpoints.test.ts`, `tests/eval/endpoints.test.ts` | Endpoint Helpers + low-level client defaults |
| `tests/chat/server/sessions-engine.test.ts` | Sessions handler `{ engine }` mode |
| `tests/server/helpers.ts` | Shared server test helpers (offline router, fake sampler/snapshot, request builders) |
| `tests/server/route-pattern.test.ts`, `tests/server/csrf.test.ts` | Pure-module tests |
| `tests/server/routing.test.ts`, `tests/server/auth.test.ts`, `tests/server/gates.test.ts`, `tests/server/chat-route.test.ts` | Composer tests (Custom Routes + health) |
| `tests/server/features.test.ts`, `tests/server/feature-auth.test.ts`, `tests/server/feature-gates.test.ts`, `tests/server/errors.test.ts`, `tests/server/sse.test.ts` | Feature tests |
| `tests/server/runtime-agnostic.test.ts`, `tests/server/routes-drift.test.ts` | Dist closure + client/server route drift |
| `tests/ui/pelen-api-provider.test.tsx` | UI Pelen API Context + controller defaults |
| `tests/cli/create.test.ts`, `tests/cli/args.test.ts`, `tests/cli/template-sync.test.ts` | CLI + template sync |

### Modified
| Path | Change |
| --- | --- |
| `src/chat/server/sessions-handler.ts` | `{ engine }` mode |
| `src/chat/server/ai-settings.ts` | `onError`, `retryable` in error bodies |
| `src/system/server/http.ts` | `retryable` in error bodies |
| `src/chat/transports/sse.ts`, `src/chat/index.ts` | `sseTransport(opts?)` default URL; export endpoints |
| `src/system/client.ts`, `src/system/index.ts` | optional endpoints; export endpoints |
| `src/eval/client.ts`, `src/eval/index.ts` | `createEvalClient(opts?)` defaults; export endpoints |
| `src/ui/chat/create-pelen-chat.ts`, `src/ui/ai/create-ai-settings.ts`, `src/ui/ai/ai-settings-panel.tsx`, `src/ui/system/create-system-telemetry.ts`, `src/ui/index.ts` | API Base / provider defaults |
| `tests/boundaries.test.ts` | `server` + `cli` areas, barrel ban |
| `tests/public-api.test.ts`, `tests/__snapshots__/public-api.test.ts.snap` | `server` entry, new client exports |
| `tests/chat/server/ai-settings.test.ts` | bodies with `retryable`, `onError`, streamed cap regression |
| `tests/system/system-server.test.ts` | `retryable` body assertion |
| `tests/workflows.test.ts` | `scaffold` job, shell-free smoke script, README gate |
| `tests/site/site-docs.test.ts` | `/server` route + `server` doc slug |
| `package.json` | `./server` export, `bin`, `template:write`, build `--check` |
| `eslint.config.mjs` | ignore `templates/**` |
| `scripts/verify-package.mjs` | required files, bin, composer consumer, bundle elimination, bin `create` |
| `scripts/extract-api.mjs`, `scripts/lib/site-docs.mjs`, `site/src/app.tsx`, `site/src/routes/home.tsx` | Server docs page |
| `.github/workflows/ci.yml` | `scaffold` job |
| `demo/server/app.ts`, `demo/server/demo-assets.ts`, `demo/tests/app.test.ts`, `demo/tests/server-trpc.test.ts` | composer migration |
| `AGENTS.md`, `README.md`, `site/content/getting-started.md`, `skills/pelen/SKILL.md`, `skills/pelen-chat/SKILL.md`, `skills/pelen-ui/SKILL.md`, `skills/pelen-eval/SKILL.md`, `src/skills/data.ts` (generated) | docs/skills |

---

## Task Graph

```
T1 inner handlers ─────────────┐
T2 endpoint helpers ──┬────────┼──────────────► T6 packaging gates ──┬─► T10 smoke-scaffold + CI ─┐
                      └─► T7 UI│                                    ├─► T11 verify-package ──────┼─► T13 docs/skills
T3 server pure + boundaries ─┬─► T4 composer ─► T5 features ─────────┘   T12 demo ───────────────┘
                             └─► T8 template ─► T9 CLI ─────────────────► (T10, T11)
```

| Task | Depends on | Seat |
| --- | --- | --- |
| T1 Inner-handler changes | — | implementer |
| T2 Endpoint Helpers + client defaults | — | implementer |
| T3 Server pure modules + boundaries | — | implementer-deep (security: Origin Guard) |
| T4 Composer core + `chatRoute` | T3 | implementer-deep (security: authorize threading) |
| T5 Feature factories | T1, T4 | implementer-deep |
| T6 Packaging & gates (exports, public API, closure, drift, AGENTS) | T2, T5 | implementer |
| T7 UI Pelen API Context + defaults | T2 | implementer |
| T8 Starter App template + build-template | T3 | implementer |
| T9 Scaffold CLI | T8 | implementer |
| T10 smoke-scaffold + CI `scaffold` job | T6, T7, T9 | implementer |
| T11 verify-package | T6, T9 | implementer |
| T12 Demo migration | T6 | implementer |
| T13 Docs, site, skills | T10, T11, T12 | implementer |

**Parallel waves (file-disjoint within a wave):**
- Wave 1: T1, T2, T3
- Wave 2: T4, T7, T8
- Wave 3: T5, T9
- Wave 4: T6
- Wave 5: T10, T11, T12. T10 edits `.github/workflows/ci.yml` and the CI test in `tests/workflows.test.ts`; T11 edits `scripts/verify-package.mjs`; T12 edits `demo/**` only.
- Wave 6: T13

`package.json` is edited by T8 (scripts), T9 (`bin`) and T6 (`exports`) in different waves. `tests/__snapshots__/public-api.test.ts.snap` is edited by T2 and then T6. `tests/workflows.test.ts` is edited by T10 (CI) and then T13 (README gate).

---

### Task 1: Inner-handler changes (sessions `{ engine }`, settings `onError` + `retryable`, system `retryable`)
**Depends on:** —   **Seat:** implementer   **Glossary/seam:** Chat Engine, Chat Session, AI Settings, Model Override; `ChatSessionStore` seam unchanged
**Files:**
- Modify: `src/chat/server/sessions-handler.ts` (options type :15-32, handler body :159-238)
- Modify: `src/chat/server/ai-settings.ts` (options :14-23, `jsonError` :46-53, handler :109-190)
- Modify: `src/system/server/http.ts` (`jsonErrorResponse` :26-36)
- Test: `tests/chat/server/sessions-engine.test.ts` (new), `tests/chat/server/ai-settings.test.ts` (update :94, :105, :169 + new cases), `tests/system/system-server.test.ts` (new case)

Note: `ai-settings.ts:55-103` already enforces the 16 KiB cap on the streamed body with a bounded reader. Keep that reader as it is and add a regression test for it.

- [ ] Step 1: Write the failing tests

`tests/chat/server/sessions-engine.test.ts`:
```ts
import { describe, expect, it } from "vitest";
import { createChatEngine } from "../../../src/chat/server/chat-engine.js";
import { createChatSessionsHandler } from "../../../src/chat/server/sessions-handler.js";
import { memorySessionStore } from "../../../src/chat/server/stores/memory.js";
import type { ChatEvent } from "../../../src/chat/protocol.js";
import { fakeAdapter, fakeRouter } from "./fakes.js";

const turn = { text: "hello back", reasoning: "", toolCalls: [], finish: "stop" as const };

async function drain(gen: AsyncGenerator<ChatEvent>): Promise<ChatEvent[]> {
  const out: ChatEvent[] = [];
  for await (const e of gen) out.push(e);
  return out;
}

describe("createChatSessionsHandler({ engine })", () => {
  it("lists, loads, and deletes sessions through the Chat Engine", async () => {
    const { adapter } = fakeAdapter([turn]);
    const engine = createChatEngine({ router: fakeRouter, streamAdapter: adapter, store: memorySessionStore() });
    const events = await drain(engine.streamTurn(undefined, { message: { content: "hi" } }));
    const sessionId = (events.find((e) => e.type === "session") as { sessionId: string }).sessionId;
    const handler = createChatSessionsHandler({ engine, basePath: "/api/chat/sessions" });

    const list = await handler(new Request("http://x/api/chat/sessions"));
    expect(list.status).toBe(200);
    expect((await list.json()).sessions.map((s: { id: string }) => s.id)).toEqual([sessionId]);

    const one = await handler(new Request(`http://x/api/chat/sessions/${sessionId}`));
    expect(one.status).toBe(200);
    expect(await one.json()).toMatchObject({ id: sessionId, messages: [{ role: "user" }, { role: "assistant" }] });

    const del = await handler(new Request(`http://x/api/chat/sessions/${sessionId}`, { method: "DELETE" }));
    expect(await del.json()).toEqual({ deleted: true });
    const missing = await handler(new Request(`http://x/api/chat/sessions/${sessionId}`));
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: { code: "bad_request", message: "Chat session not found.", retryable: false } });
  });

  it("aborts an active turn when its session is deleted (engine locks)", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let sawAbort = false;
    const engine = createChatEngine({
      router: fakeRouter,
      store: memorySessionStore(),
      streamAdapter: async (input) => {
        await Promise.race([gate, new Promise((r) => input.signal.addEventListener("abort", r, { once: true }))]);
        sawAbort = input.signal.aborted;
        return turn;
      },
    });
    const gen = engine.streamTurn(undefined, { message: { content: "hi" } });
    const first = await gen.next();
    const sessionId = (first.value as { sessionId: string }).sessionId;
    const handler = createChatSessionsHandler({ engine });
    const del = await handler(new Request(`http://x/${sessionId}`, { method: "DELETE" }));
    expect(del.status).toBe(200);
    const rest = await drain(gen);
    release();
    expect(sawAbort).toBe(true);
    expect(rest.some((e) => e.type === "aborted")).toBe(true);
  });

  it("reports engine errors with ctx and returns a sanitized 500", async () => {
    const errors: unknown[] = [];
    const engine = { listSessions: async () => { throw new Error("db sk-test-SECRET"); } } as never;
    const handler = createChatSessionsHandler<undefined>({ engine, onError: (err) => errors.push(err) });
    const res = await handler(new Request("http://x/"));
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("SECRET");
    expect(errors).toHaveLength(1);
  });
});
```
If the first `streamTurn` event is not `session`, find it with `for await` until `type === "session"`. Check against `chat-engine.ts:630-760`.

`tests/chat/server/ai-settings.test.ts`: change the three exact-body assertions at :94, :105 and :169 to include `retryable: false`, for example `{ error: { code: "bad_request", message: "Unknown or disallowed model.", retryable: false } }`. Then add:
```ts
it("adds retryable to every error body and reports internal errors via onError with ctx", async () => {
  const errors: Array<[unknown, unknown]> = [];
  const handler = createAiSettingsHandler<{ userId: string }>({
    router,                                   // the router fixture already used in this file
    authorize: () => ({ userId: "u1" }),
    getOverride: () => { throw new Error("store down sk-test-SECRET"); },
    setOverride: () => {},
    onError: (err, ctx) => errors.push([err, ctx]),
  });
  const res = await handler(new Request("http://x/api/ai/settings"));
  expect(res.status).toBe(500);
  const text = await res.text();
  expect(text).not.toContain("SECRET");
  expect(JSON.parse(text)).toEqual({ error: { code: "internal", message: "Something went wrong. Please try again.", retryable: false } });
  expect(errors).toHaveLength(1);
  expect(errors[0]![1]).toEqual({ userId: "u1" });
});

it("reports authorize throws to onError with an undefined ctx", async () => {
  const errors: unknown[] = [];
  const handler = createAiSettingsHandler({ router, authorize: () => { throw new Error("boom"); }, getOverride: () => null, setOverride: () => {}, onError: (e) => errors.push(e) });
  expect((await handler(new Request("http://x/"))).status).toBe(500);
  expect(errors).toHaveLength(1);
});

it("does not report client validation errors (AiSettingsError) to onError", async () => {
  const onError = vi.fn();
  const handler = createAiSettingsHandler({ router, getOverride: () => null, setOverride: () => {}, onError });
  const res = await handler(new Request("http://x/", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ provider: "nope", model: "nope" }) }));
  expect(res.status).toBe(400);
  expect(onError).not.toHaveBeenCalled();
});

it("enforces the 16 KiB cap on streamed bodies without Content-Length", async () => {
  const big = new TextEncoder().encode(JSON.stringify({ provider: "x", model: "y".repeat(20_000) }));
  const body = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(big.slice(0, 10_000)); c.enqueue(big.slice(10_000)); c.close(); } });
  const handler = createAiSettingsHandler({ router, getOverride: () => null, setOverride: () => {} });
  const res = await handler(new Request("http://x/", { method: "PUT", body, duplex: "half" } as RequestInit));
  expect(res.status).toBe(413);
  expect(await res.json()).toEqual({ error: { code: "bad_request", message: "Request body is too large.", retryable: false } });
});
```
`tests/system/system-server.test.ts`: add
```ts
it("includes retryable in system error bodies", async () => {
  const handler = createSystemHandler({ sampler: { sample: async () => { throw new Error("probe sk-test-SECRET"); } } });
  const res = await handler(new Request("http://x/api/system"));
  expect(res.status).toBe(500);
  expect(await res.json()).toEqual({ error: { code: "internal", message: "Internal server error.", retryable: false } });
  const denied = await createSystemHandler({ sampler: { sample: async () => { throw new Error(); } }, authorize: () => null })(new Request("http://x/"));
  expect(await denied.json()).toEqual({ error: { code: "unauthorized", message: "Unauthorized.", retryable: false } });
});
```
- [ ] Step 2: Run them to verify they fail: `npx vitest run tests/chat/server/sessions-engine.test.ts tests/chat/server/ai-settings.test.ts tests/system/system-server.test.ts`. Expected: TS/type errors or failures, because `engine` is not an accepted option, the bodies lack `retryable` and `onError` is unknown.
- [ ] Step 3: Implement
  - `sessions-handler.ts`: split the options into a common part and an either-or part:
    ```ts
    interface ChatSessionsHandlerCommonOptions<Ctx> { authorize?: …; basePath?: string; onError?: (err: unknown, ctx: Ctx) => void }
    export type CreateChatSessionsHandlerOptions<Ctx = undefined> = ChatSessionsHandlerCommonOptions<Ctx> & (
      | { /** Session store … */ store: ChatSessionStore<Ctx>; engine?: undefined }
      | { /** Chat Engine whose `listSessions`/`getSession`/`deleteSession` back the routes; deletes go through its session locks and abort an active turn. */ engine: ChatEngine<Ctx>; store?: undefined });
    ```
    Use `import type { ChatEngine } from "./chat-engine.js"` (type-only import, so no new runtime edge). In the `try` block (:216-232): when `opts.engine` is set, `list` returns `{ sessions: await engine.listSessions(ctx) }`, `GET` uses `engine.getSession(ctx, id)` (`null` gives 404, otherwise `jsonResponse(200, result)`), and `DELETE` uses `engine.deleteSession(ctx, id)`. Otherwise keep the existing store code path. Keep the TSDoc security note and document the new variant with an `@example` that uses `createChatEngine` + `createChatSessionsHandler({ engine, basePath: "/api/chat/sessions" })`.
  - `ai-settings.ts`: add `/** Receives the original (unsanitized) error for server-side logging; client validation errors (AiSettingsError) are not reported. Throws are swallowed. @default undefined */ onError?: (err: unknown, ctx: Ctx) => void;`. Add `const report = (err: unknown, ctx: Ctx) => { try { opts.onError?.(err, ctx); } catch { /* never break the response */ } };`. Call it in the authorize `catch` (ctx `undefined as Ctx`), the GET/DELETE `catch`es, the `readBody` `catch` and the non-`AiSettingsError` branch of the PUT `catch`. Change `jsonError` to emit `{ error: { code, message, retryable: false } }`.
  - `system/server/http.ts:35`: emit `JSON.stringify({ error: { code, message, retryable: false } })`.
- [ ] Step 4: Run tests to verify they pass: `npx vitest run tests/chat tests/system tests/rpc` (the rpc tests consume these handlers indirectly), then `npm run typecheck && npm run lint`.
- [ ] Step 5: Commit: `git add src/chat/server/sessions-handler.ts src/chat/server/ai-settings.ts src/system/server/http.ts tests/chat/server/sessions-engine.test.ts tests/chat/server/ai-settings.test.ts tests/system/system-server.test.ts && git commit -m "feat(server-handlers): sessions engine mode, settings onError, uniform retryable error bodies (#84)"`

---

### Task 2: Endpoint Helpers + low-level client defaults
**Depends on:** —   **Seat:** implementer   **Glossary/seam:** API Base, Endpoint Helpers (client areas stay zero-import)
**Files:**
- Create: `src/chat/endpoints.ts`, `src/system/endpoints.ts`, `src/eval/endpoints.ts`
- Modify: `src/chat/index.ts` (add `export * from "./endpoints.js";`), `src/chat/transports/sse.ts` (:11-15 options, :107-131 `sseTransport`), `src/system/index.ts` (export block), `src/system/client.ts` (:154-170), `src/eval/client.ts` (:31-36, :115-117), `src/eval/index.ts` (:86-91 export block)
- Test: `tests/chat/endpoints.test.ts`, `tests/system/endpoints.test.ts`, `tests/eval/endpoints.test.ts`; snapshot `tests/__snapshots__/public-api.test.ts.snap`

- [ ] Step 1: Write the failing tests

`tests/chat/endpoints.test.ts`:
```ts
import { describe, expect, it, vi } from "vitest";
import { chatEndpoints } from "../../src/chat/endpoints.js";
import { sseTransport } from "../../src/chat/transports/sse.js";

describe("chatEndpoints", () => {
  it.each([
    [undefined, { chat: "/api/chat", sessions: "/api/chat/sessions", aiSettings: "/api/ai/settings" }],
    ["/api", { chat: "/api/chat", sessions: "/api/chat/sessions", aiSettings: "/api/ai/settings" }],
    ["/api/", { chat: "/api/chat", sessions: "/api/chat/sessions", aiSettings: "/api/ai/settings" }],
    ["/v1/pelen//", { chat: "/v1/pelen/chat", sessions: "/v1/pelen/chat/sessions", aiSettings: "/v1/pelen/ai/settings" }],
    ["", { chat: "/chat", sessions: "/chat/sessions", aiSettings: "/ai/settings" }],
    ["/", { chat: "/chat", sessions: "/chat/sessions", aiSettings: "/ai/settings" }],
    ["https://api.example.com/api/", { chat: "https://api.example.com/api/chat", sessions: "https://api.example.com/api/chat/sessions", aiSettings: "https://api.example.com/api/ai/settings" }],
  ])("derives endpoints from apiBase %j", (apiBase, expected) => {
    expect(chatEndpoints(apiBase)).toEqual(expected);
  });

  it.each(["/api?x=1", "/api#frag"])("rejects %j with TypeError", (apiBase) => {
    expect(() => chatEndpoints(apiBase)).toThrow(TypeError);
  });
});

describe("sseTransport defaults", () => {
  const okResponse = () => new Response('data: {"type":"done","finishReason":"stop"}\n\n', {
    status: 200, headers: { "content-type": "text/event-stream", "x-pelen-chat": "1" },
  });
  const drain = async (t: ReturnType<typeof sseTransport>) => {
    for await (const _ of t({ message: { content: "hi" } }, new AbortController().signal)) { /* drain */ }
  };

  it("posts to /api/chat when called without options", async () => {
    const fetch = vi.fn(async () => okResponse());
    vi.stubGlobal("fetch", fetch);
    try { await drain(sseTransport()); } finally { vi.unstubAllGlobals(); }
    expect(fetch.mock.calls[0]![0]).toBe("/api/chat");
  });

  it("derives the URL from apiBase and lets an explicit url win", async () => {
    const fetch = vi.fn(async () => okResponse());
    await drain(sseTransport({ apiBase: "/v2/", fetch }));
    await drain(sseTransport({ apiBase: "/v2", url: "/custom", fetch }));
    expect(fetch.mock.calls.map((c) => c[0])).toEqual(["/v2/chat", "/custom"]);
  });

  it("throws TypeError at creation for an invalid apiBase", () => {
    expect(() => sseTransport({ apiBase: "/api?x" })).toThrow(TypeError);
  });
});
```
Copy the response the transport considers valid from `tests/chat/transports.test.ts`, matching its headers and frame format.

`tests/system/endpoints.test.ts`: the same `it.each` table for `systemEndpoints` (`{ snapshot: "/api/system", stream: "/api/system/stream" }`, `"/"` gives `/system`, an absolute URL, and TypeError on `?`/`#`). Add:
- `fetchSystemSnapshot()` with `vi.stubGlobal("fetch", spy)` returning a valid snapshot. Copy the fixture from `tests/system/system-client.test.ts`. The spy must be called with `"/api/system"`.
- `fetchSystemSnapshot("/x")` calls `"/x"`.
- `sseSystemTelemetryClient(undefined, { fetch }).stream()` fetches `"/api/system/stream"`.
- `sseSystemTelemetryClient("/s", { fetch, snapshotEndpoint: "/snap" }).snapshot()` fetches `"/snap"` (unchanged semantics).

`tests/eval/endpoints.test.ts`: a table for `evalEndpoints` (`{ base: "/api/eval" }`, `"/"` gives `/eval`, absolute URL, TypeError). Then:
- `createEvalClient({ fetch }).listDatasets()` calls `"/api/eval/datasets"`.
- `createEvalClient({ apiBase: "/v1", fetch })` calls `"/v1/eval/datasets"`.
- `createEvalClient({ baseUrl: "/root/eval/", apiBase: "/ignored", fetch })` calls `"/root/eval/datasets"`.

Each fetch spy returns `new Response("[]", { headers: { "content-type": "application/json" } })`.
- [ ] Step 2: Run them to verify they fail: `npx vitest run tests/chat/endpoints.test.ts tests/system/endpoints.test.ts tests/eval/endpoints.test.ts`. Expected: module-not-found for `endpoints.js`, and type errors for the optional arguments.
- [ ] Step 3: Implement. `src/chat/endpoints.ts` (full code). `system`/`eval` mirror it with their own private `joinApiBase` copy, because each client area stays zero-import (spec §3.3):
```ts
/** Default API Base used by every pelen client when none is given. */
const DEFAULT_API_BASE = "/api";

function joinApiBase(apiBase: string | undefined, path: string): string {
  const base = apiBase ?? DEFAULT_API_BASE;
  if (base.includes("?") || base.includes("#")) {
    throw new TypeError(`apiBase must not contain "?" or "#" (received ${JSON.stringify(base)}).`);
  }
  return `${base.replace(/\/+$/, "")}${path}`;
}

/** Chat Endpoint Helpers: concrete Pelen Server paths for chat clients. */
export interface ChatEndpoints {
  /** `POST` streaming Chat Handler, e.g. `"/api/chat"`. */
  chat: string;
  /** Chat Sessions collection, e.g. `"/api/chat/sessions"`. */
  sessions: string;
  /** AI Settings endpoint, e.g. `"/api/ai/settings"`. */
  aiSettings: string;
}

/**
 * Derives the chat Endpoint Helpers from an API Base (the client-side mount point of a Pelen Server).
 *
 * @param apiBase - API Base path or absolute URL; trailing slashes are ignored and `""`/`"/"` mean the origin root. @default "/api"
 * @returns The chat, sessions and AI Settings endpoint URLs.
 * @throws {TypeError} When `apiBase` contains `?` or `#`.
 * @example
 * ```ts
 * import { chatEndpoints, sseTransport } from "@pelen/kit/chat";
 * const { chat } = chatEndpoints("/api"); // "/api/chat"
 * const transport = sseTransport({ url: chat });
 * ```
 */
export function chatEndpoints(apiBase?: string): ChatEndpoints {
  return {
    chat: joinApiBase(apiBase, "/chat"),
    sessions: joinApiBase(apiBase, "/chat/sessions"),
    aiSettings: joinApiBase(apiBase, "/ai/settings"),
  };
}
```
  - `systemEndpoints(apiBase?)` returns `{ snapshot: join("/system"), stream: join("/system/stream") }`. `evalEndpoints(apiBase?)` returns `{ base: join("/eval") }`. Both get full TSDoc with `@example`.
  - `sse.ts`: change the options to `{ /** Chat Handler URL; wins over apiBase. @default chatEndpoints(apiBase).chat */ url?: string; /** API Base. @default "/api" */ apiBase?: string; headers?; fetch? }` and the signature to `export function sseTransport(options: SSETransportOptions = {})`. Compute `const url = options.url ?? chatEndpoints(options.apiBase).chat;` once at creation, before returning the generator, and use `url` at :131. Import with `import { chatEndpoints } from "../endpoints.js";`. Update the TSDoc and `@example` (`sseTransport()` posts to `/api/chat`).
  - `system/client.ts`: `fetchSystemSnapshot(endpoint?: string, init?)` uses `endpoint ?? systemEndpoints().snapshot`. `sseSystemTelemetryClient(endpoint?: string, opts?)` uses `const streamEndpoint = endpoint ?? systemEndpoints().stream;` and leaves the `snapshotEndpoint` handling unchanged. Export `systemEndpoints` and `type SystemEndpoints` from `src/system/index.ts`.
  - `eval/client.ts`: options become `baseUrl?: string` (eval root, wins) and `apiBase?: string`, and the signature becomes `createEvalClient(options: CreateEvalClientOptions = {})` with `const baseUrl = (options.baseUrl ?? evalEndpoints(options.apiBase).base).replace(/\/+$/, "");`. Export `evalEndpoints` and `type EvalEndpoints` from `src/eval/index.ts`.
- [ ] Step 4: Run tests to verify they pass: `npx vitest run tests/chat tests/system tests/eval`, then `npm run build && npx vitest run tests/public-api.test.ts -u`. Review the snapshot diff: only `chatEndpoints`, `systemEndpoints` and `evalEndpoints` may be added. Then `npm run typecheck && npm run lint`.
- [ ] Step 5: Commit: `git add src/chat/endpoints.ts src/chat/index.ts src/chat/transports/sse.ts src/system/endpoints.ts src/system/index.ts src/system/client.ts src/eval/endpoints.ts src/eval/index.ts src/eval/client.ts tests/chat/endpoints.test.ts tests/system/endpoints.test.ts tests/eval/endpoints.test.ts tests/__snapshots__/public-api.test.ts.snap && git commit -m "feat(clients): API Base Endpoint Helpers and /api defaults for chat, system, eval clients (#84)"`

---

### Task 3: Server pure modules (Origin Guard, route patterns, responses, request state) + boundary areas
**Depends on:** —   **Seat:** implementer-deep (security-critical: Origin Guard)   **Glossary/seam:** Origin Guard, Base Path, Custom Route
**Files:**
- Create: `src/server/origin-guard.ts`, `src/server/route-pattern.ts`, `src/server/responses.ts`, `src/server/context.ts`
- Modify: `tests/boundaries.test.ts` (:18-40 `Area`/`areaOf`, :103-152 matrices, the matrix `it` at :154-169, :151-152 `FORBIDDEN_RPC_CLIENT_SPECIFIER`)
- Test: `tests/server/csrf.test.ts`, `tests/server/route-pattern.test.ts`

- [ ] Step 1: Write the failing tests

`tests/server/csrf.test.ts` (complete table):
```ts
import { describe, expect, it } from "vitest";
import { createOriginGuard, isUnsafeMethod, normalizeAllowedOrigins } from "../../src/server/origin-guard.js";

const URL_ = "http://app.local:3000/api/chat";
type Case = [name: string, method: string, headers: Record<string, string>, allowed: boolean, opts?: Parameters<typeof createOriginGuard>[0]];

const cases: Case[] = [
  ["GET is always safe", "GET", { origin: "https://evil.example" }, true],
  ["HEAD is always safe", "HEAD", { origin: "https://evil.example", "sec-fetch-site": "cross-site" }, true],
  ["OPTIONS is always safe", "OPTIONS", { origin: "https://evil.example" }, true],
  ["same-origin Origin", "POST", { origin: "http://app.local:3000" }, true],
  ["scheme-only difference (TLS proxy)", "POST", { origin: "https://app.local:3000" }, true],
  ["cross-origin Origin", "POST", { origin: "https://evil.example" }, false],
  ["port mismatch", "POST", { origin: "http://app.local:4000" }, false],
  ["Origin: null", "POST", { origin: "null" }, false],
  ["origin with path", "POST", { origin: "http://app.local:3000/x" }, false],
  ["origin with trailing slash", "POST", { origin: "http://app.local:3000/" }, false],
  ["origin with userinfo", "POST", { origin: "http://u:p@app.local:3000" }, false],
  ["non-http scheme", "POST", { origin: "ftp://app.local:3000" }, false],
  ["malformed origin", "POST", { origin: "http://" }, false],
  ["Sec-Fetch-Site same-origin", "POST", { "sec-fetch-site": "same-origin", origin: "https://evil.example" }, true],
  ["Sec-Fetch-Site none", "DELETE", { "sec-fetch-site": "none" }, true],
  ["Sec-Fetch-Site same-site even with matching Origin", "POST", { "sec-fetch-site": "same-site", origin: "http://app.local:3000" }, false],
  ["Sec-Fetch-Site cross-site", "PUT", { "sec-fetch-site": "cross-site" }, false],
  ["no Origin, no Sec-Fetch-Site (server-to-server)", "POST", {}, true],
  ["Host header matches URL host", "POST", { origin: "http://app.local:3000", host: "app.local:3000" }, true],
  ["Host header with explicit default port normalizes", "POST", { origin: "http://app.local" , host: "app.local:80" }, true, undefined],
  ["Host header differs from URL host", "POST", { origin: "http://app.local:3000", host: "evil.example" }, false],
  ["Host header with path chars", "POST", { origin: "http://app.local:3000", host: "app.local:3000/x" }, false],
  ["allowedOrigins exact match", "POST", { origin: "https://dev.example:5173" }, true, { allowedOrigins: ["https://dev.example:5173"] }],
  ["allowedOrigins wins over cross-site SFS", "POST", { origin: "https://dev.example:5173", "sec-fetch-site": "cross-site" }, true, { allowedOrigins: ["https://dev.example:5173"] }],
  ["allowedOrigins near-miss port", "POST", { origin: "https://dev.example:5174" }, false, { allowedOrigins: ["https://dev.example:5173"] }],
  ["allowedOrigins near-miss subdomain", "POST", { origin: "https://x.dev.example:5173" }, false, { allowedOrigins: ["https://dev.example:5173"] }],
  ["csrf disabled", "POST", { origin: "https://evil.example", "sec-fetch-site": "cross-site" }, true, false],
];

describe("Origin Guard", () => {
  it.each(cases)("%s", (_name, method, headers, allowed, opts) => {
    // Explicit default port case uses a URL without port so `host` normalizes to "app.local".
    const url = _name.includes("default port") ? "http://app.local/api/chat" : URL_;
    const guard = createOriginGuard(opts);
    expect(guard(new Request(url, { method, headers }))).toBe(allowed);
  });

  it.each(["*", "https://*.example.com", "null", "https://a.example/", "https://A.example", "https://a.example/path", "notaurl", "ftp://a.example"])(
    "rejects invalid allowedOrigins entry %j at construction",
    (entry) => { expect(() => normalizeAllowedOrigins([entry])).toThrow(TypeError); },
  );

  it("classifies unsafe methods", () => {
    expect(["GET", "HEAD", "OPTIONS"].map(isUnsafeMethod)).toEqual([false, false, false]);
    expect(["POST", "PUT", "PATCH", "DELETE", "get"].map(isUnsafeMethod)).toEqual([true, true, true, true, false]);
  });
});
```
Run one check during implementation: `new Request(url, { headers: { host } })` must keep the `host` header in Node and Bun (undici does not filter it). If a runtime drops it, the Host cases still pass, because the URL host is used instead.

`tests/server/route-pattern.test.ts`:
```ts
import { describe, expect, it } from "vitest";
import { compilePattern, normalizeBasePath, relativePath } from "../../src/server/route-pattern.js";

describe("normalizeBasePath", () => {
  it.each([[undefined, "/api"], ["/api", "/api"], ["/api/", "/api"], ["/api//", "/api"], ["/", ""], ["/v1/pelen", "/v1/pelen"]])("%j -> %j", (input, out) => {
    expect(normalizeBasePath(input)).toBe(out);
  });
  it.each(["api", "", "/api?x", "/api#x", "/a b"])("rejects %j", (input) => {
    expect(() => normalizeBasePath(input)).toThrow(TypeError);
  });
});

describe("relativePath", () => {
  it.each([
    ["/api/chat", "/api", "/chat"], ["/api", "/api", "/"], ["/apix/chat", "/api", null], ["/other", "/api", null], ["/chat", "", "/chat"],
  ])("%j under %j -> %j", (pathname, base, out) => { expect(relativePath(pathname, base)).toBe(out); });
});

describe("compilePattern", () => {
  it("matches literals, decoded :params and the /* rest", () => {
    expect(compilePattern("/chat").match("/chat")).toEqual({});
    expect(compilePattern("/chat").match("/chat/")).toBeNull();
    expect(compilePattern("/chat/sessions/:id").match("/chat/sessions/a%20b")).toEqual({ id: "a b" });
    expect(compilePattern("/chat/sessions/:id").match("/chat/sessions/")).toBeNull();
    expect(compilePattern("/chat/sessions/:id").match("/chat/sessions/%E0%A4%A")).toBeNull();
    expect(compilePattern("/eval/*").match("/eval")).toEqual({ "*": "" });
    expect(compilePattern("/eval/*").match("/eval/runs/r1/cancel")).toEqual({ "*": "runs/r1/cancel" });
    expect(compilePattern("/").match("/")).toEqual({});
  });
  it("gives structurally identical patterns the same conflict key", () => {
    expect(compilePattern("/a/:x").key).toBe(compilePattern("/a/:y").key);
    expect(compilePattern("/eval/copilot").key).not.toBe(compilePattern("/eval/*").key);
  });
  it.each(["chat", "/a/*/b", "/a/:", "/a/:1x", "/a/:x/:x", "/a?b", "/a#b", "/a//b", "/a/b*", "/a/:x*"])("rejects invalid pattern %j", (p) => {
    expect(() => compilePattern(p)).toThrow(TypeError);
  });
});
```
`tests/boundaries.test.ts`: add one `it` (it fails until the areas exist):
```ts
it("forbids src/server from importing */server/index.js barrels", () => {
  for (const file of files.filter((f) => areaOf(f) === "server")) {
    for (const { specifier } of importDetailsOf(file)) {
      expect(specifier, `${relative(root, file)} -> ${specifier}`).not.toMatch(/(?:^|\/)(?:chat|system|eval|rpc)\/server\/index\.js$/);
    }
  }
});
```
- [ ] Step 2: Run them to verify they fail: `npx vitest run tests/server/csrf.test.ts tests/server/route-pattern.test.ts tests/boundaries.test.ts`. Expected: module-not-found, then a boundaries crash because `areaOf` returns the unmapped `"server"`.
- [ ] Step 3: Implement
  - `tests/boundaries.test.ts`: `Area` gains `"server" | "cli"` (`areaOf` falls through to `rel.split("/")[0]`, which already yields them). Add `bareAllowed.server = () => false`, `bareAllowed.cli = (name) => name.startsWith("node:")`, `internalAllowed.server = ["server", "chat", "chat/server", "ai", "system", "system/server", "eval", "eval/server"]` and `internalAllowed.cli = ["cli"]`. Extend `FORBIDDEN_RPC_CLIENT_SPECIFIER` to `/^(?:node:|(?:@trpc\/server|openai|@pelen\/kit\/ai|@pelen\/kit\/server|@pelen\/kit\/(?:chat|system|eval|rpc)\/server)(?:\/|$))/` and add `"@pelen/kit/server"` to the forbidden list at :299-312.
  - `src/server/origin-guard.ts` (full code, with TSDoc on each export):
```ts
import type { PelenCsrfOptions } from "./types.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const ORIGIN_RE = /^https?:\/\/[^/\s?#@\\]+$/i;
const BAD_HOST_CHARS = /[\s/?#@\\]/;

/** Whether `method` is unsafe (anything but GET, HEAD, OPTIONS; case-insensitive). */
export function isUnsafeMethod(method: string): boolean {
  return !SAFE_METHODS.has(method.toUpperCase());
}

/** Validates and normalizes `csrf.allowedOrigins`; each entry must round-trip through `new URL(o).origin`. @throws {TypeError} */
export function normalizeAllowedOrigins(list: readonly string[]): ReadonlySet<string> {
  const out = new Set<string>();
  for (const raw of list) {
    let parsed: URL | undefined;
    try { parsed = typeof raw === "string" && !raw.includes("*") ? new URL(raw) : undefined; } catch { parsed = undefined; }
    if (parsed === undefined || (parsed.protocol !== "http:" && parsed.protocol !== "https:") || parsed.origin !== raw) {
      throw new TypeError(`Invalid csrf.allowedOrigins entry ${JSON.stringify(raw)}: expected an exact origin such as "https://app.example.com:5173".`);
    }
    out.add(parsed.origin);
  }
  return out;
}

function originMatchesHost(origin: string, req: Request): boolean {
  if (!ORIGIN_RE.test(origin)) return false;
  let o: URL;
  let target: URL;
  try { o = new URL(origin); target = new URL(req.url); } catch { return false; }
  if (o.username !== "" || o.password !== "" || o.pathname !== "/" || o.search !== "" || o.hash !== "") return false;
  if (o.host !== target.host) return false; // scheme intentionally not compared (TLS-terminating proxies)
  const hostHeader = req.headers.get("host");
  if (hostHeader !== null) {
    const host = hostHeader.trim();
    if (host.length === 0 || BAD_HOST_CHARS.test(host)) return false;
    let hostUrl: URL;
    try { hostUrl = new URL(`${target.protocol}//${host}`); } catch { return false; }
    if (hostUrl.host !== target.host) return false;
  }
  return true;
}

/** Returns `true` when the request may proceed. See spec §5 for the decision order. */
export type OriginGuard = (req: Request) => boolean;

/**
 * Creates the Origin Guard (CSRF protection) applied to unsafe methods on every Pelen Server route.
 * @param options - `false` disables the guard; otherwise extra exact `allowedOrigins`. @default {}
 * @returns A predicate returning `true` when the request is allowed.
 * @throws {TypeError} When an `allowedOrigins` entry is not an exact http(s) origin.
 */
export function createOriginGuard(options: false | PelenCsrfOptions | undefined): OriginGuard {
  if (options === false) return () => true;
  const allowed = normalizeAllowedOrigins(options?.allowedOrigins ?? []);
  return (req) => {
    if (!isUnsafeMethod(req.method)) return true;
    const origin = req.headers.get("origin");
    if (origin !== null && allowed.has(origin)) return true;
    const site = req.headers.get("sec-fetch-site");
    if (site !== null) return site === "same-origin" || site === "none";
    if (origin === null) return true;
    if (origin === "null") return false;
    return originMatchesHost(origin, req);
  };
}
```
  `PelenCsrfOptions` comes from `./types.js`. T4 creates `types.ts`, so in this task create `src/server/types.ts` with only `PelenCsrfOptions` (TSDoc as in spec §3.1). T4 extends it.
  - `src/server/route-pattern.ts`. Exports and behaviour:
    - `normalizeBasePath(input?: string): string`: `undefined` gives `"/api"`. Throws if the input does not start with `/` or contains `?`, `#` or whitespace. Strips trailing slashes. `"/"` gives `""` (root).
    - `relativePath(pathname: string, basePath: string): string | null`: for `basePath === ""` it returns `pathname`. For `pathname === basePath` it returns `"/"`. For `pathname.startsWith(basePath + "/")` it returns the remainder. Anything else returns `null`.
    - `interface CompiledPattern { readonly pattern: string; readonly key: string; readonly hasRest: boolean; match(relative: string): Record<string, string> | null }`
    - `compilePattern(pattern: string): CompiledPattern`. Validation: it must start with `/` and contain no `?`, `#` or empty inner segment. Segments are a literal (no `:`/`*`), `:name` (`/^[A-Za-z_][A-Za-z0-9_]*$/`, unique) or `*` (last segment only). `key` is the segment list with params rewritten to `:`, joined by `/`. `match` splits `relative` (`"/"` gives `[]`) on `/`. (Amended after the Task 3 review, commit 32618c6.) Every request segment is decoded individually first; a request with any empty segment (inner, trailing, or inside a `*` rest), a segment that fails `decodeURIComponent`, or a segment that decodes to `.`/`..` or contains `/` or `\\` gives `null`. Literal segments must equal the DECODED request segment. `*` collects the remaining (zero or more) decoded segments and joins them with `/`. Base paths and patterns that `new URL(...).pathname` would rewrite throw `TypeError`. A segment-count mismatch without a rest segment gives `null`.
  - `src/server/responses.ts`:
```ts
export const SERVER_MESSAGES = {
  notFound: "Not found.", methodNotAllowed: "Method not allowed.", crossOrigin: "Cross-origin requests are not allowed.",
  jsonOnly: "Content-Type must be application/json.", protocol: "Unsupported chat protocol version.",
  tooLarge: "Request body is too large.", unauthorized: "Unauthorized.", internal: "Something went wrong.",
} as const;
const BASE_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } as const;
export function jsonResponse(status: number, body: unknown, extra?: HeadersInit): Response {
  const headers = new Headers(extra);
  for (const [k, v] of Object.entries(BASE_HEADERS)) headers.set(k, v);
  return new Response(JSON.stringify(body), { status, headers });
}
export function errorResponse(status: number, code: string, message: string, extra?: HeadersInit): Response {
  return jsonResponse(status, { error: { code, message, retryable: false } }, extra);
}
export function withNoStore(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("cache-control", "no-store");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
export function cancelBody(req: Request): void {
  try { void req.body?.cancel().catch(() => {}); } catch { /* locked or disturbed */ }
}
export function mediaTypeOf(req: Request): string {
  return (req.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
}
export function contentTypeMessage(types: readonly string[]): string {
  if (types.length === 1 && types[0] === "application/json") return SERVER_MESSAGES.jsonOnly;
  return `Content-Type must be ${types.length > 1 ? `${types.slice(0, -1).join(", ")}, or ${types.at(-1)}` : types[0]}.`;
}
```
  - `src/server/context.ts`:
```ts
import type { PelenErrorInfo } from "./types.js";
/** @internal Per-request state written by createPelenServer after authorize. */
export interface RequestState { readonly ctx: unknown; readonly heartbeatMs: number; readonly report: (err: unknown, info: PelenErrorInfo<unknown>) => void }
const states = new WeakMap<Request, RequestState>();
/** @internal */ export function setRequestState(req: Request, state: RequestState): void { states.set(req, state); }
/** @internal @throws {Error} When the request did not pass through createPelenServer's authorize step (programming error → 500). */
export function requestState(req: Request): RequestState {
  const state = states.get(req);
  if (state === undefined) throw new Error("pelen: request was not authorized by createPelenServer");
  return state;
}
```
  For now add only the `PelenErrorInfo` type to `types.ts`, copied verbatim from spec §3.1.
- [ ] Step 4: Run tests to verify they pass: `npx vitest run tests/server tests/boundaries.test.ts` (the dist cases need `npm run build` first), then `npm run typecheck && npm run lint`.
- [ ] Step 5: Commit: `git add src/server tests/server/csrf.test.ts tests/server/route-pattern.test.ts tests/boundaries.test.ts && git commit -m "feat(server): Origin Guard, route patterns, uniform responses, request state; server/cli boundary areas (#84)"`

---

### Task 4: Composer core (`createPelenServer`, health/version, Custom Routes, `chatRoute`)
**Depends on:** T3   **Seat:** implementer-deep (security: authorize threading, guard order)   **Glossary/seam:** Pelen Server, Pelen Feature, Base Path, Custom Route, Health Endpoint
**Files:**
- Modify: `src/server/types.ts` (complete the spec §3.1 types)
- Create: `src/server/internal.ts`, `src/server/create-pelen-server.ts`, `src/server/chat-route.ts`, `src/server/index.ts`, `tests/server/helpers.ts`
- Test: `tests/server/routing.test.ts`, `tests/server/auth.test.ts`, `tests/server/gates.test.ts`, `tests/server/chat-route.test.ts`

No feature factories exist yet. These tests use only Custom Routes, health/version and hand-made fake features built from `internal.ts`.

- [ ] Step 1: Write the failing tests

`tests/server/helpers.ts` (shared with T5, T6 and T12):
```ts
import { custom, memoryCooldownStore, pelen, type Router, type StreamEvent, type Transport } from "../../src/ai/index.js";
import { CHAT_PROTOCOL_HEADER, CHAT_PROTOCOL_VERSION } from "../../src/chat/protocol.js";
import type { SystemSampler } from "../../src/system/server/types.js";
import type { SystemSnapshot } from "../../src/system/types.js";

export const ORIGIN = "http://app.local";
export const url = (path: string) => `${ORIGIN}${path}`;
export const chatHeaders = { "content-type": "application/json", [CHAT_PROTOCOL_HEADER]: String(CHAT_PROTOCOL_VERSION) };
export const chatPost = (path = "/api/chat", init: RequestInit = {}) =>
  new Request(url(path), { method: "POST", headers: chatHeaders, body: JSON.stringify({ message: { content: "hi" } }), ...init });

/** Offline Router built on a custom() provider; `fail` makes stream() throw an upstream-looking error. */
export function offlineRouter(opts: { reply?: string; fail?: string } = {}): Router {
  const transport: Transport = {
    async complete(req) { return { route: req.route, text: opts.reply ?? "offline reply", toolCalls: [], finishReason: "stop" }; },
    async *stream(req): AsyncIterable<StreamEvent> {
      if (opts.fail !== undefined) throw new Error(opts.fail);
      yield { type: "start", route: req.route };
      yield { type: "text-delta", text: opts.reply ?? "offline reply" };
      yield { type: "finish", route: req.route, reason: "stop" };
    },
  };
  return pelen({
    providers: [custom({ id: "offline", defaultModel: "offline-1", models: [{ id: "offline-1", name: "Offline 1" }], transport })],
    fallback: ["offline"],
    cooldowns: memoryCooldownStore(),
  });
}

export function fakeSnapshot(): SystemSnapshot { /* copy the valid fixture from tests/system/system-server.test.ts */ }
export function fakeSampler(fail?: string): SystemSampler & { calls: number } {
  const s = { calls: 0, async sample() { s.calls += 1; if (fail) throw new Error(fail); return fakeSnapshot(); } };
  return s;
}
```
Check `pelen(config)` and `custom` against `src/ai/index.ts`. If the `RouterConfig` call shape differs, mirror `demo/server/providers.ts:183-196`.

`tests/server/routing.test.ts`. The key cases are given in full. The remaining cases are listed with exact inputs and outputs.
```ts
import { describe, expect, it } from "vitest";
import { createPelenServer } from "../../src/server/index.js";
import { PELEN_VERSION } from "../../src/ai/index.js";
import { url } from "./helpers.js";

const ok = (body: string) => () => new Response(body);

describe("createPelenServer routing", () => {
  it("serves public health and version under the default /api base", async () => {
    const pelen = createPelenServer();
    const health = await pelen(new Request(url("/api/health")));
    expect(health.status).toBe(200);
    expect(health.headers.get("cache-control")).toBe("no-store");
    expect(health.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await health.json()).toEqual({ status: "ok", version: PELEN_VERSION, features: [] });
    expect(await (await pelen.fetch(new Request(url("/api/version")))).json()).toEqual({ version: PELEN_VERSION });
    expect(pelen.basePath).toBe("/api");
    expect(pelen.routes).toEqual([
      { feature: "health", methods: ["GET"], path: "/api/health", public: true },
      { feature: "health", methods: ["GET"], path: "/api/version", public: true },
    ]);
  });

  it("returns uniform 404 for unknown paths and paths outside basePath", async () => {
    const pelen = createPelenServer();
    for (const path of ["/api/nope", "/other", "/apix/health", "/api/health/"]) {
      const res = await pelen(new Request(url(path)));
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: { code: "not_found", message: "Not found.", retryable: false } });
    }
  });

  it("returns 405 with Allow for a known path and wrong method (OPTIONS included)", async () => {
    const pelen = createPelenServer({ routes: [{ method: ["GET", "POST"], path: "/thing", handler: ok("t") }] });
    for (const method of ["DELETE", "OPTIONS"]) {
      const res = await pelen(new Request(url("/api/thing"), { method }));
      expect(res.status).toBe(405);
      expect(res.headers.get("allow")).toBe("GET, POST");
      expect(await res.json()).toEqual({ error: { code: "bad_request", message: "Method not allowed.", retryable: false } });
    }
  });

  it("lets a Custom Route shadow a wildcard and falls through on method mismatch", async () => {
    const pelen = createPelenServer({
      routes: [
        { method: "POST", path: "/eval/copilot", handler: ok("copilot") },
        { method: ["GET", "POST"], path: "/eval/*", handler: (_r, { params }) => new Response(`eval:${params["*"]}`) },
      ],
    });
    expect(await (await pelen(new Request(url("/api/eval/copilot"), { method: "POST" }))).text()).toBe("copilot");
    expect(await (await pelen(new Request(url("/api/eval/copilot")))).text()).toBe("eval:copilot");
  });
});
```
Remaining `routing.test.ts` cases:
- `basePath: "/api/"` gives `pelen.basePath === "/api"`. `basePath: "/"` serves `/health` and gives `pelen.basePath === "/"` with manifest path `"/health"`.
- `health: false` makes `/api/health` and `/api/version` return 404, and they are absent from `routes`.
- `health: { details: () => ({ mode: "offline", status: "hacked", version: "x" }) }` gives `{ status: "ok", version: PELEN_VERSION, features: [], mode: "offline" }`, because reserved keys win.
- `:param` decoding: a route `/items/:id` with GET `/api/items/a%20b%3F` has its handler receive `params.id === "a b?"`; `/api/items/a%2Fb` and `/api/items/a%5Cb` give 404 (amended after the Task 3 review). A malformed `%E0%A4%A` gives 404.
- Manifest order is health, then Custom Routes in array order. Custom manifest entries are `{ feature: "route", methods, path: "/api" + pattern, public }`.
- Construction errors, each `expect(() => createPelenServer(...)).toThrow(TypeError)`: `basePath: "api"`, `basePath: "/a?b"`, `heartbeatMs: -1`, `heartbeatMs: Number.NaN`, `heartbeatMs: Infinity`, `csrf: { allowedOrigins: ["*"] }`, two Custom Routes `{GET /a/:x}` and `{GET /a/:y}`, a Custom Route `{ GET "/health" }` (conflicts with health), a pattern `"/a/*/b"`, `method: []`, `method: "TRACE"`, `maxBodyBytes: 0`, a non-function handler, a feature in the wrong slot (`chat: fakeFeature("system")`), and an object without the mount symbol (`chat: { name: "chat" } as never`).
- `fakeFeature(name, routes)` is a local helper in the test. It builds `{ name, [MOUNT]: () => ({ routes, features: [name] }) }` using `MOUNT` imported from `../../src/server/internal.js`. It is used to prove that the feature routes come after Custom Routes, that `health.features` lists the mounted names in canonical order (`chat, sessions, settings, system, eval`) and that the manifest shows feature entries.

`tests/server/auth.test.ts` (Custom Routes only):
```ts
import { describe, expect, it, vi } from "vitest";
import { createPelenServer, type PelenRoute } from "../../src/server/index.js";
import { url } from "./helpers.js";

type User = { userId: string };
const echoCtx: PelenRoute<User> = { method: ["GET", "POST"], path: "/me", handler: (_req, { ctx }) => Response.json(ctx ?? null) };

describe("authorize", () => {
  it("calls authorize exactly once and threads ctx to Custom Routes", async () => {
    const authorize = vi.fn(async (req: Request) => ({ userId: req.headers.get("x-user") ?? "anon" }));
    const pelen = createPelenServer<User>({ authorize, routes: [echoCtx] });
    const res = await pelen(new Request(url("/api/me"), { headers: { "x-user": "u1" } }));
    expect(await res.json()).toEqual({ userId: "u1" });
    expect(authorize).toHaveBeenCalledTimes(1);
  });

  it("keeps ctx distinct across interleaved concurrent requests", async () => {
    const pelen = createPelenServer<User>({
      authorize: async (req) => { await new Promise((r) => setTimeout(r, Number(req.headers.get("x-delay")))); return { userId: req.headers.get("x-user")! }; },
      routes: [{ method: "GET", path: "/me", handler: async (_r, { ctx }) => { await new Promise((r) => setTimeout(r, 5)); return Response.json(ctx); } }],
    });
    const [a, b] = await Promise.all([
      pelen(new Request(url("/api/me"), { headers: { "x-user": "a", "x-delay": "20" } })),
      pelen(new Request(url("/api/me"), { headers: { "x-user": "b", "x-delay": "1" } })),
    ]);
    expect(await a.json()).toEqual({ userId: "a" });
    expect(await b.json()).toEqual({ userId: "b" });
  });

  it("maps null to a uniform 401 with no-store", async () => {
    const pelen = createPelenServer<User>({ authorize: () => null, routes: [echoCtx] });
    const res = await pelen(new Request(url("/api/me")));
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ error: { code: "unauthorized", message: "Unauthorized.", retryable: false } });
  });

  it.each(["returned", "thrown"])("passes a %s Response through with no-store added", async (mode) => {
    const custom = new Response("nope", { status: 418, headers: { "cache-control": "public, max-age=60", "x-a": "1" } });
    const pelen = createPelenServer<User>({ authorize: () => { if (mode === "thrown") throw custom; return custom; }, routes: [echoCtx] });
    const res = await pelen(new Request(url("/api/me")));
    expect(res.status).toBe(418);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-a")).toBe("1");
    expect(await res.text()).toBe("nope");
  });

  it("maps a thrown Error to a sanitized 500 and reports it with feature 'server' and the request", async () => {
    const onError = vi.fn();
    const pelen = createPelenServer<User>({ authorize: () => { throw new Error("db sk-test-SECRET"); }, onError, routes: [echoCtx] });
    const req = new Request(url("/api/me"));
    const res = await pelen(req);
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain("SECRET");
    expect(JSON.parse(text)).toEqual({ error: { code: "internal", message: "Something went wrong.", retryable: false } });
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: "db sk-test-SECRET" }), { feature: "server", request: req });
  });

  it("skips authorize for health, version and public routes", async () => {
    const authorize = vi.fn(() => null);
    const pelen = createPelenServer<User>({ authorize, routes: [{ ...echoCtx, path: "/open", public: true }] });
    for (const path of ["/api/health", "/api/version", "/api/open"]) expect((await pelen(new Request(url(path)))).status).toBe(200);
    expect(authorize).not.toHaveBeenCalled();
  });

  it("requires authorize at the type level when Ctx excludes undefined", () => {
    // @ts-expect-error authorize is required when Ctx does not admit undefined
    createPelenServer<User>({});
    createPelenServer<User | undefined>({});
  });
});
```
Remaining `auth.test.ts` cases:
- A Custom Route whose handler throws `new Response("teapot", { status: 418 })` returns it as-is.
- A Custom Route handler that throws `Error("x sk-test-SECRET")` gives a 500 sanitized body and `onError(err, { feature: "route", ctx: { userId: "u1" }, request: req })`.
- An `onError` that throws is swallowed, and the response is still 500.
- A public route handler receives `ctx === undefined` even when `authorize` would return a principal.

`tests/server/gates.test.ts` (Custom Routes and `chatRoute`). Check the guard order with spies:
- Origin Guard before authorize: a cross-origin `POST /api/me` (`origin: "https://evil.example"`) gives 403 `{ error: { code: "unauthorized", message: "Cross-origin requests are not allowed.", retryable: false } }`, and the `authorize` spy is not called. The guard also applies to a `public: true` POST route.
- `csrf: false` lets a cross-origin POST reach the handler.
- `contentTypes: ["application/json"]`: POST with `text/plain` gives 415 `"Content-Type must be application/json."`. `application/json; charset=utf-8` passes. A missing content-type gives 415. A route without `contentTypes` accepts anything. GET is never checked.
- `contentTypes: ["application/json", "text/plain"]`: `image/png` gives 415 with the message `"Content-Type must be application/json, or text/plain."`.
- Declared length: a route with `maxBodyBytes: 10` and a POST with header `content-length: 11` and body `"x".repeat(11)` gives 413 `"Request body is too large."` before authorize (spy not called). `content-length: 10` passes. Without `maxBodyBytes` the default is 1 048 576, so `content-length: 1048577` gives 413.
- Order: a cross-origin + wrong content-type + oversize request gives 403 (guard first). A same-origin + wrong content-type + oversize request gives 415.

`tests/server/chat-route.test.ts`:
```ts
import { describe, expect, it } from "vitest";
import { createChatEngine } from "../../src/chat/server/chat-engine.js";
import { chatRoute, createPelenServer } from "../../src/server/index.js";
import { fakeAdapter, fakeRouter, readSSE } from "../chat/server/fakes.js";
import { chatHeaders, chatPost, url } from "./helpers.js";

describe("chatRoute", () => {
  const turn = { text: "copilot says hi", reasoning: "", toolCalls: [], finish: "stop" as const };

  it("streams a chat turn behind the chat gates with ctx threaded to the engine", async () => {
    const seen: unknown[] = [];
    const { adapter } = fakeAdapter([turn]);
    const engine = createChatEngine<{ userId: string }>({ router: fakeRouter, streamAdapter: adapter, system: (ctx) => { seen.push(ctx); return "sys"; } });
    const pelen = createPelenServer<{ userId: string }>({ authorize: () => ({ userId: "u9" }), routes: [chatRoute({ path: "/eval/copilot", engine })] });
    const res = await pelen(chatPost("/api/eval/copilot"));
    expect(res.status).toBe(200);
    const events = await readSSE(res);
    expect(events.map((e) => e.type)).toContain("done");
    expect(seen).toEqual([{ userId: "u9" }]);
  });

  it("rejects a missing chat protocol header with 400 and a non-JSON body with 415", async () => {
    const engine = createChatEngine({ router: fakeRouter, streamAdapter: fakeAdapter([turn]).adapter });
    const pelen = createPelenServer({ routes: [chatRoute({ path: "/copilot", engine })] });
    const noHeader = await pelen(new Request(url("/api/copilot"), { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }));
    expect(noHeader.status).toBe(400);
    expect(await noHeader.json()).toEqual({ error: { code: "bad_request", message: "Unsupported chat protocol version.", retryable: false } });
    const notJson = await pelen(new Request(url("/api/copilot"), { method: "POST", headers: { ...chatHeaders, "content-type": "text/plain" }, body: "{}" }));
    expect(notJson.status).toBe(415);
  });
});
```
Also add a case that `chatRoute({ path: "/c", engine, maxBodyBytes: 5 })` declares `maxBodyBytes: 5`, so a POST with `content-length: 6` gives 413.
- [ ] Step 2: Run them to verify they fail: `npx vitest run tests/server/routing.test.ts tests/server/auth.test.ts tests/server/gates.test.ts tests/server/chat-route.test.ts`. Expected: module-not-found for `src/server/index.js`.
- [ ] Step 3: Implement
  - `types.ts`: copy all of spec §3.1 verbatim (`PelenFeatureName`, `PelenHttpMethod`, `PelenAuthorize`, `PelenErrorInfo`, `PelenCsrfOptions`, `PelenHealthOptions`, `PelenHealthPayload`, `PelenVersionPayload`, `PelenServerErrorCode`, `PelenErrorBody`, `PelenFeature` with `declare const ctxVariance: unique symbol`, `PelenRouteContext`, `PelenRoute`, `PelenRouteManifestEntry`, `PelenServerOptions` (conditional `authorize`), `PelenServer`). Add full TSDoc to each.
  - `internal.ts` (types plus two symbols; no runtime imports except types):
```ts
import type { Router } from "../ai/types.js";
import type { AiModelOverride } from "../chat/protocol.js";
import type { PelenErrorInfo, PelenFeatureName, PelenHttpMethod, PelenRouteContext } from "./types.js";
type MaybePromise<T> = T | Promise<T>;
/** @internal Key of the mount function on every Pelen Feature object. */
export const MOUNT: unique symbol = Symbol("pelen.server.mount");
/** @internal Marks a Custom Route (chatRoute) that requires the chat protocol header gate. */
export const CHAT_PROTOCOL_GATE: unique symbol = Symbol("pelen.server.chatProtocolGate");
export interface InternalRoute {
  feature: PelenFeatureName;
  methods: readonly PelenHttpMethod[];
  pattern: string;
  /** Accepted media types for this method/params, or undefined (unchecked). Only consulted for POST/PUT/PATCH. */
  contentTypes?: (method: PelenHttpMethod, params: Readonly<Record<string, string>>) => readonly string[] | undefined;
  chatProtocol?: boolean;
  maxBodyBytes: number;
  handler: (req: Request, route: PelenRouteContext<unknown>) => Promise<Response>;
}
export interface MountEnv {
  basePath: string;                 // "" for root
  router: Router | undefined;       // server-level router
  heartbeatMs: number;
  ctxOf: (req: Request) => unknown; // requestState(req).ctx
  report: (err: unknown, info: PelenErrorInfo<unknown>) => void;
  settings?: { getOverride: (ctx: unknown) => MaybePromise<AiModelOverride | null> };
}
export interface MountResult { routes: InternalRoute[]; features: PelenFeatureName[]; settings?: MountEnv["settings"] }
export interface InternalFeature { readonly name: PelenFeatureName; readonly [MOUNT]: (env: MountEnv) => MountResult }
export function isInternalFeature(value: unknown): value is InternalFeature {
  return typeof value === "object" && value !== null && typeof (value as Record<PropertyKey, unknown>)[MOUNT] === "function";
}
```
  - `create-pelen-server.ts`. Imports: `./types.js`, `./internal.js`, `./context.js`, `./responses.js`, `./origin-guard.js`, `./route-pattern.js`, `../chat/protocol.js` (`CHAT_PROTOCOL_HEADER`, `CHAT_PROTOCOL_VERSION`) and `../ai/providers/opencode-go.js` (`PELEN_VERSION`, §13.11). Key algorithm:
```ts
const SLOT_ORDER = ["settings", "chat", "system", "eval"] as const;           // construction order (settings first)
const CANONICAL: readonly PelenFeatureName[] = ["chat", "sessions", "settings", "system", "eval"]; // report/match order
const BODY_METHODS = new Set(["POST", "PUT", "PATCH"]);
const VALID_METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]);

export function createPelenServer<Ctx = undefined>(options?: PelenServerOptions<Ctx>): PelenServer {
  const opts = (options ?? {}) as PelenServerBaseOptions<Ctx> & { authorize?: PelenAuthorize<Ctx> };
  const basePath = normalizeBasePath(opts.basePath);
  const heartbeatMs = opts.heartbeatMs ?? 15_000;
  if (!Number.isFinite(heartbeatMs) || heartbeatMs < 0) throw new TypeError("heartbeatMs must be a finite number >= 0.");
  const guard = createOriginGuard(opts.csrf);
  const authorize = opts.authorize ?? (() => undefined as Ctx);
  const report = (err: unknown, info: PelenErrorInfo<Ctx>): void => { try { opts.onError?.(err, info); } catch { /* swallowed */ } };
  // 1) mount features: settings first so chat can pin the Model Override
  const env: MountEnv = { basePath, router: opts.router, heartbeatMs, ctxOf: (req) => requestState(req).ctx, report: report as MountEnv["report"] };
  const mounted = new Map<string, MountResult>();
  for (const slot of SLOT_ORDER) {
    const feature = opts[slot];
    if (feature === undefined) continue;
    if (!isInternalFeature(feature) || feature.name !== slot) throw new TypeError(`createPelenServer: the "${slot}" slot requires ${slot === "settings" ? "aiSettingsFeature" : `${slot}Feature`}().`);
    const result = feature[MOUNT](env);
    mounted.set(slot, result);
    if (result.settings) env.settings = result.settings;
  }
  // 2) table: health, custom routes, then feature routes in canonical feature order
  // compile each, validate custom routes (methods non-empty & valid, handler fn, maxBodyBytes positive finite integer,
  // contentTypes lowercase strings), reject duplicates by `${method} ${compiled.key}` (TypeError naming both paths)
  // 3) manifest = Object.freeze(table.map(r => Object.freeze({ feature, methods, path: (basePath + r.pattern) || "/", public })))
  //    pattern "/" under basePath "/api" maps to "/api"
  // 4) features list for health = CANONICAL.filter(name => any mounted result lists it)
  const handle = async (req: Request): Promise<Response> => {
    try {
      const rel = relativePath(new URL(req.url).pathname, basePath);
      if (rel === null) return errorResponse(404, "not_found", SERVER_MESSAGES.notFound);
      const method = req.method.toUpperCase() as PelenHttpMethod;
      const allow: string[] = [];
      let hit: { route: CompiledRoute; params: Record<string, string> } | undefined;
      for (const route of table) {
        const params = route.compiled.match(rel);
        if (params === null) continue;
        if (route.methods.includes(method)) { hit = { route, params }; break; }
        for (const m of route.methods) if (!allow.includes(m)) allow.push(m);
      }
      if (hit === undefined) {
        cancelBody(req);
        return allow.length > 0
          ? errorResponse(405, "bad_request", SERVER_MESSAGES.methodNotAllowed, { allow: allow.join(", ") })
          : errorResponse(404, "not_found", SERVER_MESSAGES.notFound);
      }
      const { route, params } = hit;
      if (isUnsafeMethod(method) && !guard(req)) { cancelBody(req); return errorResponse(403, "unauthorized", SERVER_MESSAGES.crossOrigin); }
      if (BODY_METHODS.has(method)) {
        const types = route.contentTypes?.(method, params);
        if (types !== undefined && !types.includes(mediaTypeOf(req))) { cancelBody(req); return errorResponse(415, "bad_request", contentTypeMessage(types)); }
      }
      if (route.chatProtocol && req.headers.get(CHAT_PROTOCOL_HEADER) !== String(CHAT_PROTOCOL_VERSION)) {
        cancelBody(req); return errorResponse(400, "bad_request", SERVER_MESSAGES.protocol);
      }
      const declared = req.headers.get("content-length")?.trim();
      if (declared !== undefined && /^\d+$/.test(declared) && Number(declared) > route.maxBodyBytes) {
        cancelBody(req); return errorResponse(413, "bad_request", SERVER_MESSAGES.tooLarge);
      }
      let ctx: Ctx | undefined;
      if (!route.public) {
        let verdict: Ctx | null | Response;
        try { verdict = await authorize(req); }
        catch (err) {
          if (err instanceof Response) return withNoStore(err);
          report(err, { feature: "server", request: req });
          return errorResponse(500, "internal", SERVER_MESSAGES.internal);
        }
        if (verdict instanceof Response) return withNoStore(verdict);
        if (verdict === null) { cancelBody(req); return errorResponse(401, "unauthorized", SERVER_MESSAGES.unauthorized); }
        ctx = verdict;
        setRequestState(req, { ctx, heartbeatMs, report: report as RequestState["report"] });
      }
      try { return await route.handler(req, { ctx, params }); }
      catch (err) {
        if (err instanceof Response) return err;
        report(err, { feature: route.reportAs, ...(route.public ? {} : { ctx }), request: req });
        return errorResponse(500, "internal", SERVER_MESSAGES.internal);
      }
    } catch (err) {
      report(err, { feature: "server", request: req });
      return errorResponse(500, "internal", SERVER_MESSAGES.internal);
    }
  };
  Object.defineProperties(handle, {
    fetch: { value: handle, enumerable: true },
    basePath: { value: basePath === "" ? "/" : basePath, enumerable: true },
    routes: { value: manifest, enumerable: true },
  });
  return handle as PelenServer;
}
```
  `CompiledRoute` is `InternalRoute & { compiled: CompiledPattern; public: boolean; manifestFeature: PelenRouteManifestEntry["feature"]; reportAs: PelenErrorInfo<unknown>["feature"] }`. Health/version get `reportAs: "server"`, Custom Routes `"route"`, features their own name. Custom Route adaptation is `contentTypes: r.contentTypes ? () => r.contentTypes : undefined`, `chatProtocol: (r as Record<symbol, unknown>)[CHAT_PROTOCOL_GATE] === true`, `maxBodyBytes: r.maxBodyBytes ?? 1_048_576`, `handler: async (req, rc) => r.handler(req, rc as PelenRouteContext<Ctx>)`. The health handler computes `{ ...(await details?.(req)), status: "ok", version: PELEN_VERSION, features }` and returns `jsonResponse(200, payload)`. The version handler returns `jsonResponse(200, { version: PELEN_VERSION })`. Never mutate feature responses. TSDoc on `createPelenServer` uses the spec §7 Bun snippet as its `@example` and lists every `@throws` case from spec §4.4.
  - `chat-route.ts`:
```ts
import { createChatHandler } from "../chat/server/handler.js";
import type { ChatEngine } from "../chat/server/chat-engine.js";
import { requestState } from "./context.js";
import { CHAT_PROTOCOL_GATE } from "./internal.js";
import type { PelenRoute } from "./types.js";
export interface ChatRouteOptions<Ctx = undefined> { /** … @example "/eval/copilot" */ path: string; engine: ChatEngine<Ctx>; /** @default 1_000_000 */ maxBodyBytes?: number }
export function chatRoute<Ctx = undefined>(options: ChatRouteOptions<Ctx>): PelenRoute<Ctx> {
  const maxBodyBytes = options.maxBodyBytes ?? 1_000_000;
  const route: PelenRoute<Ctx> = {
    method: "POST", path: options.path, contentTypes: ["application/json"], maxBodyBytes,
    handler: (req, { ctx }) => {
      const state = requestState(req);
      return createChatHandler<Ctx>({
        engine: options.engine,
        authorize: () => ctx as Ctx,
        limits: { maxBodyBytes },
        heartbeatMs: state.heartbeatMs,
        onError: (err, c) => state.report(err, { feature: "route", ctx: c, request: req }),
      })(req);
    },
  };
  Object.defineProperty(route, CHAT_PROTOCOL_GATE, { value: true, enumerable: false });
  return route;
}
```
  The handler is built per request so that `onError` and `heartbeatMs` bind to that request. In engine mode `createChatHandler` only builds closures.
  - `index.ts`: `export { createPelenServer } from "./create-pelen-server.js"; export { chatRoute, type ChatRouteOptions } from "./chat-route.js"; export type { …every public type from types.js } from "./types.js";`. Never export `internal.ts` or `context.ts` symbols.
- [ ] Step 4: Run tests to verify they pass: `npx vitest run tests/server`, then `npm run typecheck && npm run lint`.
- [ ] Step 5: Commit: `git add src/server tests/server && git commit -m "feat(server): createPelenServer composer with guards, uniform errors, health/version, Custom Routes and chatRoute (#84)"`

---

### Task 5: Feature factories (`chatFeature`, `aiSettingsFeature`, `systemFeature`, `evalFeature`)
**Depends on:** T1, T4   **Seat:** implementer-deep   **Glossary/seam:** Pelen Feature, Chat Engine, Model Override, Pinned Route, System Sampler, Eval Engine
**Files:**
- Create: `src/server/features/chat.ts`, `src/server/features/settings.ts`, `src/server/features/system.ts`, `src/server/features/eval.ts`
- Modify: `src/server/index.ts` (export the factories + option types)
- Test: `tests/server/features.test.ts`, `tests/server/feature-auth.test.ts`, `tests/server/feature-gates.test.ts`, `tests/server/errors.test.ts`, `tests/server/sse.test.ts`

- [ ] Step 1: Write the failing tests

`tests/server/features.test.ts` (key cases in full):
```ts
import { describe, expect, it } from "vitest";
import { aiSettingsFeature, chatFeature, createPelenServer, evalFeature, systemFeature } from "../../src/server/index.js";
import type { EvalEngine } from "../../src/eval/server/engine.js";
import { fakeAdapter } from "../chat/server/fakes.js";
import { chatPost, fakeSampler, offlineRouter, url } from "./helpers.js";

const fakeEval = { listDatasets: async () => [] } as unknown as EvalEngine;
const all = () => createPelenServer({
  router: offlineRouter(),
  chat: chatFeature(),
  settings: aiSettingsFeature(),
  system: systemFeature({ sampler: fakeSampler() }),
  eval: evalFeature({ engine: fakeEval }),
});

describe("feature mounting", () => {
  it("mounts the spec §4.1 routing table", () => {
    expect(all().routes.map((r) => [r.feature, r.methods.join(","), r.path, r.public])).toEqual([
      ["health", "GET", "/api/health", true],
      ["health", "GET", "/api/version", true],
      ["chat", "POST", "/api/chat", false],
      ["sessions", "GET", "/api/chat/sessions", false],
      ["sessions", "GET,DELETE", "/api/chat/sessions/:id", false],
      ["settings", "GET,PUT,DELETE", "/api/ai/settings", false],
      ["system", "GET", "/api/system", false],
      ["system", "GET", "/api/system/stream", false],
      ["eval", "GET,POST,PUT,DELETE", "/api/eval/*", false],
    ]);
  });

  it("reports mounted features in health", async () => {
    expect((await (await all()(new Request(url("/api/health")))).json()).features).toEqual(["chat", "sessions", "settings", "system", "eval"]);
  });

  it.each([
    ["chat", { settings: aiSettingsFeature() }, ["/api/chat", "/api/chat/sessions"]],
    ["sessions:false", { chat: chatFeature({ sessions: false }) }, ["/api/chat/sessions"]],
    ["settings", { chat: chatFeature() }, ["/api/ai/settings"]],
    ["system", { chat: chatFeature() }, ["/api/system", "/api/system/stream"]],
    ["eval", { chat: chatFeature() }, ["/api/eval/datasets"]],
  ] as const)("omitting %s removes its routes (404) and manifest entries", async (_name, slots, paths) => {
    const pelen = createPelenServer({ router: offlineRouter(), ...slots });
    for (const path of paths) {
      expect((await pelen(new Request(url(path)))).status).toBe(404);
      expect(pelen.routes.some((r) => r.path === path)).toBe(false);
    }
  });

  it("pins the settings Model Override on router-mode chat", async () => {
    const { adapter, calls } = fakeAdapter([{ text: "ok", reasoning: "", toolCalls: [], finish: "stop" }]);
    const pelen = createPelenServer({ router: offlineRouter(), settings: aiSettingsFeature(), chat: chatFeature({ streamAdapter: adapter }) });
    const put = await pelen(new Request(url("/api/ai/settings"), { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ provider: "offline", model: "offline-1" }) }));
    expect(put.status).toBe(200);
    await (await pelen(chatPost())).text();
    expect(calls[0]!.route).toEqual({ provider: "offline", model: "offline-1" });
  });
});
```
Remaining `features.test.ts` cases:
- With no settings feature, `calls[0].route` is `undefined`.
- An explicit `chatFeature({ route: () => undefined })` is not overridden by settings: PUT an override, then `calls[0].route === undefined`.
- Engine-mode chat shares its engine with sessions. Use `chatFeature({ engine })` where `engine = createChatEngine({ router: fakeRouter, streamAdapter })` and the adapter blocks until abort. Start the POST, read the first `session` frame to get `sessionId`, then send `DELETE /api/chat/sessions/<id>` (same-origin, no Origin header) and assert 200 and that the SSE stream yields `aborted`.
- `DELETE /api/chat/sessions` (no id) gives 405 with `allow: GET`.
- Router mode without any router: `expect(() => createPelenServer({ chat: chatFeature() })).toThrow(TypeError)`, and the same for `aiSettingsFeature()`. A feature-level router works without a server router: `chatFeature({ router: offlineRouter() })`.
- Each feature factory's object passed to the wrong slot throws TypeError (`system: chatFeature() as never`).
- The default in-memory override is shared across requests: PUT, then GET shows `activeOverride`. Look at the snapshot shape in `src/chat/server/ai-settings-service.ts` and assert the matching field.
- `aiSettingsFeature({ getOverride, setOverride })` callbacks receive the ctx (covered in `feature-auth.test.ts`).

`tests/server/feature-auth.test.ts`: with `createPelenServer<{ userId: string }>({ authorize: (req) => req.headers.get("x-user") ? { userId: req.headers.get("x-user")! } : null, … })`:
- Chat: `chatFeature({ streamAdapter, system: (ctx) => { seen.push(ctx); return "s"; } })`. POST with `x-user: u1` gives `seen` equal to `[{ userId: "u1" }]`. Without the header the response is 401 and `seen` stays empty.
- Sessions: `chatFeature({ store: memorySessionStore({ principal: (c) => c.userId }) , streamAdapter })`. A session created by u1 is listed for u1 and not for u2. u2's `GET /api/chat/sessions/<u1 id>` gives 404.
- Settings: `aiSettingsFeature({ getOverride: (ctx) => { seen.push(ctx); return null; }, setOverride: (ctx, o) => { seen.push([ctx, o]); } })`. GET and PUT record `{ userId: "u1" }`.
- System/eval: requests with `x-user` reach the fake sampler/engine. Without it they get 401, and `sampler.calls === 0`.
- Each feature calls `authorize` exactly once per request (spy).

`tests/server/feature-gates.test.ts`:
- `POST /api/chat` with `text/plain` gives 415. Without the protocol header it gives 400. With `content-length: 1000001` it gives 413. `chatFeature({ maxBodyBytes: 10 })` with `content-length: 11` gives 413.
- `PUT /api/ai/settings` with `text/plain` gives 415. `content-length: 16385` gives 413. A streamed oversize body (a `ReadableStream`, no content-length, `duplex: "half"`) gives 413 from the inner handler with body `{ error: { code: "bad_request", message: "Request body is too large.", retryable: false } }`.
- Eval (use a fake engine whose `createDataset`, `cancelRun` and `importJsonl` resolve `{}`):
  - `POST /api/eval/datasets` with `text/plain` gives 415 `"Content-Type must be application/json."`, and with JSON it gives 201.
  - `POST /api/eval/runs/r1/cancel` with no content-type gives 200, so the route is not checked.
  - `POST /api/eval/datasets/d1/import.jsonl` accepts `application/x-ndjson`, `application/jsonl`, `text/plain` and `application/json` (each 200), and rejects `image/png` with 415 and the message `"Content-Type must be application/json, application/x-ndjson, application/jsonl, or text/plain."`.
  - `PUT /api/eval/datasets/d1/baseline` with `text/plain` gives 415.
  - `content-length: 2097153` gives 413. `evalFeature({ engine, maxBodyBytes: 10 })` with `content-length: 11` gives 413.
- Cross-origin `DELETE /api/ai/settings`, `DELETE /api/chat/sessions/x`, `POST /api/eval/datasets` and `POST /api/chat` each give 403, and their authorize spy is not called.

`tests/server/errors.test.ts` (the secret must never leak):
```ts
const SECRET = "sk-test-SECRET";
const UPSTREAM = `{"error":{"type":"authentication_error","message":"invalid x-api-key ${SECRET}"}}`;
it("never leaks provider errors from chat SSE and reports them with feature 'chat'", async () => {
  const onError = vi.fn();
  const pelen = createPelenServer({ router: offlineRouter({ fail: UPSTREAM }), onError, chat: chatFeature() });
  const res = await pelen(chatPost());
  const text = await res.text();
  expect(text).not.toContain("SECRET");
  expect(text).not.toContain("authentication_error");
  expect(text).toMatch(/"type":"error"/);
  expect(onError).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ feature: "chat" }));
  const raw = onError.mock.calls.map((c) => String((c[0] as Error)?.message ?? c[0])).join("\n");
  expect(raw).toContain(SECRET); // raw error reaches the logger
});
```
Remaining cases in the same table style, each asserting that the body/SSE text excludes `SECRET`, the body equals `{ error: { code, message, retryable } }`, and `onError` gets the right `feature`:
- settings: `getOverride` throws `Error(UPSTREAM)`, giving 500 and `feature: "settings"` with `ctx`.
- sessions: `chatFeature({ store: { list: async () => { throw new Error(UPSTREAM); }, … } as never })` gives `GET /api/chat/sessions` 500 and `feature: "sessions"`.
- system: `fakeSampler(UPSTREAM)` gives `GET /api/system` 500 and `feature: "system"`.
- eval: the fake engine's `listDatasets` throws `Error(UPSTREAM)`, giving `GET /api/eval/datasets` 500 and `feature: "eval"`.
- Custom Route throws: `feature: "route"`.
- `health.details` throws: `feature: "server"`.

Also assert, for every JSON error response collected in this file, `Object.keys(body.error).sort()` equals `["code", "message", "retryable"]`.

`tests/server/sse.test.ts` (in-process, spec §13.5):
- Heartbeat: `createPelenServer({ router: offlineRouter(), heartbeatMs: 10, chat: chatFeature({ streamAdapter: slowAdapter }) })`, where `slowAdapter` waits 60 ms before `onText`. Read the raw text with `await res.text()` and assert `/^:/m`, because a comment frame is present. With `heartbeatMs: 0` there is no `^:` line.
- Client abort: `const ac = new AbortController(); const res = await pelen(chatPost("/api/chat", { signal: ac.signal }));`. The adapter resolves a promise `sawAbort` from `input.signal`'s `abort` event. Read the first chunk with `res.body!.getReader().read()`, call `ac.abort()`, then `await expect(sawAbort).resolves.toBe(true)` within 1 s.
- System stream: `systemFeature({ sampler: fakeSampler(), intervalMs: 10 })`. Read until two `event: snapshot` frames arrive, then `reader.cancel()` and assert no throw. With `heartbeatMs: 10` plus `intervalMs: 1000`, a `^:` comment appears before the second snapshot.
- Eval SSE `GET /api/eval/runs/r1/stream` with a fake engine (copy `subscribeRun`/`getRun` from the fakes in `tests/eval/engine-http-sse.test.ts`) returns status 200 and `content-type: text/event-stream`.
- [ ] Step 2: Run them to verify they fail: `npx vitest run tests/server/features.test.ts tests/server/feature-auth.test.ts tests/server/feature-gates.test.ts tests/server/errors.test.ts tests/server/sse.test.ts`. Expected: import errors, because the factories are not exported.
- [ ] Step 3: Implement. Each factory gets full TSDoc with `@example`. The `chatFeature` docs state the router/engine modes and the auto-route. The `aiSettingsFeature` docs warn that the default in-memory override is process-wide and single-tenant (spec §12 risk), and recommend ctx-keyed `getOverride`/`setOverride`.
  - `features/chat.ts`. Imports: `../../chat/server/handler.js` (`createChatHandler`), `../../chat/server/chat-engine.js` (`createChatEngine`, types), `../../chat/server/sessions-handler.js`, `../internal.js`, `../types.js`.
```ts
export function chatFeature<Ctx = undefined>(options: ChatFeatureOptions<Ctx> = {} as ChatFeatureOptions<Ctx>): PelenFeature<"chat", Ctx> {
  const { sessions = true, maxBodyBytes = 1_000_000 } = options;
  const feature: InternalFeature = {
    name: "chat",
    [MOUNT]: (env) => {
      let engine: ChatEngine<Ctx>;
      if (options.engine !== undefined) {
        engine = options.engine;
      } else {
        const { sessions: _s, maxBodyBytes: _m, engine: _e, router: ownRouter, route, ...engineOptions } = options;
        const router = ownRouter ?? env.router;
        if (router === undefined) throw new TypeError("chatFeature() needs a router: pass createPelenServer({ router }) or chatFeature({ router }).");
        const autoRoute = route === undefined && engineOptions.agent?.route === undefined && env.settings !== undefined
          ? async (ctx: Ctx) => (await env.settings!.getOverride(ctx)) ?? undefined
          : route;
        engine = createChatEngine<Ctx>({ ...engineOptions, router, ...(autoRoute ? { route: autoRoute } : {}), onError: (err, ctx) => env.report(err, { feature: "chat", ctx }) });
      }
      const ctxOf = (req: Request) => env.ctxOf(req) as Ctx;
      const chatHandler = createChatHandler<Ctx>({ engine, authorize: ctxOf, limits: { maxBodyBytes }, heartbeatMs: env.heartbeatMs, onError: (err, ctx) => env.report(err, { feature: "chat", ctx }) });
      const routes: InternalRoute[] = [{ feature: "chat", methods: ["POST"], pattern: "/chat", contentTypes: () => JSON_ONLY, chatProtocol: true, maxBodyBytes, handler: (req) => chatHandler(req) }];
      const features: PelenFeatureName[] = ["chat"];
      if (sessions) {
        const sessionsHandler = createChatSessionsHandler<Ctx>({ engine, authorize: ctxOf, basePath: `${env.basePath}/chat/sessions`, onError: (err, ctx) => env.report(err, { feature: "sessions", ctx }) });
        routes.push(
          { feature: "sessions", methods: ["GET"], pattern: "/chat/sessions", maxBodyBytes: 1_048_576, handler: (req) => sessionsHandler(req) },
          { feature: "sessions", methods: ["GET", "DELETE"], pattern: "/chat/sessions/:id", maxBodyBytes: 1_048_576, handler: (req) => sessionsHandler(req) },
        );
        features.push("sessions");
      }
      return { routes, features };
    },
  };
  return feature as unknown as PelenFeature<"chat", Ctx>;
}
```
  Verify that `AgentDefinition` exposes `route` in `src/ai/agents/define-agent.ts`. If it does not, drop the `agent?.route` check. The engine-mode handler `onError` reports to `"chat"`, and engine-internal errors stay with the engine's own `onError` (spec §6).
  - `features/settings.ts`: the factory holds `let memory: AiModelOverride | null = null;` in its closure. `getOverride` is `options.getOverride ?? (() => memory)` and `setOverride` is `options.setOverride ?? ((_ctx, o) => { memory = o; })`. Mount resolves `router = options.router ?? env.router` and throws TypeError when it is missing. It builds `createAiSettingsHandler<Ctx>({ router, authorize: ctxOf, getOverride, setOverride, quickPicks?, defaults?, now?, onError: (err, ctx) => env.report(err, { feature: "settings", ctx }) })` and returns `{ routes: [{ feature: "settings", methods: ["GET", "PUT", "DELETE"], pattern: "/ai/settings", contentTypes: (m) => (m === "PUT" ? JSON_ONLY : undefined), maxBodyBytes: 16_384, handler }], features: ["settings"], settings: { getOverride: (ctx) => getOverride(ctx as Ctx) } }`. Import from `../../chat/server/ai-settings.js`.
  - `features/system.ts`: import from `../../system/server/http.js` and `../../system/server/sse.js` only. Build `createSystemHandler({ sampler, onError: (err) => env.report(err, { feature: "system" }) })` and `createSystemSSEHandler({ sampler, intervalMs: options.intervalMs ?? 2_000, heartbeatMs: env.heartbeatMs, onError: … })`, both without `authorize`, because the composer has already authorized. Routes are `GET /system` and `GET /system/stream` with `maxBodyBytes: 1_048_576`. Throw TypeError in the factory when `options?.sampler?.sample` is not a function.
  - `features/eval.ts`: import `createEvalHandler` from `../../eval/server/http.js` only, never the engine value. Build `createEvalHandler({ engine, basePath: `${env.basePath}/eval`, maxBodyBytes, heartbeatMs: env.heartbeatMs, onError: (err) => env.report(err, { feature: "eval" }) })`. The route is `{ feature: "eval", methods: ["GET", "POST", "PUT", "DELETE"], pattern: "/eval/*", maxBodyBytes, contentTypes: (_m, params) => evalContentTypes(params["*"] ?? "") }` with:
```ts
const JSONL_TYPES = ["application/json", "application/x-ndjson", "application/jsonl", "text/plain"] as const;
function evalContentTypes(rest: string): readonly string[] | undefined {
  if (/^runs\/[^/]+\/cancel$/.test(rest)) return undefined;
  if (/^datasets\/[^/]+\/import\.jsonl$/.test(rest)) return JSONL_TYPES;
  return JSON_ONLY;
}
```
  Put `JSON_ONLY = ["application/json"] as const` in `src/server/internal.ts` (export it) so that all features share it.
  - `index.ts`: add `export { chatFeature, type ChatFeatureOptions } from "./features/chat.js";` and the same for settings, system and eval with their option types.
- [ ] Step 4: Run tests to verify they pass: `npx vitest run tests/server tests/chat tests/system tests/eval`, then `npm run typecheck && npm run lint`.
- [ ] Step 5: Commit: `git add src/server tests/server && git commit -m "feat(server): chat, AI settings, system and eval Pelen Features with ctx threading and uniform errors (#84)"`

---

### Task 6: Packaging & gates (`./server` export, public API, dist closure, route drift, AGENTS.md)
**Depends on:** T2, T5   **Seat:** implementer   **Glossary/seam:** Entry Point, Endpoint Helpers
**Files:**
- Modify: `package.json` (`exports`, after the `./eval/server` block), `tests/public-api.test.ts` (:5-46), `tests/__snapshots__/public-api.test.ts.snap`, `AGENTS.md` (:9 count, :10-23 entry list, :16-27 invariants, Key Commands)
- Create/Test: `tests/server/runtime-agnostic.test.ts`, `tests/server/routes-drift.test.ts`

- [ ] Step 1: Write the failing tests

`tests/server/runtime-agnostic.test.ts`:
```ts
import { readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const dist = resolve(dirname(fileURLToPath(import.meta.url)), "../../dist");
function specifiers(file: string): string[] {
  const src = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const out: string[] = [];
  const visit = (n: ts.Node) => {
    if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) out.push(n.moduleSpecifier.text);
    if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword && n.arguments[0] && ts.isStringLiteral(n.arguments[0])) out.push(n.arguments[0].text);
    ts.forEachChild(n, visit);
  };
  visit(src);
  return out;
}
function closure(entry: string): { files: string[]; bare: string[] } {
  const seen = new Set<string>(); const bare = new Set<string>(); const queue = [resolve(dist, entry)];
  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const s of specifiers(file)) s.startsWith(".") ? queue.push(resolve(dirname(file), s)) : bare.add(s);
  }
  return { files: [...seen].map((f) => relative(dist, f).replaceAll("\\", "/")).sort(), bare: [...bare].sort() };
}
const HOST_SPECIFIC = /^(?:system\/server\/(?:probe|linux|macos|gpu|os-utils)|eval\/server\/stores\/file|eval\/server\/engine|ai\/cooldowns\/file|ai\/providers\/credentials|ai\/prompts\/loaders)\.js$/;

describe("@pelen/kit/server dist closure", () => {
  it("is runtime-agnostic: no node:, no host-specific modules, no barrels, no rpc/ui", () => {
    const { files, bare } = closure("server/index.js");
    expect(bare.filter((s) => s.startsWith("node:"))).toEqual([]);
    expect(bare).toEqual([]); // the composer has zero bare imports (openai only via ai barrel, which must not be reached)
    expect(files.filter((f) => HOST_SPECIFIC.test(f))).toEqual([]);
    expect(files.filter((f) => /(?:^|\/)(?:chat|system|eval|rpc)\/server\/index\.js$/.test(f) || f === "ai/index.js")).toEqual([]);
    expect(files.filter((f) => f.startsWith("rpc/") || f.startsWith("ui/"))).toEqual([]);
  });

  it.each([
    ["server/create-pelen-server.js", /^(?:chat\/server|system|eval)\//],
    ["server/features/chat.js", /^(?:system|eval)\//],
    ["server/features/settings.js", /^(?:system|eval)\/|^chat\/server\/(?:handler|sessions-handler)\.js$/],
    ["server/features/system.js", /^(?:chat|eval|ai)\//],
    ["server/features/eval.js", /^(?:chat|system)\//],
  ])("%s closure excludes other features (graph-level tree-shake proof)", (entry, forbidden) => {
    expect(closure(entry).files.filter((f) => forbidden.test(f))).toEqual([]);
  });
});
```
If the `bare` assertion fails because a pre-existing `chat/server` or `eval/server` leaf reaches `openai` or `node:*` (for example through `ai/status.js` or `ai/router/router.js`), do NOT refactor `ai`/`chat`/`eval` here. Report `DONE_WITH_CONCERNS` with the import chain so the driver can coordinate with #87. Spec §13.11 and §13.12 make this test the arbiter.

`tests/server/routes-drift.test.ts`:
```ts
it.each(["/api", "/", "/v1/pelen"])("server manifest matches client Endpoint Helpers for basePath %j", (basePath) => {
  const pelen = createPelenServer({ basePath, router: offlineRouter(), chat: chatFeature(), settings: aiSettingsFeature(), system: systemFeature({ sampler: fakeSampler() }), eval: evalFeature({ engine: {} as EvalEngine }) });
  const path = (feature: string, i = 0) => pelen.routes.filter((r) => r.feature === feature)[i]!.path;
  const c = chatEndpoints(basePath); const s = systemEndpoints(basePath); const e = evalEndpoints(basePath);
  expect(path("chat")).toBe(c.chat);
  expect(path("sessions")).toBe(c.sessions);
  expect(path("sessions", 1)).toBe(`${c.sessions}/:id`);
  expect(path("settings")).toBe(c.aiSettings);
  expect(path("system")).toBe(s.snapshot);
  expect(path("system", 1)).toBe(s.stream);
  expect(path("eval")).toBe(`${e.base}/*`);
});
```
`tests/public-api.test.ts`: add `import("../dist/server/index.js")` as `server` to both arrays, and add
```ts
expect(Object.keys(server).sort()).toEqual(["aiSettingsFeature", "chatFeature", "chatRoute", "createPelenServer", "evalFeature", "systemFeature"]);
```
The snapshot gains one entry. Review the `-u` diff.
- [ ] Step 2: Run them to verify they fail: `npm run build && npx vitest run tests/server/runtime-agnostic.test.ts tests/server/routes-drift.test.ts tests/public-api.test.ts`. Expected: `dist/server/index.js` is present (built by tsc), the public-api snapshot mismatch fails, and the drift test passes or fails depending on T5. The `package.json` export is still missing, which `tests/dogfood.test.ts` will catch after T12.
- [ ] Step 3: Implement
  - `package.json` `exports`: add `"./server": { "types": "./dist/server/index.d.ts", "import": "./dist/server/index.js" }` after `./eval/server`. Add `"server"` to `keywords` only if keywords already list areas. They do not, so leave keywords unchanged.
  - Update the snapshot: `npx vitest run tests/public-api.test.ts -u`.
  - `AGENTS.md`:
    - Change 13 to 14 Entry Points.
    - Add a bullet: "`@pelen/kit/server` — runtime-agnostic `createPelenServer` composer (Pelen Server) with `chatFeature`, `aiSettingsFeature`, `systemFeature`, `evalFeature` and `chatRoute`: one `authorize`, one `onError`, uniform `{ error: { code, message, retryable } }` bodies, built-in Origin Guard, health/version endpoints, Custom Routes."
    - Add the invariants "`src/server` imports only leaf modules of `chat`, `chat/server`, `ai`, `system`, `system/server`, `eval`, `eval/server` (never `*/server/index.js` barrels, host-specific probe/file-store modules, `rpc`, `ui`, or any `node:*`)." and "`src/cli` (the non-Entry-Point Scaffold CLI behind the `pelen` bin) imports only `node:*` and `src/cli`."
    - Add `src/server` to the "Server-only and React consumers MUST never pull …" sentence.
    - Key Commands: add "`npm run template:write` — Regenerate `src/cli/template.ts` (and sync template dependency ranges) from `templates/app/`". In the `npm run build` bullet, add `server` and `cli` to the dist list.
- [ ] Step 4: Run tests to verify they pass: `npm run build && npx vitest run tests/server tests/public-api.test.ts tests/boundaries.test.ts tests/dogfood.test.ts`, then `npm run typecheck && npm run lint`.
- [ ] Step 5: Commit: `git add package.json tests/public-api.test.ts tests/__snapshots__/public-api.test.ts.snap tests/server/runtime-agnostic.test.ts tests/server/routes-drift.test.ts AGENTS.md && git commit -m "feat(pkg): publish @pelen/kit/server Entry Point with runtime-agnostic closure and route drift gates (#84)"`

---

### Task 7: UI Pelen API Context + controller defaults
**Depends on:** T2   **Seat:** implementer   **Glossary/seam:** Pelen API Context, API Base, Endpoint Helpers
**Files:**
- Create: `src/ui/api/pelen-api.tsx`
- Modify: `src/ui/chat/create-pelen-chat.ts` (:19-32 options, factory signature), `src/ui/ai/create-ai-settings.ts` (:10-26 options, :81-88), `src/ui/ai/ai-settings-panel.tsx` (props :41-50 region, memo :44-70), `src/ui/system/create-system-telemetry.ts` (:11-30, :53-77, :83-91), `src/ui/index.ts` (add exports)
- Test: `tests/ui/pelen-api-provider.test.tsx`

- [ ] Step 1: Write the failing tests (`tests/ui/pelen-api-provider.test.tsx`; Solid testing library as in existing `tests/ui/*.test.tsx`):
```tsx
import { render, waitFor } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AiSettingsPanel, PelenApiProvider, createPelenChat, createSystemTelemetry, pelenEndpoints, usePelenApi } from "../../src/ui/index.js";

const fetchSpy = vi.fn(async (_input: RequestInfo | URL) => new Response("{}", { status: 500 }));
afterEach(() => { vi.unstubAllGlobals(); fetchSpy.mockClear(); });

describe("Pelen API Context", () => {
  it("exposes pelenEndpoints", () => {
    expect(pelenEndpoints()).toEqual({ chat: "/api/chat", sessions: "/api/chat/sessions", aiSettings: "/api/ai/settings", snapshot: "/api/system", stream: "/api/system/stream", eval: "/api/eval" });
    expect(pelenEndpoints("/x/").eval).toBe("/x/eval");
  });

  it("supplies apiBase to usePelenApi (default /api)", () => {
    let seen: unknown;
    const Probe = () => { seen = usePelenApi(); return null; };
    render(() => <PelenApiProvider><Probe /></PelenApiProvider>);
    expect(seen).toEqual({ apiBase: "/api" });
  });

  it("feeds createPelenChat's default transport", async () => {
    vi.stubGlobal("fetch", fetchSpy);
    let send!: (t: string) => Promise<void>;
    const Probe = () => { const chat = createPelenChat(); send = chat.send; return null; };
    render(() => <PelenApiProvider apiBase="/custom"><Probe /></PelenApiProvider>);
    await send("hi");
    expect(String(fetchSpy.mock.calls[0]![0])).toBe("/custom/chat");
  });

  it("does not fetch AiSettingsPanel or telemetry without a target or provider (backward compat)", async () => {
    vi.stubGlobal("fetch", fetchSpy);
    render(() => <><AiSettingsPanel />{(() => { createSystemTelemetry(); return null; })()}</>);
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("feeds AiSettingsPanel and createSystemTelemetry inside a provider; explicit props win", async () => {
    vi.stubGlobal("fetch", fetchSpy);
    const Telemetry = () => { createSystemTelemetry(); return null; };
    render(() => <PelenApiProvider apiBase="/p"><AiSettingsPanel /><AiSettingsPanel endpoint="/explicit" /><Telemetry /></PelenApiProvider>);
    await waitFor(() => {
      const urls = fetchSpy.mock.calls.map((c) => String(c[0]));
      expect(urls).toEqual(expect.arrayContaining(["/p/ai/settings", "/explicit", "/p/system/stream"]));
    });
  });
});
```
Remaining cases:
- `<AiSettingsPanel apiBase="/a" />` outside a provider fetches `/a/ai/settings`.
- `createSystemTelemetry({ apiBase: "/a" })` fetches `/a/system/stream`.
- `createAiSettings()` with no options inside the provider `/p` hits `/p/ai/settings` only on `refresh()`, never on creation.
- `<PelenApiProvider apiBase="/a?x">` throws TypeError during render.
- `createPelenChat({ transport })` keeps the explicit transport, and its spy transport is called instead of fetch.
- [ ] Step 2: Run them to verify they fail: `npm run build && npx vitest run --project ui tests/ui/pelen-api-provider.test.tsx`. Expected: missing exports.
- [ ] Step 3: Implement
  - `src/ui/api/pelen-api.tsx`:
```tsx
import { createContext, useContext, type JSX } from "solid-js";
import { chatEndpoints, type ChatEndpoints } from "../../chat/index.js";
import { evalEndpoints } from "../../eval/index.js";
import { systemEndpoints, type SystemEndpoints } from "../../system/index.js";

/** Value of the Pelen API Context. */
export interface PelenApiContextValue { /** API Base of the Pelen Server, e.g. `"/api"`. */ apiBase: string }
const PelenApiContext = createContext<PelenApiContextValue>();

/** Props for {@link PelenApiProvider}. */
export interface PelenApiProviderProps { /** API Base for pelen UI controllers below. @default "/api" */ apiBase?: string; children: JSX.Element }

/**
 * Supplies the API Base (Pelen API Context) to `createPelenChat`, `createAiSettings`, `AiSettingsPanel` and
 * `createSystemTelemetry` below it. Read once at controller creation (not reactive).
 * @throws {TypeError} When `apiBase` contains `?` or `#`.
 * @example
 * ```tsx
 * <PelenApiProvider apiBase="/api"><App /></PelenApiProvider>
 * ```
 */
export function PelenApiProvider(props: PelenApiProviderProps): JSX.Element {
  const value: PelenApiContextValue = { apiBase: props.apiBase ?? "/api" };
  chatEndpoints(value.apiBase); // validate eagerly
  return <PelenApiContext.Provider value={value}>{props.children}</PelenApiContext.Provider>;
}

/** Reads the nearest Pelen API Context, or `undefined` outside a {@link PelenApiProvider}. */
export function usePelenApi(): PelenApiContextValue | undefined { return useContext(PelenApiContext); }

/** Every Endpoint Helper for one API Base. */
export interface PelenEndpoints extends ChatEndpoints, SystemEndpoints { /** Eval root, e.g. `"/api/eval"`. */ eval: string }

/** Composes `chatEndpoints`, `systemEndpoints` and `evalEndpoints`. @param apiBase - @default "/api" @throws {TypeError} */
export function pelenEndpoints(apiBase?: string): PelenEndpoints {
  return { ...chatEndpoints(apiBase), ...systemEndpoints(apiBase), eval: evalEndpoints(apiBase).base };
}
```
  - `createPelenChat`: `transport?: ChatTransport` (`@default sseTransport({ apiBase })`) and `apiBase?: string` (`@default PelenApiProvider apiBase, else "/api"`). The signature becomes `createPelenChat(opts: CreatePelenChatOptions = {})`, and the first line is `const transport = opts.transport ?? sseTransport({ apiBase: opts.apiBase ?? usePelenApi()?.apiBase ?? "/api" });`. Import `sseTransport` from `../../chat/index.js` and `usePelenApi` from `../api/pelen-api.js`. Replace the other uses of `opts.transport` with `transport`.
  - `createAiSettings`: add a third variant `{ apiBase: string; fetch?: typeof fetch; client?: undefined; endpoint?: undefined }`. The signature becomes `createAiSettings(opts?: CreateAiSettingsOptions)`. Resolve the target at the top: `client`, else `endpoint`, else `chatEndpoints(opts?.apiBase ?? usePelenApi()?.apiBase).aiSettings`. It still never fetches until `refresh()`/`save()`/`reset()` (document this).
  - `AiSettingsPanel`: add `apiBase?: string`. At the top of the component, `const api = usePelenApi();`. The memo precedence is `snapshot` > `client` > `endpoint` > `props.apiBase` > `api?.apiBase` > `undefined` (no controller, no fetch). The apiBase branches call `createAiSettings({ apiBase, fetch })`.
  - `createSystemTelemetry`: add `apiBase?: string`. Call `const api = usePelenApi();` before `resolveClient`. `resolveClient(opts, opts.apiBase ?? api?.apiBase)` adds a final branch: when a base is defined, `const eps = systemEndpoints(base); return sseSystemTelemetryClient(eps.stream, { headers?, credentials?, fetch?, snapshotEndpoint: eps.snapshot });`.
  - `src/ui/index.ts`: `export { PelenApiProvider, usePelenApi, pelenEndpoints, type PelenApiContextValue, type PelenApiProviderProps, type PelenEndpoints } from "./api/pelen-api.js";`. `scripts/build-ui.mjs` needs no change: the imports go through `../../{chat,system,eval}/index.js`, which `SELF_ENTRY_POINTS` already externalizes.
- [ ] Step 4: Run tests to verify they pass: `npm run build && npx vitest run --project ui` (the whole UI project, for regressions), then `npm run typecheck && npm run lint`.
- [ ] Step 5: Commit: `git add src/ui tests/ui/pelen-api-provider.test.tsx && git commit -m "feat(ui): PelenApiProvider and API Base defaults for chat, AI settings and telemetry controllers (#84)"`

---

### Task 8: Starter App template + `scripts/build-template.mjs`
**Depends on:** T3 (the `cli` boundary area must exist before `src/cli/template.ts` lands)   **Seat:** implementer   **Glossary/seam:** Starter App, Offline Mode, Scaffold CLI
**Files:**
- Create: `templates/app/package.json`, `templates/app/README.md`, `templates/app/.env.example`, `templates/app/_gitignore`, `templates/app/index.html`, `templates/app/vite.config.ts`, `templates/app/tsconfig.json`, `templates/app/src/main.tsx`, `templates/app/src/app.tsx`, `templates/app/src/styles.css`, `templates/app/server/app.ts`, `templates/app/server/router.ts`, `templates/app/server/dev.ts`, `templates/app/server/main.ts`, `templates/app/tests/smoke.ts`, `scripts/build-template.mjs`, `src/cli/template.ts` (generated)
- Modify: `package.json` (scripts: `template:write`; `build` gains `node scripts/build-template.mjs --check` right after `build-skills.mjs --check`), `eslint.config.mjs` (ignores += `"templates/**"`)
- Test: `tests/cli/template-sync.test.ts`

The template code below uses the final public API of T5 and T7 (`createPelenServer`, `chatFeature`, `aiSettingsFeature`, `PelenApiProvider`, an optional-arg `createPelenChat`). It is not typechecked in the repo: `templates/` is outside the tsconfig, vitest and eslint globs. T10's smoke-scaffold run is its real typecheck and test.

- [ ] Step 1: Write the failing tests (`tests/cli/template-sync.test.ts`):
```ts
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { TEMPLATE_FILES } from "../../src/cli/template.js";

const root = resolve(import.meta.dirname, "../..");
const read = (p: string) => JSON.parse(readFileSync(resolve(root, p), "utf8"));

describe("Starter App template", () => {
  it("build-template --check passes", () => {
    expect(() => execFileSync(process.execPath, ["scripts/build-template.mjs", "--check"], { cwd: root, stdio: "pipe" })).not.toThrow();
  });

  it("copies dependency ranges from the root (and demo for Hono) package.json", () => {
    const tpl = read("templates/app/package.json");
    const rootPkg = read("package.json");
    const demo = read("demo/package.json");
    for (const [name, range] of Object.entries({ ...tpl.dependencies, ...tpl.devDependencies })) {
      if (name === "@pelen/kit" || name === "@hono/node-server") continue;
      const expected = rootPkg.devDependencies[name] ?? rootPkg.dependencies[name] ?? demo.dependencies[name] ?? demo.devDependencies[name];
      expect(range, name).toBe(expected);
    }
    expect(tpl.dependencies["@pelen/kit"]).toBe("__KIT_SPEC__");
    expect(tpl.scripts).toBe("__RUNTIME_SCRIPTS__");
  });

  it("embeds the exact template file tree", () => {
    expect(TEMPLATE_FILES.map((f) => f.path)).toEqual([
      ".env.example", "README.md", "_gitignore", "index.html", "package.json",
      "server/app.ts", "server/dev.ts", "server/main.ts", "server/router.ts",
      "src/app.tsx", "src/main.tsx", "src/styles.css", "tests/smoke.ts", "tsconfig.json", "vite.config.ts",
    ]);
    for (const f of TEMPLATE_FILES) expect(f.content).toBe(readFileSync(resolve(root, "templates/app", f.path), "utf8"));
  });

  it("never embeds secrets or VITE_ keys", () => {
    for (const f of TEMPLATE_FILES) {
      expect(f.content, f.path).not.toMatch(/sk-[A-Za-z0-9-]{8,}/);
      expect(f.content, f.path).not.toMatch(/VITE_[A-Z_]*KEY/);
      expect(f.content, f.path).not.toMatch(/\bdefine\s*:/);
    }
  });
});
```
- [ ] Step 2: Run them to verify they fail: `npx vitest run tests/cli/template-sync.test.ts`. Expected: module-not-found `src/cli/template.js`.
- [ ] Step 3: Implement
  - `scripts/build-template.mjs`. Follow the shape of `scripts/build-skills.mjs`: a `fail()` helper, `main()` behind the `process.argv[1]` guard, and the exported functions `collectTemplateFiles`, `renderTemplateModule` and `expectedRange` for reuse.
```js
const TEMPLATE_DIR = resolve(repoRoot, "templates/app");
const OUT_FILE = resolve(repoRoot, "src/cli/template.ts");
// Absent from root and demo package.json; bump deliberately (verify with `npm view @hono/node-server version`, pin ^<major>.<minor>.0 of the latest 1.x).
const PINNED_RANGES = { "@hono/node-server": "^1.19.0" };
export function expectedRange(name, rootPkg, demoPkg) {
  const range = rootPkg.devDependencies?.[name] ?? rootPkg.dependencies?.[name] ?? demoPkg.dependencies?.[name] ?? demoPkg.devDependencies?.[name] ?? PINNED_RANGES[name];
  if (range === undefined) throw new Error(`no source range for template dependency ${name}`);
  return range;
}
export function collectTemplateFiles(dir = TEMPLATE_DIR) {
  // recursive readdir; relative POSIX paths; sorted with (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  // reject any path segment ".." or absolute; reject files containing "\u0000"; read as utf8
}
export function renderTemplateModule(files) {
  return "// Generated by scripts/build-template.mjs from templates/app. Do not edit.\n"
    + "/** One Starter App source file. */\nexport interface TemplateFile {\n  readonly path: string;\n  readonly content: string;\n}\n\n"
    + "/** Starter App sources (`_gitignore` is renamed to `.gitignore` when scaffolding). */\n"
    + `export const TEMPLATE_FILES: readonly TemplateFile[] = [\n${files.map((f) => `  { path: ${JSON.stringify(f.path)}, content: ${JSON.stringify(f.content)} },`).join("\n")}\n];\n`;
}
// main(): exactly one of --write | --check.
//  --write: rewrite templates/app/package.json dependency/devDependency ranges (except "@pelen/kit") via expectedRange,
//           write JSON.stringify(pkg, null, 2) + "\n", then write OUT_FILE.
//  --check: collect drifts `name: template X != expected Y`; fail listing them; fail if OUT_FILE missing or !== rendered;
//           message ends with "Run `npm run template:write`."
```
  - `package.json` scripts: add `"template:write": "node scripts/build-template.mjs --write"` and change `build` to `"npm run clean && node scripts/build-skills.mjs --check && node scripts/build-template.mjs --check && tsc -p tsconfig.build.json && node scripts/build-themes.mjs && node scripts/build-ui.mjs && tsc -p tsconfig.ui.json"`.
  - `eslint.config.mjs` ignores: add `"templates/**"`.
  - Template files (full content):

`templates/app/package.json` (run `npm run template:write` after creating it so the ranges sync):
```json
{
  "name": "__APP_NAME__",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "engines": { "node": ">=22.18.0" },
  "scripts": "__RUNTIME_SCRIPTS__",
  "dependencies": {
    "@hono/node-server": "^1.19.0",
    "@kobalte/core": "^0.13.15",
    "@pelen/kit": "__KIT_SPEC__",
    "class-variance-authority": "^0.7.1",
    "clsx": "^2.1.1",
    "hono": "^4.0.0",
    "solid-js": "^1.9.20",
    "tailwind-merge": "^3.7.3"
  },
  "devDependencies": {
    "@hono/vite-dev-server": "^0.20.0",
    "@tailwindcss/vite": "^4.3.5",
    "@types/node": "^22.20.7",
    "tailwindcss": "^4.3.5",
    "typescript": "^6.0.3",
    "vite": "^8.4.1",
    "vite-plugin-solid": "^2.11.17"
  }
}
```
`templates/app/.env.example`:
```
# All keys are optional. With none set the app runs in Offline Mode (canned streamed replies).
ANTHROPIC_API_KEY=
OPENAI_API_KEY=
OPENCODE_API_KEY=
# `start` bind address (defaults 127.0.0.1:3000; PORT=0 picks a free port).
# HOST=127.0.0.1
# PORT=3000
```
`templates/app/_gitignore`:
```
node_modules
dist
.env
.env.*
!.env.example
```
`templates/app/index.html`:
```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>__APP_NAME__</title>
    <!--pelen-prepaint-->
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```
`templates/app/vite.config.ts`:
```ts
import devServer from "@hono/vite-dev-server";
import tailwindcss from "@tailwindcss/vite";
import { THEME_INLINE_SCRIPT } from "@pelen/kit/themes";
import { defineConfig, loadEnv, type Plugin } from "vite";
import solid from "vite-plugin-solid";

const prepaint: Plugin = {
  name: "pelen-prepaint",
  transformIndexHtml: (html) => html.replace("<!--pelen-prepaint-->", `<script>${THEME_INLINE_SCRIPT}</script>`),
};

export default defineConfig(({ mode }) => {
  // Server-side only: expose .env values to the dev API server via process.env.
  // Never `define` them and never prefix secrets with VITE_ (that would ship them to the browser).
  for (const [key, value] of Object.entries(loadEnv(mode, process.cwd(), ""))) {
    if (process.env[key] === undefined) process.env[key] = value;
  }
  return {
    plugins: [solid(), tailwindcss(), devServer({ entry: "server/dev.ts", exclude: [/^(?!\/api\/).*/] }), prepaint],
    resolve: { dedupe: ["solid-js", "@kobalte/core"] },
    server: { host: "127.0.0.1" },
    build: { outDir: "dist" },
  };
});
```
`templates/app/tsconfig.json`:
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "types": ["node", "vite/client"],
    "strict": true,
    "noEmit": true,
    "skipLibCheck": true,
    "verbatimModuleSyntax": true,
    "erasableSyntaxOnly": true,
    "allowImportingTsExtensions": true,
    "jsx": "preserve",
    "jsxImportSource": "solid-js"
  },
  "include": ["src", "server", "tests", "vite.config.ts"]
}
```
`templates/app/src/styles.css`:
```css
@import "tailwindcss";
@import "@pelen/kit/themes/tailwind.css";
@import "@pelen/kit/ui/tailwind.css";
@source "./";
```
`templates/app/src/main.tsx`:
```tsx
import { render } from "solid-js/web";
import { App } from "./app.tsx";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("#root element not found");
render(() => <App />, root);
```
`templates/app/src/app.tsx`:
```tsx
import { createSignal } from "solid-js";
import { AppShell, ChatLauncher, ChatPanel, ChatSidebar, PelenApiProvider, ThemeSwitcher, createPelenChat } from "@pelen/kit/ui";

function Home() {
  const [chatOpen, setChatOpen] = createSignal(false);
  // Streams from POST /api/chat (API Base supplied by <PelenApiProvider>).
  const chat = createPelenChat();
  return (
    <AppShell brand={<span class="font-semibold">__APP_NAME__</span>} nav={[{ label: "Home", href: "/" }]} currentPath="/">
      <div class="flex items-center justify-between gap-4 p-6">
        <h1 class="text-2xl font-semibold">Welcome to __APP_NAME__</h1>
        <ThemeSwitcher />
      </div>
      <p class="px-6 text-sm opacity-80">Open the chat to talk to your assistant. Edit <code>src/app.tsx</code> and <code>server/app.ts</code> to make it yours.</p>
      <ChatLauncher open={chatOpen()} onOpen={() => setChatOpen(true)} />
      <ChatSidebar open={chatOpen()} onClose={() => setChatOpen(false)}>
        <ChatPanel chat={chat} variant="drawer" />
      </ChatSidebar>
    </AppShell>
  );
}

export function App() {
  return (
    <PelenApiProvider apiBase="/api">
      <Home />
    </PelenApiProvider>
  );
}
```
`templates/app/server/router.ts` (Offline Mode). Align the default model ids with the first entry of each provider in `demo/server/settings.ts` `MODELS`:
```ts
import { anthropic, custom, memoryCooldownStore, openai, opencodeGo, pelen, type ProviderConfig, type Router, type StreamEvent, type Transport, type TransportRequest } from "@pelen/kit/ai";

export type AppMode = "live" | "offline";
export type AppEnv = Record<string, string | undefined>;

const OFFLINE_REPLY = "No API key set — add one to .env (see .env.example) to talk to a real model.";

function lastUserText(req: TransportRequest): string {
  const last = [...req.request.messages].reverse().find((m) => m.role === "user");
  const content = last && "content" in last ? last.content : undefined;
  return typeof content === "string" ? content : "";
}

function offlineTransport(): Transport {
  const reply = (req: TransportRequest) => `${OFFLINE_REPLY}\n\nYou said: "${lastUserText(req).slice(0, 200)}"`;
  return {
    async complete(req) {
      return { route: req.route, text: reply(req), toolCalls: [], finishReason: "stop" };
    },
    async *stream(req): AsyncIterable<StreamEvent> {
      yield { type: "start", route: req.route };
      for (const word of reply(req).split(/(?<= )/)) {
        if (req.signal.aborted) return;
        yield { type: "text-delta", text: word };
      }
      yield { type: "finish", route: req.route, reason: "stop" };
    },
  };
}

/** Builds the Router from provider keys in `env`; with none, Offline Mode. Keys are only read here, on the server. */
export function createRouter(env: AppEnv): { router: Router; mode: AppMode } {
  const providers: ProviderConfig[] = [];
  const anthropicKey = env.ANTHROPIC_API_KEY?.trim();
  const openaiKey = env.OPENAI_API_KEY?.trim();
  const opencodeKey = env.OPENCODE_API_KEY?.trim();
  if (anthropicKey) providers.push(anthropic({ apiKey: anthropicKey, defaultModel: "claude-sonnet-5-5" }));
  if (openaiKey) providers.push(openai({ apiKey: openaiKey, defaultModel: "gpt-6.2-sol" }));
  if (opencodeKey) providers.push(opencodeGo({ apiKey: opencodeKey, defaultModel: "gpt-6-luna" }));
  if (providers.length === 0) {
    const offline = custom({ id: "offline", defaultModel: "offline", models: [{ id: "offline", name: "Offline" }], transport: offlineTransport() });
    return { router: pelen({ providers: [offline], fallback: ["offline"], cooldowns: memoryCooldownStore() }), mode: "offline" };
  }
  return { router: pelen({ providers, fallback: providers.map((p) => p.id ?? p.kind), cooldowns: memoryCooldownStore() }), mode: "live" };
}
```
Check `fallback` ids against what `pelen()` expects. `demo/server/providers.ts:199+` shows how live providers are ordered. If `ProviderConfig` has no `id`, use `p.kind`.

`templates/app/server/app.ts`:
```ts
import { Hono } from "hono";
import { aiSettingsFeature, chatFeature, createPelenServer } from "@pelen/kit/server";
import { createRouter, type AppEnv } from "./router.ts";

/** Builds the HTTP app: every pelen route under /api. Static files are added by server/main.ts in production. */
export function createApp(env: AppEnv): Hono {
  const { router, mode } = createRouter(env);
  const pelen = createPelenServer({
    router,
    // Before deploying publicly, authenticate callers, e.g.:
    // authorize: async (req) => (await getUserId(req)) ? { userId } : null,
    onError: (err, info) => console.error(`[pelen:${info.feature}]`, err instanceof Error ? err.name : "error"),
    health: { details: () => ({ mode }) },
    chat: chatFeature({ system: "You are a concise, helpful assistant." }),
    settings: aiSettingsFeature(),
  });
  const app = new Hono();
  app.all("/api/*", (c) => pelen(c.req.raw));
  return app;
}
```
`templates/app/server/dev.ts`:
```ts
import { createApp } from "./app.ts";

// Entry for @hono/vite-dev-server (`npm run dev`); handles /api/* only.
export default createApp(process.env);
```
`templates/app/server/main.ts`:
```ts
import { createApp } from "./app.ts";

interface BunLike { serve(o: { hostname: string; port: number; fetch: (req: Request) => Response | Promise<Response> }): { port: number } }
interface DenoLike { serve(o: { hostname: string; port: number; onListen?: (a: { port: number }) => void }, h: (req: Request) => Response | Promise<Response>): unknown }
const g = globalThis as unknown as { Bun?: BunLike; Deno?: DenoLike };

const hostname = process.env.HOST?.trim() || "127.0.0.1";
const port = Number(process.env.PORT ?? "3000");
const app = createApp(process.env);
const announce = (actual: number) => console.log(`pelen app listening on http://${hostname}:${actual}`);

if (g.Bun) {
  const { serveStatic } = await import("hono/bun");
  app.use("/*", serveStatic({ root: "./dist" }));
  app.get("*", serveStatic({ path: "./dist/index.html" }));
  announce(g.Bun.serve({ hostname, port, fetch: app.fetch }).port);
} else if (g.Deno) {
  const { serveStatic } = await import("hono/deno");
  app.use("/*", serveStatic({ root: "./dist" }));
  app.get("*", serveStatic({ path: "./dist/index.html" }));
  g.Deno.serve({ hostname, port, onListen: ({ port: actual }) => announce(actual) }, app.fetch);
} else {
  const { serve } = await import("@hono/node-server");
  const { serveStatic } = await import("@hono/node-server/serve-static");
  app.use("/*", serveStatic({ root: "./dist" }));
  app.get("*", serveStatic({ path: "./dist/index.html" }));
  serve({ fetch: app.fetch, hostname, port }, (info) => announce(info.port));
}
```
If `hono/bun` or `hono/deno` typings fail `tsc` without Bun/Deno types (found in T10), import them through a variable specifier with an explicit local type for `serveStatic`. Never add `bun-types`/Deno types to the template.

`templates/app/tests/smoke.ts`:
```ts
import assert from "node:assert/strict";
import { CHAT_PROTOCOL_HEADER, CHAT_PROTOCOL_VERSION } from "@pelen/kit/chat";
import { createApp } from "../server/app.ts";

const app = createApp({});
const base = "http://127.0.0.1:3000";
const chatHeaders = { "content-type": "application/json", [CHAT_PROTOCOL_HEADER]: String(CHAT_PROTOCOL_VERSION) };
const chatBody = JSON.stringify({ message: { content: "hello" } });

const health = await app.fetch(new Request(`${base}/api/health`));
assert.equal(health.status, 200);
const payload = (await health.json()) as { status: string; mode: string; features: string[] };
assert.equal(payload.status, "ok");
assert.equal(payload.mode, "offline");
assert.deepEqual(payload.features, ["chat", "sessions", "settings"]);

const chat = await app.fetch(new Request(`${base}/api/chat`, { method: "POST", headers: chatHeaders, body: chatBody }));
assert.equal(chat.status, 200);
const stream = await chat.text();
assert.match(stream, /"type":"delta"/);
assert.match(stream, /"type":"done"/);
assert.match(stream, /No API key set/);

const crossOrigin = await app.fetch(new Request(`${base}/api/chat`, { method: "POST", headers: { ...chatHeaders, origin: "https://evil.example" }, body: chatBody }));
assert.equal(crossOrigin.status, 403);

const noProtocol = await app.fetch(new Request(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: chatBody }));
assert.equal(noProtocol.status, 400);

console.log("smoke: ok");
```
`templates/app/README.md` (full prose). Sections:
1. `# __APP_NAME__`, with one paragraph: "Starter App generated by `pelen create` (Vite + SolidJS + Tailwind v4 + Hono + `@pelen/kit`)."
2. "Run it", with a table of npm / bun / deno commands for `dev`, `build`, `start` and `test` (`npm run dev` · `bun run dev` · `deno task dev`, and so on).
3. "Environment": copy `.env.example` to `.env`, list the three keys and say that all are optional. Without them the app runs in Offline Mode. Keys are read only in `server/router.ts` on the server and never reach the browser.
4. "Where things live": a table of the files and their responsibilities.
5. "Before you deploy": add `authorize` in `server/app.ts` (the server defaults to open on 127.0.0.1). The default AI settings override is process-wide (single-tenant). Set `HOST`/`PORT`.
6. "Add more pelen features": links to `https://pelen.dev/server` for `systemFeature`/`evalFeature` and Custom Routes.

Then run `npm run template:write`, which syncs the ranges and generates `src/cli/template.ts`.
- [ ] Step 4: Run tests to verify they pass: `npx vitest run tests/cli/template-sync.test.ts tests/boundaries.test.ts`, then `npm run build` (runs `--check`), `npm run typecheck && npm run lint`.
- [ ] Step 5: Commit: `git add templates scripts/build-template.mjs src/cli/template.ts package.json eslint.config.mjs tests/cli/template-sync.test.ts && git commit -m "feat(cli): Starter App template with Offline Mode and generated template data module (#84)"`

---

### Task 9: Scaffold CLI (`pelen create`)
**Depends on:** T8   **Seat:** implementer   **Glossary/seam:** Scaffold CLI, Starter App
**Files:**
- Create: `src/cli/args.ts`, `src/cli/validate-name.ts`, `src/cli/detect.ts`, `src/cli/render.ts`, `src/cli/scaffold.ts`, `src/cli/main.ts`, `src/cli/index.ts`
- Modify: `package.json` (add `"bin": { "pelen": "./dist/cli/index.js" }` after `"types"`)
- Test: `tests/cli/args.test.ts`, `tests/cli/create.test.ts`

- [ ] Step 1: Write the failing tests

`tests/cli/args.test.ts` (table-driven):
```ts
import { describe, expect, it } from "vitest";
import { CliUsageError, parseArgs } from "../../src/cli/args.js";
import { validatePackageName } from "../../src/cli/validate-name.js";
import { detectPackageManager, detectRuntime } from "../../src/cli/detect.js";

describe("parseArgs", () => {
  it.each([
    [[], { kind: "help" }],
    [["--help"], { kind: "help" }],
    [["-h"], { kind: "help" }],
    [["--version"], { kind: "version" }],
    [["create", "my-app"], { kind: "create", dir: "my-app", force: false, install: true }],
    [["create", "my-app", "--force", "--no-install", "--pm", "bun", "--runtime=deno", "--kit", "./x.tgz"],
      { kind: "create", dir: "my-app", force: true, install: false, pm: "bun", runtime: "deno", kit: "./x.tgz" }],
    [["create", "--help"], { kind: "help" }],
  ])("%j", (argv, expected) => { expect(parseArgs(argv)).toEqual(expected); });

  it.each([
    [["init"], "Unknown command: init"],
    [["create"], "Missing <dir>"],
    [["create", "a", "b"], "Unexpected argument: b"],
    [["create", "a", "--pm", "cargo"], "--pm must be one of npm, pnpm, yarn, bun, deno"],
    [["create", "a", "--runtime"], "--runtime requires a value"],
    [["create", "a", "--wat"], "Unknown option: --wat"],
  ])("%j throws CliUsageError(%s)", (argv, message) => {
    expect(() => parseArgs(argv)).toThrow(CliUsageError);
    expect(() => parseArgs(argv)).toThrow(message);
  });
});

describe("validatePackageName", () => {
  it.each([["my-app", undefined], ["app.v2", undefined], ["a~b_c", undefined]])("accepts %j", (n, r) => expect(validatePackageName(n)).toBe(r));
  it.each([
    ["", "name must not be empty"], ["MyApp", "name must be lowercase"], [".hidden", "must not start with . or _"],
    ["_x", "must not start with . or _"], ["node_modules", "reserved"], ["favicon.ico", "reserved"],
    ["a".repeat(215), "at most 214"], ["my app", "may only contain"], ["émoji", "may only contain"],
  ])("rejects %j (%s)", (n, reason) => expect(validatePackageName(n)).toContain(reason));
});

describe("detection", () => {
  it.each([
    ["pnpm/9.0.0 npm/? node/v24", "pnpm"], ["yarn/4.1.0 npm/? node/v24", "yarn"], ["bun/1.2.0 npm/? node/v24", "bun"], ["npm/10.9.0 node/v24", "npm"],
  ])("detects %j as %s", (ua, pm) => expect(detectPackageManager({ npm_config_user_agent: ua }, {})).toBe(pm));
  it("falls back to deno, bun, npm by runtime globals", () => {
    expect(detectPackageManager({}, { Deno: {} })).toBe("deno");
    expect(detectPackageManager({}, { Bun: {} })).toBe("bun");
    expect(detectPackageManager({}, {})).toBe("npm");
    expect(detectRuntime({ Deno: {} })).toBe("deno");
    expect(detectRuntime({ Bun: {} })).toBe("bun");
    expect(detectRuntime({})).toBe("node");
  });
});
```
`tests/cli/create.test.ts`:
```ts
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runCli, type CliDeps } from "../../src/cli/main.js";
import { TEMPLATE_FILES } from "../../src/cli/template.js";

let work: string;
beforeEach(async () => { work = await mkdtemp(join(tmpdir(), "pelen-cli-")); });
afterEach(async () => { await rm(work, { recursive: true, force: true }); });

function deps(over: Partial<CliDeps> = {}): CliDeps & { out: string[]; err: string[] } {
  const out: string[] = []; const err: string[] = [];
  return { cwd: work, env: {}, globals: {}, version: "9.9.9", platform: "linux", io: { stdout: (l) => out.push(l), stderr: (l) => err.push(l) }, spawn: vi.fn(async () => 0), out, err, ...over };
}
async function tree(dir: string, prefix = ""): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    out.push(...(e.isDirectory() ? await tree(join(dir, e.name), rel) : [rel]));
  }
  return out.sort();
}

describe("pelen create", () => {
  it("scaffolds the exact file tree with placeholders replaced (--no-install)", async () => {
    const d = deps();
    expect(await runCli(["create", "my-app", "--no-install", "--runtime", "node"], d)).toBe(0);
    const app = join(work, "my-app");
    const expected = TEMPLATE_FILES.map((f) => (f.path === "_gitignore" ? ".gitignore" : f.path)).sort();
    expect(await tree(app)).toEqual(expected);
    for (const p of expected) expect(await readFile(join(app, p), "utf8"), p).not.toMatch(/__[A-Z_]+__/);
    const pkg = JSON.parse(await readFile(join(app, "package.json"), "utf8"));
    expect(pkg.name).toBe("my-app");
    expect(pkg.dependencies["@pelen/kit"]).toBe("^9.9.9");
    expect(pkg.scripts).toEqual({ dev: "vite", build: "vite build", typecheck: "tsc --noEmit", start: "node --env-file-if-exists=.env server/main.ts", test: "node tests/smoke.ts" });
    expect(d.spawn).not.toHaveBeenCalled();
    expect(d.out.join("\n")).toContain("cd my-app");
  });

  it.each([
    ["bun", { start: "bun server/main.ts", test: "bun tests/smoke.ts" }],
    ["deno", { start: "deno run -A --env-file server/main.ts", test: "deno run -A tests/smoke.ts" }],
  ])("tailors scripts for --runtime %s", async (runtime, scripts) => {
    await runCli(["create", "app", "--no-install", "--runtime", runtime], deps());
    expect(JSON.parse(await readFile(join(work, "app", "package.json"), "utf8")).scripts).toMatchObject(scripts);
  });

  it("normalizes a relative --kit path to an absolute file: spec and keeps ranges/tags", async () => {
    await runCli(["create", "a", "--no-install", "--kit", "../pelen-kit-0.1.0.tgz"], deps());
    expect(JSON.parse(await readFile(join(work, "a", "package.json"), "utf8")).dependencies["@pelen/kit"]).toBe(`file:${resolve(work, "../pelen-kit-0.1.0.tgz")}`);
    await runCli(["create", "b", "--no-install", "--kit", "next"], deps());
    expect(JSON.parse(await readFile(join(work, "b", "package.json"), "utf8")).dependencies["@pelen/kit"]).toBe("next");
  });

  it("refuses a non-empty directory (ignoring .git and .DS_Store) and --force overwrites without deleting", async () => {
    await mkdir(join(work, "x", ".git"), { recursive: true });
    await writeFile(join(work, "x", ".DS_Store"), "");
    expect(await runCli(["create", "x", "--no-install"], deps())).toBe(0);
    await writeFile(join(work, "x", "keep.txt"), "mine");
    await writeFile(join(work, "x", "README.md"), "old");
    const d = deps();
    expect(await runCli(["create", "x", "--no-install"], d)).toBe(1);
    expect(d.err.join("\n")).toContain("not empty");
    expect(await runCli(["create", "x", "--no-install", "--force"], deps())).toBe(0);
    expect(await readFile(join(work, "x", "keep.txt"), "utf8")).toBe("mine");
    expect(await readFile(join(work, "x", "README.md"), "utf8")).not.toBe("old");
  });

  it("installs with the detected package manager and exits 2 on install failure", async () => {
    const ok = deps({ env: { npm_config_user_agent: "pnpm/9 node/v24" } });
    expect(await runCli(["create", "p"], ok)).toBe(0);
    expect(ok.spawn).toHaveBeenCalledWith("pnpm", ["install"], { cwd: join(work, "p") });
    const bad = deps({ spawn: vi.fn(async () => 1) });
    expect(await runCli(["create", "q", "--pm", "npm"], bad)).toBe(2);
    expect(bad.err.join("\n")).toContain("npm install");
  });

  it.each([["MyApp", 1], ["node_modules", 1]])("validates the package name %j -> exit %i", async (dir, code) => {
    expect(await runCli(["create", dir, "--no-install"], deps())).toBe(code);
  });

  it("prints help and version", async () => {
    const d = deps();
    expect(await runCli(["--help"], d)).toBe(0);
    expect(d.out.join("\n")).toContain("pelen create <dir>");
    const v = deps();
    expect(await runCli(["--version"], v)).toBe(0);
    expect(v.out).toEqual(["9.9.9"]);
    expect(await runCli(["bogus"], deps())).toBe(1);
  });
});
```
Also add a dist-based case: `npm run build` first, then `execFileSync(process.execPath, ["dist/cli/index.js", "--version"], { cwd: root })`. It must print the root `package.json` version, and `readFileSync("dist/cli/index.js","utf8").startsWith("#!/usr/bin/env node\n")`.
- [ ] Step 2: Run them to verify they fail: `npx vitest run tests/cli`. Expected: module-not-found for `src/cli/main.js`.
- [ ] Step 3: Implement. Exported signatures (each with TSDoc):
  - `args.ts`: `type PackageManager = "npm" | "pnpm" | "yarn" | "bun" | "deno"`, `type Runtime = "node" | "bun" | "deno"`, `type CliCommand = { kind: "help" } | { kind: "version" } | { kind: "create"; dir: string; force: boolean; install: boolean; pm?: PackageManager; runtime?: Runtime; kit?: string }`, `class CliUsageError extends Error`, and `parseArgs(argv: readonly string[]): CliCommand`. The hand-rolled parser handles `--flag value` and `--flag=value`. It does not use `node:util.parseArgs`, because `--no-install` negation support differs across runtimes. The rules are as tested above. An optional key is included only when set, so that `toEqual` matches.
  - `validate-name.ts`: `validatePackageName(name: string): string | undefined`. Checks run in this order: empty, length > 214, lowercase, leading `.`/`_`, reserved (`node_modules`, `favicon.ico`), then `/^[a-z0-9][a-z0-9._~-]*$/`. The messages are as in the test table.
  - `detect.ts`: `interface RuntimeGlobals { Bun?: unknown; Deno?: unknown }`, `detectRuntime(g?: RuntimeGlobals): Runtime` (Deno, then Bun, then node), and `detectPackageManager(env, g?)`. The user-agent prefix is checked in the order `pnpm/`, `yarn/`, `bun/`, `npm/`, then Deno, then Bun, then `npm`. The default `g` is `globalThis`.
  - `render.ts`:
```ts
export const RUNTIME_SCRIPTS: Readonly<Record<Runtime, Readonly<Record<string, string>>>> = {
  node: { dev: "vite", build: "vite build", typecheck: "tsc --noEmit", start: "node --env-file-if-exists=.env server/main.ts", test: "node tests/smoke.ts" },
  bun: { dev: "vite", build: "vite build", typecheck: "tsc --noEmit", start: "bun server/main.ts", test: "bun tests/smoke.ts" },
  deno: { dev: "vite", build: "vite build", typecheck: "tsc --noEmit", start: "deno run -A --env-file server/main.ts", test: "deno run -A tests/smoke.ts" },
};
export function normalizeKitSpec(spec: string | undefined, cwd: string, ownVersion: string): string {
  if (spec === undefined) return `^${ownVersion}`;
  if (spec.startsWith("file:")) { const p = spec.slice(5); return `file:${isAbsolute(p) ? p : resolve(cwd, p)}`; }
  if (spec.startsWith(".") || isAbsolute(spec) || spec.endsWith(".tgz")) return `file:${resolve(cwd, spec)}`;
  return spec;
}
export function renderTemplate(files: readonly TemplateFile[], vars: { appName: string; kitSpec: string; runtime: Runtime }): { path: string; content: string }[] {
  return files.map((f) => {
    const path = f.path === "_gitignore" ? ".gitignore" : f.path;
    if (f.path === "package.json") {
      const pkg = JSON.parse(f.content) as { name: string; scripts: unknown; dependencies: Record<string, string> };
      pkg.name = vars.appName; pkg.scripts = RUNTIME_SCRIPTS[vars.runtime]; pkg.dependencies["@pelen/kit"] = vars.kitSpec;
      return { path, content: `${JSON.stringify(pkg, null, 2)}\n` };
    }
    return { path, content: f.content.replaceAll("__APP_NAME__", vars.appName) };
  });
}
```
  Spec §13.7: verify whether Deno's `--env-file` errors when `.env` is missing (`deno run -A --env-file server/main.ts` in a temp dir without `.env`). If it errors, change the Deno `start` to `deno run -A server/main.ts`, document `deno run -A --env-file=.env server/main.ts` in the template README (T8 file, small follow-up edit + `npm run template:write`), and update the test expectation.
  - `scaffold.ts`: `ensureWritableTarget(dir, force): Promise<void>`. ENOENT makes the directory recursively. ENOTDIR throws `CliUsageError("<dir> exists and is not a directory")`. Entries other than `.git` and `.DS_Store` without `force` throw `CliUsageError("Target directory <dir> is not empty. Use --force to write into it (existing files are kept unless overwritten).")`. `writeFiles(dir, files): Promise<void>` creates parent directories and never deletes anything.
  - `main.ts`: `interface CliDeps { cwd: string; env: Record<string, string | undefined>; globals?: RuntimeGlobals; version: string; platform: string; io: { stdout(line: string): void; stderr(line: string): void }; spawn(command: string, args: readonly string[], options: { cwd: string }): Promise<number> }`. Also `runCli(argv, deps): Promise<number>`, which follows the flow: parse, help/version, resolve target, validate `basename(target)`, detect runtime/pm, `ensureWritableTarget`, `renderTemplate(TEMPLATE_FILES, …)`, `writeFiles`, the optional install (a non-zero exit or spawn rejection gives stderr ``pelen: `${pm} install` failed (exit ${code}). Run it manually inside ${dir}.`` and returns 2), then next steps (`cd <relative dir>`, `cp .env.example .env   # optional: add an API key`, `${pm} install` when `--no-install`, `${pm === "npm" ? "npm run" : pm === "deno" ? "deno task" : `${pm} run`} dev`). Also `defaultSpawn(platform)` (`node:child_process.spawn(command, [...args], { cwd, stdio: "inherit", shell: platform === "win32" })`, resolving with the exit code, `?? 1`) and `readOwnVersion()` (reads `new URL("../../package.json", import.meta.url)`). `USAGE` is:
```
Usage: pelen create <dir> [--force] [--no-install] [--pm npm|pnpm|yarn|bun|deno] [--runtime node|bun|deno] [--kit <spec>]
       pelen --help | --version
```
  - `index.ts`:
```ts
#!/usr/bin/env node
import process from "node:process";
import { defaultSpawn, readOwnVersion, runCli } from "./main.js";

process.exitCode = await runCli(process.argv.slice(2), {
  cwd: process.cwd(),
  env: process.env,
  version: await readOwnVersion(),
  platform: process.platform,
  io: { stdout: (line) => console.log(line), stderr: (line) => console.error(line) },
  spawn: defaultSpawn(process.platform),
});
```
  - `package.json`: add `"bin": { "pelen": "./dist/cli/index.js" }`.
- [ ] Step 4: Run tests to verify they pass: `npm run build && npx vitest run tests/cli tests/boundaries.test.ts`, then `npm run typecheck && npm run lint`. Run a manual check in a temp dir: `node dist/cli/index.js create "$(mktemp -d)/demo-app" --no-install` exits 0.
- [ ] Step 5: Commit: `git add src/cli package.json tests/cli && git commit -m "feat(cli): pelen create Scaffold CLI bin (#84)"`

---

### Task 10: `scripts/smoke-scaffold.mjs` + CI `scaffold` job
**Depends on:** T6, T7, T9   **Seat:** implementer   **Glossary/seam:** Scaffold CLI, Starter App, Offline Mode
**Files:**
- Create: `scripts/smoke-scaffold.mjs`
- Modify: `.github/workflows/ci.yml` (append a `scaffold` job after `demo`), `tests/workflows.test.ts` (new `it` after the CI test at :78-163; extend the shell-free test at :321-332)

- [ ] Step 1: Write the failing tests (`tests/workflows.test.ts`):
```ts
it("scaffolds the Starter App from the packed tarball under node, bun and deno without secrets", () => {
  const ci = readWorkflow(".github/workflows/ci.yml");
  const job = ci.jobs?.scaffold;
  expect(job, "expected a scaffold job").toBeDefined();
  expect(job?.strategy?.matrix?.runtime).toEqual(["node", "bun", "deno"]);
  expect(job?.strategy?.["fail-fast"]).toBe(false);
  expect(JSON.stringify(job)).not.toContain("secrets.");
  const steps = job?.steps ?? [];
  const idx = (run: string) => steps.findIndex((s) => s.run?.trim() === run);
  const smokeIdx = steps.findIndex((s) => s.run?.trim().startsWith("node scripts/smoke-scaffold.mjs --runtime ${{ matrix.runtime }} --tarball "));
  expect(idx("npm ci")).toBeGreaterThanOrEqual(0);
  expect(idx("npm run build")).toBeGreaterThan(idx("npm ci"));
  expect(idx("npm pack")).toBeGreaterThan(idx("npm run build"));
  expect(smokeIdx).toBeGreaterThan(idx("npm pack"));
  expect(steps.find((s) => s.uses?.startsWith("oven-sh/setup-bun"))?.if).toBe("matrix.runtime == 'bun'");
  expect(steps.find((s) => s.uses?.startsWith("denoland/setup-deno"))?.if).toBe("matrix.runtime == 'deno'");
});
```
In the shell-free test, add:
```ts
const smokeScript = readRepoFile("scripts/smoke-scaffold.mjs");
expect(smokeScript).not.toMatch(/\bshell\s*:/);
expect(smokeScript).not.toContain(".cmd");
expect(smokeScript).toContain("PELEN_CANARY_SECRET");
expect(smokeScript).not.toContain("--prefer-offline");
```
- [ ] Step 2: Run them to verify they fail: `npx vitest run tests/workflows.test.ts`. Expected: no `scaffold` job, and the script file is missing.
- [ ] Step 3: Implement
  - `.github/workflows/ci.yml`:
```yaml
  scaffold:
    name: Scaffold (${{ matrix.runtime }})
    runs-on: ubuntu-latest
    strategy:
      fail-fast: false
      matrix:
        runtime: [node, bun, deno]
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Setup Node.js 24
        uses: actions/setup-node@v4
        with:
          node-version: 24
          cache: npm

      - name: Setup Bun
        if: matrix.runtime == 'bun'
        uses: oven-sh/setup-bun@v2

      - name: Setup Deno
        if: matrix.runtime == 'deno'
        uses: denoland/setup-deno@v2
        with:
          deno-version: v2.x

      - name: Install dependencies
        run: npm ci

      - name: Build pelen
        run: npm run build

      - name: Pack pelen tarball
        run: npm pack

      - name: Scaffold and smoke-test the Starter App
        run: node scripts/smoke-scaffold.mjs --runtime ${{ matrix.runtime }} --tarball pelen-kit-*.tgz
```
  - `scripts/smoke-scaffold.mjs` (shell-free: `spawnSync`/`spawn` with argument arrays only). Reuse `resolveNpmCommand`/`runNpm` by copying `scripts/verify-package.mjs:313-358` into this file, because a shared helper module would need its own tests. Algorithm:
    1. Parse `--runtime` (node, bun or deno; required) and `--tarball <path>`. If the value contains `*`, glob the directory for exactly one match, else fail. Use `--keep` to skip cleanup.
    2. Create `work = await mkdtemp(join(tmpdir(), "pelen-scaffold-"))`. All work and cleanup happen in a `try/finally`. Track every spawned child and kill only those.
    3. CLI host: write `work/cli-host/package.json` as `{ "private": true, "type": "module", "dependencies": { "@pelen/kit": "file:<abs tarball>" } }`, then `npm install --no-audit --no-fund`. Set `cli = work/cli-host/node_modules/@pelen/kit/dist/cli/index.js`.
    4. Run the CLI under the matrix runtime (cwd `work`): node runs `[process.execPath, cli, …]`, bun runs `["bun", cli, …]` and deno runs `["deno", "run", "-A", cli, …]`. The arguments are `create app --kit file:<abs tarball> --runtime <rt> --pm <npm|bun|deno> --no-install`. Assert exit 0 and that `app/package.json` exists.
    5. Build a scrubbed env: copy `process.env` minus `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `OPENCODE_API_KEY` and `OPENCODE_GO_API_KEY`, plus `PELEN_CANARY_SECRET = "sk-canary-" + randomUUID()`.
    6. Install: node runs `npm install --no-audit --no-fund`, bun runs `bun install` and deno runs `deno install`, all with cwd `app`.
    7. Per §13.3, the node and bun legs run `<pm> run typecheck`, then `<pm> run build` (scrubbed env), then scan every file under `app/dist` recursively and fail if any contains the canary value or the substring `PELEN_CANARY`, then `<pm> run test`. The deno leg runs `deno task test`.
    8. Start: spawn `npm run start` / `bun run start` / `deno task start` with env `{ ...scrubbed, PORT: "0", HOST: "127.0.0.1" }`, `stdio: ["ignore", "pipe", "pipe"]` and `detached: process.platform !== "win32"`, so it gets its own process group. Read stdout until `/http:\/\/127\.0\.0\.1:(\d+)/` matches (30 s timeout; on timeout, print the collected stdout/stderr and fail). `GET /api/health` must return 200 with `status === "ok"` and `mode === "offline"`. On the node and bun legs, `GET /` must return 200 and the body must contain `<div id="root">`.
    9. Teardown, in `finally`: for each started child, `process.kill(-child.pid, "SIGTERM")` (POSIX, own group), with a fallback to `child.kill("SIGTERM")`. Wait up to 5 s for exit, then SIGKILL the group. Then `rm(work, { recursive: true, force: true })` unless `--keep`.
    10. Print the steps as `smoke-scaffold: <step>` lines and exit non-zero on any failure.
- [ ] Step 4: Run tests to verify they pass: `npx vitest run tests/workflows.test.ts`. Local end-to-end (network required): `npm run build && npm pack && node scripts/smoke-scaffold.mjs --runtime node --tarball pelen-kit-*.tgz`, and also `--runtime bun` / `--runtime deno` if those binaries are installed (`command -v bun`, `command -v deno`). Then delete the local tarball with `rm pelen-kit-*.tgz`. Fix template defects found here in `templates/app/**`, then run `npm run template:write` and commit those changes too. Spec §13.7: settle the Deno `--env-file` decision here if T9 could not.
- [ ] Step 5: Commit: `git add scripts/smoke-scaffold.mjs .github/workflows/ci.yml tests/workflows.test.ts templates src/cli/template.ts && git commit -m "ci: scaffold Starter App from packed tarball under node, bun and deno (#84)"`

---

### Task 11: `scripts/verify-package.mjs` coverage for server + bin
**Depends on:** T6, T9   **Seat:** implementer   **Glossary/seam:** Entry Point, Scaffold CLI
**Files:**
- Modify: `scripts/verify-package.mjs` (`REQUIRED_FILES` :17-68, `FORBIDDEN_PREFIXES` :70-78, `verifyDistBoundaries` :210-294, `verifyServerConsumer` :1573-1639, `main` :1933-2024, plus new functions)

- [ ] Step 1: Write the failing tests. This script is its own test, and `npm run verify:package` is the gate. Add assertions that fail first:
  - Add these to `REQUIRED_FILES`: `"dist/server/index.js"`, `"dist/server/index.d.ts"`, `"dist/server/index.js.map"`, `"dist/server/index.d.ts.map"`, `"dist/server/create-pelen-server.js"`, `"dist/server/features/chat.js"`, `"dist/server/features/settings.js"`, `"dist/server/features/system.js"`, `"dist/server/features/eval.js"`, `"dist/cli/index.js"` and `"dist/cli/template.js"`.
  - Add `"templates/"` to `FORBIDDEN_PREFIXES`.
  - New `verifyBin(pkg)`: assert `pkg.bin?.pelen === "./dist/cli/index.js"` and that `readFile("dist/cli/index.js")` starts with `"#!/usr/bin/env node\n"`.
  - In `verifyDistBoundaries`, add a `serverOffenders` list. For every file under `dist/server/` (`.js` and `.d.ts`), any `node:` specifier, any bare specifier at all in `.js`, or any relative specifier resolving to `*/server/index.js`, `rpc/` or `ui/` is an offender. Throw with the list.
- [ ] Step 2: Run them to verify they fail: `npm run verify:package` before the remaining edits. Expected: a failure naming the missing bin check or the composer consumer smoke.
- [ ] Step 3: Implement
  - `verifyServerConsumer`: append a composer smoke. Write `pelen-server.mjs`. It imports `createPelenServer` and `chatFeature` from `@pelen/kit/server` and `custom`, `pelen` and `memoryCooldownStore` from `@pelen/kit/ai`. It builds an offline custom provider (the same transport as `templates/app/server/router.ts`, in JS), then:
    - `createPelenServer({ router, chat: chatFeature() })`.
    - Listen through `node:http` with a 15-line adapter: convert `IncomingMessage` to `Request` (`duplex: "half"`) and pipe the `Response.body` back. On Bun use `Bun.serve({ port: 0, fetch: pelen })`, chosen via `globalThis.Bun`. Bind to port `0`.
    - `GET /api/health` returns 200 and `status === "ok"`.
    - `POST /api/chat` with JSON and the protocol header streams frames containing `"type":"done"`.
    - A cross-origin POST (`Origin: https://evil.example`) returns 403.
    - Close the server.

    Run it with `process.execPath` and, when present, `bun`, as the existing smoke does. Append to `SERVER_TYPECHECK_SOURCE` a strict-tsc snippet: `import { createPelenServer, chatFeature, aiSettingsFeature, type PelenServer } from "@pelen/kit/server"; const s: PelenServer = createPelenServer({ chat: chatFeature({ router }), settings: aiSettingsFeature({ router }) });`, with `router` declared via `declare const router: import("@pelen/kit/ai").Router;`, plus the type-level assertion `// @ts-expect-error authorize required` on `createPelenServer<{ id: string }>({})`.
  - New `verifyServerBundleElimination(consumerDir)`: the consumer entry is `entry.mjs`, `import { createPelenServer, chatFeature } from "@pelen/kit/server"; export default createPelenServer({ chat: chatFeature({ router: {} }) });`. Bundle it with the repo's Vite through `import("vite")` (`build({ root: consumerDir, logLevel: "error", build: { ssr: "entry.mjs", outDir: "out", minify: false, rollupOptions: { external: ["openai"] } } })`). Read the output and assert it does not contain the eval/system markers `createEvalHandler`, `createSystemSSEHandler`, `createSystemHandler`, `import.jsonl` and `sec-fetch-site`. The last one is a positive control: it MUST be present, since the Origin Guard is always bundled. Call it after `verifyServerConsumer`, reusing `serverDir`.
  - New `verifyBinCreate(tarballPath, createTempDir)`: in a temp dir, `npm install --no-audit --no-fund file:<tarball>`, then run `node node_modules/@pelen/kit/dist/cli/index.js create app --no-install --kit file:<tarball>` via `runCommand(process.execPath, …)`. This invokes the bin from the installed tarball, shell-free. Assert that `app/package.json`, `app/.gitignore`, `app/server/app.ts` and `app/src/app.tsx` exist, and that `package.json` `dependencies["@pelen/kit"] === "file:<tarball>"`. Also run `node …/index.js --version` and assert it prints `pkg.version`.
  - `main()`: call `verifyBin(pkg)` before packing. After `verifyServerConsumer`, call `verifyServerBundleElimination(serverDir)` and then `verifyBinCreate`. Keep the `dependencies === ["openai"]` assertion. Stay shell-free: no `shell:` option and no `.cmd`.
- [ ] Step 4: Run tests to verify they pass: `npm run verify:package` (and `npm run verify:package -- --bun` when `bun` is installed), then `npx vitest run tests/workflows.test.ts && npm run lint`.
- [ ] Step 5: Commit: `git add scripts/verify-package.mjs && git commit -m "build(verify): verify @pelen/kit/server consumers, bundle elimination and the pelen bin from the tarball (#84)"`

---

### Task 12: Demo migration onto `createPelenServer`
**Depends on:** T6   **Seat:** implementer   **Glossary/seam:** Pelen Server, Custom Route, Health Endpoint
**Files:**
- Modify: `demo/server/app.ts` (whole file, about 363 to 110 lines), `demo/server/demo-assets.ts` (add `demoAssetResponse`), `demo/tests/app.test.ts` (:14-75 health assertions, :123-160 413 bodies), `demo/tests/server-trpc.test.ts` (:228-236 collection DELETE)
- Test: the demo tests themselves (they serve as the regression suite)

- [ ] Step 1: Write the failing tests (update the expectations first):
  - `demo/tests/app.test.ts:18`: `expect(await response.json()).toEqual({ status: "ok", version: PELEN_VERSION, features: ["chat", "sessions", "settings", "system", "eval"], mode: "mock", providers: [] });`. The other health tests already use `toMatchObject`, so keep them.
  - `demo/tests/app.test.ts:133` and `:160`: the message becomes `"Request body is too large."`.
  - `demo/tests/server-trpc.test.ts:~235`: cross-origin `DELETE /api/chat/sessions` (collection) gives `expect(sessionsCollectionCrossOrigin.status).toBe(405)` and `expect(sessionsCollectionCrossOrigin.headers.get("allow")).toBe("GET")` (spec §9 behaviour delta).
  - Add to `demo/tests/app.test.ts`:
```ts
it("mounts the API through @pelen/kit/server", () => {
  const source = readFileSync(new URL("../server/app.ts", import.meta.url), "utf8");
  expect(source).toContain('from "@pelen/kit/server"');
  expect(source).toContain("createPelenServer(");
  expect(source).not.toContain("isAllowedOrigin");
  expect(source).not.toContain("readBoundedBody");
});
it("rejects cross-site Sec-Fetch-Site on mutations (stricter Origin Guard)", async () => {
  const res = await createApp({}).request("http://localhost:5173/api/ai/settings", { method: "DELETE", headers: { "sec-fetch-site": "cross-site" } });
  expect(res.status).toBe(403);
});
it("serves demo assets publicly and 404s unknown assets with the uniform body", async () => {
  const app = createApp({});
  const missing = await app.request("/api/demo-assets/nope");
  expect(missing.status).toBe(404);
  expect(await missing.json()).toEqual({ error: { code: "not_found", message: "Asset not found.", retryable: false } });
});
```
  Use the same `readFileSync` import style as the existing secret-scan test at :221.
- [ ] Step 2: Run them to verify they fail: `npm run build && npm --prefix demo install && npm --prefix demo test`. Expected: the health shape, the 413 message, the source-import and the 405 tests fail.
- [ ] Step 3: Implement
  - `demo/server/demo-assets.ts`: add
```ts
/** Builds the HTTP response for a demo asset, or a uniform 404 body. */
export function demoAssetResponse(name: string): Response {
  const asset = getDemoAsset(name);
  if (!asset) {
    return new Response(JSON.stringify({ error: { code: "not_found", message: "Asset not found.", retryable: false } }), {
      status: 404, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
    });
  }
  const payload = typeof asset.body === "string" ? asset.body : new Uint8Array(asset.body);
  return new Response(payload, { status: 200, headers: { "content-type": asset.contentType, ...asset.headers } });
}
```
  - `demo/server/app.ts`: rewrite it following the spec §9 sketch exactly.
    - Keep `createDemoPelenRouter`/`DemoPelenRouter`, provider detection, the override store, quick picks and eval readiness.
    - Remove `isAllowedOrigin`, `readBoundedBody`, `TOO_LARGE`, `MAX_SETTINGS_BODY_BYTES`, the `/api/*` guard middleware, `app.onError`, every per-route registration and the `PELEN_VERSION` import.
    - Mount tRPC as a Custom Route with `createPelenFetchHandler({ router: createDemoPelenRouter(...), endpoint: "/api/trpc", onError: ({ error }) => logError("trpc")(error) })` from `@pelen/kit/rpc/server`. Verify its option names at `src/rpc/server/adapters.ts:185`.
    - The `memorySessionStore` store stays passed to `createChatEngine` so tRPC and REST share sessions.
    - Keep `app.all("/api/*", async (c) => { if (c.req.path.startsWith("/api/eval") || c.req.path.includes("eval.")) await evalSetup.ready(); return pelen(c.req.raw); });`.
    - Do not change `demo/vite.config.ts` or `demo/server/index.ts`.
- [ ] Step 4: Run tests to verify they pass: `npm run build && npm --prefix demo install && npm --prefix demo run typecheck && npm --prefix demo test && npm --prefix demo run build`, then `npx vitest run tests/dogfood.test.ts && npm run lint`.
- [ ] Step 5: Commit: `git add demo/server/app.ts demo/server/demo-assets.ts demo/tests/app.test.ts demo/tests/server-trpc.test.ts && git commit -m "refactor(demo): mount the demo API with createPelenServer (#84)"`

---

### Task 13: Docs, site page, skills, README gate
**Depends on:** T10, T11, T12   **Seat:** implementer   **Glossary/seam:** all new GLOSSARY terms (use them verbatim)
**Files:**
- Modify: `README.md` (Quick Start :54-106, SolidJS sample :107-153, Entry Points :241-261), `site/content/getting-started.md`, `scripts/extract-api.mjs` (:23-36 `DOC_ORDER`), `scripts/lib/site-docs.mjs` (:~120-135 fixed route list), `site/src/app.tsx` (nav :50-64, route list :~85-95, `<Route>`s :~185-195), `site/src/routes/home.tsx` (Entry Point list :~10-20), `skills/pelen/SKILL.md`, `skills/pelen-chat/SKILL.md`, `skills/pelen-ui/SKILL.md`, `skills/pelen-eval/SKILL.md`, `src/skills/data.ts` (generated), `tests/workflows.test.ts` (:528-561 README gate), `tests/site/site-docs.test.ts` (:86-88, :130-143)
- Create: `site/content/server.md`, `site/src/routes/server.tsx`

- [ ] Step 1: Write the failing tests
  - `tests/workflows.test.ts` README gate: add `"@pelen/kit/server"`, `"createPelenServer"`, `"npx @pelen/kit create my-app"`, `"chatFeature"` and `"PelenApiProvider"` to the `includesAll` list. Keep `"authorize"` and `"createHonoChatRoute(chatOptions)"`.
  - `tests/site/site-docs.test.ts`: in the routes list (:86-88), add `"/server"` right after `"/getting-started"`. In the `readDocs()` slugs (:130-143), add `"server"` right after `"getting-started"`. Add:
```ts
it("documents the Pelen Server page with the runtime table and Origin Guard", () => {
  const doc = readFileSync(resolve(repoRoot, "site/content/server.md"), "utf8");
  for (const s of ["# Server", "createPelenServer", "chatFeature", "aiSettingsFeature", "systemFeature", "evalFeature", "chatRoute", "Origin Guard", "allowedOrigins", "Bun.serve", "Deno.serve", "@hono/node-server", "SolidStart", "PelenApiProvider", "retryable"]) expect(doc).toContain(s);
});
```
- [ ] Step 2: Run them to verify they fail: `npx vitest run tests/workflows.test.ts tests/site/site-docs.test.ts`. Expected: missing README strings, a missing `/server` route and a missing doc.
- [ ] Step 3: Implement
  - `README.md`:
    - Quick Start leads with "Create an app": `npx @pelen/kit create my-app && cd my-app && npm run dev` (plus the bunx/deno variants and a one-line Offline Mode note).
    - Then "Add to an existing app": the spec §7 shared snippet (`createPelenServer` + `chatFeature` + `aiSettingsFeature`) and the Hono mount `app.all("/api/*", (c) => pelen(c.req.raw))`, with one sentence on `authorize` and the Origin Guard.
    - Move the existing low-level server sample (keeping the `createHonoChatRoute(chatOptions)` and `authorize` text) under a "Low-level handlers (advanced)" subheading.
    - In the SolidJS sample, use `createPelenChat()` inside `<PelenApiProvider>` and mention that `sseTransport({ url })` still works.
    - Entry Points: "14 TypeScript/ESM Entry Points (plus 3 CSS subpaths)". Add a row: `@pelen/kit/server` | runtime-agnostic Pelen Server composer: `createPelenServer`, `chatFeature`, `aiSettingsFeature`, `systemFeature`, `evalFeature`, `chatRoute`.
  - `site/content/getting-started.md`: new first sections. "Create an app" covers the npx/bunx/deno commands, what the Starter App contains, Offline Mode and the `.env.example` keys. "Mount on an existing server" covers `createPelenServer` plus the runtime table from spec §7 (Bun, Deno, Node via `@hono/node-server`, Hono, SolidStart, Workers note: omit system, eval needs #87). Then the client side with `<PelenApiProvider apiBase="/api">`. Keep the existing install sections after these. Preserve the pre-paint Vite plugin text that the test at `site-docs.test.ts:202` asserts.
  - `site/content/server.md` (`# Server`). Sections:
    - Overview (Pelen Server, Base Path).
    - The routing table from spec §4.1.
    - Features and opt-out (`sessions: false`, omitting slots).
    - `authorize` and ctx threading, including the type-level requirement.
    - Errors (`onError`, the uniform `{ error: { code, message, retryable } }`, sanitization).
    - Origin Guard (the spec §5 decision order and `allowedOrigins` for dev proxies with `changeOrigin`; CORS is the host's job).
    - Health Endpoint (`details`, public `features`).
    - SSE and `heartbeatMs`.
    - Custom Routes and `chatRoute` (the tRPC example from spec §9).
    - The runtime adapters table.
    - Client defaults (Endpoint Helpers, `PelenApiProvider`).
    - Security notes: the in-memory settings override is single-tenant, and the open default `authorize` is only for local use.

    Every code sample must use real exported names.
  - `scripts/extract-api.mjs` `DOC_ORDER`: insert `"server"` after `"getting-started"`. In `scripts/lib/site-docs.mjs`, insert `"/server"` after `"/getting-started"` in the fixed route list.
  - `site/src/routes/server.tsx`: mirror `site/src/routes/rpc.tsx`, with `import markdown from "../../content/server.md?raw"` and `docPath="docs/server.md"`. In `site/src/app.tsx`, import `Server`, add the nav item `{ href: "/server", label: "Server", icon: IconTerminal }` after Getting started (reuse an already-imported icon), add `"/server"` to the prerender route list after `"/getting-started"`, and add `<Route path="/server" component={Server} />`. In `site/src/routes/home.tsx`, add the Entry Point card `{ name: "@pelen/kit/server", path: "/server", description: "Runtime-agnostic Pelen Server: one call mounts chat, AI settings, system and eval with auth, CSRF and uniform errors." }`.
  - Skills (each SKILL.md must stay ≤ 12 000 bytes; `scripts/build-skills.mjs` MAX_SKILL_BYTES):
    - `skills/pelen/SKILL.md`: add a `@pelen/kit/server` row to the core API table (:43-58). Replace the server sample (:84-92) with the composer and keep one line that points to the low-level handlers. Add `npx @pelen/kit create` to the getting-started line.
    - `skills/pelen-chat/SKILL.md` (:24-159): lead the server wiring with `createPelenServer({ router, chat: chatFeature(), settings: aiSettingsFeature() })`. Move `createChatHandler`/`createChatSessionsHandler`/`createAiSettingsHandler` under "Advanced: low-level handlers". Add a short "Origin Guard" section (unsafe methods, `allowedOrigins`, `csrf: false` only for token-auth APIs). Mention `createChatSessionsHandler({ engine })`.
    - `skills/pelen-ui/SKILL.md`: add `PelenApiProvider`/`usePelenApi`/`pelenEndpoints` and the defaults rule from spec §3.3 (low-level clients default to `/api`; fetch-on-mount controllers only with an `apiBase` prop or provider).
    - `skills/pelen-eval/SKILL.md` (:48-110): add `evalFeature({ engine })` + `chatRoute({ path: "/eval/copilot", engine: copilotEngine })`, and `createEvalClient()` defaults to `/api/eval`.

    Run `npm run skills:write`.
  - Check the GLOSSARY terms (already present) against the final API names. If a name drifted (for example `PelenApiProvider` props), update the matching GLOSSARY entry.
- [ ] Step 4: Run tests to verify they pass: `npx vitest run tests/workflows.test.ts tests/site tests/skills && npm run build && npm run site:build`, then `npm run typecheck && npm run lint`.
- [ ] Step 5: Commit: `git add README.md site/content/getting-started.md site/content/server.md site/src/routes/server.tsx site/src/app.tsx site/src/routes/home.tsx scripts/extract-api.mjs scripts/lib/site-docs.mjs skills src/skills/data.ts tests/workflows.test.ts tests/site/site-docs.test.ts GLOSSARY.md && git commit -m "docs: golden path quick start, Server docs page and skills for @pelen/kit/server (#84)"`

---

## Final verification (run by the driver after T13, from a clean tree)

```bash
npm run typecheck && npm run lint && npm run test && npm run verify:package && npm run site:build
npm run build:check-themes && npm run test:coverage            # coverage thresholds 90/85 over src/**
npm run build && npm pack && node scripts/smoke-scaffold.mjs --runtime node --tarball pelen-kit-*.tgz && rm pelen-kit-*.tgz
npm run build && npm --prefix demo install && npm --prefix demo run typecheck && npm --prefix demo test && npm --prefix demo run build
```
When `bun` and `deno` are installed locally, also run `node scripts/smoke-scaffold.mjs --runtime bun|deno …`. Otherwise the CI `scaffold` matrix is the gate.

## Decisions recorded by the planner (resolve ambiguity left by the spec)

1. **Mount vs. report order.** Features are constructed in the order settings, chat, system, eval, so that chat can pin the settings Model Override. Matching, the manifest and `health.features` use the canonical order: chat, sessions, settings, system, eval. Precedence is health, then Custom Routes, then features.
2. **405 vs. fall-through.** A path match with the wrong method falls through to later matching routes, so `GET /eval/copilot` reaches `/eval/*`. A 405 is returned only when no matching route allows the method. `Allow` is the union of the matched routes' methods.
3. **Request state.** The WeakMap box holds `{ ctx, heartbeatMs, report }`, not only `{ ctx }`. With that, `chatRoute` (built outside the server) reports to the server `onError` with `feature: "route"` and uses the server `heartbeatMs`. Its chat handler is built per request, which is cheap in engine mode.
4. **The `chatRoute` protocol gate** is carried by a non-enumerable internal symbol on the returned `PelenRoute`, so the public `PelenRoute` type stays unchanged.
5. **System/eval features** pass no `authorize` to the inner handlers, because the composer already authorized. This is equivalent to spec §4.2's `() => true`.
6. **`retryable` values.** Settings and system error bodies always use `retryable: false`, consistent with the sessions handler's `internal`.
7. **`createAiSettings()`** with no target defaults to the provider's or `/api`'s settings endpoint but never fetches until `refresh()`. Only `AiSettingsPanel` and `createSystemTelemetry` (the fetch-on-mount controllers) stay inert without an `apiBase` prop or provider (§13.4).
8. **Template storage.** The repo file is `templates/app/_gitignore` (not `.gitignore`), so it never affects repo git behaviour. The CLI renames it. The `package.json` scripts placeholder is the JSON string `"__RUNTIME_SCRIPTS__"`, which keeps the template valid JSON. The CLI rewrites `package.json` via `JSON.parse` instead of string replacement.
9. **Template additions beyond spec §8.4.** `server/dev.ts` is the `@hono/vite-dev-server` entry, as in the demo. `@types/node` is a dev dependency, required for `process.env`/`node:assert` typechecking. `.env` reaches the dev server through `loadEnv`, which copies into `process.env` in `vite.config.ts` and never uses `define`.
10. **CLI arg parsing** is hand-rolled instead of `node:util.parseArgs`, because `--no-install` negation differs across Node, Bun and Deno.
11. **Closure test strictness.** If a pre-existing `chat/server`/`eval/server`/`ai` leaf drags `node:*` or `openai` into `dist/server`'s closure, the implementer stops with `DONE_WITH_CONCERNS` and the import chain. The driver coordinates with #87 and does not refactor `ai` inside this issue.
