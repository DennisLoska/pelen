# Fallback Ladder Reliability Implementation Plan

> **For agentic workers:** REQUIRED SKILL: invoke the dispatch skill via the skill tool to implement this plan task-by-task. Execution is subagent-driven only: never execute inline. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make unpinned Fallback Ladders fail over reliably on `auth` errors, pre-output structured SSE errors, and role-only OpenAI SSE prelude chunks without breaking Pinned Route diagnostics or mid-stream cutoffs.

**Auto-approved:** auto-approve: true

**Architecture:** Add `"auth"` to `DEFAULT_ROUTING_POLICY.fallbackOn` while guarding Pinned Routes in `RequestRun.canFallback()` (and mirroring that rule in `scriptedJudge`), centralize exact-token in-stream SSE error classification in `classifyHttpFailure()` across OpenAI and Anthropic Transports, and make `OpenAIChatTransport.stream()` emit `{ type: "start" }` lazily on the first caller-visible Stream Event. Keep Cooldowns and same-route retries unchanged (`"auth"` never cools down or retries), update the demo OpenCode Go default model, and sync TSDoc, site docs, and packaged skills.

**Tech Stack:** TypeScript, Vitest, SolidJS/Vite (`demo/`, `site/`), OpenAI Node SDK (`openai`), `@pelen/kit/ai`, `@pelen/kit/chat/server`, `@pelen/kit/testing`, `@pelen/kit/skills`.

---

## File Structure

- `src/ai/config.ts`: Add `"auth"` to `DEFAULT_ROUTING_POLICY.fallbackOn` (keeping `cooldownOn` and `retry` unchanged).
- `src/ai/router/router.ts`: Guard `RequestRun.canFallback()` so Pinned Routes (`this.selection.pinned === true`) treat `"auth"` as terminal and rethrow `PelenError("auth")` directly.
- `src/testing/eval.ts`: Mirror `Router.completeObject()`'s pinned vs. unpinned `"auth"` rule in `scriptedJudge` and update its TSDoc.
- `demo/server/ai/router.ts`: Switch OpenCode Go `defaultModel` from `"gpt-6-luna"` to `"deepseek-v4.1-flash"` and add its pricing entry (preserving `"gpt-6-luna"` pricing).
- `src/ai/transports/http-errors.ts`: Add `providerType?: string`, `isOpenCodeGoUsageLimit()`, and exact-token `status === undefined && streamEvent === true` SSE error classification in `classifyHttpFailure()`.
- `src/ai/transports/openai-chat.ts`: Extract `error.type`, pass frozen OpenCode Go `GoUsageLimitError` sentinel for in-stream errors, and emit `{ type: "start" }` lazily via a local `emit(event)` helper in `OpenAIChatTransport.stream()`.
- `src/ai/transports/anthropic-messages.ts`: Delegate `classifyAnthropicSseError()` to `classifyHttpFailure({ ..., streamEvent: true })` so both Transports share one SSE classification table.
- `src/ai/types.ts`, `site/content/testing.md`, `site/content/ai.md`, `skills/pelen-testing/SKILL.md`, `skills/pelen-ai/SKILL.md`, `src/skills/data.ts` (generated): Sync TSDoc, docs, and packaged skills. (`docs/adr/0002-classified-fallback-policy.md` is already amended on disk.)
- Tests: `tests/ai/config.test.ts`, `tests/ai/router/complete.test.ts`, `tests/ai/router/stream.test.ts`, `tests/chat/server/router-adapter.test.ts`, `tests/testing/eval.test.ts`, `tests/ai/transports/http-errors.test.ts`, `tests/ai/transports/openai-chat.test.ts`, `tests/ai/transports/anthropic-messages.test.ts`, `tests/ai/providers/contracts.test.ts`.

---

### Task 1: Default unpinned `auth` Fallback, Pinned Route guard, `scriptedJudge` parity, and demo OpenCode Go default model

Preserves glossary terms and seams: Router, Route, Route Ladder, Fallback, Cooldown, Pinned Route, Script Outcome, and `scriptedJudge`. Obeys import-direction invariants (`src/ai` imports only `openai`; `src/testing` uses leaf relative imports only; `demo/` imports only public `@pelen/kit/*` specifiers).

**Files:**
- Modify: `src/ai/config.ts:39-49`
- Modify: `src/ai/router/router.ts:379-387`
- Modify: `src/testing/eval.ts:213-271`
- Modify: `demo/server/ai/router.ts:50-100`
- Test: `tests/ai/config.test.ts:55-68`
- Test: `tests/ai/router/complete.test.ts:326-346`
- Test: `tests/chat/server/router-adapter.test.ts:150-196`
- Test: `tests/testing/eval.test.ts:127-155`

- [ ] **Step 1: Write the failing tests**

1. Update `defaultPolicy.fallbackOn` in `tests/ai/config.test.ts:55-66`:

```ts
const defaultPolicy = {
  fallbackOn: ["rate_limited", "provider_unavailable", "timeout", "auth"],
  cooldownOn: ["rate_limited", "provider_unavailable"],
  defaultCooldownMs: 60_000,
  maxCooldownMs: 86_400_000,
  maxAttempts: 8,
  retry: {
    maxRetries: 0,
    baseDelayMs: 250,
    maxDelayMs: 2_000,
  },
};
```

2. Update the non-fallbackable table and add unpinned/pinned `auth` Fallback tests in `tests/ai/router/complete.test.ts:326-345`:

```ts
  it.each([
    "policy",
    "invalid_request",
    "aborted",
    "model_not_allowed",
  ] as const)("never falls back on a %s failure", async (code) => {
    const primary = fakeTransport({ completions: [{ error: new PelenError(code) }] });
    const secondary = fakeTransport({ completions: [{ text: "unused" }] });
    const router = createRouter({
      providers: [providerFor("primary", primary), providerFor("secondary", secondary)],
    });

    const error = await capture(router.complete(REQUEST));

    expect(error).toBeInstanceOf(PelenError);
    expect((error as PelenError).code).toBe(code);
    expect(primary.completionRequests).toHaveLength(1);
    expect(secondary.completionRequests).toHaveLength(0);
  });

  it("falls back on auth for unpinned ladders without writing a cooldown or retrying", async () => {
    const primary = fakeTransport({
      completions: [{ error: new PelenError("auth", { status: 403 }) }],
    });
    const secondary = fakeTransport({ completions: [{ text: "fallback-ok" }] });
    const cooldowns = memoryCooldownStore();
    const events: RouterEvent[] = [];
    const fallbacks: unknown[] = [];
    const router = createRouter({
      providers: [providerFor("primary", primary), providerFor("secondary", secondary)],
      cooldowns,
      policy: { retry: { maxRetries: 2, baseDelayMs: 0, maxDelayMs: 0 } },
      hooks: {
        onEvent: (event) => events.push(event),
        onFallback: (event) => fallbacks.push(event),
      },
    });

    const completion = await router.complete(REQUEST);

    expect(completion.text).toBe("fallback-ok");
    expect(completion.route.provider).toBe("secondary");
    expect(primary.completionRequests).toHaveLength(1);
    expect(secondary.completionRequests).toHaveLength(1);
    expect(await cooldowns.list()).toEqual([]);
    expect(events).toContainEqual({
      type: "attempt-failed",
      route: { provider: "primary", model: "primary-default" },
      code: "auth",
    });
    expect(fallbacks).toContainEqual({
      from: { provider: "primary", model: "primary-default" },
      to: { provider: "secondary", model: "secondary-default" },
      reason: "auth",
    });
  });

  it("keeps auth terminal on Pinned Routes and preserves status and hint", async () => {
    const primary = fakeTransport({
      completions: [
        { error: new PelenError("auth", { status: 403, hint: "Set PRIMARY_API_KEY." }) },
        { error: new PelenError("auth", { status: 401, hint: "Set PRIMARY_API_KEY." }) },
      ],
    });
    const secondary = fakeTransport({ completions: [{ text: "unused" }] });
    const router = createRouter({
      providers: [providerFor("primary", primary), providerFor("secondary", secondary)],
    });

    const pinnedProvider = await capture(router.complete({ ...REQUEST, provider: "primary" }));
    expect(pinnedProvider).toBeInstanceOf(PelenError);
    expect(pinnedProvider).toMatchObject({
      code: "auth",
      status: 403,
      hint: "Set PRIMARY_API_KEY.",
      route: { provider: "primary", model: "primary-default" },
    });

    const pinnedFlag = await capture(router.complete({ ...REQUEST, fallback: false }));
    expect(pinnedFlag).toBeInstanceOf(PelenError);
    expect(pinnedFlag).toMatchObject({
      code: "auth",
      status: 401,
      hint: "Set PRIMARY_API_KEY.",
      route: { provider: "primary", model: "primary-default" },
    });
    expect(secondary.completionRequests).toHaveLength(0);
  });

  it("falls back on auth when fallback: true unpins a provider choice", async () => {
    const primary = fakeTransport({ completions: [{ error: new PelenError("auth", { status: 403 }) }] });
    const secondary = fakeTransport({ completions: [{ text: "secondary-ok" }] });
    const router = createRouter({
      providers: [providerFor("primary", primary), providerFor("secondary", secondary)],
    });

    const completion = await router.complete({ ...REQUEST, provider: "primary", fallback: true });

    expect(completion.text).toBe("secondary-ok");
    expect(completion.route.provider).toBe("secondary");
  });

  it("honors explicit policy.fallbackOn omitting auth on unpinned ladders", async () => {
    const primary = fakeTransport({ completions: [{ error: new PelenError("auth", { status: 403 }) }] });
    const secondary = fakeTransport({ completions: [{ text: "unused" }] });
    const router = createRouter({
      providers: [providerFor("primary", primary), providerFor("secondary", secondary)],
      policy: { fallbackOn: ["rate_limited", "provider_unavailable", "timeout"] },
    });

    const error = await capture(router.complete(REQUEST));

    expect(error).toBeInstanceOf(PelenError);
    expect((error as PelenError).code).toBe("auth");
    expect(secondary.completionRequests).toHaveLength(0);
  });

  it("throws RoutesExhaustedError when all unpinned routes fail with auth", async () => {
    const primary = fakeTransport({ completions: [{ error: new PelenError("auth", { status: 403 }) }] });
    const secondary = fakeTransport({ completions: [{ error: new PelenError("auth", { status: 401 }) }] });
    const router = createRouter({
      providers: [providerFor("primary", primary), providerFor("secondary", secondary)],
    });

    const error = await capture(router.complete(REQUEST));

    expect(error).toBeInstanceOf(RoutesExhaustedError);
    expect((error as RoutesExhaustedError).attempts).toEqual([
      { route: { provider: "primary", model: "primary-default" }, outcome: "failed", code: "auth" },
      { route: { provider: "secondary", model: "secondary-default" }, outcome: "failed", code: "auth" },
    ]);
  });
```

3. Add an end-to-end chat turn Fallback test in `tests/chat/server/router-adapter.test.ts` (import `createTestRouter, fail, reply, runChatTurn, scriptedProvider, testSessionStore` from `../../../src/testing/index.js` at top, then append this block):

```ts
describe("chat engine auth fallback with default Router policy", () => {
  it("falls back to the second Route when the first Route fails with auth", async () => {
    const rig = createTestRouter({
      providers: [
        scriptedProvider("opencode-go", [fail.auth({ status: 403 })], {
          defaultModel: "deepseek-v4.1-flash",
        }),
        scriptedProvider("anthropic", [reply.text("Fallback answer")], {
          defaultModel: "claude-haiku-5-5",
        }),
      ],
    });

    const turn = await runChatTurn(
      { router: rig.router, store: testSessionStore() },
      { message: { content: "hello" } },
    );

    expect(turn.error).toBeUndefined();
    expect(turn.text).toBe("Fallback answer");
    expect(rig.provider("opencode-go").calls).toHaveLength(1);
    expect(rig.provider("anthropic").calls).toHaveLength(1);
    rig.verify();
  });
});
```

4. Update `tests/testing/eval.test.ts:144-150` to cover unpinned vs. pinned `fail.auth()` in `scriptedJudge`:

```ts
  it.each([
    ["policy", fail.policy()],
    ["invalid_output", fail.invalidOutput()],
  ] as const)("preserves terminal scripted failures (%s)", async (code, outcome) => {
    const judge = scriptedJudge([outcome]);
    await expect(judge.completeObject(judgeRequest)).rejects.toMatchObject({ code });
  });

  it("wraps unpinned fail.auth() in RoutesExhaustedError and keeps pinned fail.auth() terminal", async () => {
    const unpinned = scriptedJudge([fail.auth({ status: 403 })]);
    const unpinnedError = await unpinned.completeObject(judgeRequest).catch((caught: unknown) => caught);
    expect(unpinnedError).toBeInstanceOf(RoutesExhaustedError);
    expect(unpinnedError).toMatchObject({
      code: "routes_exhausted",
      attempts: [{ route: { provider: "scripted-judge", model: "test-judge" }, outcome: "failed", code: "auth" }],
    });

    const unpinnedExplicit = scriptedJudge([fail.auth({ status: 403 })]);
    const unpinnedExplicitError = await unpinnedExplicit
      .completeObject({ ...judgeRequest, provider: "custom-judge", fallback: true })
      .catch((caught: unknown) => caught);
    expect(unpinnedExplicitError).toBeInstanceOf(RoutesExhaustedError);
    expect(unpinnedExplicitError).toMatchObject({
      code: "routes_exhausted",
      attempts: [{ route: { provider: "custom-judge", model: "test-judge" }, outcome: "failed", code: "auth" }],
    });

    for (const pinnedRequest of [
      { ...judgeRequest, provider: "custom-judge" },
      { ...judgeRequest, model: "judge-model" },
      { ...judgeRequest, fallback: false },
    ]) {
      const pinned = scriptedJudge([fail.auth({ status: 403 })]);
      const pinnedError = await pinned.completeObject(pinnedRequest).catch((caught: unknown) => caught);
      expect(pinnedError).toBeInstanceOf(PelenError);
      expect(pinnedError).not.toBeInstanceOf(RoutesExhaustedError);
      expect(pinnedError).toMatchObject({ code: "auth", status: 403 });
    }
  });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/ai/config.test.ts tests/ai/router/complete.test.ts tests/chat/server/router-adapter.test.ts tests/testing/eval.test.ts`
Expected: FAIL in `config.test.ts` (`fallbackOn` missing `"auth"`), `complete.test.ts` (unpinned `"auth"` does not fall back), `router-adapter.test.ts` (chat turn fails with `"unavailable"` instead of `"Fallback answer"`), and `eval.test.ts` (unpinned `fail.auth()` does not wrap in `RoutesExhaustedError`).

- [ ] **Step 3: Write minimal implementation**

1. Update `DEFAULT_ROUTING_POLICY` in `src/ai/config.ts:39-50`:

```ts
export const DEFAULT_ROUTING_POLICY: RoutingPolicy = {
  fallbackOn: ["rate_limited", "provider_unavailable", "timeout", "auth"],
  cooldownOn: ["rate_limited", "provider_unavailable"],
  defaultCooldownMs: 60_000,
  maxCooldownMs: 86_400_000,
  maxAttempts: 8,
  retry: {
    maxRetries: 0,
    baseDelayMs: 250,
    maxDelayMs: 2_000,
  },
};
```

2. Guard Pinned Routes on `"auth"` in `src/ai/router/router.ts:379-386`:

```ts
  canFallback(error: unknown, route?: Route): boolean {
    this.check(route);
    if (
      !(error instanceof PelenError) ||
      error.code === "aborted" ||
      error.code === "model_not_allowed" ||
      error.code === "routes_exhausted" ||
      error.code === "invalid_output" ||
      (error.code === "auth" && this.selection.pinned) ||
      !this.config.policy.fallbackOn.includes(error.code)
    ) {
      return false;
    }
    this.reason = error.code;
    return true;
  }
```

3. Mirror the pinned vs. unpinned `"auth"` guard in `src/testing/eval.ts:252-271`:

```ts
        const isPinned =
          (request.provider !== undefined ||
            request.model !== undefined ||
            request.fallback === false) &&
          request.fallback !== true;
        if (
          scriptedFailure &&
          error instanceof PelenError &&
          error.code !== "aborted" &&
          error.code !== "invalid_output" &&
          error.code !== "model_not_allowed" &&
          error.code !== "routes_exhausted" &&
          !(error.code === "auth" && isPinned) &&
          DEFAULT_ROUTING_POLICY.fallbackOn.includes(error.code)
        ) {
          throw new RoutesExhaustedError([{ route, outcome: "failed", code: error.code }]);
        }
```

4. Update OpenCode Go `defaultModel` and add `"deepseek-v4.1-flash"` pricing in `demo/server/ai/router.ts:51-99`:

```ts
    ...buildRouter(
      db,
      env,
      hasGo ? opencodeGo({ apiKey, credentialSource, defaultModel: "deepseek-v4.1-flash" }) : undefined,
      redactor,
    ),
```

```ts
    .pricing({
      "deepseek-v4.1-flash": { inputPerMillionUsd: 0.3, outputPerMillionUsd: 1.2 },
      "gpt-6-luna": { inputPerMillionUsd: 0.4, outputPerMillionUsd: 1.6 },
      "gpt-6.2-sol": { inputPerMillionUsd: 2, outputPerMillionUsd: 8 },
      "claude-sonnet-5-5": { inputPerMillionUsd: 3, outputPerMillionUsd: 15 },
      "gemini-3.8-flash": { inputPerMillionUsd: 0.3, outputPerMillionUsd: 2.5 },
      "pelenloth-smart-v1": { inputPerMillionUsd: 0.5, outputPerMillionUsd: 2, cachedInputPerMillionUsd: 0.1 },
      "pelenloth-fast-v1": { inputPerMillionUsd: 0.15, outputPerMillionUsd: 0.6, cachedInputPerMillionUsd: 0.03 },
    })
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/ai/config.test.ts tests/ai/router/complete.test.ts tests/chat/server/router-adapter.test.ts tests/testing/eval.test.ts && npx vitest run tests/ai tests/testing tests/chat`
Expected: PASS across all targeted tests and the full `tests/ai`, `tests/testing`, and `tests/chat` suites (confirming no other test relied on `"auth"` being terminal on unpinned ladders).

- [ ] **Step 5: Commit**

```bash
git add src/ai/config.ts src/ai/router/router.ts src/testing/eval.ts demo/server/ai/router.ts tests/ai/config.test.ts tests/ai/router/complete.test.ts tests/chat/server/router-adapter.test.ts tests/testing/eval.test.ts
git commit -m "fix(ai): include auth in default unpinned fallbackOn"
```

---

### Task 2: Structured in-stream SSE error classification and lazy `{ type: "start" }` emission in `OpenAIChatTransport`

Preserves glossary terms and seams: Transport, Protocol, Stream Event, Route Ladder, Fallback, and Cooldown. Unifies exact-token SSE error classification across OpenAI Chat and Anthropic Messages Transports without ever inspecting error message prose or forwarding raw provider bodies.

**Files:**
- Modify: `src/ai/transports/http-errors.ts:1-174`
- Modify: `src/ai/transports/openai-chat.ts:62-66,399-412,510-614,935-1039`
- Modify: `src/ai/transports/anthropic-messages.ts:26-29,338-368`
- Test: `tests/ai/transports/http-errors.test.ts:240-248`
- Test: `tests/ai/transports/openai-chat.test.ts:1515-1531`
- Test: `tests/ai/transports/anthropic-messages.test.ts:1815-1827`
- Test: `tests/ai/providers/contracts.test.ts:110-128`
- Test: `tests/ai/router/stream.test.ts:700-714`

- [ ] **Step 1: Write the failing tests**

1. Add SSE error classification tests in `tests/ai/transports/http-errors.test.ts` (import `isOpenCodeGoUsageLimit` alongside `classifyHttpFailure, isOpenCodeGoMissingSession`):

```ts
describe("in-stream SSE error classification", () => {
  const sseRoute: Route = { provider: "openai", model: "gpt-6-luna" };
  const goRoute: Route = { provider: "opencode-go", model: "deepseek-v4.1-flash" };

  it.each([
    ["rate_limit_error", "rate_limited"],
    ["rate_limit_exceeded", "rate_limited"],
    ["insufficient_quota", "rate_limited"],
    ["server_error", "provider_unavailable"],
    ["overloaded_error", "provider_unavailable"],
    ["api_error", "provider_unavailable"],
    ["service_unavailable", "provider_unavailable"],
    ["upstream_error", "provider_unavailable"],
    ["internal_error", "provider_unavailable"],
    ["timeout_error", "timeout"],
    ["request_timeout", "timeout"],
    ["authentication_error", "auth"],
    ["permission_error", "auth"],
    ["invalid_api_key", "auth"],
    ["content_policy_violation", "policy"],
    ["policy_violation", "policy"],
    ["content_filter", "policy"],
    ["safety_violation", "policy"],
    ["unsupported_parameter", "unsupported_capability"],
    ["unsupported_value", "unsupported_capability"],
    ["invalid_request_error", "invalid_request"],
    ["not_found_error", "invalid_request"],
    ["request_too_large", "invalid_request"],
    ["context_length_exceeded", "invalid_request"],
  ] as const)("maps exact SSE token %s to %s when streamEvent is true", (token, expected) => {
    const byCode = classifyHttpFailure({
      route: sseRoute,
      providerCode: token,
      streamEvent: true,
      retryAfter: "4",
    });
    expect(byCode.code).toBe(expected);
    if (expected === "rate_limited" || expected === "provider_unavailable") {
      expect(byCode.retryAfterMs).toBe(4_000);
    }

    const byType = classifyHttpFailure({
      route: sseRoute,
      providerCode: "unrecognized_vendor_subcode",
      providerType: token,
      streamEvent: true,
    });
    expect(byType.code).toBe(expected);
  });

  it("prioritizes providerCode over providerType and requires streamEvent: true", () => {
    expect(
      classifyHttpFailure({
        route: sseRoute,
        providerCode: "rate_limit_exceeded",
        providerType: "invalid_request_error",
        streamEvent: true,
      }).code,
    ).toBe("rate_limited");

    expect(
      classifyHttpFailure({
        route: sseRoute,
        providerCode: "rate_limit_exceeded",
        streamEvent: false,
      }).code,
    ).toBe("internal");

    expect(
      classifyHttpFailure({
        route: sseRoute,
        providerCode: "overloaded",
        streamEvent: true,
      }).code,
    ).toBe("internal");
  });

  it("recognizes OpenCode Go GoUsageLimitError in type, code, or name for opencode-go only", () => {
    expect(isOpenCodeGoUsageLimit({ name: "GoUsageLimitError" })).toBe(true);
    expect(isOpenCodeGoUsageLimit({ error: { name: "GoUsageLimitError" } })).toBe(true);
    expect(isOpenCodeGoUsageLimit({ error: { type: "GoUsageLimitError" } })).toBe(true);
    expect(isOpenCodeGoUsageLimit({ error: { code: "GoUsageLimitError" } })).toBe(true);
    expect(isOpenCodeGoUsageLimit({ error: { message: "GoUsageLimitError" } })).toBe(false);
    expect(isOpenCodeGoUsageLimit({ error: { error: { name: "GoUsageLimitError" } } })).toBe(false);

    expect(
      classifyHttpFailure({
        route: goRoute,
        providerKind: "opencode-go",
        errorPayload: { error: { name: "GoUsageLimitError", message: "quota" } },
        streamEvent: true,
      }).code,
    ).toBe("rate_limited");

    expect(
      classifyHttpFailure({
        route: goRoute,
        providerKind: "openai",
        errorPayload: { error: { name: "GoUsageLimitError", message: "quota" } },
        streamEvent: true,
      }).code,
    ).toBe("internal");
  });
});
```

2. Add OpenAI Chat SSE error classification and lazy `start` tests at the end of `tests/ai/transports/openai-chat.test.ts`:

```ts
describe("OpenAIChatTransport lazy start and SSE error classification", () => {
  it("does not emit start on a role-only prelude chunk before an in-stream SSE error", async () => {
    const { transport } = setup([
      {
        sse: [
          sseData(streamChunk({ role: "assistant" }, null)),
          sseData({ error: { type: "rate_limit_error", code: "rate_limit_exceeded", message: "slow down" } }),
        ],
      },
    ]);

    const emitted: StreamEvent[] = [];
    const error = await (async () => {
      for await (const event of transport.stream(requestFor({ messages: [{ role: "user", content: "hi" }] }))) {
        emitted.push(event);
      }
      return undefined;
    })().catch((caught: unknown) => caught);

    expect(emitted).toEqual([]);
    expect(error).toBeInstanceOf(PelenError);
    expect((error as PelenError).code).toBe("rate_limited");
  });

  it("does not emit start when stripped reasoning is followed by an in-stream error", async () => {
    const { transport } = setup([
      {
        sse: [
          sseData(streamChunk({ role: "assistant", reasoning_content: "hidden thinking" }, null)),
          sseData({ error: { type: "server_error", message: "upstream boom" } }),
        ],
      },
    ]);

    const emitted: StreamEvent[] = [];
    const error = await (async () => {
      for await (const event of transport.stream(
        requestFor({ messages: [{ role: "user", content: "hi" }], reasoning: "strip" }),
      )) {
        emitted.push(event);
      }
      return undefined;
    })().catch((caught: unknown) => caught);

    expect(emitted).toEqual([]);
    expect(error).toBeInstanceOf(PelenError);
    expect((error as PelenError).code).toBe("provider_unavailable");
  });

  it("emits start then finish for an empty completion that carries finish_reason", async () => {
    const { transport } = setup([
      sseResponse(streamChunk({ role: "assistant" }, null), streamChunk({}, "stop")),
    ]);

    const events = await collect(
      transport.stream(requestFor({ messages: [{ role: "user", content: "hi" }] })),
    );

    expect(events).toEqual([
      { type: "start", route },
      { type: "finish", route, reason: "stop" },
    ]);
  });

  it("throws invalid_output without emitting start when truncated after only a role prelude", async () => {
    const { transport } = setup([
      { sse: [sseData(streamChunk({ role: "assistant" }, null)), sseData("[DONE]")] },
    ]);

    const emitted: StreamEvent[] = [];
    const error = await (async () => {
      for await (const event of transport.stream(requestFor({ messages: [{ role: "user", content: "hi" }] }))) {
        emitted.push(event);
      }
      return undefined;
    })().catch((caught: unknown) => caught);

    expect(emitted).toEqual([]);
    expect(error).toBeInstanceOf(PelenError);
    expect((error as PelenError).code).toBe("invalid_output");
  });

  it("classifies OpenCode Go in-stream GoUsageLimitError as rate_limited", async () => {
    const goRoute: Route = { provider: "opencode-go", model: "deepseek-v4.1-flash" };
    const recording = createRecordingFetch([
      {
        sse: [
          sseData(streamChunk({ role: "assistant" }, null)),
          sseData({ error: { name: "GoUsageLimitError", message: "quota reached" } }),
        ],
      },
    ]);
    const transport = new OpenAIChatTransport({
      apiKey: API_KEY,
      baseURL: BASE_URL,
      fetch: recording.fetch,
      providerKind: "opencode-go",
    });

    const emitted: StreamEvent[] = [];
    const error = await (async () => {
      for await (const event of transport.stream(
        requestFor({ messages: [{ role: "user", content: "hi" }] }, { route: goRoute }),
      )) {
        emitted.push(event);
      }
      return undefined;
    })().catch((caught: unknown) => caught);

    expect(emitted).toEqual([]);
    expect(error).toBeInstanceOf(PelenError);
    expect((error as PelenError).code).toBe("rate_limited");
  });
});
```

3. Add OpenCode Go `GoUsageLimitError` SSE classification test at the end of `tests/ai/transports/anthropic-messages.test.ts`:

```ts
describe("AnthropicMessagesTransport shared SSE error classification", () => {
  it("classifies OpenCode Go GoUsageLimitError SSE events as rate_limited only for opencode-go", async () => {
    const goRoute: Route = { provider: "opencode-go", model: "claude-haiku-5-5" };
    const frame: Frame = {
      event: "error",
      data: { type: "error", error: { name: "GoUsageLimitError", message: "quota reached" } },
    };

    const goRecording = createRecordingFetch([sseResponse([frame])]);
    const goTransport = new AnthropicMessagesTransport({
      apiKey: API_KEY,
      baseURL: BASE_URL,
      fetch: goRecording.fetch,
      providerKind: "opencode-go",
    });
    const goError = await (async () => {
      for await (const _ of goTransport.stream(
        requestFor({ messages: [{ role: "user", content: "hi" }] }, { route: goRoute }),
      )) {
        // drain
      }
      return undefined;
    })().catch((caught: unknown) => caught);
    expect(goError).toBeInstanceOf(PelenError);
    expect((goError as PelenError).code).toBe("rate_limited");

    const anthropicRecording = createRecordingFetch([sseResponse([frame])]);
    const anthropicTransport = new AnthropicMessagesTransport({
      apiKey: API_KEY,
      baseURL: BASE_URL,
      fetch: anthropicRecording.fetch,
      providerKind: "anthropic",
    });
    const anthropicError = await (async () => {
      for await (const _ of anthropicTransport.stream(
        requestFor({ messages: [{ role: "user", content: "hi" }] }),
      )) {
        // drain
      }
      return undefined;
    })().catch((caught: unknown) => caught);
    expect(anthropicError).toBeInstanceOf(PelenError);
    expect((anthropicError as PelenError).code).toBe("internal");
  });
});
```

4. Add an OpenCode Go stream failover contract test in `tests/ai/providers/contracts.test.ts` (inside `describe("public Router provider contracts", ...)`):

```ts
  it("falls back when Go emits a role prelude then an in-stream GoUsageLimitError", async () => {
    const fetch = createRecordingFetch([
      {
        sse: [
          sseData({
            id: "c",
            object: "chat.completion.chunk",
            created: 1,
            model: CHAT_MODEL,
            choices: [{ index: 0, delta: { role: "assistant" }, finish_reason: null }],
          }),
          sseData({ error: { name: "GoUsageLimitError", message: "quota" } }),
        ],
      },
    ]);
    const backup = fakeTransport({
      streamScripts: [[{ type: "start" }, { type: "text-delta", text: "from-backup" }, { type: "finish" }]],
    });
    const cooldowns = memoryCooldownStore();
    const router = createRouter({
      providers: [opencodeGo({ apiKey: "synthetic", defaultModel: CHAT_MODEL, fetch: fetch.fetch }), customTransport("backup", backup)],
      cooldowns,
    });

    const events = await collect(router.stream(REQUEST));

    expect(events).toEqual([
      { type: "start", route: { provider: "backup", model: "backup-model" } },
      { type: "text-delta", text: "from-backup" },
      { type: "finish", route: { provider: "backup", model: "backup-model" }, reason: "stop" },
    ]);
    expect(await cooldowns.list()).toHaveLength(1);
    expect((await cooldowns.list())[0]?.reason).toBe("rate_limited");
  });
```

5. Add an end-to-end Router stream failover test with real `openai()` + `anthropic()` SSE streams in `tests/ai/router/stream.test.ts`:

```ts
  it("falls over from OpenAI role-prelude SSE error to Anthropic before any output is emitted", async () => {
    const openaiFetch = createRecordingFetch([
      {
        sse: [
          sseData({
            id: "chatcmpl-1",
            object: "chat.completion.chunk",
            created: 1,
            model: "gpt-6-luna",
            choices: [{ index: 0, delta: { role: "assistant" }, finish_reason: null }],
          }),
          sseData({ error: { type: "permission_error", message: "Model access is disabled" } }),
        ],
      },
    ]);
    const anthropicFetch = createRecordingFetch([
      {
        sse: [
          `event: message_start\ndata: ${JSON.stringify({
            type: "message_start",
            message: {
              id: "msg_1",
              type: "message",
              role: "assistant",
              model: "claude-haiku-5-5",
              content: [],
              usage: { input_tokens: 4, output_tokens: 1 },
            },
          })}\n\n`,
          `event: content_block_start\ndata: ${JSON.stringify({
            type: "content_block_start",
            index: 0,
            content_block: { type: "text", text: "" },
          })}\n\n`,
          `event: content_block_delta\ndata: ${JSON.stringify({
            type: "content_block_delta",
            index: 0,
            delta: { type: "text_delta", text: "Hello from Anthropic" },
          })}\n\n`,
          `event: message_delta\ndata: ${JSON.stringify({
            type: "message_delta",
            delta: { stop_reason: "end_turn" },
            usage: { output_tokens: 3 },
          })}\n\n`,
          `event: message_stop\ndata: ${JSON.stringify({ type: "message_stop" })}\n\n`,
        ],
      },
    ]);
    const router = createRouter({
      providers: [
        openai({ apiKey: "synthetic-openai", defaultModel: "gpt-6-luna", fetch: openaiFetch.fetch }),
        anthropic({ apiKey: "synthetic-anthropic", defaultModel: "claude-haiku-5-5", fetch: anthropicFetch.fetch }),
      ],
    });

    const events = await collect(router.stream(REQUEST));

    expect(events.filter((event) => event.type === "start")).toEqual([
      { type: "start", route: { provider: "anthropic", model: "claude-haiku-5-5" } },
    ]);
    expect(
      events
        .flatMap((event) => (event.type === "text-delta" ? [event.text] : []))
        .join(""),
    ).toBe("Hello from Anthropic");
    expect(openaiFetch.requests).toHaveLength(1);
    expect(anthropicFetch.requests).toHaveLength(1);
  });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/ai/transports/http-errors.test.ts tests/ai/transports/openai-chat.test.ts tests/ai/transports/anthropic-messages.test.ts tests/ai/providers/contracts.test.ts tests/ai/router/stream.test.ts`
Expected: FAIL because `isOpenCodeGoUsageLimit` does not exist yet, `classifyHttpFailure` returns `"internal"` for `status === undefined && streamEvent === true`, and `OpenAIChatTransport.stream()` emits `{ type: "start" }` eagerly on the role-only prelude chunk.

- [ ] **Step 3: Write minimal implementation**

1. Update `src/ai/transports/http-errors.ts` with `isOpenCodeGoUsageLimit`, `providerType?: string`, and exact-token SSE classification:

```ts
const OPENCODE_GO_MISSING_SESSION = "MissingSessionID";
const OPENCODE_GO_USAGE_LIMIT = "GoUsageLimitError";

function hasExactIdentifier(value: unknown, identifier: string): boolean {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return record.type === identifier || record.code === identifier;
}

function hasExactNamedIdentifier(value: unknown, identifier: string): boolean {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return record.type === identifier || record.code === identifier || record.name === identifier;
}

/** True only when this object itself carries the exact identifier as `type` or `code`; never recurses. */
export function hasOpenCodeGoMissingSessionIdentifier(value: unknown): boolean {
  return hasExactIdentifier(value, OPENCODE_GO_MISSING_SESSION);
}

/**
 * True only when a parsed error payload carries the exact OpenCode Go
 * MissingSessionID identifier as `type` or `code`, either at the top level or in
 * the nested `error` object. Message text is never inspected.
 */
export function isOpenCodeGoMissingSession(payload: unknown): boolean {
  if (hasOpenCodeGoMissingSessionIdentifier(payload)) {
    return true;
  }
  if (typeof payload !== "object" || payload === null) {
    return false;
  }
  return hasExactIdentifier((payload as { error?: unknown }).error, OPENCODE_GO_MISSING_SESSION);
}

/**
 * True only when a parsed error payload carries the exact OpenCode Go
 * GoUsageLimitError identifier as `type`, `code`, or `name`, either at the top
 * level or in the nested `error` object. Message text is never inspected.
 */
export function isOpenCodeGoUsageLimit(payload: unknown): boolean {
  if (hasExactNamedIdentifier(payload, OPENCODE_GO_USAGE_LIMIT)) {
    return true;
  }
  if (typeof payload !== "object" || payload === null) {
    return false;
  }
  return hasExactNamedIdentifier((payload as { error?: unknown }).error, OPENCODE_GO_USAGE_LIMIT);
}

export interface ClassifyHttpFailureInput {
  route?: Route;
  status?: number;
  providerCode?: string;
  providerType?: string;
  parameter?: string;
  retryAfter?: string | null;
  signal?: AbortSignal;
  networkFailure?: boolean;
  /** Actual provider kind of the Route; enables exact provider-specific codes only. */
  providerKind?: TransportProviderKind;
  /** Parsed structured error payload; inspected only for exact provider-specific identifiers. */
  errorPayload?: unknown;
  /** True for structured error events inside an established stream (no HTTP status). */
  streamEvent?: boolean;
}
```

Add the exact SSE token sets and helper right below `UNSUPPORTED_CAPABILITY_PARAMETERS` in `src/ai/transports/http-errors.ts`:

```ts
const SSE_RATE_LIMIT_CODES = new Set([
  "rate_limit_error",
  "rate_limit_exceeded",
  "insufficient_quota",
]);

const SSE_UNAVAILABLE_CODES = new Set([
  "server_error",
  "overloaded_error",
  "api_error",
  "service_unavailable",
  "upstream_error",
  "internal_error",
]);

const SSE_TIMEOUT_CODES = new Set([
  "timeout_error",
  "request_timeout",
]);

const SSE_AUTH_CODES = new Set([
  "authentication_error",
  "permission_error",
  "invalid_api_key",
]);

const SSE_INVALID_REQUEST_CODES = new Set([
  "invalid_request_error",
  "not_found_error",
  "request_too_large",
  "context_length_exceeded",
]);

function classifySseToken(
  token: string,
  parameter: string | undefined,
  route: Route | undefined,
  retryAfterMs: number | undefined,
): PelenError | undefined {
  if (SSE_RATE_LIMIT_CODES.has(token)) {
    return new PelenError("rate_limited", errorOptions(route, undefined, retryAfterMs));
  }
  if (SSE_UNAVAILABLE_CODES.has(token)) {
    return new PelenError("provider_unavailable", errorOptions(route, undefined, retryAfterMs));
  }
  if (SSE_TIMEOUT_CODES.has(token)) {
    return new PelenError("timeout", errorOptions(route));
  }
  if (SSE_AUTH_CODES.has(token)) {
    return new PelenError("auth", errorOptions(route));
  }
  if (POLICY_CODES.has(token)) {
    return new PelenError("policy", errorOptions(route));
  }
  if (UNSUPPORTED_CAPABILITY_CODES.has(token)) {
    const error = new PelenError("unsupported_capability", errorOptions(route));
    return parameter !== undefined && parameter !== "response_format"
      ? markNonResponseFormatCapabilityError(error)
      : error;
  }
  if (SSE_INVALID_REQUEST_CODES.has(token)) {
    return new PelenError("invalid_request", errorOptions(route));
  }
  return undefined;
}
```

And in `classifyHttpFailure(input)` right after `const parameter = normalizeToken(input.parameter);`:

```ts
  const providerType = normalizeToken(input.providerType);

  if (status === undefined && input.streamEvent === true) {
    if (
      input.providerKind === "opencode-go" &&
      (input.providerCode?.trim() === OPENCODE_GO_USAGE_LIMIT ||
        input.providerType?.trim() === OPENCODE_GO_USAGE_LIMIT ||
        isOpenCodeGoUsageLimit(input.errorPayload))
    ) {
      return new PelenError("rate_limited", errorOptions(route, undefined, retryAfterMs));
    }
    if (providerCode !== undefined) {
      const matched = classifySseToken(providerCode, parameter, route, retryAfterMs);
      if (matched !== undefined) {
        return matched;
      }
    }
    if (providerType !== undefined && providerType !== providerCode) {
      const matched = classifySseToken(providerType, parameter, route, retryAfterMs);
      if (matched !== undefined) {
        return matched;
      }
    }
    return new PelenError("internal", errorOptions(route));
  }
```

2. Update `src/ai/transports/openai-chat.ts`:

- Update import from `./http-errors.js`:

```ts
import {
  classifyHttpFailure,
  hasOpenCodeGoMissingSessionIdentifier,
  isOpenCodeGoUsageLimit,
} from "./http-errors.js";
```

- Add `extractApiErrorType` next to `extractApiErrorCode`:

```ts
function extractApiErrorType(error: APIError): string | undefined {
  return nonEmptyString(error.type) ?? nonEmptyString(readStringProperty(error.error, "type"));
}
```

- Add frozen OpenCode Go usage-limit sentinel and `openCodeGoErrorPayload` next to `openCodeGoMissingSessionPayload`:

```ts
const OPENCODE_GO_USAGE_LIMIT_PAYLOAD = Object.freeze({ name: "GoUsageLimitError" });

function openCodeGoErrorPayload(
  error: APIError,
  providerKind: TransportProviderKind | undefined,
  streamEvent: boolean,
): unknown {
  const missingSession = openCodeGoMissingSessionPayload(error, providerKind);
  if (missingSession !== undefined) {
    return missingSession;
  }
  if (
    streamEvent &&
    providerKind === "opencode-go" &&
    isOpenCodeGoUsageLimit(error.error)
  ) {
    return OPENCODE_GO_USAGE_LIMIT_PAYLOAD;
  }
  return undefined;
}
```

- Update the `APIError` branch in `mapTransportError`:

```ts
  if (error instanceof APIError) {
    const status = typeof error.status === "number" ? error.status : undefined;
    const streamEvent = status === undefined;
    const providerCode = extractApiErrorCode(error);
    const providerType = extractApiErrorType(error);
    const parameter = extractApiErrorParam(error);
    const retryAfter = error.headers?.get("retry-after") ?? undefined;
    return classifyHttpFailure({
      route,
      status,
      providerCode,
      providerType,
      parameter,
      retryAfter,
      signal,
      ...(providerKind !== undefined ? { providerKind } : {}),
      // Only exact frozen Go sentinels are passed on; status is absent only for
      // in-stream error events.
      errorPayload: openCodeGoErrorPayload(error, providerKind, streamEvent),
      streamEvent,
    });
  }
```

- Replace eager `start` emission in `OpenAIChatTransport.stream()` (`src/ai/transports/openai-chat.ts:936-1039`) with lazy `emit(event)`:

```ts
    const routeCopy: Route = { provider: route.provider, model: route.model };
    const reasoningFilter = createReasoningFilter(request.reasoning ?? "preserve");
    const toolAssembler = createToolCallAssembler();

    let finishReason: FinishReason = "unknown";
    let receivedFinish = false;
    let started = false;
    let usage: Usage | undefined;
    let completed = false;

    function* emit(event: StreamEvent): Generator<StreamEvent> {
      if (!started) {
        if (signal.aborted) {
          throw new PelenError("aborted", { route: routeCopy });
        }
        started = true;
        yield { type: "start", route: routeCopy };
      }
      if (signal.aborted) {
        throw new PelenError("aborted", { route: routeCopy });
      }
      yield event;
    }

    try {
      for await (const chunk of sdkStream) {
        if (signal.aborted) {
          throw new PelenError("aborted", { route: routeCopy });
        }

        const chunkUsage = normalizeUsage(chunk.usage);
        if (chunkUsage !== undefined) {
          usage = chunkUsage;
        }

        const choice = chunk.choices[0];
        if (choice === undefined) {
          continue;
        }

        const delta = choice.delta;
        const reasoningChunk = readReasoningField(delta);
        if (reasoningChunk !== undefined && reasoningChunk.length > 0) {
          for (const event of reasoningFilter.pushReasoning(reasoningChunk)) {
            yield* emit(event);
          }
        }

        if (typeof delta.content === "string" && delta.content.length > 0) {
          for (const event of reasoningFilter.endReasoning()) {
            yield* emit(event);
          }
          for (const event of reasoningFilter.pushText(delta.content)) {
            yield* emit(event);
          }
        }

        if (delta.tool_calls !== undefined && delta.tool_calls.length > 0) {
          for (const event of reasoningFilter.endReasoning()) {
            yield* emit(event);
          }
          for (const toolCall of delta.tool_calls) {
            const deltaEvent: Extract<StreamEvent, { type: "tool-call-delta" }> = {
              type: "tool-call-delta",
              index: toolCall.index,
              ...(toolCall.id !== undefined && toolCall.id.length > 0 ? { id: toolCall.id } : {}),
              ...(toolCall.function?.name !== undefined && toolCall.function.name.length > 0
                ? { name: toolCall.function.name }
                : {}),
              ...(toolCall.function?.arguments !== undefined &&
              toolCall.function.arguments.length > 0
                ? { argumentsDelta: toolCall.function.arguments }
                : {}),
            };
            toolAssembler.push(deltaEvent);
            yield* emit(deltaEvent);
          }
        }

        if (choice.finish_reason != null) {
          finishReason = normalizeFinishReason(choice.finish_reason);
          receivedFinish = true;
        }
      }

      if (signal.aborted) {
        throw new PelenError("aborted", { route: routeCopy });
      }

      if (!receivedFinish) {
        throw new PelenError("invalid_output", { route: routeCopy });
      }

      for (const event of reasoningFilter.finish()) {
        yield* emit(event);
      }

      const assembledTools = toolAssembler.finish();
      for (const toolCall of assembledTools) {
        yield* emit({ type: "tool-call", toolCall });
      }

      yield* emit({
        type: "finish",
        route: routeCopy,
        reason: finishReason,
        ...(usage !== undefined ? { usage } : {}),
      });
      completed = true;
    } catch (error) {
      throw mapTransportError(error, routeCopy, signal, this.providerKind);
    } finally {
      if (!completed && !sdkStream.controller.signal.aborted) {
        sdkStream.controller.abort();
      }
    }
```

3. Update `src/ai/transports/anthropic-messages.ts`:

- Update import at line 27 to drop the now-unused `isOpenCodeGoMissingSession`:

```ts
import { classifyHttpFailure } from "./http-errors.js";
```

- Replace `classifyAnthropicSseError` (`src/ai/transports/anthropic-messages.ts:338-368`):

```ts
function classifyAnthropicSseError(
  errorType: string | undefined,
  route: Route,
  payload: unknown,
  providerKind: TransportProviderKind | undefined,
): PelenError {
  return classifyHttpFailure({
    route,
    providerCode: errorType,
    ...(providerKind !== undefined ? { providerKind } : {}),
    errorPayload: payload,
    streamEvent: true,
  });
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/ai/transports/http-errors.test.ts tests/ai/transports/openai-chat.test.ts tests/ai/transports/anthropic-messages.test.ts tests/ai/providers/contracts.test.ts tests/ai/router/stream.test.ts`
Expected: PASS across all transport, contract, and Router stream failover tests, including existing BOM/escape and `MissingSessionID` negative tests.

- [ ] **Step 5: Commit**

```bash
git add src/ai/transports/http-errors.ts src/ai/transports/openai-chat.ts src/ai/transports/anthropic-messages.ts tests/ai/transports/http-errors.test.ts tests/ai/transports/openai-chat.test.ts tests/ai/transports/anthropic-messages.test.ts tests/ai/providers/contracts.test.ts tests/ai/router/stream.test.ts
git commit -m "fix(ai): classify SSE errors and defer OpenAI stream start"
```

---

### Task 3: Sync TSDoc, site docs, public skills, rebuild embedded skills, and verify gates

Preserves glossary terms (`Router`, `Route`, `Route Ladder`, `Fallback`, `Cooldown`, `Pinned Route`, `Transport`, `Stream Event`, `Script Outcome`), current `KNOWN_MODELS` IDs, TSDoc style rules, and rule-6 `skills/` + site synchronization.

**Files:**
- Modify: `src/ai/types.ts:34-45,508-516`
- Modify: `src/testing/eval.ts:175-183`
- Modify: `site/content/testing.md:56-59,117-121`
- Modify: `site/content/ai.md:72-104`
- Modify: `skills/pelen-testing/SKILL.md:105-108`
- Modify: `skills/pelen-ai/SKILL.md:191-199`
- Regenerate: `src/skills/data.ts` (via `npm run skills:write`)

- [ ] **Step 1: Update TSDoc in `src/ai/types.ts` and `src/testing/eval.ts`**

1. Update `ErrorCode` (`src/ai/types.ts:34-44`) and `RoutingPolicy.fallbackOn` (`src/ai/types.ts:508-516`):

```ts
/**
 * Machine-readable failure category carried by every {@link PelenError}.
 *
 * @remarks
 * `rate_limited`, `provider_unavailable`, `timeout` and `auth` are Fallback-eligible by default on
 * unpinned Route Ladders (see {@link RoutingPolicy.fallbackOn}); Pinned Routes still treat `auth`
 * as terminal, and `aborted`, `model_not_allowed`, `routes_exhausted` and `invalid_output` never
 * trigger Fallback. `configuration` reports an invalid {@link RouterConfig}, `route_unresolved` a
 * request that names an unknown Provider or an ambiguous Model, and `internal` an unexpected
 * Transport failure.
 */
```

```ts
  /**
   * Error codes that move the request to the next Route on the Ladder.
   *
   * @remarks `aborted`, `model_not_allowed`, `routes_exhausted` and `invalid_output` never fall back. Pinned Routes also treat `auth` as terminal and rethrow `PelenError("auth")` directly.
   * @default ["rate_limited", "provider_unavailable", "timeout", "auth"]
   */
  fallbackOn: readonly ErrorCode[];
```

2. Update `scriptedJudge` TSDoc (`src/testing/eval.ts:175-182`):

```ts
 * consuming an entry. Without a signal or `timeoutMs`, `fail.hang()` never settles.
 * An `Error` entry (or one returned by a script function) is thrown as is. Fallback-eligible
 * `fail.*` outcomes (`rate_limited`, `provider_unavailable`, `timeout`, plus `auth` on unpinned
 * requests under the Router's default policy) are wrapped in {@link RoutesExhaustedError} with the
 * failed attempt, matching the real Router; pinned `auth` (`provider`, `model`, or `fallback: false`
 * without `fallback: true`), terminal failures (`policy`, `invalid_output`, etc.), validation
 * errors, and caller cancellation or `request.timeoutMs` expiry are thrown directly.
```

- [ ] **Step 2: Update site docs and public skills**

1. Update `site/content/testing.md:57` (split `fail.auth()` and `fail.policy()`):

```markdown
| `fail.auth()` | `auth`: falls back on unpinned ladders without a cooldown; terminal on pinned routes |
| `fail.policy()` | Terminal under the default policy (no fallback) |
```

And update `site/content/testing.md:119`:

```markdown
- **Error semantics**: fallback-eligible `fail.*` outcomes (`rate_limited`, `provider_unavailable`, `timeout`, plus `auth` on unpinned requests) reject with `RoutesExhaustedError`, while pinned `auth` (`provider`, `model`, or `fallback: false` without `fallback: true`), explicit `Error` values, terminal failures, `invalid_output`, aborted `request.signal` (`aborted`), and real-time `request.timeoutMs` (`timeout`) preserve their individual errors.
```

2. Update `site/content/ai.md:72-97` under `## Fallback ladders and cooldowns`:

```markdown
## Fallback ladders and cooldowns

`.fallback(...)` orders routes by provider ID (using `defaultModel`) or `{ provider, model }`. Unpinned ladders fall back by default on `rate_limited`, `provider_unavailable`, `timeout`, and `auth` (for example HTTP 401/403 credential or workspace model-access denials, plus pre-output structured SSE errors). Rate-limit and provider-unavailable errors record a cooldown in a `CooldownStore` and advance to the next eligible route; `auth` errors advance without writing a cooldown or retrying the same route:

- `memoryCooldownStore()`: in-process store for serverless functions and tests.
- `fileCooldownStore({ path?, lockTimeoutMs? })` (`@pelen/kit/ai/fs`, Node/Bun/Deno): lock-guarded JSON at `$XDG_CACHE_HOME/pelen/cooldowns.json` (or `~/.cache/pelen/cooldowns.json`).
- Custom store: implement `{ get, set, list }` against Redis, SQLite, Postgres, or KV/D1.

Combine a fallback ladder with disk-backed cooldowns and a per-request timeout (`openCodeAuthFile()` is covered under [Credential Source](#credential-source)):

```ts
import { opencodeGo, openai, pelen } from "@pelen/kit/ai";
import { fileCooldownStore, openCodeAuthFile } from "@pelen/kit/ai/fs";

const router = pelen()
  .use(opencodeGo({ defaultModel: "glm-5.4", credentialSource: openCodeAuthFile() }))
  .use(openai({ defaultModel: "gpt-6-luna" }))
  .fallback("opencode-go", "openai")
  .cooldowns(fileCooldownStore())
  .timeout(30_000)
  .build();
```

Pinning `{ provider, model }` (or setting `fallback: false`) disables fallback unless `fallback: true` is passed, keeping `auth` terminal and preserving direct `PelenError("auth")` diagnostics. Callers requiring strict fail-fast on `auth` across unpinned ladders can pass an explicit `policy.fallbackOn` without `"auth"`. During streaming, fallback is permitted only before the first caller-visible event is emitted; if every route fails or is cooling down, the router throws `RoutesExhaustedError`.
```

3. Update `skills/pelen-testing/SKILL.md:106`:

```markdown
- `scriptedJudge` parses Script Outcome text like the router (JSON extraction, then `schema.validate`). Fallback-eligible `fail.*` outcomes (`rate_limited`, `provider_unavailable`, `timeout`, plus `auth` on unpinned requests) exhaust the simulated route and reject with `RoutesExhaustedError` carrying one failed attempt (matching `Router.completeObject()`), while pinned `auth` (`provider`, `model`, or `fallback: false` without `fallback: true`), explicit `Error` entries, terminal failures, `invalid_output`, an aborted signal (`aborted`), and `request.timeoutMs` (real time, `timeout`) retain their individual error semantics.
```

4. Update `skills/pelen-ai/SKILL.md:195`:

```markdown
- Route Ladders & discovery: `.fallback(...)`, `RouterConfig.fallback`, `RequestOptions.ladder`, and `StatusOptions.ladder` allow repeated providers with unique `(provider, model)` pairs (`.fallback` takes provider IDs or `{ provider, model }` routes; `status().routes` lists all steps, `status().ladder` lists unique providers). Default `policy.fallbackOn` is `["rate_limited", "provider_unavailable", "timeout", "auth"]` on unpinned ladders (`auth` writes no Cooldown and never retries; Pinned Routes keep `auth` terminal; override `policy.fallbackOn` to opt out). Cooldowns default to provider ID; pass `quotaScope` for per-model cooldowns, tune `policy.maxAttempts` for long ladders, and note `fallback: true` keeps sibling steps when a provider repeats. `router.ladderSettings` (`validateLadder`, `listProviderModels`) and `router.modelSettings` (`allows`, `listProviderModels`) share one cached, non-fatal discovery layer.
```

- [ ] **Step 3: Rebuild library + embedded skills and run all verification gates**

Run:
```bash
npm run skills:write && npm run build && npm run docs:coverage && npm run docs:check && npx vitest run tests/site tests/skills && npm run site:build && npm run guard:bundle -- --bundle site/dist && npm run guard && npm run lint && npm run typecheck && npm run test
```
Expected:
- `npm run skills:write` regenerates `src/skills/data.ts` and `npm run build` compiles `dist/` declarations cleanly.
- `npm run docs:coverage` and `npm run docs:check` pass with zero TSDoc, snippet, model ID, or skill drift errors.
- `tests/site` and `tests/skills` pass.
- `npm run site:build` and `npm run guard:bundle -- --bundle site/dist` pass.
- `npm run guard`, `npm run lint`, `npm run typecheck`, and `npm run test` all pass with zero failures.

- [ ] **Step 4: Commit**

```bash
git add src/ai/types.ts src/testing/eval.ts site/content/testing.md site/content/ai.md skills/pelen-testing/SKILL.md skills/pelen-ai/SKILL.md src/skills/data.ts
git commit -m "docs: document default auth fallback and SSE stream failover"
```
