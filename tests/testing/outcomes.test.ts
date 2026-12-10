import { describe, expect, it } from "vitest";

import { PelenError } from "../../src/ai/errors.js";
import { createRouter } from "../../src/ai/router/router.js";
import type { CompletionRequest, StreamEvent, StructuredSchema } from "../../src/ai/types.js";
import { fail, isScriptOutcome, reply, type ScriptOutcome } from "../../src/testing/outcomes.js";
import { scriptedProvider } from "../../src/testing/provider.js";

const ask: CompletionRequest = { messages: [{ role: "user", content: "hi" }] };
const route = { provider: "p", model: "test-model" };

const okSchema: StructuredSchema<{ ok: boolean }> = {
  name: "ok",
  jsonSchema: { type: "object" },
  validate(value) {
    if (typeof value === "object" && value !== null && typeof (value as { ok?: unknown }).ok === "boolean") {
      return value as { ok: boolean };
    }
    throw new Error("expected { ok: boolean }");
  },
};

function routerFor(...outcomes: ScriptOutcome[]) {
  return createRouter({ providers: [scriptedProvider("p", outcomes)], policy: { fallbackOn: [] } });
}

async function drain(stream: AsyncIterable<StreamEvent>): Promise<{ events: StreamEvent[]; error?: unknown }> {
  const events: StreamEvent[] = [];
  try {
    for await (const event of stream) events.push(event);
  } catch (error) {
    return { events, error };
  }
  return { events };
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected the promise to reject");
}

describe("reply outcomes", () => {
  it("renders reply.text as a Completion and as start/text-delta/finish events", async () => {
    await expect(routerFor(reply.text("hello")).complete(ask)).resolves.toEqual({
      route,
      text: "hello",
      toolCalls: [],
      finishReason: "stop",
    });
    const { events } = await drain(routerFor(reply.text("hello", { chunkSize: 2 })).stream(ask));
    expect(events).toEqual([
      { type: "start", route },
      { type: "text-delta", text: "he" },
      { type: "text-delta", text: "ll" },
      { type: "text-delta", text: "o" },
      { type: "finish", route, reason: "stop" },
    ]);
  });

  it("carries usage, finishReason and reasoning in both modes", async () => {
    const outcome = reply.text("done", { usage: { inputTokens: 3, outputTokens: 1 }, finishReason: "length", reasoning: "think" });
    await expect(routerFor(outcome).complete(ask)).resolves.toEqual({
      route,
      text: "done",
      reasoning: "think",
      toolCalls: [],
      finishReason: "length",
      usage: { inputTokens: 3, outputTokens: 1 },
    });
    const { events } = await drain(routerFor(outcome).stream(ask));
    expect(events).toEqual([
      { type: "start", route },
      { type: "reasoning-delta", text: "think" },
      { type: "text-delta", text: "done" },
      { type: "finish", route, reason: "length", usage: { inputTokens: 3, outputTokens: 1 } },
    ]);
  });

  it("streams reasoning, text and tool-call chunks in order with reply.stream", async () => {
    const outcome = reply.stream([{ reasoning: "plan" }, "Hel", "lo", { toolCall: { name: "lookup", arguments: { q: "x" } } }]);
    const { events } = await drain(routerFor(outcome).stream(ask));
    expect(events.map((event) => event.type)).toEqual([
      "start",
      "reasoning-delta",
      "text-delta",
      "text-delta",
      "tool-call",
      "finish",
    ]);
    expect(events[4]).toEqual({ type: "tool-call", toolCall: { id: "call_1", name: "lookup", arguments: '{"q":"x"}' } });
    await expect(routerFor(outcome).complete(ask)).resolves.toEqual({
      route,
      text: "Hello",
      reasoning: "plan",
      toolCalls: [{ id: "call_1", name: "lookup", arguments: '{"q":"x"}' }],
      finishReason: "tool_calls",
    });
  });

  it("renders reply.toolCalls with ids, string arguments and the tool_calls finish reason", async () => {
    const outcome = reply.toolCalls([{ name: "a" }, { name: "b", id: "fixed", arguments: '{"raw":true}' }], { text: "calling" });
    await expect(routerFor(outcome).complete(ask)).resolves.toEqual({
      route,
      text: "calling",
      finishReason: "tool_calls",
      toolCalls: [
        { id: "call_1", name: "a", arguments: "{}" },
        { id: "fixed", name: "b", arguments: '{"raw":true}' },
      ],
    });
  });

  it("feeds reply.object through completeObject validation", async () => {
    const result = await routerFor(reply.object({ ok: true })).completeObject({ ...ask, schema: okSchema });
    expect(result.value).toEqual({ ok: true });
    expect(result.mode).toBe("json_schema");
    expect(result.completion.text).toBe('{"ok":true}');
  });

  it("models invalid structured output faithfully and never falls back on it", async () => {
    const backup = scriptedProvider("backup", [reply.object({ ok: true })]);
    const router = createRouter({ providers: [scriptedProvider("p", [reply.invalidJson()]), backup] });
    expect(await rejection(router.completeObject({ ...ask, schema: okSchema }))).toMatchObject({ code: "invalid_output" });
    const rejected = createRouter({ providers: [scriptedProvider("p", [reply.object({ ok: "nope" })])] });
    expect(await rejection(rejected.completeObject({ ...ask, schema: okSchema }))).toMatchObject({ code: "invalid_output" });
    expect(backup.calls).toHaveLength(0);
  });

  it("rejects non-serializable objects, bad chunk sizes and nameless tool calls eagerly", () => {
    expect(() => reply.object(undefined)).toThrow(TypeError);
    expect(() => reply.text("x", { chunkSize: 0 })).toThrow(RangeError);
    expect(() => reply.toolCalls([{ name: "" }])).toThrow(TypeError);
  });
});

describe("fail outcomes", () => {
  const cases: Array<[string, ScriptOutcome, Record<string, unknown>]> = [
    ["rateLimited", fail.rateLimited({ retryAfterMs: 1_000 }), { code: "rate_limited", status: 429, retryAfterMs: 1_000 }],
    ["rateLimited with status", fail.rateLimited({ status: 503 }), { code: "rate_limited", status: 503 }],
    ["unavailable", fail.unavailable(), { code: "provider_unavailable", status: 503 }],
    ["timeout", fail.timeout(), { code: "timeout" }],
    ["auth", fail.auth(), { code: "auth", status: 401 }],
    ["policy", fail.policy({ status: 422 }), { code: "policy", status: 422 }],
    ["invalidOutput", fail.invalidOutput(), { code: "invalid_output" }],
    ["error(code)", fail.error("unsupported_capability"), { code: "unsupported_capability" }],
    ["error(PelenError)", fail.error(new PelenError("policy", { status: 400 })), { code: "policy", status: 400 }],
    ["error(arbitrary)", fail.error(new Error("boom")), { code: "internal" }],
  ];

  it.each(cases)("%s fails complete() with a real PelenError", async (_name, outcome, expected) => {
    const error = await rejection(routerFor(outcome).complete(ask));
    expect(error).toBeInstanceOf(PelenError);
    expect(error).toMatchObject(expected);
  });

  it.each(cases)("%s fails stream() before any event", async (_name, outcome, expected) => {
    const { events, error } = await drain(routerFor(outcome).stream(ask));
    expect(events).toEqual([]);
    expect(error).toMatchObject(expected);
  });

  it("commits a stream cut once partial text is emitted: no fallback, cooldown recorded", async () => {
    const backup = scriptedProvider("backup", [reply.text("unused")]);
    const router = createRouter({ providers: [scriptedProvider("p", [fail.streamCut("partial")]), backup] });
    const { events, error } = await drain(router.stream(ask));
    expect(events).toEqual([{ type: "start", route }, { type: "text-delta", text: "partial" }]);
    expect(error).toMatchObject({ code: "provider_unavailable" });
    expect(backup.calls).toHaveLength(0);
    const status = await router.status();
    expect(status.providers.find((entry) => entry.provider === "p")?.cooldowns).toHaveLength(1);
  });

  it("falls back on a pre-commit stream cut and supports custom cut codes", async () => {
    const router = createRouter({
      providers: [scriptedProvider("p", [fail.streamCut([], { code: "rate_limited" })]), scriptedProvider("backup", [reply.text("ok")])],
    });
    const { events } = await drain(router.stream(ask));
    expect(events.at(-1)).toEqual({ type: "finish", route: { provider: "backup", model: "test-model" }, reason: "stop" });
    await expect(routerFor(fail.streamCut(["a", "b"])).complete(ask)).rejects.toMatchObject({ code: "provider_unavailable" });
    expect(() => fail.streamCut("x", { code: "nope" as never })).toThrow(TypeError);
  });

  it("hangs until the attempt deadline aborts", async () => {
    const complete = createRouter({ providers: [scriptedProvider("p", [fail.hang()], { timeoutMs: 20 })], policy: { fallbackOn: [] } });
    await expect(complete.complete(ask)).rejects.toMatchObject({ code: "timeout" });
    const stream = createRouter({ providers: [scriptedProvider("p", [fail.hang()], { timeoutMs: 20 })], policy: { fallbackOn: [] } });
    const { error } = await drain(stream.stream(ask));
    expect(error).toMatchObject({ code: "timeout" });
  });

  it("brands frozen outcomes and validates builder arguments", () => {
    const outcome = fail.rateLimited();
    expect(isScriptOutcome(outcome)).toBe(true);
    expect(isScriptOutcome({ kind: "reply.text" })).toBe(false);
    expect(Object.isFrozen(outcome)).toBe(true);
    expect(outcome.kind).toBe("fail.rateLimited");
    expect(() => fail.rateLimited({ retryAfterMs: -1 })).toThrow(RangeError);
  });
});
