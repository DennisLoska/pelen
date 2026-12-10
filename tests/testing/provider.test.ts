import { describe, expect, it } from "vitest";

import { createRouter } from "../../src/ai/router/router.js";
import type { CompletionRequest, StreamEvent } from "../../src/ai/types.js";
import { PelenAssertionError, PelenScriptError } from "../../src/testing/errors.js";
import { fail, reply } from "../../src/testing/outcomes.js";
import { scriptedModel, scriptedProvider } from "../../src/testing/provider.js";

const ask: CompletionRequest = { messages: [{ role: "user", content: "hi" }] };

async function drain(stream: AsyncIterable<StreamEvent>): Promise<StreamEvent[]> {
  const events: StreamEvent[] = [];
  for await (const event of stream) events.push(event);
  return events;
}

describe("scriptedProvider", () => {
  it("is a real custom provider config with a default model", () => {
    const provider = scriptedProvider("openai", [reply.text("x")], { timeoutMs: 1_000 });
    expect(provider).toMatchObject({ kind: "custom", id: "openai", defaultModel: "test-model", timeoutMs: 1_000 });
    expect(provider.remaining).toBe(1);
    expect(() => scriptedProvider("", [])).toThrow(TypeError);
    expect(() => scriptedProvider("p", [{ kind: "reply.text" } as never])).toThrow(TypeError);
    expect(() => scriptedProvider("p", [], { whenExhausted: "loop" as never })).toThrow(TypeError);
  });

  it("records each call with a cloned, frozen, signal-free request", async () => {
    const provider = scriptedProvider("p", [reply.text("one"), reply.text("two")], { headers: { "x-provider": "1" } });
    const router = createRouter({ providers: [provider] });
    const controller = new AbortController();
    await router.complete({ ...ask, signal: controller.signal, temperature: 0.2 });
    await drain(router.stream({ ...ask, provider: "p", model: "other" }));

    const [first, second] = provider.calls;
    expect(first).toMatchObject({
      index: 0,
      method: "complete",
      route: { provider: "p", model: "test-model" },
      outcome: "reply.text",
      aborted: false,
      settled: true,
      cloned: true,
    });
    expect(first?.request).not.toHaveProperty("signal");
    expect(first?.request.temperature).toBe(0.2);
    expect(Object.isFrozen(first?.request)).toBe(true);
    expect(Object.isFrozen(first?.request.messages)).toBe(true);
    expect(first?.headers).toMatchObject({ "x-provider": "1" });
    expect(second).toMatchObject({ index: 1, method: "stream", route: { provider: "p", model: "other" }, settled: true });
    provider.assertConsumed();
  });

  it("falls back to a frozen shallow copy when the request cannot be structured-cloned", async () => {
    const provider = scriptedProvider("p", [reply.text("ok")]);
    const controller = new AbortController();
    const tools = [{ name: "lookup", inputSchema: { type: "object", resolve: () => "not cloneable" } }];
    expect(() => structuredClone(tools)).toThrow();
    await createRouter({ providers: [provider] }).complete({ ...ask, tools, signal: controller.signal });

    const [call] = provider.calls;
    expect(call?.cloned).toBe(false);
    expect(call?.request).not.toHaveProperty("signal");
    expect(Object.isFrozen(call?.request)).toBe(true);
    expect(call?.request.messages).toEqual(ask.messages);
    expect(call?.request.tools).toBe(tools);
    provider.assertConsumed();
  });

  it("rejects duplicate scripted model ids", () => {
    expect(() =>
      scriptedProvider("p", [], { models: [scriptedModel("fast", [reply.text("a")]), scriptedModel("fast", [reply.text("b")])] }),
    ).toThrow(new TypeError('scriptedProvider("p"): models contains duplicate model id "fast"; merge its outcomes into one scriptedModel'));
  });

  it("throws on exhaustion, records the violation, and the Router masks it as internal", async () => {
    const provider = scriptedProvider("p", [reply.text("only")]);
    const router = createRouter({ providers: [provider] });
    await router.complete(ask);
    await expect(router.complete(ask)).rejects.toMatchObject({ code: "internal" });
    expect(provider.violations).toHaveLength(1);
    expect(provider.violations[0]).toBeInstanceOf(PelenScriptError);
    expect(provider.violations[0]?.message).toContain('scripted provider "p" has no outcome left for call #2');
    expect(provider.calls[1]?.outcome).toBe("violation");
    expect(() => provider.assertConsumed()).toThrow(PelenAssertionError);
  });

  it("repeats the last outcome when whenExhausted is repeat-last", async () => {
    const provider = scriptedProvider("p", [reply.text("again")], { whenExhausted: "repeat-last" });
    const router = createRouter({ providers: [provider] });
    await router.complete(ask);
    await expect(router.complete(ask)).resolves.toMatchObject({ text: "again" });
    expect(provider.violations).toEqual([]);
    const empty = scriptedProvider("e", [], { whenExhausted: "repeat-last" });
    await expect(createRouter({ providers: [empty] }).complete(ask)).rejects.toMatchObject({ code: "internal" });
    expect(empty.violations).toHaveLength(1);
  });

  it("keeps per-model queues with scriptedModel and lists their definitions", async () => {
    const provider = scriptedProvider("p", [reply.text("provider queue")], {
      models: [scriptedModel("fast", [reply.text("fast")]), scriptedModel("slow", [reply.text("slow")], { name: "Slow model" })],
    });
    expect(provider.defaultModel).toBe("fast");
    expect(provider.models).toEqual([{ id: "fast" }, { id: "slow", name: "Slow model" }]);
    const router = createRouter({ providers: [provider] });
    await expect(router.complete({ ...ask, model: "slow" })).resolves.toMatchObject({ text: "slow", route: { provider: "p", model: "slow" } });
    await expect(router.complete(ask)).resolves.toMatchObject({ text: "fast" });
    await expect(router.complete({ ...ask, provider: "p", model: "other" })).resolves.toMatchObject({ text: "provider queue" });
    const ids = (await router.listModels()).models.map((model) => model.id);
    expect(ids).toEqual(expect.arrayContaining(["fast", "slow"]));
    expect(ids).not.toContain("test-model");
    expect(provider.remaining).toBe(0);
    expect(() => scriptedModel("", [])).toThrow(TypeError);
  });

  it("enqueues outcomes, reports remaining kinds, and asserts consumption", () => {
    const provider = scriptedProvider("p");
    provider.enqueue(fail.rateLimited(), reply.text("x"));
    expect(provider.remaining).toBe(2);
    let caught: unknown;
    try {
      provider.assertConsumed();
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(PelenAssertionError);
    expect((caught as PelenAssertionError).message).toBe('scripted provider "p" has 2 unconsumed outcome(s): fail.rateLimited, reply.text');
    expect(() => provider.enqueue({ kind: "reply.text" } as never)).toThrow(TypeError);
  });

  it("asks script functions for outcomes and records thrown scripts as violations", async () => {
    const seen: string[] = [];
    const provider = scriptedProvider("p", (call) => {
      seen.push(`${call.index}:${call.method}:${call.route.model}`);
      return reply.text(`#${call.index}`);
    });
    await expect(createRouter({ providers: [provider] }).complete(ask)).resolves.toMatchObject({ text: "#0" });
    expect(seen).toEqual(["0:complete:test-model"]);
    const broken = scriptedProvider("b", () => {
      throw new Error("script bug");
    });
    await expect(createRouter({ providers: [broken] }).complete(ask)).rejects.toMatchObject({ code: "internal" });
    expect(broken.violations[0]?.cause).toBeInstanceOf(Error);
  });

  it("flags aborted calls when an outcome hangs past the provider timeout", async () => {
    const provider = scriptedProvider("p", [fail.hang()], { timeoutMs: 15 });
    await expect(createRouter({ providers: [provider], policy: { fallbackOn: [] } }).complete(ask)).rejects.toMatchObject({ code: "timeout" });
    expect(provider.calls[0]).toMatchObject({ aborted: true, settled: true });
  });

  describe("stream calls the consumer never pulled", () => {
    const transportRequest = (signal: AbortSignal) => ({
      route: { provider: "p", model: "test-model" },
      request: ask,
      signal,
      headers: {},
    });

    it("settles as aborted when the Router stream aborts between stream() and its first next()", async () => {
      const controller = new AbortController();
      const provider = scriptedProvider("p", () => {
        controller.abort();
        return fail.hang();
      });
      const router = createRouter({ providers: [provider], policy: { fallbackOn: [] } });
      await expect(drain(router.stream({ ...ask, signal: controller.signal }))).rejects.toBeDefined();
      expect(provider.calls[0]).toMatchObject({ aborted: true, settled: true });
    });

    it("settles when the attempt signal aborts before the first next()", () => {
      const provider = scriptedProvider("p", [fail.hang()]);
      const controller = new AbortController();
      provider.transport.stream(transportRequest(controller.signal));
      expect(provider.calls[0]?.settled).toBe(false);
      controller.abort();
      expect(provider.calls[0]).toMatchObject({ aborted: true, settled: true });
    });

    it("settles without abort when return() is called before the first next()", async () => {
      const provider = scriptedProvider("p", [reply.text("x")]);
      const iterator = provider.transport.stream(transportRequest(new AbortController().signal))[Symbol.asyncIterator]();
      await expect(iterator.return?.()).resolves.toMatchObject({ done: true });
      expect(provider.calls[0]).toMatchObject({ aborted: false, settled: true });
    });

    it("still settles a pulled stream only when it finishes", async () => {
      const provider = scriptedProvider("p", [reply.text("x")]);
      const controller = new AbortController();
      const iterator = provider.transport.stream(transportRequest(controller.signal))[Symbol.asyncIterator]();
      await expect(iterator.next()).resolves.toMatchObject({ value: { type: "start" } });
      controller.abort();
      expect(provider.calls[0]?.settled).toBe(false);
      await iterator.return?.();
      expect(provider.calls[0]).toMatchObject({ aborted: true, settled: true });
    });
  });
});
