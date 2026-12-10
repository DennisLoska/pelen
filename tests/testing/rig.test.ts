import { describe, expect, it } from "vitest";

import type { CompletionRequest } from "../../src/ai/types.js";
import { expectRoutes } from "../../src/testing/assert.js";
import { TEST_EPOCH_MS, testClock } from "../../src/testing/clock.js";
import { PelenAssertionError, PelenScriptError } from "../../src/testing/errors.js";
import { fail, reply } from "../../src/testing/outcomes.js";
import { scriptedProvider } from "../../src/testing/provider.js";
import { createTestRouter } from "../../src/testing/rig.js";
import { inspectableCooldownStore } from "../../src/testing/stores.js";

const ask: CompletionRequest = { messages: [{ role: "user", content: "hi" }] };

describe("createTestRouter", () => {
  it("falls down a three-provider ladder, skips cooled-down routes, and recovers after expiry", async () => {
    const t = createTestRouter({
      providers: [
        scriptedProvider("opencode-go", [fail.rateLimited({ retryAfterMs: 30_000 }), reply.text("go is back")]),
        scriptedProvider("openai", [fail.unavailable()]),
        scriptedProvider("anthropic", [reply.text("claude"), reply.text("claude again")]),
      ],
    });
    expectRoutes(await t.router.complete(ask))
      .toHaveAttempted(["opencode-go", "openai", "anthropic"])
      .toHaveFailedWith("opencode-go", "rate_limited")
      .toHaveSetCooldown("openai", { reason: "provider_unavailable", forMs: 60_000 })
      .toHaveSucceededOn("anthropic");
    t.clock.advance(29_999);
    expectRoutes(await t.router.complete(ask))
      .toHaveSkipped("opencode-go", "cooldown")
      .toHaveSkipped("openai", "cooldown")
      .toHaveSucceededOn("anthropic");
    t.clock.advance(1);
    const recovered = await t.router.complete(ask);
    expect(recovered.text).toBe("go is back");
    expectRoutes(recovered).toHaveSucceededOn("opencode-go");
    t.verify();
  });

  it("wires a Test Clock, inspectable cooldowns, recording usage and chained hooks by default", async () => {
    const events: string[] = [];
    const t = createTestRouter({
      providers: [
        scriptedProvider("openai", [fail.unavailable()]),
        scriptedProvider("anthropic", [reply.text("ok", { usage: { inputTokens: 1, outputTokens: 1 } })]),
      ],
      hooks: {
        onEvent: (event) => {
          events.push(event.type);
        },
      },
      policy: { defaultCooldownMs: 10_000 },
    });
    await t.router.complete(ask);
    expect(t.cooldowns.writes).toEqual([{ key: "openai", provider: "openai", until: TEST_EPOCH_MS + 10_000, reason: "provider_unavailable" }]);
    expect(t.usage.records).toHaveLength(1);
    expect(t.usage.records[0]).toMatchObject({ provider: "anthropic", timestamp: TEST_EPOCH_MS });
    expect(events).toContain("fallback");
    expect(t.trace.calls).toHaveLength(1);
    expect(t.provider("openai").calls).toHaveLength(1);
    expect(() => t.provider("missing")).toThrow(PelenScriptError);
    t.verify();
  });

  it("uses caller-supplied clock and stores", async () => {
    const clock = testClock({ start: 0 });
    const cooldowns = inspectableCooldownStore({ now: clock.now });
    const t = createTestRouter({ providers: [scriptedProvider("openai", [reply.text("ok")])], clock, cooldowns });
    expect(t.clock).toBe(clock);
    expect(t.cooldowns).toBe(cooldowns);
    expect(t.trace.calls).toEqual([]);
    await t.router.complete(ask);
    expect(t.trace.last().startedAt).toBe(0);
  });

  it("surfaces script violations in strict mode and masks them when strict is false", async () => {
    const strict = createTestRouter({ providers: [scriptedProvider("openai", [])] });
    const error = await strict.router.complete(ask).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(PelenScriptError);
    expect(expectRoutes(error).trace.error).toEqual({ code: "internal" });
    expect(() => strict.verify()).toThrow(PelenScriptError);

    const lenient = createTestRouter({ providers: [scriptedProvider("openai", [])], strict: false });
    await expect(lenient.router.complete(ask)).rejects.toMatchObject({ code: "internal" });
    expect(() => lenient.verify()).toThrow(PelenScriptError);
  });

  it("verify() reports unconsumed outcomes and calls that are still pending", async () => {
    const t = createTestRouter({ providers: [scriptedProvider("openai", [reply.text("a"), reply.text("b")])] });
    await t.router.complete(ask);
    expect(() => t.verify()).toThrow('scripted provider "openai" has 1 unconsumed outcome(s): reply.text');

    const pending = createTestRouter({ providers: [scriptedProvider("openai", [reply.text("a")])] });
    pending.router.stream(ask);
    let caught: unknown;
    try {
      pending.verify();
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(PelenAssertionError);
    expect((caught as PelenAssertionError).message).toBe(
      "call #1 stream is still pending; await it (or drain its stream) before verify()",
    );
  });
});
