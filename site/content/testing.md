# Testing kit

Test fallback ladders, cooldown expiry, streaming chat, and UI selects deterministically without network calls. `@pelen/kit/testing` drives the real Router across Vitest, Jest, `bun:test`, and `Deno.test`.

Framework-free and runtime-agnostic ([Web Entry Point](/runtimes), verified in the edge bundle check). Install `@pelen/kit` as a dependency or dev dependency (`npm install -D @pelen/kit`).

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

`createTestRouter()` builds the real `createRouter()` with production defaults and wires a Test Clock, inspectable cooldown store, Attempt Recorder, and default `recordingUsageLedger()`. Call `t.verify()` at the end of a test to catch script violations, unsettled calls, or unconsumed outcomes.

When a route assertion fails, or when you print `formatTrace(t.trace.last())`, you get a numbered Attempt Trace:

```text
call #1 complete (succeeded)
  1. opencode-go/test-model    failed     rate_limited (attempt 1)
  2. openai/test-model         failed     provider_unavailable (attempt 2)
  3. anthropic/test-model      succeeded  (attempt 3)
  cooldown: opencode-go rate_limited for 30000ms
  cooldown: openai provider_unavailable for 60000ms
```

## Script outcomes

Each `scriptedProvider(id, outcomes)` is a real `custom()` provider whose outcomes work for both `complete()` and `stream()`.

| Outcome | Behavior |
| --- | --- |
| `reply.text(text, { chunkSize? })` | Text, split into `text-delta` chunks when streamed |
| `reply.stream(chunks)` | Explicit text, `{ reasoning }`, and `{ toolCall }` chunks |
| `reply.toolCalls(calls)` | Tool calls with `finishReason: "tool_calls"` |
| `reply.object(value)` / `reply.invalidJson(raw?)` | JSON (or malformed JSON) for `completeObject()`; your schema still validates it |
| `reply.embedding(vectors, { usage? })` | Vectors for `embed()`: one vector repeated for every text, or one vector per text |
| `fail.rateLimited({ retryAfterMs? })` | `rate_limited`: falls back and cools down for `retryAfterMs` (or policy default) |
| `fail.unavailable()` | `provider_unavailable`: falls back and cools down |
| `fail.timeout()` / `fail.hang()` | Instant timeout, or hangs until the attempt deadline aborts it |
| `fail.auth()` | `auth`: falls back on unpinned ladders without a cooldown; terminal on pinned routes |
| `fail.policy()` | Terminal under the default policy (no fallback) |
| `fail.invalidOutput()` | Transport-raised `invalid_output` (no fallback) |
| `fail.streamCut(partial?, { code? })` | Fails mid-stream or before the first event (see below) |
| `fail.error(value)` | Throws a `PelenError`, error code, or arbitrary value (masked as `internal`) |

- Status-carrying builders (`fail.rateLimited`, `unavailable`, `auth`, `policy`) throw `RangeError` for non-integer `status`.
- `scriptedModel(model, outcomes)` gives a model its own queue and catalog entry (duplicate model IDs in one provider throw `TypeError`).
- `provider.calls` stores cloned, frozen request snapshots (without `signal`), and spread copies like `{ ...scriptedProvider("openai"), timeoutMs: 5 }` still work with `t.provider("openai")`, `verify()`, and strict mode.

## Recipes

### Stream cuts and structured output

- **Stream cuts**: any emitted event commits a stream. `fail.streamCut("partial")` emits text before failing, recording the failure and cooldown (for `provider_unavailable` or `rate_limited`) without falling back; `fail.streamCut([])` fails before the first event and falls back.
- **Draining streams**: `collectStream(stream)` drains a stream safely without rejecting, returning `{ events, text, error }`.
- **Structured output**: `reply.invalidJson()` and `reply.object(value)` rejected by your schema raise `invalid_output` with no fallback, matching production.

### Embeddings

`t.router.embed()` runs the real embedding ladder. Name the embedding model in `embedding.routes`, because a scripted provider has no known one:

```ts
import { createTestRouter, expectRoutes, fail, reply, scriptedProvider } from "@pelen/kit/testing";

const t = createTestRouter({
  providers: [
    scriptedProvider("local", [], { embedding: [fail.rateLimited()] }),
    scriptedProvider("cloud", [], { embedding: [reply.embedding([0.1, 0.2])] }),
  ],
  embedding: { routes: [{ provider: "local", model: "embedder" }, { provider: "cloud", model: "embedder" }] },
});

const result = await t.router.embed({ input: ["a", "b"] });
expectRoutes(result).toHaveFailedWith("local", "rate_limited").toHaveSucceededOn("cloud");
console.log(result.embeddings.length, result.space); // 2 "embedder"
t.verify();
```

The `embedding` option is a separate queue. Without it, `embed()` takes outcomes from the provider or model queue. `provider.calls[n].embedding` records the texts and dimensions, and `supportsEmbedding: false` simulates a provider without an embeddings API.

### End-to-end chat turns

`runChatTurn(handlerOrOptions, request)` posts to the real chat handler and returns parsed Chat Events, text, and `sessionId`, ready for `reduceChat`:

```ts
import { createTestRouter, fail, runChatTurn, scriptedProvider, testSessionStore } from "@pelen/kit/testing";

const chat = createTestRouter({ providers: [scriptedProvider("openai", [fail.streamCut("Hel")]), scriptedProvider("anthropic")] });
const turn = await runChatTurn({ router: chat.router, store: testSessionStore() }, { message: { content: "hi" } });
console.log(turn.text, turn.error?.code); // "Hel" "unavailable"
chat.verify();
```

- **Handler caching**: when given handler options, `runChatTurn` caches the handler per options object. Reuse the *same* object across multi-turn tests without mutating it so `sessionId: turn.sessionId` resolves in its session store, or pass a fresh object for a new handler and store.
- **Abort settlement**: when passed an abort `signal`, `runChatTurn` waits one macrotask after abort so the server turn settles before `verify()`.

### Test Clock

`testClock()` starts at `TEST_EPOCH_MS` (`2026-01-01T00:00:00Z`) and advances on `advance(ms)`, `set(epochMs)`, and every `sleep(ms)` including router retry backoff (`clock.sleeps` records delays; invalid durations reject). Pass `autoAdvance: false` to hold sleeps pending until `advance()` or `set()` reaches their wake time, or their abort signal fires.

Wired via `RouterConfig.clock`, it drives cooldown expiry, `router.status()` filtering, usage timestamps, and retry backoff. Attempt deadlines stay on real time: use `fail.timeout()` for instant timeouts, or `fail.hang()` with a small `timeoutMs`. Any caller-supplied `cooldowns` store must share the rig clock: `inspectableCooldownStore({ now: clock.now })`.

## Route assertions

`expectRoutes(value)` accepts any traced return value or thrown error (completion, structured result, stream, collected stream), an untraced `RoutesExhaustedError`, or a non-empty attempt array.

- **Matchers**: `toHaveAttempted`, `toHaveAttemptedTimes`, `toHaveSkipped`, `toHaveFailedWith`, `toHaveSucceededOn`, `toHaveSetCooldown`, `toHaveExhaustedRoutes`, and `.not`. Route matchers accept `"provider"`, `"provider/model"`, or a `Route`.
- **Retries**: `toHaveAttempted` collapses consecutive retries of one route (and `.not.toHaveAttempted([...])` rejects only that exact sequence), so pair it with `toHaveAttemptedTimes` or `provider.calls.length` to pin retry counts. Failures throw `PelenAssertionError` with `expected`, `actual`, and `formatTrace(trace)`.
- **No vacuous passes**: rejects pending calls (drain streams with `collectStream`), empty attempt arrays, `toHaveSetCooldown` on plain arrays or untraced `RoutesExhaustedError`, and `toHaveExhaustedRoutes` on plain arrays.
- **Custom routers**: when building `createRouter({ hooks: recorder.hooks })` directly, pair `attemptRecorder()` with `traceRouter(router, recorder)`.
- **Concurrency and reset**: traces require non-overlapping calls (await calls sequentially or assert on `provider.calls`). Calling `recorder.clear()` resets visible `calls` and `unattributed`, retires in-flight pre-clear traces (so `expectRoutes()` rejects them), and marks overlapping post-clear calls `concurrent`.

## Seam fakes

| Seam | Fake |
| --- | --- |
| `CooldownStore` | `inspectableCooldownStore({ now, seed, failOn })` with `writes`, `active()` |
| `UsageLedger` | `recordingUsageLedger()` (attached by default on `createTestRouter()`) with `records`, `forProvider()`, `query()`, and `clear()` |
| `ChatSessionStore` | `testSessionStore({ now })`: real memory store with deterministic IDs `session-1`, `session-2`, ... |
| `SystemProbe` | `scriptedSystemProbe(snapshots)` and the `systemSnapshot()` fixture |
| `EvalStore` | `recordingEvalStore(memoryEvalStore())` (replace any method to stub it; stubbed calls skip `calls`) |
| Eval scorers and judges | `scriptedScorer([0.9, 0.2])`, `scriptedJudge([{ score: 0.8 }])` |

`scriptedJudge` mirrors `Router.completeObject()`:

- **Output validation**: Script Outcome text runs through JSON extraction (unwrapping a single fenced JSON block) and `schema.validate`, raising `invalid_output` on malformed or invalid payloads.
- **Error semantics**: fallback-eligible `fail.*` outcomes (`rate_limited`, `provider_unavailable`, `timeout`, plus `auth` on unpinned requests) reject with `RoutesExhaustedError`, while pinned `auth` (`provider`, `model`, or `fallback: false` without `fallback: true`), explicit `Error` values, terminal failures, `invalid_output`, aborted `request.signal` (`aborted`), and real-time `request.timeoutMs` (`timeout`) preserve their individual errors.

## Usage ledger and strict mode

### Default usage ledger and `router.status()`

`createTestRouter()` attaches `recordingUsageLedger()` by default so usage lands in `rig.usage.records`. Matching production `createRouter()`, `rig.router.status()` omits an empty provider `usage` block before any requests run unless `usage` (for example `usage: recordingUsageLedger()`) or `budget` is passed explicitly, in which case zero-valued totals appear immediately.

Because `recordingUsageLedger()` implements `QueryableUsageLedger`, tests can inspect `rig.usage.records` and `rig.usage.forProvider(id)`, run scoped queries via `rig.usage.query(...)` or `rig.router.usage`, and reset between phases with `rig.usage.clear()`:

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

### Strict mode and script violations

A script violation occurs when a queue runs dry (under the default `whenExhausted: "throw"`) or a script function throws, recording a `PelenScriptError` in `provider.violations`.

Because the Router masks unexpected transport errors as `internal`, `strict: true` (the default) makes the Test Router rethrow the `PelenScriptError` whenever a call fails with a masked error on the violation's route. Other failures rethrow unchanged, and violations on calls that still succeeded are caught by `verify()`.

## Select controls

Framework-free helpers for `@pelen/kit/ui` `Select` and single-value combobox controls. Failures throw `PelenAssertionError` with `operator`, `expected`, and `actual`. Multi-select controls and virtualized option lists are not supported.

### Playwright

Pass the `role="combobox"` trigger locator. A Playwright `Page` satisfies `PlaywrightPageLike` with no cast needed:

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
| `chooseOption` | Opens the listbox, clicks one option by `data-key` or label, and waits for close |
| `expectSelected` | Waits until `data-value` (or visible text when absent) matches a string or RegExp |
| `listOptions` | Returns every option as `{ value, label }`, then closes the listbox with Escape |

Calls wait up to `timeoutMs` (5000 default), polling every `pollIntervalMs` (50 default); Playwright's `expect.timeout` does not apply. `expectSelected` checks `data-value` first (`Select` sets it whenever a value is selected) and falls back to visible text, naming which source it compared on failure.

### DOM unit tests

Synchronous helpers reading the hidden native `<select>` from a document or window plus selector:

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
| `selectedValue` | Returns the selected value, or `null` when unset |
| `isSelectDisabled` | Checks the trigger and any ancestor `<fieldset disabled>` |
| `selectOptions` | Lists options without the blank placeholder |
| `chooseSelectValue` | Selects a value and dispatches a bubbling `change` event |

Note that `chooseSelectValue` checks the native `<option disabled>` attribute, whereas `@pelen/kit/ui` `Select` sets per-option `disabled` only on the portaled `[role="option"]` element (not the hidden `<option>`). Use `chooseOption` in Playwright to test disabled `Select` options.
