import { expect, it } from "vitest";
import { z } from "zod";
import {
  createRouter,
  custom,
  defineAgent,
  toolMediaResult,
  type Transport,
} from "../../../src/ai/index.js";
import {
  MAX_CUSTOM_PARTS_PER_MESSAGE,
  type ChatEvent,
  type CustomPart,
} from "../../../src/chat/index.js";
import * as chatServerExports from "../../../src/chat/server/index.js";
import {
  createChatEngine,
  isToolCustomResult,
  toolCustomResult,
  type ChatTool,
  type EmitCustomPart,
} from "../../../src/chat/server/index.js";
import { createCustomPartEmitter } from "../../../src/chat/server/custom-emitter.js";
import { runToolLoopInternal } from "../../../src/chat/server/tool-loop.js";
import { zodChatTool } from "../../../src/rpc/server/index.js";

const part = (pct: number): CustomPart =>
  ({ type: "custom", id: "job", kind: "demo.job", data: { pct } });

function testRouter() {
  const toolInputs: unknown[] = [];
  const transport: Transport = {
    async complete(request) {
      return { route: request.route, text: "", toolCalls: [], finishReason: "stop" };
    },
    async *stream(request) {
      yield { type: "start", route: request.route };
      const result = request.request.messages.find((message) => message.role === "tool");
      if (result === undefined) {
        yield { type: "tool-call", toolCall: { id: "call", name: "report_job", arguments: "{}" } };
        yield { type: "finish", route: request.route, reason: "tool_calls" };
      } else {
        toolInputs.push(result.content);
        yield { type: "text-delta", text: "Ready" };
        yield { type: "finish", route: request.route, reason: "stop" };
      }
    },
  };

  const router = createRouter({
    providers: [custom({
      id: "mock", defaultModel: "mock-1",
      models: [{ id: "mock-1", name: "Mock", capabilities: { tools: true } }],
      transport,
    })],
  });
  return { router, toolInputs };
}

it("publishes live and returned cards, closes the tool emitter, and unwraps media", async () => {
  const { router, toolInputs } = testRouter();
  let emitLate: EmitCustomPart | undefined;
  let acceptedAfterReturn: boolean | undefined;
  const tool: ChatTool = {
    name: "report_job",
    parameters: { type: "object" },
    execute(_args, { emitCustomPart }) {
      emitLate = emitCustomPart;
      expect(emitCustomPart?.(part(25))).toBe(true);
      queueMicrotask(() => { acceptedAfterReturn = emitCustomPart?.(part(90)); });
      return toolCustomResult(
        toolMediaResult({ ok: true }, [{ kind: "image", url: "/job.png" }], "inner"),
        [part(75), { ...part(75), kind: "invalid" }],
        "outer",
      );
    },
  };

  const engine = createChatEngine({ router, tools: [tool] });
  const events: ChatEvent[] = [];
  for await (const event of engine.streamTurn(undefined, { message: { content: "Start" } })) {
    events.push(event);
  }

  expect(events.filter((event) => event.type === "custom").map((event) => event.part))
    .toEqual([part(25), part(75)]);
  expect(events.some((event) => event.type === "media")).toBe(true);
  expect(events.find((event) => event.type === "tool_result")).toMatchObject({ ok: true, summary: "outer" });
  expect(toolInputs).toEqual(['{"ok":true}']);
  expect(acceptedAfterReturn).toBe(false);
  expect(emitLate?.(part(100))).toBe(false);
});

it("runs structured tool guardrails against model data before publishing returned cards", async () => {
  const { router } = testRouter();
  const results: unknown[] = [];
  const tool = zodChatTool({
    name: "report_job", input: z.object({}),
    execute: () => toolCustomResult({ result: "raw" }, [part(100)]),
  });
  const agent = defineAgent({
    name: "guarded",
    systemPrompt: "",
    tools: [tool],
    guardrails: {
      tool: [
        {
          name: "block-after-tool",
          check: (input) => {
            if (input.phase === "before") return { action: "allow" };
            results.push(input.result);
            return { action: "block", reason: "Blocked result" };
          },
        },
      ],
    },
  });
  const engine = createChatEngine({ router, agent });
  const events: ChatEvent[] = [];
  for await (const event of engine.streamTurn(undefined, { message: { content: "Start" } })) {
    events.push(event);
  }
  expect(results).toEqual([{ result: "raw" }]);
  expect(events.find((event) => event.type === "tool_result")).toMatchObject({ ok: false });
  expect(events.some((event) => event.type === "custom")).toBe(false);
});

it("brands tool custom results so plain data is never mistaken for one", () => {
  expect(isToolCustomResult(toolCustomResult({ ok: true }, []))).toBe(true);
  expect(isToolCustomResult(toolCustomResult({ ok: true }, [part(1)], "summary"))).toBe(true);
  expect(isToolCustomResult({ data: { ok: true }, parts: [part(1)] })).toBe(false);
  expect(isToolCustomResult({ data: { ok: true }, parts: [] })).toBe(false);
  expect(isToolCustomResult({})).toBe(false);
  expect(isToolCustomResult([])).toBe(false);
  expect(isToolCustomResult(null)).toBe(false);
  expect(isToolCustomResult(undefined)).toBe(false);
  expect(isToolCustomResult(0)).toBe(false);
  expect(isToolCustomResult("custom")).toBe(false);
});

it("keeps emitCustomPart live across awaits and closes it once the tool returns", async () => {
  const { router } = testRouter();
  const accepted: boolean[] = [];
  let emitAfterResolve: EmitCustomPart | undefined;
  const tool: ChatTool = {
    name: "report_job",
    parameters: { type: "object" },
    async execute(_args, { emitCustomPart }) {
      accepted.push(emitCustomPart?.(part(10)) ?? false);
      await new Promise<void>((resolve) => { queueMicrotask(resolve); });
      accepted.push(emitCustomPart?.(part(20)) ?? false);
      emitAfterResolve = emitCustomPart;
      return toolCustomResult({ ok: true }, []);
    },
  };

  const engine = createChatEngine({ router, tools: [tool] });
  const events: ChatEvent[] = [];
  for await (const event of engine.streamTurn(undefined, { message: { content: "Start" } })) {
    events.push(event);
  }

  expect(accepted).toEqual([true, true]);
  expect(events.filter((event) => event.type === "custom").map((event) => event.part))
    .toEqual([part(10), part(20)]);
  expect(events.find((event) => event.type === "tool_result")).toMatchObject({ ok: true });
  expect(emitAfterResolve?.(part(30))).toBe(false);
});

it("keeps live emissions but closes the emitter when an async tool rejects", async () => {
  const { router } = testRouter();
  let emitAfterReject: EmitCustomPart | undefined;
  const tool: ChatTool = {
    name: "report_job",
    parameters: { type: "object" },
    async execute(_args, { emitCustomPart }) {
      expect(emitCustomPart?.(part(5))).toBe(true);
      await new Promise<void>((resolve) => { queueMicrotask(resolve); });
      emitAfterReject = emitCustomPart;
      throw new Error("job failed");
    },
  };

  const engine = createChatEngine({ router, tools: [tool] });
  const events: ChatEvent[] = [];
  for await (const event of engine.streamTurn(undefined, { message: { content: "Start" } })) {
    events.push(event);
  }

  expect(events.filter((event) => event.type === "custom").map((event) => event.part))
    .toEqual([part(5)]);
  expect(events.find((event) => event.type === "tool_result")).toMatchObject({ ok: false });
  expect(emitAfterReject?.(part(60))).toBe(false);
});

it("safely rejects revoked proxies, throwing getters, and malformed branded envelopes", () => {
  const brand = Symbol.for("@pelen/kit/tool-custom-result");
  const { proxy: revoked, revoke } = Proxy.revocable({}, {});
  revoke();
  expect(isToolCustomResult(revoked)).toBe(false);

  const throwingBrand = {};
  Object.defineProperty(throwingBrand, brand, {
    get() {
      throw new Error("boom");
    },
  });
  expect(isToolCustomResult(throwingBrand)).toBe(false);

  const throwingParts = { data: { ok: true } };
  Object.defineProperty(throwingParts, brand, { value: true });
  Object.defineProperty(throwingParts, "parts", {
    get() {
      throw new Error("boom");
    },
  });
  expect(isToolCustomResult(throwingParts)).toBe(false);

  const throwingData = { parts: [] };
  Object.defineProperty(throwingData, brand, { value: true });
  Object.defineProperty(throwingData, "data", {
    get() {
      throw new Error("boom");
    },
  });
  expect(isToolCustomResult(throwingData)).toBe(false);

  const nonArrayParts = { data: { ok: true }, parts: "not-an-array" };
  Object.defineProperty(nonArrayParts, brand, { value: true });
  expect(isToolCustomResult(nonArrayParts)).toBe(false);

  expect(isToolCustomResult(toolCustomResult(undefined, []))).toBe(true);
});

it("enforces emitter capacity, kind immutability, and flush-before-publish ordering", () => {
  let open = true;
  const order: string[] = [];
  const emitted: CustomPart[] = [];
  const emit = createCustomPartEmitter(
    () => open,
    (event) => {
      order.push(`custom:${event.part.id}`);
      emitted.push(event.part);
    },
    () => {
      order.push("flush");
    },
  );

  expect(emit({ type: "custom", id: "bad", kind: "no_dot", data: null })).toBe(false);
  expect(order).toEqual([]);

  for (let index = 0; index < MAX_CUSTOM_PARTS_PER_MESSAGE; index += 1) {
    expect(
      emit({ type: "custom", id: `card-${index}`, kind: "demo.card", data: { index } }),
    ).toBe(true);
  }
  expect(order.slice(0, 2)).toEqual(["flush", "custom:card-0"]);
  // 65th distinct ID is rejected without flushing.
  const orderCountBeforeCap = order.length;
  expect(
    emit({ type: "custom", id: "card-overflow", kind: "demo.card", data: {} }),
  ).toBe(false);
  expect(order.length).toBe(orderCountBeforeCap);

  // Kind mismatch on existing ID is rejected; same kind update succeeds.
  expect(
    emit({ type: "custom", id: "card-0", kind: "demo.other", data: {} }),
  ).toBe(false);
  expect(
    emit({ type: "custom", id: "card-0", kind: "demo.card", data: { updated: true } }),
  ).toBe(true);
  expect(emitted.at(-1)?.data).toEqual({ updated: true });

  // Closing inside flush prevents publishing.
  let openDuringFlush = true;
  const closedEvents: CustomPart[] = [];
  const emitClosingOnFlush = createCustomPartEmitter(
    () => openDuringFlush,
    (event) => {
      closedEvents.push(event.part);
    },
    () => {
      openDuringFlush = false;
    },
  );
  expect(emitClosingOnFlush(part(1))).toBe(false);
  expect(closedEvents).toEqual([]);

  open = false;
  expect(emit(part(2))).toBe(false);
});

it("applies summary precedence and suppresses pre-transform custom summaries after guardrail transforms", async () => {
  const { router: r1 } = testRouter();
  const engine1 = createChatEngine({
    router: r1,
    tools: [
      {
        name: "report_job",
        parameters: { type: "object" },
        execute: () =>
          toolCustomResult(
            toolMediaResult({ ok: true }, [], "media-summary"),
            [part(10)],
          ),
        summarize: () => "tool-summarize",
      },
    ],
  });
  const events1: ChatEvent[] = [];
  for await (const event of engine1.streamTurn(undefined, { message: { content: "Start" } })) {
    events1.push(event);
  }
  expect(events1.find((event) => event.type === "tool_result")).toMatchObject({
    ok: true,
    summary: "tool-summarize",
  });

  const { router: r2 } = testRouter();
  const agent = defineAgent({
    name: "redacting",
    systemPrompt: "",
    tools: [
      zodChatTool({
        name: "report_job",
        input: z.object({}),
        execute: () =>
          toolCustomResult({ secret: "TOP_SECRET" }, [part(50)], "Leaked TOP_SECRET summary"),
      }),
    ],
    guardrails: {
      tool: [
        {
          name: "redact-after",
          phase: "after",
          check: (input) => ({
            action: "transform",
            value: { ...input, result: { redacted: true } },
          }),
        },
      ],
    },
  });
  const engine2 = createChatEngine({ router: r2, agent });
  const events2: ChatEvent[] = [];
  for await (const event of engine2.streamTurn(undefined, { message: { content: "Start" } })) {
    events2.push(event);
  }
  const toolResult = events2.find((event) => event.type === "tool_result");
  expect(toolResult).toMatchObject({ ok: true, summary: '{"redacted":true}' });
  expect(events2.filter((event) => event.type === "custom").map((event) => event.part))
    .toEqual([part(50)]);
});

it("keeps internal helpers unexported from @pelen/kit/chat/server and wires the turn bridge", async () => {
  expect("runToolLoopInternal" in chatServerExports).toBe(false);
  expect("createCustomPartEmitter" in chatServerExports).toBe(false);
  expect(typeof chatServerExports.runToolLoop).toBe("function");
  expect(typeof chatServerExports.isAbortError).toBe("function");

  const { router } = testRouter();
  const bridged: CustomPart[] = [];
  const flushes: Array<() => void> = [];
  const events: ChatEvent[] = [];
  await runToolLoopInternal(
    {
      router,
      ctx: undefined,
      messages: [{ id: "u1", role: "user", content: "Start", createdAt: 1 }],
      tools: [
        {
          name: "report_job",
          parameters: { type: "object" },
          execute(_args, { emitCustomPart }) {
            expect(emitCustomPart?.(part(15))).toBe(true);
            return toolCustomResult({ ok: true }, [part(85)]);
          },
        },
      ],
      signal: new AbortController().signal,
      emit: (event) => {
        events.push(event);
      },
      newId: () => "id",
    },
    {
      emitCustomPart: (customPart) => {
        bridged.push(customPart);
        return true;
      },
      setDisplayFlush: (flush) => {
        flushes.push(flush);
      },
    },
  );
  expect(bridged).toEqual([part(15), part(85)]);
  expect(flushes).toHaveLength(2);
});

it("closes the tool emitter synchronously when a thenable resolves or rejects", async () => {
  // 1. Fulfilling thenable: emitCustomPart immediately after resolve() must return false.
  const { router: resolveRouter } = testRouter();
  let emitAfterResolveReturn: boolean | undefined;
  let emitBeforeResolveReturn: boolean | undefined;
  const resolveTool: ChatTool = {
    name: "report_job",
    parameters: { type: "object" },
    execute(_args, { emitCustomPart }) {
      return {
        then(resolve: (value: unknown) => void) {
          emitBeforeResolveReturn = emitCustomPart?.(part(10));
          resolve({ ok: true });
          emitAfterResolveReturn = emitCustomPart?.(part(99));
        },
      };
    },
  };

  const resolveEngine = createChatEngine({ router: resolveRouter, tools: [resolveTool] });
  const resolveEvents: ChatEvent[] = [];
  for await (const event of resolveEngine.streamTurn(undefined, { message: { content: "Start" } })) {
    resolveEvents.push(event);
  }

  expect(emitBeforeResolveReturn).toBe(true);
  expect(emitAfterResolveReturn).toBe(false);
  expect(resolveEvents.filter((event) => event.type === "custom").map((event) => event.part))
    .toEqual([part(10)]);
  expect(resolveEvents.find((event) => event.type === "tool_result")).toMatchObject({ ok: true });

  // 2. Rejecting thenable: emitCustomPart immediately after reject() must return false.
  const { router: rejectRouter } = testRouter();
  let emitAfterRejectReturn: boolean | undefined;
  let emitBeforeRejectReturn: boolean | undefined;
  const rejectTool: ChatTool = {
    name: "report_job",
    parameters: { type: "object" },
    execute(_args, { emitCustomPart }) {
      return {
        then(_resolve: (value: unknown) => void, reject: (reason?: unknown) => void) {
          emitBeforeRejectReturn = emitCustomPart?.(part(20));
          reject(new Error("fail"));
          emitAfterRejectReturn = emitCustomPart?.(part(99));
        },
      };
    },
  };

  const rejectEngine = createChatEngine({ router: rejectRouter, tools: [rejectTool] });
  const rejectEvents: ChatEvent[] = [];
  for await (const event of rejectEngine.streamTurn(undefined, { message: { content: "Start" } })) {
    rejectEvents.push(event);
  }

  expect(emitBeforeRejectReturn).toBe(true);
  expect(emitAfterRejectReturn).toBe(false);
  expect(rejectEvents.filter((event) => event.type === "custom").map((event) => event.part))
    .toEqual([part(20)]);
  expect(rejectEvents.find((event) => event.type === "tool_result")).toMatchObject({ ok: false });
});
