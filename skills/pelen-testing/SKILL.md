---
name: pelen-testing
description: Use when writing tests for code built on @pelen/kit (fallback ladders, cooldowns, retries, stream cuts, structured output, chat handlers, eval scorers, system probes or driving or asserting Select controls in Playwright or DOM tests) with @pelen/kit/testing scripted providers, the Test Clock and expectRoutes.
---

# @pelen/kit/testing

`@pelen/kit/testing` is a framework-free Testing Kit. It runs the real router against Scripted Providers (real `custom()` transports that throw real `PelenError`s), drives cooldowns and retry backoff with a Test Clock, records an Attempt Trace per call, and ships fakes for every pelen seam. It works with Vitest, Jest, `bun:test` and `Deno.test`.

## When to use

API reference: `https://pelen.dev/docs/api/testing.md`.

Use it to test your own fallback configuration, cooldown expiry, retry policy, committed stream cuts, `completeObject` validation, chat handlers end to end, eval scorers/judges and system telemetry without network calls, API keys or real waiting.

## Install

```bash
npm install -D @pelen/kit
```

No peers are required. Import only from `@pelen/kit/testing` (plus the Entry Points under test).

## Core API

- `createTestRouter({ providers, policy?, clock?, cooldowns?, usage?, strict? })` returns `{ router, clock, cooldowns, usage, trace, provider(id), verify() }`. It is the real `createRouter()` with production defaults and attaches `recordingUsageLedger()` implicitly by default: usage is recorded in `rig.usage.records`, while without an explicit `usage` ledger or `budget` policy `rig.router.status()` omits an empty provider `usage` block before any requests complete (matching production `createRouter()`); passing `usage` or `budget` explicitly exposes an empty provider `usage` block (zero requests/tokens/cost). Inspect usage via `rig.usage.records`, `rig.usage.forProvider(id)`, `rig.usage.query(filter)`, `rig.usage.clear()`, or `rig.router.usage.query(filter)` before calling `rig.verify()`. Scripted Providers are identified by their transport, so spread copies (`{ ...scriptedProvider("openai"), timeoutMs: 5 }`) are still tracked. A custom `cooldowns` store must use the rig clock (`inspectableCooldownStore({ now: clock.now })`).
- `strict` (default `true`): when a call fails with an error the router masked as `internal` on the route of a new script violation (an exhausted queue or a throwing script function), the `PelenScriptError` is thrown instead. Other errors pass through unchanged; violations on calls that still succeeded surface in `verify()`.
- `verify()` throws the first script violation, then fails on a pending traced call, an unsettled scripted call, or unconsumed outcomes.
- `scriptedProvider(id, outcomes, options?)` queues outcomes; `scriptedModel(model, outcomes)` adds per-model queues (a repeated model id throws `TypeError`). Successes: `reply.text`, `reply.stream`, `reply.toolCalls`, `reply.object`, `reply.invalidJson`, `reply.embedding(vectors)` (only for `router.embed()`; set `embedding: { routes }` on the rig, optional `embedding` queue per provider). Failures: `fail.rateLimited({ retryAfterMs })`, `fail.unavailable`, `fail.timeout`, `fail.hang`, `fail.auth`, `fail.policy`, `fail.invalidOutput`, `fail.streamCut(partial)`, `fail.error(value)`. A non-integer `status` throws `RangeError`. `provider.calls` records cloned, frozen requests.
- `testClock({ start?, autoAdvance? })` starts at `TEST_EPOCH_MS`; `advance(ms)`/`set(epochMs)` move time forward only; `sleeps` lists retry backoff delays (an invalid `sleep(ms)` rejects, it does not throw). It controls cooldowns, status filtering, usage timestamps and backoff, not attempt deadlines.
- `expectRoutes(resultOrError)` matchers: `toHaveAttempted`, `toHaveAttemptedTimes`, `toHaveSkipped`, `toHaveFailedWith`, `toHaveSucceededOn`, `toHaveSetCooldown`, `toHaveExhaustedRoutes`, `.not`. Failures throw `PelenAssertionError` with `expected`/`actual` and a `formatTrace(trace)` table. `toHaveAttempted` collapses consecutive retries of one route and `.not.toHaveAttempted([...])` rejects only one exact sequence: prefer the positive `toHaveAttempted([...])` plus `toHaveAttemptedTimes` or `provider.calls.length`. It throws on pending calls (undrained streams), overlapping calls and empty attempt arrays; `toHaveSetCooldown` and `toHaveExhaustedRoutes` refuse plain attempt arrays.
- Tracing a custom `createRouter({ hooks: recorder.hooks })`: wrap it with `traceRouter(router, recorder)` using `attemptRecorder()`. `attemptRecorder().clear()` clears visible `calls` and `unattributed`; pre-clear in-flight calls remain isolated until settled, overlapping post-clear calls are marked `concurrent` and events are discarded while retired calls remain open, and retired pre-clear traces are rejected by `expectRoutes()`.
- `collectStream(stream)` drains a stream and never rejects (`error` holds the failure).
- Seam fakes: `inspectableCooldownStore`, `recordingUsageLedger` (`QueryableUsageLedger`: `records`, `forProvider()`, `query()`, `clear()`), `testSessionStore`, `sequentialIds`, `recordingEvalStore(inner)`, `scriptedSystemProbe`, `systemSnapshot`, `scriptedScorer`, `scriptedJudge`.
- Chat: `runChatTurn(handlerOrOptions, request)` and `readChatEvents(response)`.

```ts
import { collectStream, createTestRouter, expectRoutes, fail, reply, scriptedProvider } from "@pelen/kit/testing";

const question = { messages: [{ role: "user" as const, content: "hi" }] };
const ladder = createTestRouter({
  providers: [
    scriptedProvider("openai", [fail.rateLimited({ retryAfterMs: 30_000 }), reply.text("back")]),
    scriptedProvider("anthropic", [reply.text("claude"), fail.streamCut("par")]),
  ],
});
expectRoutes(await ladder.router.complete(question))
  .toHaveFailedWith("openai", "rate_limited")
  .toHaveSetCooldown("openai", { forMs: 30_000 })
  .toHaveSucceededOn("anthropic");
const cut = await collectStream(ladder.router.stream(question)); // openai still cooling down
expectRoutes(cut).toHaveSkipped("openai", "cooldown").toHaveFailedWith("anthropic", "provider_unavailable");
ladder.clock.advance(30_000);
expectRoutes(await ladder.router.complete(question)).toHaveSucceededOn("openai");
ladder.verify();
```

```ts
import { createTestRouter, reply, runChatTurn, scriptedJudge, scriptedProvider, testSessionStore } from "@pelen/kit/testing";
import { createLlmJudgeScorer } from "@pelen/kit/eval/server";

const chatRig = createTestRouter({ providers: [scriptedProvider("openai", [reply.text("Hello"), reply.text("Again")])] });
const chatOptions = { router: chatRig.router, store: testSessionStore() };
const turn = await runChatTurn(chatOptions, { message: { content: "hi" } });
const next = await runChatTurn(chatOptions, { sessionId: turn.sessionId, message: { content: "more" } });
console.log(turn.text, turn.sessionId, next.text); // "Hello" "session-1" "Again"

const judgeScorer = createLlmJudgeScorer({ router: scriptedJudge([{ score: 0.9, reason: "Polite." }]) });
void judgeScorer;
```

### Select controls

Playwright helpers take the trigger locator:

```ts
import { chooseOption, expectSelected, listOptions, type PlaywrightPageLike } from "@pelen/kit/testing";

// A Playwright `Page` satisfies PlaywrightPageLike.
export async function pickProvider(page: PlaywrightPageLike): Promise<void> {
  const trigger = page.locator("#provider");
  console.log(await listOptions(trigger)); // [{ value, label }, ...]
  await chooseOption(trigger, "openai"); // by data-key, or { label: "OpenAI" }
  await expectSelected(trigger, "openai"); // data-value on Select, or visible text when absent
}
```

DOM helpers take a document or window and a selector for the trigger or a wrapper:

```ts
import { chooseSelectValue, isSelectDisabled, selectOptions, selectTrigger, selectedValue } from "@pelen/kit/testing";

const field = "#provider";
if (!isSelectDisabled(document, field)) chooseSelectValue(window, field, "openai");
console.log(selectTrigger(document, field), selectedValue(document, field), selectOptions(document, field));
```

## Composition rules

- Keep production defaults: configure `policy`, `timeoutMs` and ladder order (including repeated providers with `{ provider, model }` steps) exactly as in your app. One `scriptedProvider(id, outcomes)` shares its queue across repeated steps of that provider in call order (use `scriptedModel` for per-model queues); distinguish steps in `expectRoutes` with `"provider/model"` matchers.
- Await router calls sequentially when asserting with `expectRoutes`; overlapping calls are detected and refused. Drain streams (`collectStream`) before asserting. For concurrency tests assert on `provider.calls` or `RoutesExhaustedError.attempts`.
- Call `t.verify()` at the end of each test so unconsumed outcomes and misused scripts fail loudly.
- Share one `testClock()` between `createTestRouter`, `testSessionStore({ now })` and `createSystemSampler({ probe, now })` when a test spans several seams.
- Test timeouts with `fail.timeout()` (instant) or `fail.hang()` plus a small provider `timeoutMs`; the Test Clock does not drive deadlines.
- `runChatTurn` caches the handler per options object: reuse the same object across turns of one conversation and never mutate it after the first call (pass a new object instead). With an aborted `signal` it waits one macrotask so the server-side turn settles before `verify()`.
- `scriptedJudge` parses Script Outcome text like the router (JSON extraction, then `schema.validate`). Fallback-eligible `fail.*` outcomes (`rate_limited`, `provider_unavailable`, `timeout`, and unpinned `auth`) reject with `RoutesExhaustedError` (one failed attempt, matching `Router.completeObject()`), while pinned `auth` (`provider`, `model`, or `fallback: false` without `fallback: true`), `Error` entries, terminal failures, `invalid_output`, aborted signals (`aborted`), and `request.timeoutMs` (real time, `timeout`) keep their own errors.
- `recordingEvalStore` needs an inner store, e.g. `memoryEvalStore()` from `@pelen/kit/eval/server`; it is a plain object, so assigning a method stubs it (stubbed calls are not recorded in `calls`).
- Use `chooseOption`, `expectSelected` and `listOptions` in Playwright tests. Use `selectTrigger`, `selectedValue`, `isSelectDisabled`, `selectOptions` and `chooseSelectValue` in jsdom, happy-dom or browser unit tests. On `@pelen/kit/ui` `Select`, per-option `disabled` is checked by Playwright `chooseOption` via `aria-disabled="true"` on the portaled `[role="option"]` because the hidden native `<option>` does not carry `disabled`; `chooseSelectValue` enforces native `<option disabled>` when present.
- Set Select wait limits with `timeoutMs` and `pollIntervalMs`. Playwright's `expect.timeout` does not apply to these helpers.
- `expectSelected` compares `data-value` when the trigger has it (`@pelen/kit/ui` `Select` sets it whenever a value is selected), otherwise the visible text. The error names which one it compared.

## Anti-patterns

- Mocking the router or `fetch` instead of using Scripted Providers.
- `vi.useFakeTimers()`/`vi.setSystemTime()` for cooldowns: pass the Test Clock through `RouterConfig.clock`.
- Asserting on wall-clock windows (`until >= before + n`) instead of `toHaveSetCooldown(provider, { forMs })`.
- Expecting a fallback after partial stream output: a Stream Cut after the first event is committed and rethrown.
- Expecting the router to retry or fall back on `invalid_output`: structured-output validation belongs to the caller.
- Running `expectRoutes` on results of `Promise.all` router calls.
- Clicking a Select trigger before `chooseOption` or `listOptions`. They open the listbox themselves and reuse an open one.
- Setting the hidden `<select>` value by hand. `chooseSelectValue` also checks the disabled state and dispatches `change`.
- Using these helpers for multi-select or virtualized lists. They support single-value Selects with mounted options.
