# Testing kit

`@pelen/kit/testing` makes every pelen seam deterministic so you can test fallback setups without network calls: Scripted Providers that throw real `PelenError`s, a Test Clock for cooldown expiry, framework-free Attempt Trace assertions, and fakes for cooldown stores, usage ledgers, sessions, System Probes, and eval judges. It always drives the *real* Router (no router mocks) and runs under Vitest, Jest, `bun:test`, and `Deno.test` on Node, Bun, and Deno. As a [Web Entry Point](/runtimes), it is also included in the edge bundle check.

```bash
npm install -D @pelen/kit
```

## Three-provider ladder with cooldown expiry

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

`createTestRouter()` builds the real `createRouter()` with production defaults (policy, timeouts, ladder order) and wires a Test Clock, an inspectable cooldown store, a default `recordingUsageLedger()`, and an Attempt Recorder. `t.verify()` fails when a script recorded a violation, a traced call is still pending, a scripted call never settled, or a script still has unconsumed outcomes.

### Default usage ledger and `router.status()`

`createTestRouter()` attaches `recordingUsageLedger()` implicitly by default so usage is always recorded in `rig.usage.records`, while `rig.router.status()` matches production `createRouter()` and omits an empty provider `usage` block before any requests complete. Passing `usage` (for example `usage: recordingUsageLedger()`) or `budget` explicitly exposes an empty provider `usage` block (zero requests, tokens, and estimated spend) in `rig.router.status()` even before requests complete.

`recordingUsageLedger()` implements `QueryableUsageLedger`, so tests can assert against raw records (`rig.usage.records`, `rig.usage.forProvider(id)`), run scoped/windowed queries (`rig.usage.query(...)`), exercise the Router's query and cost-estimation facade (`rig.router.usage`), and reset state between phases (`rig.usage.clear()`):

```ts
import { createTestRouter, reply, scriptedProvider } from "@pelen/kit/testing";

const rig = createTestRouter({
  providers: [
    scriptedProvider("openai", [reply.text("ok", { usage: { inputTokens: 120, outputTokens: 30 } })], {
      defaultModel: "gpt-6-luna",
    }),
  ],
});

// Without an explicit usage ledger or budget, status() omits empty usage blocks until requests run.
const before = await rig.router.status();
console.log(before.providers[0]?.usage); // undefined

await rig.router.complete({
  messages: [{ role: "user", content: "hi" }],
  attribution: { scope: "chat" },
});

const ledgerReport = await rig.usage.query({ scope: "chat" });
const routerReport = await rig.router.usage?.query({ scope: "chat" });
console.log(ledgerReport.totals.totalTokens, routerReport?.totals.requests); // 150 1

rig.usage.clear();
rig.verify();
```

Scripted Providers are recognized by their transport, so spread copies such as `{ ...scriptedProvider("openai"), timeoutMs: 5 }` still work with `t.provider("openai")`, `verify()`, and strict mode. Any caller-supplied `cooldowns` store must use the rig clock: `inspectableCooldownStore({ now: clock.now })`.

### Strict mode and script violations

A script violation is a misused script — a queue that ran dry (with the default `whenExhausted: "throw"`) or a script function that threw. The Scripted Provider records it as a `PelenScriptError` in `provider.violations`. Because the Router masks that error as `internal`, `strict: true` (the default) makes the Test Router rethrow the `PelenScriptError` when the call fails with a masked error on the violation's route. Other failures rethrow unchanged, and violations on calls that still succeeded are reported by `verify()`.

## Script outcomes

Each `scriptedProvider(id, outcomes)` is a real `custom()` provider whose outcomes render for both `complete()` and `stream()`.

| Outcome | Behavior |
| --- | --- |
| `reply.text(text, { chunkSize? })` | Text, split into `text-delta` chunks when streamed |
| `reply.stream(chunks)` | Explicit text, `{ reasoning }` and `{ toolCall }` chunks |
| `reply.toolCalls(calls)` | Tool calls with `finishReason: "tool_calls"` |
| `reply.object(value)` / `reply.invalidJson(raw?)` | JSON (or malformed JSON) for `completeObject()`; your schema still validates it |
| `fail.rateLimited({ retryAfterMs? })` | `rate_limited`: falls back and cools down for `retryAfterMs` (else the policy default) |
| `fail.unavailable()` | `provider_unavailable`: falls back and cools down |
| `fail.timeout()` / `fail.hang()` | Instant timeout, or a call that settles only when the attempt deadline aborts it |
| `fail.auth()` / `fail.policy()` | Never fall back under the default policy |
| `fail.invalidOutput()` | A transport-raised `invalid_output`; the router never falls back on it |
| `fail.streamCut(partial?, { code? })` | A Stream Cut (see below) |
| `fail.error(value)` | Throws a `PelenError`, an error code, or any value (masked as `internal`) |

The status-carrying builders (`fail.rateLimited`, `unavailable`, `auth`, `policy`) throw a `RangeError` for a non-integer `status`.

`scriptedModel(model, outcomes)` gives a model its own queue and catalog entry; repeating a model id in one provider's `models` throws a `TypeError`. `provider.calls` records every request (cloned, frozen, without the signal).

## Test Clock

`testClock()` starts at `TEST_EPOCH_MS` (2026-01-01T00:00:00Z) and advances on `advance(ms)`, `set(epochMs)`, and — unless `autoAdvance: false` — on every `sleep(ms)` (including router retry backoff). With `autoAdvance: false`, sleeps stay pending until `advance()`/`set()` reaches their wake time or their signal aborts. Wired through `RouterConfig.clock`, it drives cooldown expiry, `router.status()` cooldown filtering, usage timestamps, and retry backoff (`clock.sleeps` records each backoff delay; invalid `sleep(ms)` calls reject). Attempt deadlines and timeouts stay on real time: use `fail.timeout()` for an instant timeout, or `fail.hang()` with a small provider `timeoutMs`.

## Assertions

`expectRoutes(value)` accepts anything a traced router returned or threw (completion, structured result, stream, collected stream, error), a `RoutesExhaustedError` from any router, or a non-empty attempt array. Matchers: `toHaveAttempted`, `toHaveAttemptedTimes`, `toHaveSkipped`, `toHaveFailedWith`, `toHaveSucceededOn`, `toHaveSetCooldown`, `toHaveExhaustedRoutes`, and `.not`. Route matchers accept `"provider"`, `"provider/model"`, or a `Route`. `toHaveAttempted` collapses consecutive retries of one route and `.not.toHaveAttempted([...])` rejects only that exact sequence, so combine `toHaveAttempted([...])` with `toHaveAttemptedTimes` (or `provider.calls.length`) to pin retry counts. Failures throw `PelenAssertionError` with `expected`/`actual` and a numbered Attempt Trace table rendered by `formatTrace(trace)`.

`expectRoutes` refuses inputs it cannot judge rather than passing vacuously:

- a call that is still pending (for example an undrained stream: use `collectStream`);
- an empty attempt array;
- `toHaveSetCooldown` on a plain attempt array or an untraced `RoutesExhaustedError`, and `toHaveExhaustedRoutes` on a plain attempt array.

Attempt Traces come from router hooks and require non-overlapping calls. When building your own `createRouter({ hooks: recorder.hooks })` instead of `createTestRouter()`, pair `attemptRecorder()` with `traceRouter(router, recorder)`. Overlapping calls are rejected by `expectRoutes`; await calls sequentially or assert on `provider.calls`. Calling `attemptRecorder().clear()` clears visible `calls` and `unattributed`: pre-clear in-flight calls remain isolated until settled, overlapping post-clear calls are marked `concurrent` and events are discarded while retired calls remain open, and retired pre-clear traces are rejected by `expectRoutes()`.

## Stream cuts

Any emitted event commits a stream. `fail.streamCut("partial")` emits text and then fails: the router records the failure (and a cooldown for `provider_unavailable`/`rate_limited`) and rethrows without falling back. `fail.streamCut([])` fails before the first event and falls back. `collectStream(stream)` never rejects; it returns the events, text and any `error`.

## Structured output

`reply.invalidJson()` and `reply.object(value)` rejected by your schema raise `invalid_output` exactly like a real model; the router never falls back on caller-owned validation.

## Chat end to end

`runChatTurn(handlerOrOptions, request)` posts to the real chat handler and returns the parsed Chat Events, text and session id, ready for `reduceChat`:

```ts
import { createTestRouter, fail, runChatTurn, scriptedProvider, testSessionStore } from "@pelen/kit/testing";

const chat = createTestRouter({ providers: [scriptedProvider("openai", [fail.streamCut("Hel")]), scriptedProvider("anthropic")] });
const turn = await runChatTurn({ router: chat.router, store: testSessionStore() }, { message: { content: "hi" } });
console.log(turn.text, turn.error?.code); // "Hel" "unavailable"
chat.verify();
```

When you pass handler options, the handler is cached per options object. For a multi-turn test pass the *same* object again (it reuses the handler and its default session store, so `sessionId: turn.sessionId` resolves); do not mutate it after the first call, pass a new object instead (a new object gets a new handler and an empty default store). With an abort `signal`, `runChatTurn` waits one macrotask after the abort so the server-side turn settles before you call `verify()`.

## Seam fakes

| Seam | Fake |
| --- | --- |
| `CooldownStore` | `inspectableCooldownStore({ now, seed, failOn })` with `writes`, `active()` |
| `UsageLedger` | `recordingUsageLedger()` (attached by default on `createTestRouter()`) with `records`, `forProvider()`, `query()`, and `clear()` |
| `ChatSessionStore` | `testSessionStore({ now })`: the real memory store with ids `session-1`, `session-2`, ... |
| `SystemProbe` | `scriptedSystemProbe(snapshots)` and the `systemSnapshot()` fixture |
| `EvalStore` | `recordingEvalStore(memoryEvalStore())` |
| Eval scorers and judges | `scriptedScorer([0.9, 0.2])`, `scriptedJudge([{ score: 0.8 }])` |

`recordingEvalStore` returns a plain object with one recording method per `EvalStore` method: replace a method to stub it (stubbed calls are recorded by your spy, not by `calls`).

`scriptedJudge` behaves like the router's `completeObject`: Script Outcome text goes through the router's JSON extraction (a single fenced JSON code block is unwrapped) and your `schema.validate`, so bad output raises `invalid_output`. Fallback-eligible `fail.*` outcomes (`rate_limited`, `provider_unavailable`, `timeout`) exhaust the simulated route and reject with `RoutesExhaustedError` carrying one failed attempt (matching `Router.completeObject()`). Explicit `Error` entries, terminal failures, `invalid_output`, an aborted `request.signal` (`aborted`), and `request.timeoutMs` (real time, not the Test Clock, rejecting a pending call with `timeout`) retain their individual error semantics.

## Select controls

`@pelen/kit/testing` includes helpers for the kit's `Select` and similar single-value combobox controls. They import no test framework and throw a `PelenAssertionError` with `operator`, `expected` and `actual`.

### Playwright

Pass the locator of the `role="combobox"` trigger. A Playwright `Page` satisfies `PlaywrightPageLike`, so no cast is needed.

```ts
import { chooseOption, expectSelected, listOptions, type PlaywrightPageLike } from "@pelen/kit/testing";

export async function switchProvider(page: PlaywrightPageLike): Promise<void> {
  const trigger = page.locator("#provider");
  const options = await listOptions(trigger);
  console.log(options.map((option) => option.label));

  await chooseOption(trigger, "openai");
  await expectSelected(trigger, "openai"); // data-value on Select, or visible text when absent

  await chooseOption(trigger, { label: /anthropic/i }, { timeoutMs: 2_000 });
  await expectSelected(trigger, /anthropic/i);
}
```

| Helper | What it does |
| --- | --- |
| `chooseOption` | Opens the listbox, clicks one option by `data-key` or label, and waits for the listbox to close |
| `expectSelected` | Waits until `data-value`, or the visible text without it, matches a string or RegExp |
| `listOptions` | Returns every option as `{ value, label }`, then closes the listbox with Escape |

Each call waits up to `timeoutMs` (5000 by default) and checks every `pollIntervalMs` (50 by default). Playwright's `expect.timeout` does not apply. `expectSelected` compares `data-value` when the trigger sets one (`@pelen/kit/ui` `Select` sets it whenever a value is selected), and falls back to the trigger's visible text when `data-value` is absent; its error message names which source was compared.

### DOM unit tests

Pass a document or window and a selector for the trigger or any wrapper around it. These helpers are synchronous and read the hidden native `<select>`.

```ts
import { chooseSelectValue, isSelectDisabled, selectOptions, selectTrigger, selectedValue } from "@pelen/kit/testing";

console.log(selectTrigger(document, "#provider"), selectOptions(document, "#provider"));
if (!isSelectDisabled(document, "#provider")) {
  chooseSelectValue(window, "#provider", "openai");
}
console.log(selectedValue(document, "#provider"));
```

| Helper | What it does |
| --- | --- |
| `selectTrigger` | Returns the `role="combobox"` element |
| `selectedValue` | Returns the selected value, or `null` when nothing is selected |
| `isSelectDisabled` | Checks the trigger and any ancestor `<fieldset disabled>` |
| `selectOptions` | Lists the options without the blank placeholder |
| `chooseSelectValue` | Selects a value and dispatches a bubbling `change` event |

`chooseSelectValue` enforces native `<option disabled>` when present, while `@pelen/kit/ui` `Select` enforces per-option `disabled` on the portaled `[role="option"]` via `chooseOption` (its hidden native `<option>` does not carry `disabled`).

Multi-select controls and virtualized option lists are not supported.

## Runners

The kit imports no test framework. Use it with Vitest or Jest (`test`/`it`), `bun:test`, or `Deno.test` (Deno 2 resolves `@pelen/kit` from `node_modules`).
