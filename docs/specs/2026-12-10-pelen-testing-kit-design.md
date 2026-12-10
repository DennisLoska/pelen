# `@pelen/kit/testing`: first-class test kit (issue #86)

auto-approve: true ("The user has pre-approved all designs, specs and plans for this issue", /home/dennis/work/pelen-dx/PROTOCOL.md)

Status: approved (auto-approved). Risk tier: T3. Draft: designer seat (claudeAgent/claude-opus-5-5), applied and reviewed by the driver.

## Problem

pelen's core value is quota-aware fallback routing, but consumers cannot easily test their own fallback setup. Only the chat client ships test helpers (`scriptedTransport`). Users hand-write transports to simulate 429 + Retry-After, timeouts, auth failures, policy refusals, stream cuts and invalid structured output. There is no fake clock for cooldown expiry, no recording usage ledger and no way to assert which routes were attempted and why. Server seams (`createChatEngine`, `ChatSessionStore`, `SystemProbe`, `EvalStore`, scorers) have no published fakes.

## Goal

A small, framework-agnostic `@pelen/kit/testing` Entry Point that makes every pelen seam deterministic, runs on Node, Bun and Deno, and exercises the *real* router (no router mocks).

## Approaches considered

- **A. Fakes only, framework fake timers for time.** Zero core diff, but `vi.setSystemTime` is framework-specific (no Deno, partial bun), cooldowns/status/protected memory only agree through a patched global, and no success-path trace. Rejected.
- **B. Small `Clock` seam in core + kit built on public seams (chosen).** `RouterConfig.clock` (`now` + optional `sleep` for retry backoff), `now` options on `memoryCooldownStore` and `memorySessionStore` (~60 core lines). Scripted providers are real `custom()` transports that throw real `PelenError`s. Attempt trace comes from `hooks.onEvent` plus a router wrapper registry. Assertions are framework-free. Deterministic on every runtime, minimal overlap with #87.
- **C. Trace in core result types** (`Completion.attempts`, `RouterEvent.callId`). Exact under concurrency, but changes public `ai` types and touches every success/failure path in `router.ts` (heavy #87 overlap). Deferred to a follow-up issue.

## Assumptions (derived under auto-approve)

- The issue text is the requirement source; out-of-scope ideas become follow-up issues.
- When `fallback` is omitted, the ladder is provider order.
- `custom()` providers are always configured, so `unconfigured` skips are not scriptable; `fail.auth()` covers credential failures.
- Deadlines (`deadline.ts`) stay on real monotonic time; timeouts are tested with `fail.timeout()` (instant) or `fail.hang()` + a small real `timeoutMs`.
- `router.ts:1` (`node:crypto`) and `eval/server/stores/helpers.ts:1` (`node:crypto`) are #87's to fix; the kit allowlists the router edge and the three transitive `src/ai/providers/credentials.ts` edges (`node:fs/promises`, `node:os`, `node:path`) and never value-imports the eval memory store.
- `npm run test` stays Vitest-only; non-Vitest runners run via `npm run test:runtimes` locally and in a dedicated CI job.

## Design

### Module layout (`src/testing/`)

| File | Responsibility |
| --- | --- |
| `index.ts` | Barrel (the Entry Point) |
| `clock.ts` | `testClock()`, `TestClock`, `TEST_EPOCH_MS` |
| `outcomes.ts` | `reply.*` / `fail.*` builders, branded `ScriptOutcome` |
| `provider.ts` | `scriptedProvider`, `scriptedModel`, `ScriptedProvider`, `ScriptedCall`, `PelenScriptError` |
| `trace.ts` | `attemptRecorder()`, `traceRouter()`, WeakMap trace registry, `CallTrace`, `AttemptRecord`, `collectStream()` |
| `assert.ts` | `expectRoutes()`, `RouteAssertions`, `PelenAssertionError`, trace pretty-printer |
| `stores.ts` | `inspectableCooldownStore`, `recordingUsageLedger`, `testSessionStore`, `sequentialIds`, `recordingEvalStore` |
| `system.ts` | `scriptedSystemProbe`, `systemSnapshot` |
| `eval.ts` | `scriptedScorer`, `scriptedJudge` |
| `chat.ts` | `runChatTurn`, `readChatEvents` |
| `rig.ts` | `createTestRouter` |

Import rules: `src/testing` value-imports only leaf modules: `../ai/router/router.js`, `../ai/errors.js`, `../ai/cooldowns/memory.js`, `../ai/usage/memory-ledger.js`, `../ai/providers/custom.js` (or builds the custom config itself), `../chat/sse.js`, `../chat/server/handler.js`, `../chat/server/stores/memory.js`; type-only from `../ai/types.js`, `../chat/protocol.js`, `../system/index.js`, `../system/server/types.js`, `../eval/index.js`, `../eval/server/stores/types.js`, `../eval/server/scorers/types.js`. Never `src/ai/index.ts` (pulls `node:fs`), never value imports of the `system/server` or `eval/server` barrels or `eval/server/stores/memory.js`, never `node:*`, `rpc`, `ui`, `themes`, `skills` or external packages.

### Core seam (about 60 lines)

`src/ai/types.ts`:

```ts
/** Time source for the Router. */
export interface Clock {
  /** Current wall-clock time in Unix epoch milliseconds. */
  now(): number;
  /** Optional; resolves after `ms`, settles early when `signal` aborts. Used only for retry backoff. */
  sleep?(ms: number, signal: AbortSignal): Promise<void>;
}
export interface RouterConfig { /* existing */ clock?: Clock } // @default system clock (Date.now + setTimeout)
export interface RouterBuilder { /* existing */ clock(clock: Clock): RouterBuilder }
```

- `src/ai/config.ts`: snapshot copies `clock`; normalized config has `clock: Clock` (`SYSTEM_CLOCK` default); `PelenError("configuration")` when `clock.now` is not a function or `sleep` is present but not a function.
- `src/ai/builder.ts`: `.clock()` method.
- `src/ai/router/router.ts`: `active(entry, now)` / `longer(a, b, now)` take `now`; `protectedStore(external, emit, clock)` with local `memoryCooldownStore({ now: () => clock.now() })`; cooldown `until` uses `config.clock.now()`; retry backoff uses `clock.sleep` when present (else the existing `setTimeout` path); default store built with the clock; usage `timestamp: config.clock.now()`; `buildStatus` gets `now`. Avoid lines 1-2 and the `randomUUID` use (#87). `RequestRun` constructor signature unchanged.
- `src/ai/status.ts`: telemetry options gain `now?: () => number`; both `Date.now()` reads use it.
- `src/ai/cooldowns/memory.ts`: `memoryCooldownStore(options?: MemoryCooldownStoreOptions)` with `now?: () => number` (`@default Date.now`); type exported from `cooldowns/index.ts` and `ai/index.ts`.
- `src/chat/server/stores/memory.ts`: `MemorySessionStoreOptions.now?: () => number` (`@default Date.now`).

Through the clock: cooldown `until`, cooldown liveness, protected local memory, default memory cooldown store, `router.status()` cooldown filtering, usage timestamps, retry backoff. Real time: `Deadline`, `parseRetryAfter` / rate-limit header parsing, `fileCooldownStore` locks, SSE heartbeats, eval engine.

### Scripted outcomes

```ts
export interface ReplyOptions { usage?: Usage; finishReason?: FinishReason; reasoning?: string }
export const reply: {
  text(text: string, options?: ReplyOptions & { chunkSize?: number }): ScriptOutcome;      // chunkSize @default Infinity
  stream(chunks: readonly (string | StreamChunk)[], options?: ReplyOptions): ScriptOutcome;
  toolCalls(calls: readonly { name: string; arguments?: unknown; id?: string }[], options?: ReplyOptions & { text?: string }): ScriptOutcome;
  object(value: unknown, options?: ReplyOptions): ScriptOutcome;                          // text = JSON.stringify(value)
  invalidJson(raw?: string, options?: ReplyOptions): ScriptOutcome;                       // @default "{not json"
};
type StreamChunk = { reasoning: string } | { toolCall: { name: string; arguments?: unknown; id?: string } };
export const fail: {
  rateLimited(o?: { retryAfterMs?: number; status?: number }): ScriptOutcome;   // status @default 429
  unavailable(o?: { status?: number }): ScriptOutcome;                          // provider_unavailable, @default 503
  timeout(): ScriptOutcome;
  auth(o?: { status?: number }): ScriptOutcome;                                 // @default 401
  policy(o?: { status?: number }): ScriptOutcome;                               // @default 400
  invalidOutput(): ScriptOutcome;
  streamCut(partial?: string | readonly string[], o?: { code?: ErrorCode }): ScriptOutcome; // @default "partial", provider_unavailable
  hang(): ScriptOutcome;                                                        // settles only when the attempt signal aborts
  error(error: unknown): ScriptOutcome;                                         // PelenError, ErrorCode or arbitrary value
};
```

Every outcome renders for both `complete()` and `stream()`. Outcomes are frozen, branded plain objects. Failures throw real `PelenError(code, { status, retryAfterMs })`, so ADR 0002 classification runs for real. Stream cut: any emitted event commits the stream, so `streamCut("partial")` records the failure (cooldown when in `cooldownOn`) and rethrows without fallback; `streamCut([])` fails before commit and falls back. `invalid_output` is modeled faithfully via `reply.invalidJson()` or `reply.object(x)` rejected by the caller's schema (ADR 0003); `fail.invalidOutput()` covers transports that raise it and proves `canFallback` refuses to fall back.

### Scripted providers

```ts
export type Script = readonly ScriptOutcome[] | ((call: ScriptedCallInfo) => ScriptOutcome);
export interface ScriptedProviderOptions extends Omit<SharedProviderConfig, "id" | "defaultModel" | "models" | "fetch"> {
  defaultModel?: string;                          // @default first scriptedModel id, else "test-model"
  models?: readonly ScriptedModel[];
  whenExhausted?: "throw" | "repeat-last";        // @default "throw"
}
export function scriptedProvider(id: ProviderId, script?: Script, options?: ScriptedProviderOptions): ScriptedProvider;
export function scriptedModel(model: string, script: Script, definition?: Partial<ModelDefinition>): ScriptedModel;
export interface ScriptedProvider extends CustomProviderConfig {
  readonly calls: readonly ScriptedCall[];
  readonly remaining: number;
  readonly violations: readonly PelenScriptError[];
  enqueue(...outcomes: ScriptOutcome[]): void;
  assertConsumed(): void;                         // throws PelenAssertionError
}
export interface ScriptedCall {
  readonly index: number; readonly method: "complete" | "stream"; readonly route: Route;
  readonly request: Readonly<CompletionRequest>;  // signal stripped, structuredClone, deep-frozen (shallow fallback, cloned:false)
  readonly headers: Readonly<Record<string, string>>;
  readonly outcome: string;                       // outcome kind
  readonly aborted: boolean;
}
export class PelenScriptError extends Error { /* name "PelenScriptError", providerId, route */ }
```

`scriptedModel` is a per-model queue that also feeds `models`/`listModels`. A model without its own queue uses the provider queue. Exhausting a script with `"throw"` records a `PelenScriptError` in `violations` (the router masks non-PelenErrors as `internal`); the rig resurfaces it.

### Attempt trace and assertions

`attemptRecorder()` supplies `RouterHooks` (chaining user hooks); `traceRouter(router, recorder)` wraps `complete`, `stream`, `completeObject`. Each wrapped call opens a `CallTrace`, collects its `RouterEvent`s, and registers its result (Completion, StructuredCompletion and `.completion`, stream finish event, wrapped stream iterable, `CollectedStream`, thrown error) in a module WeakMap. Events arriving while more than one call is in flight mark all overlapping traces `concurrent: true` and go to `recorder.unattributed`; `expectRoutes` on a concurrent trace throws a `PelenAssertionError` explaining the alternatives (sequential awaits, `provider.calls`, `RoutesExhaustedError.attempts`).

```ts
export type AttemptRecord =
  | { route: Route; outcome: "succeeded"; attempt: number }
  | { route: Route; outcome: "failed"; code: ErrorCode; attempt: number }
  | { route: Route; outcome: "skipped"; reason: "unconfigured" | "cooldown" | "budget" };
export interface CallTrace {
  readonly id: number; readonly method: "complete" | "stream" | "completeObject";
  readonly attempts: readonly AttemptRecord[]; readonly cooldowns: readonly Cooldown[];
  readonly fallbacks: readonly FallbackEvent[]; readonly startedAt: number;
  readonly status: "pending" | "succeeded" | "failed"; readonly error?: { code: ErrorCode };
  readonly concurrent: boolean;
}
export interface AttemptRecorder {
  readonly hooks: RouterHooks; readonly calls: readonly CallTrace[]; readonly unattributed: readonly RouterEvent[];
  last(): CallTrace; clear(): void;
}
export function attemptRecorder(options?: { hooks?: RouterHooks; now?: () => number }): AttemptRecorder;
export function traceRouter(router: Router, recorder: AttemptRecorder): Router;
export function collectStream(stream: AsyncIterable<StreamEvent>): Promise<CollectedStream>;

export function expectRoutes(source: TraceSource): RouteAssertions;
export interface RouteAssertions {
  readonly trace: CallTrace;
  toHaveAttempted(routes: readonly RouteMatcher[]): this;      // routes reaching a transport, consecutive repeats collapse
  toHaveAttemptedTimes(route: RouteMatcher, times: number): this;
  toHaveSkipped(route: RouteMatcher, reason?: "unconfigured" | "cooldown" | "budget"): this;
  toHaveFailedWith(route: RouteMatcher, code: ErrorCode): this;
  toHaveSucceededOn(route: RouteMatcher): this;
  toHaveSetCooldown(providerOrKey: string, expected?: { reason?: Cooldown["reason"]; forMs?: number }): this;
  toHaveExhaustedRoutes(): this;
  readonly not: Pick<RouteAssertions, "toHaveAttempted" | "toHaveSkipped" | "toHaveFailedWith" | "toHaveSucceededOn" | "toHaveSetCooldown">;
}
export class PelenAssertionError extends Error { /* name, actual, expected, operator, showDiff: true */ }
```

`TraceSource`: a `CallTrace`, any registered result or thrown error, a `RoutesExhaustedError` from any router (from `.attempts`), or an array of `AttemptRecord | AttemptFailure`. Unknown values throw `PelenAssertionError("no attempt trace recorded for this value; use createTestRouter() or traceRouter()")`. Route matchers: `"openai"` (provider, any model), `"openai/gpt-5"` (split at the first `/`), or a `Route` object. Failure messages print expected vs actual ladders plus a numbered trace table; `actual`/`expected`/`showDiff` give rich diffs in Vitest/Jest with no dependency.

### Test rig

```ts
export interface TestRouterOptions extends Omit<RouterConfig, "providers" | "clock" | "cooldowns" | "usage"> {
  providers: readonly ProviderConfig[];
  clock?: TestClock;                         // @default testClock()
  cooldowns?: InspectableCooldownStore;      // @default inspectableCooldownStore({ now: clock.now })
  usage?: RecordingUsageLedger;              // @default recordingUsageLedger()
  strict?: boolean;                          // @default true: rethrow PelenScriptError instead of masked "internal"
}
export interface TestRouter {
  readonly router: Router; readonly clock: TestClock; readonly cooldowns: InspectableCooldownStore;
  readonly usage: RecordingUsageLedger; readonly trace: AttemptRecorder;
  provider(id: ProviderId): ScriptedProvider;
  verify(): void;                            // all scripts consumed, no violations, no pending calls
}
export function createTestRouter(options: TestRouterOptions): TestRouter;
```

The rig keeps production defaults (policy, timeouts, ladder). `strict` is the one deliberate difference and is opt-out.

### Clock and fakes

```ts
export const TEST_EPOCH_MS = 1_767_225_600_000; // 2026-01-01T00:00:00Z
export interface TestClock extends Required<Clock> {
  readonly now: () => number;                   // bound
  advance(ms: number): void; set(epochMs: number): void;   // RangeError on negative, non-finite, or backwards
  readonly sleeps: readonly number[]; readonly pendingSleeps: number;
}
export function testClock(options?: { start?: number; autoAdvance?: boolean }): TestClock; // @default TEST_EPOCH_MS, true
```

`autoAdvance: true`: `sleep(ms)` advances the clock and resolves on the next microtask. `false`: sleeps resolve when `advance`/`set` passes their wake time or the signal aborts.

| Seam | Fake | Builds on |
| --- | --- | --- |
| `CooldownStore` | `inspectableCooldownStore({ now?, seed?, failOn? })`: `writes`, `active()`, `clear()`, `failOn: { get?, set?, list? }` | `memoryCooldownStore({ now })` |
| `UsageLedger` | `recordingUsageLedger({ maxEntries? })`: `records`, `forProvider(id)`, `clear()` | `memoryUsageLedger` |
| `ChatSessionStore` | `testSessionStore({ now?, principal?, maxSessions? })`: the real `memorySessionStore` with `now` and `idFactory: sequentialIds("session")` (not a wrapper; keeps the engine's pinning WeakMap identity) | `memorySessionStore` |
| ids | `sequentialIds(prefix)` -> `prefix-1`, `prefix-2`, ... | new |
| `SystemProbe` | `scriptedSystemProbe(snapshots | fn, { whenExhausted = "repeat-last" })` with `calls`; `systemSnapshot(overrides?)` fixture (`timestamp: TEST_EPOCH_MS`) | types only |
| `EvalStore` | `recordingEvalStore(inner)`: plain object with one recording method per `EvalStore` method (`calls: { method, args }[]`, `resetCalls()`; stubs replaced by assignment or `vi.spyOn` mocks are not recorded); `inner` required (typically `memoryEvalStore()` from `@pelen/kit/eval/server`) until #87 removes `node:crypto` from eval store helpers | user store |
| `EvalScorerFn` | `scriptedScorer(results | fn, { whenExhausted = "repeat-last" })`: number -> result with that score, `Error` -> throws; records `calls` | new |
| `EvalJudgeRouter` | `scriptedJudge(outcomes)`: `Pick<Router, "completeObject">` + `calls`; values validated through `request.schema.validate` (ADR 0003), failures raise `PelenError("invalid_output")`; accepts plain values, `reply.object`, `reply.invalidJson`, `fail.*` | new |

### Chat end-to-end

```ts
export interface ChatTurnResult {
  readonly response: Response; readonly status: number; readonly events: readonly ChatEvent[];
  readonly text: string; readonly reasoning: string; readonly sessionId?: string;
  readonly done?: Extract<ChatEvent, { type: "done" }>; readonly error?: Extract<ChatEvent, { type: "error" }>;
}
export function runChatTurn<Ctx = undefined>(
  handler: ((req: Request) => Promise<Response>) | CreateChatHandlerOptions<Ctx>,
  request: ChatRequest,
  init?: { url?: string; headers?: HeadersInit; signal?: AbortSignal },   // url @default "http://pelen.test/chat"
): Promise<ChatTurnResult>;
export function readChatEvents(response: Response): Promise<ChatEvent[]>;  // createSSEParser + parseChatEvent, drops heartbeats
```

Uses the real `defaultRouterStreamAdapter` -> router -> scripted provider path, so fallbacks and committed stream cuts are asserted as client-visible events and can be fed into `reduceChat`.

### Error handling

Outcome failures are `PelenError`s. Script misuse is `PelenScriptError` (recorded, resurfaced by `strict` and `verify()`). Assertion failures are `PelenAssertionError`. Bad clock arguments throw `RangeError` synchronously. The kit never imports a test framework.

## Testing

- Vitest: `tests/testing/*.test.ts` covering clock, outcomes (both modes), provider (committed vs pre-commit cut, exhaustion, strict), trace (sequential, concurrent detection, stream, completeObject downgrade, RoutesExhaustedError), assertions (message snapshots), stores, chat, eval, system, rig, and the core clock seam (cooldown expiry, status filtering, usage timestamp, retry sleep, builder `.clock()`, configuration errors).
- Runtime conformance: `tests/runtimes/conformance.ts` (not a `*.test.ts`) exports `cases` and imports only `../../dist/testing/index.js`. Runners: `tests/testing/conformance.test.ts` (Vitest), `tests/runtimes/bun.runtime.test.mjs` (`bun:test`), `tests/runtimes/deno.runtime.test.mjs` (`Deno.test`). `npm run test:runtimes` builds and runs bun + deno. CI: a separate `testing-runtimes` job (setup-bun, setup-deno) so #87's matrix can absorb it later.
- Boundaries: `testing` area; no bare imports; allowed internal areas `testing, ai, chat, chat/server, system, system/server, eval, eval/server`; forbid `ai/index.js`, value imports of `system/server`/`eval/server` barrels and `eval/server/stores/memory.js`; a transitive-closure test from `src/testing/index.ts` asserting its `node:*` edges are a subset of the allowlist `{ src/ai/providers/credentials.ts -> node:fs/promises, src/ai/providers/credentials.ts -> node:os, src/ai/providers/credentials.ts -> node:path, src/ai/router/router.ts -> node:crypto }` (subset, not equality, so #87 can drop edges without touching the test; TODO #87: empty).
- TSDoc examples: every `@example` in `src/testing/**` compiles (test extracts fences and typechecks them).
- Docs drift: the docs ladder snippet lives in a runnable test and `site/content/testing.md` must contain it verbatim.

## Dogfood migration

1. `tests/ai/router/complete.test.ts` and `stream.test.ts` fallback, cooldown and stream-cut cases -> `scriptedProvider` + `testClock` + `expectRoutes` (`fakeTransport` stays for low-level transport contract tests).
2. `tests/ai/cooldowns/memory.test.ts` `vi.setSystemTime` -> `now` option.
3. `tests/ai/status.test.ts` cooldown filtering -> `RouterConfig.clock`.
4. `tests/ai/config.test.ts` `createStore()` -> `inspectableCooldownStore`.
5. `tests/eval/llm-judge.test.ts`, `scorers.test.ts` `makeMockRouter`, `store-targets-ingestion.test.ts` judge stubs -> `scriptedJudge` / `scriptedScorer`.
6. `tests/chat/server/fakes.ts` `readSSE` -> `readChatEvents`; 2-3 new end-to-end handler cases via `runChatTurn`.
7. `tests/system/system-server.test.ts` manual `nowMs` probes -> `scriptedSystemProbe` + `testClock`.

## Docs, skills, glossary, ADR, packaging

- `site/content/testing.md`: why, import, three-provider ladder (< 30 lines), outcome reference, fake clock (controlled vs real time), assertions + concurrency rule, stream cuts, structured output, chat end-to-end, seam fakes table, runners (Vitest, Jest, bun:test, Deno.test). Wire `DOC_ORDER`, `siteRoutes`, nav/Routes, `site/src/routes/testing.tsx`; cross-link from `ai.md` and `chat.md`.
- New skill `skills/pelen-testing/SKILL.md` (+ `SkillName`, generated data, `tests/skills` required facts); pointer from `skills/pelen-ai/SKILL.md`; mention in `skills/pelen/SKILL.md` index if it lists skills.
- GLOSSARY: Clock, Testing Kit, Test Clock, Scripted Provider, Scripted Model, Script Outcome, Stream Cut, Attempt Trace, Attempt Recorder, Test Router; cross-reference Scripted Transport.
- ADR 0014 "Testing Kit: deterministic seams, real routing, framework-free assertions".
- `package.json#exports["./testing"]`; `scripts/verify-package.mjs` required files, dist boundaries (no direct `node:*`, no UI/RPC peers in `dist/testing`), server smoke (ladder case) and typecheck consumers; `tests/public-api.test.ts` explicit list + snapshot; AGENTS.md 13 -> 14 Entry Points plus the `src/testing` invariant; README Entry Point list.

## Docs snippet (three-provider ladder with cooldown expiry)

```ts
import { test } from "vitest"; // or bun:test, Jest, Deno.test
import { createTestRouter, expectRoutes, fail, reply, scriptedProvider } from "@pelen/kit/testing";

const ask = { messages: [{ role: "user" as const, content: "hi" }] };

test("falls down the ladder, then recovers when the cooldown expires", async () => {
  const t = createTestRouter({ providers: [
    scriptedProvider("opencode-go", [fail.rateLimited({ retryAfterMs: 30_000 }), reply.text("go is back")]),
    scriptedProvider("openai", [fail.unavailable()]),               // 60s default cooldown
    scriptedProvider("anthropic", [reply.text("claude"), reply.text("claude again")]),
  ] });
  expectRoutes(await t.router.complete(ask)).toHaveAttempted(["opencode-go", "openai", "anthropic"])
    .toHaveFailedWith("opencode-go", "rate_limited").toHaveSucceededOn("anthropic");
  t.clock.advance(29_999);                                          // both cooldowns still active
  expectRoutes(await t.router.complete(ask)).toHaveSkipped("opencode-go", "cooldown").toHaveSucceededOn("anthropic");
  t.clock.advance(1);                                               // the 30s Retry-After has elapsed
  expectRoutes(await t.router.complete(ask)).toHaveSucceededOn("opencode-go");
  t.verify();
});
```

## Risks

- #87 rebase overlap (`router.ts`, boundaries, CI, AGENTS.md, public-api snapshot): router hunks avoid the `randomUUID` lines; boundary additions are new keys/blocks; CI is a separate job; the four-edge `node:*` allowlist (`router.ts -> node:crypto` plus the three `credentials.ts` edges) is the hand-off.
- Hook-based traces are exact only for non-overlapping calls; overlap is detected and reported, never mis-attributed.
- Deno resolution of `openai` from `node_modules` through `dist/testing` -> router: may need `--allow-env`/`--allow-read`/`nodeModulesDir`; fallback is bun-only with Deno tracked in #87.
- Coverage thresholds (lines 90 / branches 85) must hold with ~1,500 new lines.

## Success criteria

- `@pelen/kit/testing` ships with full TSDoc (`@example` on every factory), ADR 0014, tests under Vitest and at least one non-Vitest runner (bun and deno).
- Docs page shows a three-provider fallback ladder with cooldown expiry in under 30 lines.
- `npm run typecheck && npm run lint && npm run test && npm run verify:package && npm run site:build` green locally and in CI.

## Follow-ups (out of scope, filed as issues)

1. Core per-call Attempt Trace (`Completion.attempts` / `finish.attempts` / `RouterEvent.callId`) after #87.
2. Virtual-time Clock for Deadline and timeouts (timer scheduler seam).
3. Clock seam for `createEvalEngine` and `fileCooldownStore`.
4. Default inner store for `recordingEvalStore` once #87 lands.
5. HTTP-level recording fetch for built-in provider adapters; record/replay transcripts.
6. Optional matcher adapters (`expect.extend`) outside the framework-free core.
7. Seeded chaos provider; latency outcomes driven by the test clock.
8. RPC and Solid UI testing helpers.
