# Security, Correctness & Hardening Wave Design

**Date:** 2026-12-13
**Risk tier:** T3 (escalated from T2 at Phase 1 intake: authorization and security/trust boundary changes)
**Auto-approve:** `auto-approve: true` ("Use the `oneshot` skill end-to-end in full auto / full approval mode (`auto-approve: true`)")

## Overview & Scope

Resolve 14 open security, correctness, and hardening issues in one cohesive PR with TDD regression tests, synchronized TSDoc/docs/skills/CHANGELOG, and zero subpath boundary violations:

| Issue | Group | Summary |
| --- | --- | --- |
| `#120` | Server Auth & Security | Reject `undefined` returned from `authorize` in v0.1.0 standalone chat/settings handlers (`createChatHandler`, `createChatSessionsHandler`, `createAiSettingsHandler`, `createAiSettingsLadderHandlers`), update Pelen Server pass-throughs, audit System/Eval/RPC authorize contracts, and remove the Known Issue note from `CHANGELOG.md`. |
| `#123` | Server Auth & Security | Add optional `allowedHosts?: readonly string[]` to `PelenCsrfOptions` and `createOriginGuard` for DNS rebinding defense across all HTTP methods. |
| `#125` | Server Auth & Security | Set `server.cors: false` in Starter App `templates/app/vite.config.ts`, regenerate `src/cli/template.ts`, and assert it in `tests/cli/template-sync.test.ts`. |
| `#126` | Server Auth & Security | Match `basePath` segment-wise on percent-decoded segments in `relativePath` (`src/server/route-pattern.ts`) so lowercase/uppercase hex escapes match consistently. |
| `#127` | Server Auth & Security | Validate `createOriginGuard(options)` shape at runtime (accept only `undefined`, `false`, or a plain object; reject `null`, arrays, primitives, functions, and class instances with `TypeError`). |
| `#144` | Races & Edge Cases | Align `AiSettingsPanel` and `FallbackLadderEditor` revision when `ladder.save` overlaps a faster Model Override write. |
| `#145` | Races & Edge Cases | Avoid reporting client-disconnect `AbortError` during AI Settings / `ladder.save` / `models` requests to `onError` as HTTP 500. |
| `#148` | Races & Edge Cases | Add provider-qualified `aria-label` (`Refresh models for ${providerName(provider)}`) to per-row `Refresh models` buttons in `FallbackLadderEditor`. |
| `#149` | Races & Edge Cases | Break before `last_id` validation when Anthropic `listModels` hits the final allowed page (`page === 9`) or the 1,000-item cap (`itemCount >= 1_000`). |
| `#91` | Races & Edge Cases | Validate external store results with `wellFormed` inside `protectedStore.get()` so `null` or malformed entries never throw `TypeError`. |
| `#94` | Races & Edge Cases | Isolate in-flight calls across `attemptRecorder().clear()` so late events from pre-clear calls are never attributed to post-clear calls or post-clear `unattributed`. |
| `#95` | Races & Edge Cases | Keep `createTestRouter`'s default `recordingUsageLedger` from forcing an empty `usage` block on `router.status()` when neither `options.usage` nor `options.budget` is supplied. |
| `#97` | Races & Edge Cases | Wrap fallback-eligible `fail.*` outcomes in `scriptedJudge` into `RoutesExhaustedError` to match `Router.completeObject()`. |
| `#106` | Races & Edge Cases | Emit `KNOWN_MODELS_STALE` as a warning in default per-PR `docs:check` runs and as an error in `--live` / weekly `docs-drift.yml` runs. |

**Explicitly excluded:**
- `#121` (`create-pelen` npm package publication — requires manual npmjs.com 2FA Trusted Publisher setup).
- Package version bump in `package.json`, git tags, npm publish, or site deploy (handled by parent orchestrator after sibling PRs merge).
- Unrelated refactoring or new runtime dependencies.

## Assumptions

Derived for `auto-approve: true` mode:

1. Omitting `authorize` remains an explicit open-server configuration; supplying `authorize` and returning `null` or `undefined` rejects with 401 `unauthorized` in all identity-returning Chat/AI Settings standalone handlers (matching `createPelenServer`).
2. `SystemAuthorizeResult` (`src/system/server/types.ts`), `EvalAuthorizeFn` (`src/eval/server/sse.ts`), and tRPC eval `authorize` (`src/rpc/server/routers/eval.ts`) explicitly document permission-style `boolean | void` callbacks where `undefined` means allow; those documented contracts remain intact.
3. `allowedHosts` is opt-in: omitting `allowedHosts` leaves existing Origin Guard behavior unchanged. When configured, it enforces host checks on **all** HTTP methods (including GET, HEAD, OPTIONS) before the safe-method exemption, because DNS rebinding compromises reads as well as writes.
4. Settings revision identifiers are opaque strings whose relative ordering cannot be inferred lexically or numerically.
5. All changes respect `AGENTS.md` subpath boundaries (`tests/boundaries.test.ts`), remain Web-standard in all `web` entry points (zero `node:*` imports), and keep TSDoc/docs/skills synchronized (`npm run docs:coverage` and `npm run docs:check`).

## Key Design Decisions & Approaches Considered

*(All design sections below are recorded as `auto-approved` under `auto-approve: true`.)*

### `#120` — Standalone `authorize` `undefined` Rejection & Pelen Server Seam

- **Option A:** Reject `undefined` everywhere including System, Eval, and Eval RPC. *Trade-off:* breaks documented `void`/`undefined`-allows permission callbacks (`EvalAuthorizeFn`, `SystemAuthorizeResult`, tRPC eval).
- **Option B (Recommended):** Reject `authorized === null || authorized === undefined` with 401 `unauthorized` in all identity-returning standalone Chat/AI Settings handlers (`createChatHandler`, `createChatSessionsHandler`, `createAiSettingsHandler`, `createAiSettingsLadderHandlers` via `settingsHandler`), and update Pelen Server wrappers (`chatFeature`, `aiSettingsFeature`, `chatRoute`) so they omit inner `authorize` when no server-level context exists (`env.ctxOf(req)` / `ctx` is `undefined`, e.g. open server or `public: true` `chatRoute`). Keep System, Eval, and Eval RPC boolean/void contracts unchanged.
- **Option C:** Synthesize a dummy sentinel context on open routes. *Trade-off:* pollutes `ctx` seen by user stores/callbacks and breaks `ctx === undefined` assertions.

**Decision:** Option B. In `chatFeature` (`src/server/features/chat.ts`) and `aiSettingsFeature` (`src/server/features/settings.ts`), pass `authorize` to the inner standalone handler only when the server has `authorize` configured (or per-request check `ctx !== undefined` in `chatRoute`), while keeping the single-call-per-request invariant (`env.ctxOf(req)` returns the already-resolved outer context without re-invoking server `authorize`). In `chatRoute` (`src/server/chat-route.ts`), pass `...(ctx !== undefined ? { authorize: () => ctx as Ctx } : {})` to `createChatHandler`.

### `#123` & `#127` — Origin Guard `allowedHosts` & Options Shape Validation

- **Option A:** Check `allowedHosts` only on unsafe methods. *Trade-off:* leaves confidential `GET` endpoints (session history, AI settings, eval runs) vulnerable to DNS rebinding.
- **Option B (Recommended):** Validate `options` shape first (`undefined`, `false`, or plain object `{}` / `Object.create(null)`; reject `null`, `true`, arrays, primitives, functions, and non-plain instances with `TypeError`). When `allowedHosts` is supplied, eagerly compile and snapshot a validated `Set` of normalized hosts/host:port patterns at construction time (throwing `TypeError` on invalid entries). At request time, enforce `allowedHosts` **before** `!isUnsafeMethod(req.method)` so GET/HEAD/OPTIONS and unsafe methods are all protected. When `options === false`, the entire guard is disabled.
- **Option C:** Separate host-guard middleware. *Trade-off:* fragments configuration and breaks the single `csrf` Origin Guard surface described in `#123`.

**Decision:** Option B. Host-only entries (e.g. `"localhost"`, `"app.example.com"`, `"[::1]"`) match that normalized hostname on **any** port; explicit `host:port` entries (e.g. `"localhost:3000"`, `"[::1]:8080"`) match only that normalized hostname and effective port (resolving default HTTP `80` / HTTPS `443` when the request omits the port). Both `new URL(req.url)` and the `Host` header (when present) must be well-formed, agree on host/port, and match `allowedHosts`. `X-Forwarded-Host` is never trusted.

### `#126` — Segment-Wise Decoded `basePath` Matching in `relativePath`

- **Option A:** Normalize percent-escape hex digits to uppercase via regex before string prefix comparison. *Trade-off:* brittle for unreserved percent-encoded ASCII characters (e.g. `/%61pi` vs `/api`) and diverges from `compilePattern().match()`, `sessions-handler.ts`, and `eval/server/http.ts`.
- **Option B:** Decode the full pathname before matching. *Trade-off:* collapses encoded `%2F` into literal `/`, breaking path boundaries.
- **Option C (Recommended):** Split `basePath` and `pathname` on literal `"/"`, decode each prefix segment with `decodeSegment()` (which rejects malformed percent-escapes, decoded `/`, `\`, `.`, and `..`), compare decoded prefix segments case-sensitively for exact equality, and slice the original (still percent-encoded) remainder of `pathname` so `compilePattern().match()` decodes the remainder exactly once.

**Decision:** Option C. Aligns `relativePath` with `compilePattern().match()`, `src/chat/server/sessions-handler.ts`, and `src/eval/server/http.ts`.

### `#144` — Aligning `AiSettingsPanel` and `FallbackLadderEditor` on Overlapping Writes

- **Option A:** Serialize `ladder.save` and `controller.save` with a shared mutex queue. *Trade-off:* breaks existing concurrent-write unit tests (`tests/ui/ai-settings.test.tsx:1750-1907`) that explicitly launch both requests concurrently and resolve them in controlled orders.
- **Option B:** Always overwrite `controller.snapshot()` with whichever response arrives last. *Trade-off:* breaks `tests/ui/ai-settings.test.tsx:1805-1822`, where a delayed stale ladder response (`rev-1`) arrives after a newer override (`rev-2`) and must NOT revert `controller.snapshot()`.
- **Option C (Recommended):** In `src/ui/ai/create-ai-settings.ts` (`ladder.save` accept callback), when `myWriteSeq <= committedWriteSeq` (a faster write committed while `ladder.save` was in flight), inspect the currently committed snapshot `current = snapshot()`:
  1. **Optimistic transition proven newer (`current?.ladderSettings?.revision === input.expectedRevision && data.ladderSettings !== undefined && data.ladderSettings.revision !== input.expectedRevision`):** `current` (e.g. from the faster Model Override write) still reflects the exact pre-save ladder revision (`input.expectedRevision`) that `ladder.save` just succeeded in advancing to `data.ladderSettings.revision`. Merge the new ladder fields (`ladder: data.ladder`, `ladderSettings: data.ladderSettings`, and `effective: current.override === null ? data.effective : current.effective`) onto `current`, commit the merged snapshot (invalidating any older in-flight GET via a monotonic `snapshotVersion` counter without advancing `committedWriteSeq` past an even-newer pending write), register it in `ladderResults`, and return the merged snapshot to `FallbackLadderEditor`.
  2. **Stale/superseded ladder response (otherwise, when `current !== undefined`):** Do NOT overwrite `controller.snapshot()`; return a shallow clone of `current` (registered in `ladderResults`) so `FallbackLadderEditor` resets its base to `current.ladderSettings` and stays aligned with `AiSettingsPanel` instead of regressing to a stale revision.

**Decision:** Option C. Guarantees `AiSettingsPanel` and `FallbackLadderEditor` always agree on revision without assuming revision ordering, without firing surprise GETs, and while preserving every existing concurrency test in `tests/ui/ai-settings.test.tsx`.

### `#145` — Client Disconnect `AbortError` in AI Settings Handlers

- **Option A:** Suppress every `AbortError` regardless of `req.signal.aborted`. *Trade-off:* hides internal/provider timeouts or internal abort bugs when the client is still connected.
- **Option B:** Suppress every error whenever `req.signal.aborted` is true. *Trade-off:* hides genuine non-abort bugs (e.g. `TypeError` in store code) that happen to throw around disconnect.
- **Option C (Recommended):** In `settingsHandler` (`src/chat/server/ai-settings.ts`), import `isAbortError` from `./tool-loop.js` and define `isClientDisconnect(req, error)`: returns `true` when `req.signal.aborted && (isAbortError(error) || error === req.signal.reason)`.
  - Also check `req.signal.aborted` immediately after authorization (and before invoking `respond`) so already-aborted requests short-circuit without calling `onError` or invoking expensive writes/discovery.
  - When confirmed client disconnect occurs (either pre-aborted or caught in `settingsHandler` or `readJsonBody`), do **not** call `report(error, ctx)` (`onError`) and return a sanitized `499` response (`new Response(null, { status: 499, headers: { "cache-control": "no-store" } })`). Fetch-standard `Response` accepts any status in `200..599` across Node, Bun, Deno, and Workers, carries `cache-control: no-store`, leaks no internals, and is clearly distinguishable from 500.
  - Internal `AbortError` when `req.signal.aborted === false` continues calling `report(error, ctx)` and returning HTTP 500.

**Decision:** Option C. Protects `createAiSettingsHandler`, `ladder`, and `models` uniformly in one place (`settingsHandler`).

### `#94` — `attemptRecorder().clear()` In-Flight Call Isolation

- **Option A:** Keep clearing `internals.inFlight` and document that `clear()` must not be called while calls are active. *Trade-off:* leaves a silent misattribution bug in concurrent tests.
- **Option B (Recommended):** Add a monotonic `generation: number` (starting at `0`, incremented on `clear()`) to `RecorderInternals` and a `generation` field on each `TraceState` in `src/testing/trace.ts`.
  - `clear()` increments `internals.generation`, clears `internals.calls` and `internals.unattributed`, and does **not** clear `internals.inFlight` (or marks active entries as retired because their `state.generation !== internals.generation`).
  - In `record(event)`:
    - If `internals.inFlight.size === 1`, let `only` be that single active `TraceState`:
      - If `only.generation === internals.generation`, apply `event` to `only` as before.
      - If `only.generation !== internals.generation` (retired pre-clear call still running alone), discard `event` (do NOT push into post-clear `internals.unattributed`, and do NOT attribute to any post-clear call!).
    - If `internals.inFlight.size > 1` (e.g. a retired pre-clear call AND a new post-clear call are simultaneously in flight): because `RouterHooks.onEvent` carries no call ID, attribution is genuinely ambiguous between the in-flight calls — count only active calls in the current generation? Wait: if a retired pre-clear call is still emitting events AND a post-clear call is running, we cannot tell which call emitted an unkeyed `RouterEvent`! Pushing the retired call's event into `only` post-clear call would misattribute the retired call's late event to the post-clear call (which is the EXACT bug `#94` describes!). Therefore, keeping retired calls in `internals.inFlight` until their `succeed()`/`failWith()`/`abort` removes them prevents `internals.inFlight.size === 1` from falsely attributing a retired call's late event to a newly started post-clear call! Wait: what if we go even further: when `internals.inFlight.size > 1` and ALL current-generation calls are distinguishable vs mixed generations:
      - If `internals.inFlight.size === 0`: push to `internals.unattributed` (no active calls at all, post-clear unattributed event).
      - If `internals.inFlight.size === 1`: apply if `only.generation === internals.generation`; discard if retired (`only.generation !== internals.generation`).
      - If `internals.inFlight.size > 1`: if ALL in-flight entries are retired (`every(s => s.generation !== internals.generation)`), discard; otherwise (current-generation concurrency or mixed retired+current ambiguity), push to `internals.unattributed` (never miscrediting to the post-clear call!).
  - When a retired call settles (`succeed()`, `failWith()`, stream abort), it removes itself from `internals.inFlight` cleanly and never re-inserts into `internals.calls`.

**Decision:** Option B. Zero memory leaks (retired entries are removed when they settle), zero misattribution of late events to post-clear calls, and retired-only late events never pollute post-clear `unattributed`.

### `#95` — `createTestRouter` Usage Ledger Status Parity

- **Option A:** Omit `usage` from `createRouter` when `options.usage` is omitted. *Trade-off:* breaks `t.usage.records` (which `tests/testing/rig.test.ts:56-57` and `site/content/testing.md` rely on).
- **Option B:** Only document the divergence in TSDoc and `site/content/testing.md`. *Trade-off:* leaves a real production/testing behavior gap in `router.status()`.
- **Option C (Recommended):** Add a tiny internal (non-public, NOT exported from `src/ai/index.ts`) WeakSet helper in `src/ai/usage/ledger.ts`: `markImplicitUsageLedger(ledger: UsageLedger): void` and `isImplicitUsageLedger(ledger: UsageLedger): boolean`.
  - In `src/testing/rig.ts`: when `usageOption === undefined`, create `recordingUsageLedger()` and call `markImplicitUsageLedger(usage)` before passing `usage` to `createRouter`. When `usageOption !== undefined`, do NOT mark it.
  - In `src/ai/router/router.ts:436`:
    `const exposeEmptyUsage = (config.usage !== undefined && !isImplicitUsageLedger(config.usage)) || config.budget !== undefined;`
  - Result: `createTestRouter` without `usage`/`budget` omits empty `usage` from `router.status()` before any call (matching production `createRouter` 100%), still populates `status().providers[i].usage` after calls with usage (matching production `createRouter` 100%), still exposes `t.usage.records`, and exposes empty `usage` when `options.usage` or `options.budget` is explicitly provided!

**Decision:** Option C. Zero public API changes, zero subpath boundary violations (`src/testing` imports leaf `../ai/usage/ledger.js`), 100% production parity.

### `#97` — `scriptedJudge` `RoutesExhaustedError` Parity with `Router.completeObject`

- **Option A:** Only narrow the documentation in `site/content/testing.md`. *Trade-off:* leaves callers testing eval error handling with `scriptedJudge` seeing raw `PelenError("rate_limited")` instead of `RoutesExhaustedError` as production `Router.completeObject` throws.
- **Option B:** Wrap all errors in `RoutesExhaustedError`. *Trade-off:* breaks `aborted`, request-deadline `timeout`, `invalid_output`, `invalid_request`, and raw `Error` entries tested in `tests/testing/eval.test.ts`.
- **Option C (Recommended):** In `src/testing/eval.ts`, when executing a `ScriptOutcome` entry via `renderComplete(...)`:
  - `checkDeadline(deadline, signal, route)` runs first in `catch` (so caller `aborted` and request-level `timeoutMs` expiry still throw `PelenError("aborted" | "timeout", { route })` directly, matching `Router.completeObject` and existing tests at `tests/testing/eval.test.ts:171-194`).
  - Raw `entry instanceof Error` continues throwing raw `entry` directly (matching `tests/testing/eval.test.ts:240-249`).
  - When a `ScriptOutcome` (`isScriptOutcome(entry)`) throws a `PelenError` whose `code` is in `DEFAULT_ROUTING_POLICY.fallbackOn` (`["rate_limited", "provider_unavailable", "timeout"]`, imported from leaf `../ai/config.js`), wrap it into `new RoutesExhaustedError([{ route, outcome: "failed", code: error.code }])`, matching `Router.completeObject`! Non-fallback errors (`aborted`, `model_not_allowed`, `routes_exhausted`, `invalid_output`, `invalid_request`, `internal`, `auth`, `unsupported_capability`) continue throwing directly.

**Decision:** Option C. Exact behavioral parity with `Router.completeObject()` while preserving every existing `scriptedJudge` test for abort, request timeout, `invalid_output`, `invalid_request`, `PelenScriptError`, and raw `Error` entries.

### `#106` — `KNOWN_MODELS_STALE` Warning in PR CI vs Error in `--live` / Weekly Drift

- **Option A:** Pin `--now` in `.github/workflows/ci.yml`. *Trade-off:* manual date maintenance in CI config and hides warnings completely from local `npm run docs:check`.
- **Option B:** Delete `KNOWN_MODELS_STALE` from `modelIdsGate`. *Trade-off:* loses automated lifecycle tracking.
- **Option C (Recommended):** Pass `live: Boolean(values.live)` into `DocsSyncContext` (default `false` in `createRepoContext` and test helpers unless `{ live: true }` is passed).
  - In `scripts/lib/docs-sync/gates/model-ids.mjs`, emit `KNOWN_MODELS_STALE` with `severity: ctx.live ? "error" : "warning"`.
  - Because `createReport` sets `ok: summary.errors === 0`, default `npm run docs:check` (and per-PR `ci.yml`) logs `KNOWN_MODELS_STALE` as a non-blocking warning and exits `0`, while `npm run docs:check -- --live` and `.github/workflows/docs-drift.yml` (`--json --live`) treat it as an `"error"`, exit `1`, and file/update the weekly drift issue via `scripts/docs-drift-report.mjs` (which already includes warnings and errors).

**Decision:** Option C. Deterministic, zero CI flakiness on calendar boundaries, preserves full visibility and weekly drift issue filing.

## Detailed Design by Issue

### `#120` — Standalone `authorize` `undefined` Rejection & Pelen Server Pass-Throughs
- `src/chat/server/handler.ts`:
  - Update `CreateChatHandlerOptions.authorize` and `CreateChatEngineHandlerOptions.authorize` return type to `MaybePromise<Ctx | null | undefined>` (with TSDoc stating `null` or `undefined` yields 401 `unauthorized`; omit `authorize` for an open handler).
  - Change gate at line 393 from `if (authorized === null)` to `if (authorized === null || authorized === undefined)`.
- `src/chat/server/sessions-handler.ts`:
  - Update `CreateChatSessionsHandlerOptions.authorize` return type to `MaybePromise<Ctx | Response | null | undefined>`.
  - Change gate at line 285 from `if (authorized === null)` to `if (authorized === null || authorized === undefined)`.
- `src/chat/server/ai-settings.ts`:
  - Update `CreateAiSettingsServiceHandlerOptions.authorize` and `CreateAiSettingsHandlerOptions.authorize` return type to `MaybePromise<Ctx | null | undefined>`.
  - Change shared `settingsHandler` gate at line 220 from `if (authorized === null)` to `if (authorized === null || authorized === undefined)`. Covers `createAiSettingsHandler` and both handlers from `createAiSettingsLadderHandlers` (`ladder`, `models`).
- `src/server/features/chat.ts` & `src/server/features/settings.ts`:
  - Add an internal `hasAuthorize: boolean` flag on `FeatureMountEnv` (in `src/server/features/internal.ts` / `src/server/create-pelen-server.ts`, not exported publicly) indicating whether server-level `authorize` is configured.
  - When `env.hasAuthorize` is `true`, pass `authorize: (req) => env.ctxOf(req) as Ctx` to the inner standalone handlers (the outer composer already ran `authorize` once and rejected `null | undefined` with 401, so `env.ctxOf(req)` returns the pre-resolved context without calling server `authorize` twice).
  - When `env.hasAuthorize` is `false` (open server), omit `authorize` on the inner standalone handlers so they run open with `ctx = undefined` without triggering the new `undefined -> 401` guard.
- `src/server/chat-route.ts`:
  - Change line 94 from `authorize: () => ctx as Ctx` to `...(ctx !== undefined ? { authorize: () => ctx as Ctx } : {})`. Thus both open servers (`authorize` omitted) and `public: true` `chatRoute`s (where outer `ctx === undefined`) work seamlessly, while authenticated `chatRoute`s forward `ctx` to `createChatHandler`.
- Audit confirmation: `src/system/server/http.ts`, `src/system/server/types.ts`, `src/eval/server/sse.ts`, `src/rpc/server/routers/eval.ts` intentionally document `undefined` as allow for boolean/void permission callbacks and are left unchanged.
- `CHANGELOG.md`: Remove the `#120` Known Issue bullet at line 58.

### `#123` & `#127` — `createOriginGuard` `allowedHosts` & Runtime Options Validation
- `src/server/types.ts`:
  - Add `allowedHosts?: readonly string[];` to `PelenCsrfOptions` with complete TSDoc (exact hostname or `host:port`, IPv4, bracketed IPv6, case-insensitive hostnames, no wildcards/schemes/paths/userinfo, enforced on all methods including GET/HEAD/OPTIONS, `X-Forwarded-Host` never trusted, empty array rejects all requests).
- `src/server/origin-guard.ts`:
  - Runtime options validation in `createOriginGuard(options)`:
    - If `options === false`, return `() => true`.
    - If `options === undefined`, treat as `{}`.
    - Otherwise verify `isPlainObject(options)`: `typeof options === "object" && options !== null && !Array.isArray(options) && (Object.getPrototypeOf(options) === Object.prototype || Object.getPrototypeOf(options) === null)`. If not, throw `new TypeError("Invalid Origin Guard options: expected false, undefined, or a plain options object.")`.
    - Also ensure `createPelenServer` passes `opts.csrf` directly to `createOriginGuard(opts.csrf)` without coercing invalid values.
  - `normalizeAllowedHosts(list)`:
    - Must be an `Array` (throw `TypeError` otherwise).
    - Snapshot entries into an immutable matcher structure (`hostOnly: Set<string>` and `hostWithPort: Set<string>`).
    - For each entry:
      - Must be a non-empty string with no leading/trailing whitespace, no `BAD_HOST_CHARS` (whitespace, `/`, `\`, `?`, `#`, `@`), no wildcard `*`, no scheme `://`.
      - Parse via `new URL(`http://${entry}`)` (rejecting if `url.username || url.password || url.pathname !== "/" || url.search || url.hash`).
      - Distinguish explicit port vs host-only on the raw entry:
        - Bracketed IPv6: `^\[[^\]]+\](?::(\d+))?$` (if `:` present after `]`, port must be digits `1..65535`, no leading `+`/`-`/empty port; note `new URL` strips default port `80` from `url.port`, so parse the raw explicit port directly and validate `1 <= port <= 65535`!).
        - Hostname / IPv4: `^([^:]+)(?::(\d+))?$` (reject bare unbracketed IPv6 with multiple colons, empty port `"host:"`, port `0`, or port `> 65535`).
      - Normalize hostname via `url.hostname.toLowerCase()` (handles IPv6 canonicalization and lowercase ASCII/punycode).
      - If explicit port given: store `${normalizedHostname}:${port}` in `hostWithPort`.
      - If no port given: store `normalizedHostname` in `hostOnly`.
  - `requestHostAllowed(req, allowedHosts)`:
    - Parse `target = new URL(req.url)`. Compute effective request hostname (`target.hostname.toLowerCase()`) and effective port (`target.port || (target.protocol === "https:" ? "443" : target.protocol === "http:" ? "80" : "")`).
    - If `Host` header is present:
      - Trim and validate non-empty, no `BAD_HOST_CHARS`, parse `hostUrl = new URL(`${target.protocol}//${host}`)`, verify no userinfo/path/query/hash, and require `hostUrl.host === target.host` (rejecting mismatched/spoofed `Host` headers!).
    - Match if `allowedHosts.hostOnly.has(hostname)` OR (effectivePort !== "" && `allowedHosts.hostWithPort.has(`${hostname}:${effectivePort}`)`).
  - Request decision order in `createOriginGuard`:
    1. `options === false` -> allow.
    2. If `allowedHosts !== undefined`: if `!requestHostAllowed(req, allowedHosts)` -> return `false` (applies to **all** HTTP methods, including GET, HEAD, OPTIONS!).
    3. If `!isUnsafeMethod(req.method)` -> return `true`.
    4. Existing `allowedOrigins`, `Sec-Fetch-Site`, absent `Origin`, `"null"` `Origin`, and `originMatchesHost` rules unchanged.
  - Update TSDoc on `OriginGuard` and `createOriginGuard` to document `allowedHosts` and remove the "planned follow-up" note.

### `#125` — Starter App `vite.config.ts` `server.cors: false`
- `templates/app/vite.config.ts`: update `server: { host: "127.0.0.1", cors: false }`.
- Run `npm run template:write` to regenerate `src/cli/template.ts`.
- `tests/cli/template-sync.test.ts`: add an assertion that `templates/app/vite.config.ts` (and the generated template entry in `src/cli/template.ts`) contains `cors: false`.

### `#126` — Segment-Wise Decoded `basePath` in `relativePath`
- `src/server/route-pattern.ts`:
  - Update `relativePath(pathname: string, basePath: string): string | null`:
    - If `basePath === ""`: return `pathname`.
    - If `!pathname.startsWith("/")`: return `null`.
    - Split `baseSegments = basePath.slice(1).split("/")` and decode each with `decodeSegment` (if any returns `null`, return `null`).
    - Split `pathSegments = pathname.slice(1).split("/")`.
    - If `pathSegments.length < baseSegments.length`: return `null`.
    - For `i = 0 .. baseSegments.length - 1`:
      - Decode `pathSeg = decodeSegment(pathSegments[i]!)`.
      - If `pathSeg === null || pathSeg !== baseSegments[i]`: return `null`.
    - If `pathSegments.length === baseSegments.length`: return `"/"`.
    - Otherwise return `"/" + pathSegments.slice(baseSegments.length).join("/")` (preserving original percent-encoding of the unmatched remainder, including trailing slash e.g. `relativePath("/api/", "/api") === "/"` and `relativePath("/caf%c3%a9/chat/%252F", "/caf%C3%A9") === "/chat/%252F"`).
    - Edge check: `relativePath("/api/", "/api")`: `pathSegments` is `["api", ""]`, `baseSegments` is `["api"]`, remainder slice is `[""]`, `"/" + [""].join("/") === "/"`! Wait: previously `relativePath("/api/", "/api")`: `"/api/".startsWith("/api/")` was `true`, `"/api/".slice(4)` was `"/"`! Identical!
    - Edge check: `relativePath("/apix/chat", "/api")`: `pathSegments[0]` is `"apix"` !== `"api"` -> `null`. Identical!
    - Edge check: `relativePath("/caf%c3%a9/chat", "/caf%C3%A9")`: `decodeSegment("caf%c3%a9") === "café" === decodeSegment("caf%C3%A9")` -> `"/chat"`!

### `#144` — Align `AiSettingsPanel` & `FallbackLadderEditor` on Overlapping Writes
- `src/ui/ai/create-ai-settings.ts`:
  - Add `let snapshotVersion = 0;` incremented inside `commitWrite` so `runRefresh` checks `versionAtStart === snapshotVersion` (instead of only `writeAtStart === committedWriteSeq`), ensuring merged commits also invalidate stale in-flight GETs without advancing `committedWriteSeq` past an even-newer pending write.
  - In `ladder.save(input, callerSignal)` accept callback:
    - Validate `isAiSettingsSnapshot(data)`.
    - If `myWriteSeq > committedWriteSeq`:
      - `const result = { ...data };`
      - `ladderResults.add(result);`
      - `commitWrite(result, myWriteSeq);`
      - `return result;`
    - Else (`myWriteSeq <= committedWriteSeq`, a faster write committed while `ladder.save` was in flight):
      - `const current = snapshot();`
      - If `current !== undefined && current.ladderSettings !== undefined && data.ladderSettings !== undefined && current.ladderSettings.revision === input.expectedRevision && data.ladderSettings.revision !== input.expectedRevision`:
        - Merge the newly saved ladder onto `current`:
          ```ts
          const merged: AiSettingsSnapshot = {
            ...current,
            ladder: data.ladder,
            ladderSettings: data.ladderSettings,
            effective: current.override === null ? data.effective : current.effective,
          };
          ```
        - `ladderResults.add(merged);`
        - `commitWrite(merged, committedWriteSeq);`
        - `return merged;`
      - If `current !== undefined`:
        - `const aligned = { ...current };`
        - `ladderResults.add(aligned);`
        - `return aligned;`
      - Fallback (if `current === undefined`): commit and return `{ ...data }` registered in `ladderResults`.

### `#145` — Client Disconnect `AbortError` in AI Settings Handlers
- `src/chat/server/ai-settings.ts`:
  - Import `isAbortError` from `./tool-loop.js`.
  - Add helper:
    ```ts
    function isClientDisconnect(req: Request, error: unknown): boolean {
      return req.signal.aborted && (isAbortError(error) || error === req.signal.reason);
    }
    ```
  - Add helper `abortedResponse()`: `new Response(null, { status: 499, headers: { "cache-control": "no-store" } })`.
  - In `settingsHandler`:
    - After authorization succeeds (and before `respond`), if `req.signal.aborted`, return `abortedResponse()` (do not invoke `respond` or `onError`).
    - In the `respond` `catch (error)` block (and in `authorize`'s `catch` if `isClientDisconnect(req, error)`): if `isClientDisconnect(req, error)`, return `abortedResponse()` without calling `report(error, ctx)`.
    - Also in `createAiSettingsHandler`'s non-service-backed `GET`/`DELETE` `catch (error)` at line 298: if `isClientDisconnect(req, error)`, return `abortedResponse()` without calling `report(error)`.
    - In `readJsonBody`: if `readBody` throws and `isClientDisconnect(req, error)` is true, return `abortedResponse()` without calling `report(error)` or returning 400.

### `#148` — Provider-Qualified `aria-label` on `Refresh models` Buttons
- `src/ui/ai/fallback-ladder-editor.tsx:372-374`:
  - Add `aria-label={`Refresh models for ${providerName(provider)}`}` to the Refresh models `<Button>`.
- `tests/ui/fallback-ladder-editor.test.tsx:270`:
  - Update query to `getByRole("button", { name: "Refresh models for OpenAI" })` (matching the provider label) and add an assertion verifying distinct accessible names across multiple providers.

### `#149` — Anthropic `listModels` Early Break Before `last_id` Validation
- `src/ai/transports/anthropic-messages.ts:1274`:
  - Change `if (payload.has_more !== true) break;` to:
    `if (payload.has_more !== true || page === 9 || itemCount >= 1_000) break;`
  - Thus when the 10th page (`page === 9`) or the 1,000-item cap (`itemCount >= 1_000`) is reached, `listModels` returns the collected capped results cleanly without throwing `PelenError("invalid_output")` on a missing/non-string `last_id`. Intermediate pages with `has_more === true` and missing/invalid `last_id` still throw `invalid_output`.

### `#91` — `protectedStore.get()` `wellFormed` Guard
- `src/ai/router/router.ts:84-88`:
  ```ts
  async get(key) {
    let stored: Cooldown | undefined;
    try {
      const raw: unknown = await external.get(key);
      if (raw !== undefined) {
        if (wellFormed(raw)) stored = raw;
        else emit({ type: "cooldown-store-error", operation: "get" });
      }
    } catch { emit({ type: "cooldown-store-error", operation: "get" }); }
    return longer(await local.get(key), stored, clock.now());
  },
  ```
- Matches `protectedStore.list()`'s `wellFormed` + `cooldown-store-error` behavior identically; `undefined` remains a clean miss; `null` or malformed objects emit `cooldown-store-error` (`operation: "get"`) and safely fall back to `local.get(key)`.

### `#94` — `attemptRecorder().clear()` In-Flight Isolation
- `src/testing/trace.ts`:
  - Add `generation: number` to `RecorderInternals` (initial `0`) and `readonly generation: number` to `TraceState` (set to `internals.generation` in `open()`).
  - In `clear()`:
    ```ts
    clear() {
      internals.generation += 1;
      internals.calls.length = 0;
      internals.unattributed.length = 0;
    }
    ```
    (Do NOT clear `internals.inFlight`!)
  - In `record(event)`:
    ```ts
    const record = (event: RouterEvent): void => {
      if (internals.inFlight.size === 1) {
        const only = internals.inFlight.values().next().value!;
        if (only.generation === internals.generation) apply(only, event, internals.now());
        return;
      }
      if (internals.inFlight.size > 0) {
        let hasCurrent = false;
        for (const state of internals.inFlight) {
          if (state.generation === internals.generation) { hasCurrent = true; break; }
        }
        if (!hasCurrent) return;
      }
      internals.unattributed.push(event);
    };
    ```
  - When a pre-clear call settles (`succeed`, `failWith`, stream abort), it deletes itself from `internals.inFlight` and never adds anything to `internals.calls`.

### `#95` — `createTestRouter` Implicit Usage Ledger Status Parity
- `src/ai/usage/ledger.ts`:
  - Add internal (not exported from `src/ai/index.ts`) WeakSet + `markImplicitUsageLedger(ledger: UsageLedger): void` and `isImplicitUsageLedger(ledger: UsageLedger): boolean`.
- `src/ai/router/router.ts:436`:
  - Import `isImplicitUsageLedger` from `../usage/ledger.js`.
  - Change `exposeEmptyUsage` to:
    `const exposeEmptyUsage = (config.usage !== undefined && !isImplicitUsageLedger(config.usage)) || config.budget !== undefined;`
- `src/testing/rig.ts:93`:
  - Import `markImplicitUsageLedger` from `../ai/usage/ledger.js`.
  - When `usageOption === undefined`, create `const usage = recordingUsageLedger(); markImplicitUsageLedger(usage);`.
  - When `usageOption !== undefined`, use `usageOption` directly (NOT marked implicit).

### `#97` — `scriptedJudge` `RoutesExhaustedError` Parity
- `src/testing/eval.ts`:
  - Import `RoutesExhaustedError` from `../ai/errors.js` and `DEFAULT_ROUTING_POLICY` from `../ai/config.js` (leaf imports only, zero barrel imports).
  - Track `let outcomeEntry = false;` when `isScriptOutcome(entry)` is true.
  - In `catch (error)`:
    - If `call.outcome === "pending"`, set `call.outcome = "error"`.
    - Run `checkDeadline(deadline, signal, route)` first (preserves caller `aborted` and request-level `timeoutMs` throwing `PelenError("aborted" | "timeout", { route })`).
    - If `outcomeEntry && error instanceof PelenError && DEFAULT_ROUTING_POLICY.fallbackOn.includes(error.code)`:
      throw `new RoutesExhaustedError([{ route, outcome: "failed", code: error.code }])`.
    - Otherwise `throw error`.
  - Update TSDoc on `scriptedJudge` and `site/content/testing.md` to confirm `fail.*` fallback outcomes throw `RoutesExhaustedError` matching `Router.completeObject()`.

### `#106` — `KNOWN_MODELS_STALE` Warning in Default `docs:check`, Error in `--live`
- `scripts/lib/docs-sync/index.d.mts`: add `readonly live?: boolean;` to `DocsSyncContext` (and `CreateContextOptions`).
- `scripts/lib/docs-sync/index.mjs`: propagate `live: Boolean(opts.live)` in `createRepoContext(root, opts)` (default `false`).
- `scripts/docs-check.mjs`: pass `...(values.live ? { live: true } : {})` alongside `now` to `createContext`.
- `scripts/lib/docs-sync/gates/model-ids.mjs:123`: change `severity: "error"` on `KNOWN_MODELS_STALE` to `severity: ctx.live ? "error" : "warning"`.
- Verify `.github/workflows/ci.yml` (`docs:check --format github`, non-live -> warning only, exit 0) and `.github/workflows/docs-drift.yml` (`docs:check --json --live`, live -> error, exit 1, captured by `docs-drift-report.mjs`).

## Documentation, TSDoc & Changelog Updates

- `CHANGELOG.md`: Remove the `#120` Known Issue bullet; add concise Unreleased entries for the security/correctness fixes if appropriate (matching existing `CHANGELOG.md` structure).
- `src/server/types.ts` & `src/server/origin-guard.ts`: TSDoc for `PelenCsrfOptions.allowedHosts`, all-method enforcement, and runtime options shape `TypeError`.
- `src/chat/server/handler.ts`, `src/chat/server/sessions-handler.ts`, `src/chat/server/ai-settings.ts`: TSDoc noting configured `authorize` rejects both `null` and `undefined` with 401 and client disconnect aborts do not invoke `onError`.
- `src/testing/rig.ts`, `src/testing/trace.ts`, `src/testing/eval.ts`: TSDoc for `createTestRouter` status parity, `attemptRecorder().clear()` in-flight isolation, and `scriptedJudge` `RoutesExhaustedError` wrapping.
- `site/content/server.md`: Document `allowedHosts` DNS rebinding defense (all methods, exact host/port, proxy caveat) and replace the "Validate allowed hosts at your proxy" workaround note cleanly.
- `site/content/chat.md`: Note configured `authorize` rejects both `null` and `undefined`.
- `site/content/testing.md`: Align `createTestRouter` status parity and `scriptedJudge` `RoutesExhaustedError` behavior.
- `skills/pelen-chat/SKILL.md` & `skills/pelen-testing/SKILL.md`: Synchronize Origin Guard `allowedHosts`, standalone `authorize` `null`/`undefined`, and `scriptedJudge`/`createTestRouter` claims, then regenerate `src/skills/data.ts` if `skills/` changed (`npm run build:skills` or existing generator).

## Testing & Verification Strategy

Every behavior change follows strict TDD (`tester` writes failing regression tests first -> verifies red -> `implementer` implements minimal fix -> verifies green -> commits tests + implementation together -> T3 Stage 1 spec review + Stage 2 quality review).

1. `#120`: `tests/chat/server/handler.test.ts`, `tests/chat/server/sessions-and-engine.test.ts`, `tests/chat/server/ai-settings.test.ts`, `tests/chat/server/ai-settings-ladder.test.ts`, `tests/server/auth.test.ts`, `tests/server/feature-auth.test.ts` — sync & async `undefined` from `authorize` returns 401 without calling store/router/service; omitted `authorize` and `public: true` `chatRoute` still succeed.
2. `#123` & `#127`: `tests/server/origin-guard-edges.test.ts`, `tests/server/csrf.test.ts`, `tests/server/composer-edges.test.ts` — `allowedHosts` on GET/HEAD/OPTIONS/POST, host-only vs explicit port, default ports 80/443, IPv6 `[::1]`, case insensitivity, mismatched `Host` header, empty array, snapshot immutability, invalid entries throwing `TypeError`; invalid `options` (`null`, `true`, `[]`, `"x"`, `123`, `new Date()`) throwing `TypeError`, while `undefined`, `false`, `{}`, `Object.create(null)` succeed.
3. `#125`: `tests/cli/template-sync.test.ts` — asserts `cors: false` in `templates/app/vite.config.ts` and generated `src/cli/template.ts`.
4. `#126`: `tests/server/route-pattern-edges.test.ts` — lowercase vs uppercase hex percent-escapes (`/caf%c3%a9/chat` vs `/caf%C3%A9`), exact basePath match, trailing slash, partial prefix rejection (`/apix`), malformed percent-escape, encoded separator `%2F`, `.`/`..`, and preserved encoded remainder (`%252F`).
5. `#144`: `tests/ui/ai-settings.test.tsx` and/or `tests/ui/fallback-ladder-editor.test.tsx` — overlapping `ladder.save` (starting first, advancing `rev-1 -> rev-2`) and faster Model Override write (finishing first at `rev-1`), asserting BOTH `AiSettingsPanel` (`controller.snapshot()`) and `FallbackLadderEditor` converge on `rev-2` with the override preserved; plus stale-response case keeping both aligned on `rev-2`.
6. `#145`: `tests/chat/server/ai-settings-ladder.test.ts` & `tests/chat/server/ai-settings.test.ts` — client disconnect `AbortError` (and pre-aborted `req.signal`) during `ladder.save`, `models`, and settings requests returns 499 (`cache-control: no-store`) and does NOT call `onError`; internal `AbortError` while `req.signal.aborted === false` STILL calls `onError` and returns 500.
7. `#148`: `tests/ui/fallback-ladder-editor.test.tsx` — provider-qualified accessible names `"Refresh models for OpenAI"`, `"Refresh models for Anthropic"` on multi-provider ladders.
8. `#149`: `tests/ai/transports/anthropic-messages.test.ts` — `has_more: true` without `last_id` on page 10 (`page === 9`) and at 1,000 items returns capped models without throwing; intermediate page with `has_more: true` and missing `last_id` still throws `invalid_output`.
9. `#91`: `tests/ai/router/hooks.test.ts` — `external.get()` returning `null` or malformed object emits `cooldown-store-error` (`operation: "get"`), does NOT throw `TypeError`, and preserves local cooldown protection.
10. `#94`: `tests/testing/trace.test.ts` — `clear()` during an in-flight call prevents late events from that call from being attributed to a subsequent call or polluting post-clear `unattributed`, while the post-clear call records cleanly.
11. `#95`: `tests/testing/rig.test.ts` — `createTestRouter` without `usage`/`budget` omits `usage` on `router.status()` before calls, populates it after calls, retains `t.usage.records`, and exposes empty `usage` when `options.usage` or `options.budget` is explicitly provided.
12. `#97`: `tests/testing/eval.test.ts` — `fail.rateLimited()`, `fail.unavailable()`, `fail.timeout()` throw `RoutesExhaustedError` with attempt metadata matching `Router.completeObject()`, while caller abort, request `timeoutMs`, `invalid_output`, `invalid_request`, `PelenScriptError`, and raw `Error` entries keep their exact existing behavior.
13. `#106`: `tests/docs-sync/model-ids.test.ts` & `tests/docs-sync/cli.test.ts` — `KNOWN_MODELS_STALE` is `"warning"` (exit 0) in default mode and `"error"` (exit 1) when `live: true` / `--live`.

**Full verification matrix:**
`npm run template:write`, `npm run typecheck`, `npm run lint`, `npm run build`, `npm run test`, `npm run docs:coverage`, `npm run docs:check`, `npm run verify:package`, `npm run test:runtimes`, `npm run site:build`.
