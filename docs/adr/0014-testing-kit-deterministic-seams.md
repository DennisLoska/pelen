# ADR-0014: Testing Kit: Deterministic Seams, Real Routing, Framework-Free Assertions

`@pelen/kit/testing` makes pelen deterministic by injecting a small core `Clock` seam and building every fake on public seams (`custom()` transports, `RouterHooks`, `CooldownStore`, `UsageLedger`, `ChatSessionStore`, `SystemProbe`, `EvalStore`, scorer and judge interfaces), so tests always exercise the real Router and assert through framework-free `PelenAssertionError`s.

**Status:** accepted

**Considered Options:**
- **Fakes only, with framework fake timers for time:** Rejected because `vi.setSystemTime` is Vitest-specific (no Deno, partial Bun), cooldowns, status and protected local memory would only agree through a patched global, and success paths would have no trace.
- **Attempt Trace in core result types (`Completion.attempts`, `RouterEvent.callId`):** Exact under concurrency, but it changes public `ai` types and touches every success/failure path in `router.ts` while #87 rewrites the same file. Deferred to a follow-up issue.
- **A small `Clock` seam in core plus a kit built on public seams (chosen):** `RouterConfig.clock` (`now` + optional `sleep`), `now` options on `memoryCooldownStore` and `memorySessionStore`, Scripted Providers that throw real `PelenError`s, Attempt Traces built from `hooks.onEvent` plus a Router wrapper registry, and assertions with `actual`/`expected`/`showDiff` and no test-framework import.

**Consequences:**
- Deadlines and timeouts stay on real monotonic time; tests use `fail.timeout()` or `fail.hang()` with a small `timeoutMs`. `scriptedJudge` mirrors the Router's request deadline on real time too (caller abort maps to `aborted`, `request.timeoutMs` to `timeout`) and parses answers with the Router's JSON extraction.
- Hook-based traces are exact only for non-overlapping calls; overlap is detected and `expectRoutes` refuses it rather than mis-attributing events. It equally refuses pending traces (undrained streams) and empty attempt arrays, and cooldown/exhaustion matchers refuse plain attempt arrays that cannot carry that information.
- Scripted Providers are identified by their Transport, so spread copies of a provider config stay tracked by the Test Router.
- `src/testing` value-imports only leaf modules; its transitive `node:*` closure (Router ids and provider credentials) is pinned by a boundary test until #87 removes it.
- The kit ships as its own Entry Point with no peers, verified under Vitest, `bun:test` and `Deno.test` against the built `dist/testing`.

**Spec deviations** (from `docs/specs/2026-12-10-pelen-testing-kit-design.md`):
- `TestClock.sleep(ms)` with a negative or non-finite `ms` returns a rejected promise (`RangeError`) instead of throwing synchronously, because `sleep` is the async `Clock.sleep` contract the Router awaits. `advance()`, `set()` and `testClock({ start })` still throw synchronously.
- `strict` mode resurfaces a `PelenScriptError` only when the call failed with an error the Router masked as `internal` on the violation's own route (a new, not yet surfaced violation); every other error is rethrown unchanged, and violations on calls that still succeeded are reported by `verify()`. This keeps genuine Router errors from being replaced by unrelated script misuse.
- `runChatTurn` caches the Chat Handler per options object (so multi-turn tests share the default session store); callers must not mutate that object after the first call. With an abort signal it yields one macrotask before resolving so the server-side turn settles.
- A Scripted Provider rejects duplicate `scriptedModel` ids in `models` with a `TypeError` instead of letting the later queue shadow the earlier one.
