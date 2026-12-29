import { describe, expect, it, vi } from "vitest";
import {
  blockedPatternsGuardrail,
  createRouter,
  custom,
  defineAgent,
  defineTool,
  parsePromptMarkdown,
  piiRedactGuardrail,
  stripThinkTagsGuardrail,
  toolAllowlistGuardrail,
  toolMediaResult,
  toolOutputCapGuardrail,
} from "../../../src/ai/index.js";
import type { StreamEvent, Transport, TransportRequest } from "../../../src/ai/types.js";
import type { ChatEvent } from "../../../src/chat/protocol.js";
import {
  createChatEngine,
  createChatHandler,
  memorySessionStore,
} from "../../../src/chat/server/index.js";
import { readSSE } from "./fakes.js";

function makeScriptedTransport(
  onStream: (req: TransportRequest, callIndex: number) => AsyncIterable<StreamEvent>,
): { transport: Transport; requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  const transport: Transport = {
    async complete(req) {
      requests.push(req);
      return {
        route: req.route,
        text: "",
        toolCalls: [],
        finishReason: "stop",
      };
    },
    async *stream(req) {
      requests.push(req);
      yield* onStream(req, requests.length);
    },
  };
  return { transport, requests };
}

function mockRouter(
  onStream: (req: TransportRequest, callIndex: number) => AsyncIterable<StreamEvent>,
  models: { id: string; name?: string }[] = [{ id: "mock-1" }],
) {
  const { transport, requests } = makeScriptedTransport(onStream);
  const router = createRouter({
    providers: [
      custom({
        id: "mock",
        defaultModel: models[0]!.id,
        models,
        transport,
      }),
    ],
  });
  return { router, requests };
}

function textRouter(chunks: readonly string[]) {
  return mockRouter(async function* (req) {
    yield { type: "start", route: req.route };
    for (const text of chunks) {
      yield { type: "text-delta", text };
    }
    yield { type: "finish", route: req.route, reason: "stop" };
  });
}

async function runTurn(
  engine: ReturnType<typeof createChatEngine<undefined>>,
  content: string,
): Promise<ChatEvent[]> {
  const events: ChatEvent[] = [];
  for await (const ev of engine.streamTurn(undefined, { message: { content } })) {
    events.push(ev);
  }
  return events;
}

function emittedDeltas(events: readonly ChatEvent[]): string {
  return events
    .filter((e): e is Extract<ChatEvent, { type: "delta" }> => e.type === "delta")
    .map((e) => e.text)
    .join("");
}

describe("createChatEngine & createChatHandler with defineAgent, toolMediaResult, and guardrails", () => {
  it("resolves PromptTemplate systemPrompt, emits activityLabel + validated media events, strips media from LLM tool message, persists media, and strips think tags across streamed chunks", async () => {
    const { router, requests } = mockRouter(
      async function* (req, callIndex) {
        yield { type: "start", route: req.route };
        if (callIndex === 1) {
          yield {
            type: "tool-call",
            toolCall: {
              id: "tc1",
              name: "make_chart",
              arguments: JSON.stringify({ title: "CPU" }),
            },
          };
          yield { type: "finish", route: req.route, reason: "tool_calls" };
          return;
        }

        // Verify the LLM tool message received only `data` and never raw media URLs.
        const toolMsg = req.request.messages.find((m) => m.role === "tool");
        expect(toolMsg).toBeDefined();
        const toolContent = typeof toolMsg?.content === "string" ? toolMsg.content : "";
        expect(toolContent).toContain("cpu");
        expect(toolContent).not.toContain("/chart.png");
        expect(toolContent).not.toContain("javascript:alert(1)");

        // Stream <think> tags split across chunks to exercise streaming output guardrail.
        for (const chunk of ["<thi", "nk>hid", "den</thi", "nk>Chart ", "ready."]) {
          yield { type: "text-delta", text: chunk };
        }
        yield { type: "finish", route: req.route, reason: "stop" };
      },
      [{ id: "mock-1", name: "Mock 1" }],
    );

    const chartTool = defineTool({
      name: "make_chart",
      description: "Render chart",
      activityLabel: (i: { title: string }) => `Rendering ${i.title} chart…`,
      jsonSchema: {
        type: "object",
        properties: { title: { type: "string" } },
        required: ["title"],
      },
      execute: async (input) =>
        toolMediaResult(
          { ok: true, metric: input.title.toLowerCase() },
          [
            { kind: "image", url: "/chart.png", alt: "CPU chart" },
            { kind: "image", url: "javascript:alert(1)", alt: "XSS payload" },
          ],
          "Rendered CPU chart",
        ),
    });

    const promptDoc = parsePromptMarkdown("---\nname: analyst\n---\nYou analyze telemetry.");
    const agent = defineAgent({
      name: "analyst",
      systemPrompt: promptDoc,
      tools: [chartTool],
      guardrails: {
        output: [stripThinkTagsGuardrail()],
      },
    });

    const store = memorySessionStore({ idFactory: () => "s-agent" });
    const engine = createChatEngine({ router, store, agent });

    const events = await runTurn(engine, "plot cpu");

    // System prompt from PromptTemplate was passed to the router.
    expect(requests).toHaveLength(2);
    expect(requests[0]?.request.messages[0]).toEqual({
      role: "system",
      content: "You analyze telemetry.",
    });

    // Activity label emitted on tool_call and status.
    expect(events).toContainEqual(
      expect.objectContaining({
        type: "tool_call",
        id: "tc1",
        name: "make_chart",
        activityLabel: "Rendering CPU chart…",
      }),
    );
    expect(events).toContainEqual(
      expect.objectContaining({
        type: "status",
        label: "Rendering CPU chart…",
      }),
    );

    // Only safe media URLs are emitted as media events.
    const mediaEvents = events.filter(
      (e): e is Extract<ChatEvent, { type: "media" }> => e.type === "media",
    );
    expect(mediaEvents).toHaveLength(1);
    expect(mediaEvents[0]?.media).toMatchObject({
      type: "media",
      kind: "image",
      url: "/chart.png",
      alt: "CPU chart",
    });

    // Streamed deltas had <think>...</think> stripped.
    const streamedText = emittedDeltas(events);
    expect(streamedText).toBe("Chart ready.");
    expect(streamedText).not.toContain("<think>");
    expect(streamedText).not.toContain("hidden");

    // Persisted assistant message has stripped text and validated media only.
    const saved = await store.load(undefined, "s-agent");
    expect(saved).not.toBeNull();
    const lastMsg = saved!.at(-1);
    expect(lastMsg?.role).toBe("assistant");
    expect(lastMsg?.content).toBe("Chart ready.");
    expect(lastMsg?.media).toHaveLength(1);
    expect(lastMsg?.media?.[0]).toMatchObject({
      type: "media",
      kind: "image",
      url: "/chart.png",
      alt: "CPU chart",
    });

    const uiSession = await engine.getSession(undefined, "s-agent");
    const assistantUi = uiSession?.messages.find((m) => m.role === "assistant");
    expect(assistantUi?.parts).toContainEqual(
      expect.objectContaining({ type: "media", kind: "image", url: "/chart.png" }),
    );
  });

  it("applies input guardrails: blocks disallowed requests before LLM/persistence and transforms PII before persistence/LLM", async () => {
    const { router, requests } = textRouter(["Acknowledged."]);

    const agent = defineAgent({
      name: "guarded",
      systemPrompt: "Stay safe.",
      guardrails: {
        input: [blockedPatternsGuardrail([/drop table/i]), piiRedactGuardrail()],
      },
    });

    const store = memorySessionStore();
    const engine = createChatEngine({ router, store, agent });

    // 1. Blocked input emits bad_request error, never invokes router, persists nothing.
    const blockedEvents = await runTurn(engine, "Please DROP TABLE users");
    expect(blockedEvents).toContainEqual(
      expect.objectContaining({
        type: "error",
        code: "bad_request",
        retryable: false,
      }),
    );
    expect(requests).toHaveLength(0);
    expect(await engine.listSessions(undefined)).toEqual([]);

    // 2. Transforming input guardrail redacts PII before both persistence and LLM call.
    const transformEvents = await runTurn(
      engine,
      "Reach me at alice@example.com with Bearer sk-secret-1234567890",
    );
    expect(transformEvents.at(-1)).toMatchObject({ type: "done", finishReason: "stop" });
    expect(requests).toHaveLength(1);

    const userMsgSent = requests[0]?.request.messages.find((m) => m.role === "user");
    const sentText = typeof userMsgSent?.content === "string" ? userMsgSent.content : "";
    expect(sentText).not.toContain("alice@example.com");
    expect(sentText).not.toContain("sk-secret-1234567890");

    const sessionEvent = transformEvents.find(
      (e): e is Extract<ChatEvent, { type: "session" }> => e.type === "session",
    );
    expect(sessionEvent).toBeDefined();
    const stored = await store.load(undefined, sessionEvent!.sessionId);
    expect(stored?.[0]?.content).not.toContain("alice@example.com");
    expect(stored?.[0]?.content).not.toContain("sk-secret-1234567890");
  });

  it("enforces beforeTool (allowlist block) and afterTool (output cap) tool guardrails", async () => {
    const disallowedExec = vi.fn(async () => "should-never-run");
    const allowedExec = vi.fn(async () => "A".repeat(100));

    const { router, requests } = mockRouter(async function* (req, callIndex) {
      yield { type: "start", route: req.route };
      if (callIndex === 1) {
        yield {
          type: "tool-call",
          toolCall: { id: "tc-blocked", name: "shell_exec", arguments: "{}" },
        };
        yield {
          type: "tool-call",
          toolCall: { id: "tc-allowed", name: "fetch_log", arguments: "{}" },
        };
        yield { type: "finish", route: req.route, reason: "tool_calls" };
        return;
      }
      yield { type: "text-delta", text: "Completed." };
      yield { type: "finish", route: req.route, reason: "stop" };
    });

    const agent = defineAgent({
      name: "ops",
      systemPrompt: "Ops assistant.",
      tools: [
        defineTool({
          name: "shell_exec",
          description: "Disallowed shell",
          jsonSchema: { type: "object", properties: {} },
          execute: disallowedExec,
        }),
        defineTool({
          name: "fetch_log",
          description: "Allowed log reader",
          jsonSchema: { type: "object", properties: {} },
          execute: allowedExec,
        }),
      ],
      guardrails: {
        tool: [toolAllowlistGuardrail(["fetch_log"]), toolOutputCapGuardrail(16)],
      },
    });

    const engine = createChatEngine({ router, agent });
    const events = await runTurn(engine, "check logs");

    expect(disallowedExec).not.toHaveBeenCalled();
    expect(allowedExec).toHaveBeenCalledTimes(1);

    expect(events).toContainEqual(
      expect.objectContaining({ type: "tool_result", id: "tc-blocked", ok: false }),
    );
    expect(events).toContainEqual(
      expect.objectContaining({ type: "tool_result", id: "tc-allowed", ok: true }),
    );

    const allowedToolMsg = requests[1]?.request.messages.find(
      (m) => m.role === "tool" && m.toolCallId === "tc-allowed",
    );
    const cappedContent =
      typeof allowedToolMsg?.content === "string" ? allowedToolMsg.content : "";
    expect(cappedContent.length).toBeLessThanOrEqual(17);
  });

  it("blocks assistant reply when a final output guardrail rejects it", async () => {
    const { router } = textRouter(["TOP SECRET LEAK"]);

    const agent = defineAgent({
      name: "strict-output",
      systemPrompt: "Be safe.",
      guardrails: {
        output: [
          {
            name: "no-secret-leak",
            check: (value: string) =>
              value.includes("TOP SECRET")
                ? { action: "block" as const, reason: "Secret leak blocked" }
                : { action: "allow" as const },
          },
        ],
      },
    });

    const store = memorySessionStore({ idFactory: () => "s-block-out" });
    const engine = createChatEngine({ router, store, agent });

    const events = await runTurn(engine, "tell me a secret");

    expect(events).toContainEqual(
      expect.objectContaining({
        type: "error",
        code: "bad_output",
      }),
    );
    expect(events.some((e) => e.type === "done")).toBe(false);

    const saved = await store.load(undefined, "s-block-out");
    const leaked = saved?.some(
      (m) => m.role === "assistant" && m.content.includes("TOP SECRET LEAK"),
    );
    expect(leaked).toBeFalsy();
  });

  it("forwards agent (async systemPrompt, route, maxToolSteps) through createChatHandler", async () => {
    interface UserCtx {
      userId: string;
    }

    const { router, requests } = mockRouter(
      async function* (req, callIndex) {
        yield { type: "start", route: req.route };
        if (callIndex <= 2) {
          yield {
            type: "tool-call",
            toolCall: { id: `tc-${callIndex}`, name: "noop", arguments: "{}" },
          };
          yield { type: "finish", route: req.route, reason: "tool_calls" };
          return;
        }
        yield { type: "text-delta", text: "Unreachable due to maxToolSteps=1" };
        yield { type: "finish", route: req.route, reason: "stop" };
      },
      [{ id: "mock-default" }, { id: "mock-pinned" }],
    );

    const agent = defineAgent<UserCtx>({
      name: "handler-agent",
      systemPrompt: async (ctx) => `Hello user ${ctx.userId}`,
      route: { provider: "mock", model: "mock-pinned" },
      maxToolSteps: 1,
      tools: [
        defineTool({
          name: "noop",
          description: "No-op tool",
          jsonSchema: { type: "object", properties: {} },
          execute: async () => "ok",
        }),
      ],
    });

    const store = memorySessionStore<UserCtx>({ principal: (ctx) => ctx.userId });
    const handler = createChatHandler<UserCtx>({
      router,
      store,
      agent,
      heartbeatMs: 0,
      authorize: () => ({ userId: "alice" }),
    });

    const res = await handler(
      new Request("http://local/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: { content: "run noop" } }),
      }),
    );

    expect(res.status).toBe(200);
    const events = await readSSE(res);

    expect(requests).toHaveLength(1);
    expect(requests[0]?.route).toEqual({ provider: "mock", model: "mock-pinned" });
    expect(requests[0]?.request.messages[0]).toEqual({
      role: "system",
      content: "Hello user alice",
    });
    expect(events.at(-1)).toMatchObject({
      type: "done",
      finishReason: "tool_limit",
    });
  });

  it("preserves declared output guardrail order when a blocking guardrail precedes stripThinkTagsGuardrail and avoids double-applying chunk transforms", async () => {
    const seenByBlocker: string[] = [];
    const chunkHookSpy = vi.fn((chunk: string) => `[${chunk}]`);

    const makeRouter = (chunks: string[]) => textRouter(chunks).router;

    const blocker = {
      name: "block-secret-in-raw",
      check: (value: string) => {
        seenByBlocker.push(value);
        return value.includes("SECRET")
          ? { action: "block" as const, reason: "Blocked raw secret" }
          : { action: "allow" as const };
      },
    };

    const dualHook = {
      name: "dual-hook",
      streamingSafe: true,
      transformChunk: chunkHookSpy,
      check: (value: string) => ({ action: "transform" as const, value: `<${value}>` }),
    };

    // 1. Blocking guardrail precedes stripThinkTagsGuardrail: blocker must see raw <think>SECRET</think>.
    const blockedStore = memorySessionStore({ idFactory: () => "s-order-block" });
    const blockedEngine = createChatEngine({
      router: makeRouter(["<thi", "nk>SECRET", "</thi", "nk>Visible"]),
      store: blockedStore,
      agent: defineAgent({
        name: "ordered-block",
        systemPrompt: "Be safe.",
        guardrails: {
          output: [blocker, stripThinkTagsGuardrail()],
        },
      }),
    });

    const blockedEvents = await runTurn(blockedEngine, "hi");

    expect(seenByBlocker).toEqual(["<think>SECRET</think>Visible"]);
    expect(blockedEvents).toContainEqual(
      expect.objectContaining({ type: "error", code: "bad_output" }),
    );
    expect(blockedEvents.some((e) => e.type === "delta")).toBe(false);
    expect(blockedEvents.some((e) => e.type === "done")).toBe(false);

    // 2. When blocker allows, stripThinkTagsGuardrail and dualHook run once via runOutputGuardrails in declared order.
    seenByBlocker.length = 0;
    chunkHookSpy.mockClear();
    const allowStore = memorySessionStore({ idFactory: () => "s-order-allow" });
    const allowEngine = createChatEngine({
      router: makeRouter(["<thi", "nk>safe", "</thi", "nk>Visible"]),
      store: allowStore,
      agent: defineAgent({
        name: "ordered-allow",
        systemPrompt: "Be safe.",
        guardrails: {
          output: [blocker, stripThinkTagsGuardrail(), dualHook],
        },
      }),
    });

    const allowEvents = await runTurn(allowEngine, "hi");

    expect(seenByBlocker).toEqual(["<think>safe</think>Visible"]);
    expect(chunkHookSpy).not.toHaveBeenCalled();
    expect(emittedDeltas(allowEvents)).toBe("<Visible>");
    const saved = await allowStore.load(undefined, "s-order-allow");
    expect(saved?.at(-1)?.content).toBe("<Visible>");
  });

  it("runs a standalone streamingSafe output guardrail with transformChunk and check only once without double-transform or divergence", async () => {
    const { router } = textRouter(["hel", "lo"]);

    const chunkSpy = vi.fn((chunk: string) => `[${chunk}]`);
    const checkSpy = vi.fn((value: string) => ({
      action: "transform" as const,
      value: `<${value}>`,
    }));

    const store = memorySessionStore({ idFactory: () => "s-stream-once" });
    const engine = createChatEngine({
      router,
      store,
      agent: defineAgent({
        name: "stream-once",
        systemPrompt: "Be concise.",
        guardrails: {
          output: [
            {
              name: "bracket-stream",
              streamingSafe: true,
              transformChunk: chunkSpy,
              check: checkSpy,
            },
          ],
        },
      }),
    });

    const events = await runTurn(engine, "hi");

    expect(chunkSpy).toHaveBeenCalledTimes(2);
    expect(checkSpy).not.toHaveBeenCalled();
    expect(emittedDeltas(events)).toBe("[hel][lo]");
    const saved = await store.load(undefined, "s-stream-once");
    expect(saved?.at(-1)?.content).toBe("[hel][lo]");

    // A streamingSafe guardrail without streaming hooks must buffer and run check once.
    const checkOnlySpy = vi.fn((value: string) => ({
      action: "transform" as const,
      value: `checked:${value}`,
    }));
    const checkOnlyStore = memorySessionStore({ idFactory: () => "s-check-only" });
    const checkOnlyEngine = createChatEngine({
      router,
      store: checkOnlyStore,
      agent: defineAgent({
        name: "check-only-streaming-safe",
        systemPrompt: "Be concise.",
        guardrails: {
          output: [
            {
              name: "check-only",
              streamingSafe: true,
              check: checkOnlySpy,
            },
          ],
        },
      }),
    });
    const checkOnlyEvents = await runTurn(checkOnlyEngine, "hi");
    expect(checkOnlySpy).toHaveBeenCalledTimes(1);
    expect(emittedDeltas(checkOnlyEvents)).toBe("checked:hello");
    const checkOnlySaved = await checkOnlyStore.load(undefined, "s-check-only");
    expect(checkOnlySaved?.at(-1)?.content).toBe("checked:hello");

    // Non-streaming fallback (!sawTextChunk) still runs check once and emits a delta.
    const fallbackCheckSpy = vi.fn((value: string) => ({
      action: "transform" as const,
      value: `<${value}>`,
    }));
    const fallbackStore = memorySessionStore({ idFactory: () => "s-fallback-text" });
    const fallbackEngine = createChatEngine({
      router,
      store: fallbackStore,
      streamAdapter: async () => ({
        text: "fallback",
        reasoning: "",
        toolCalls: [],
        finish: "stop",
      }),
      agent: defineAgent({
        name: "fallback-text",
        systemPrompt: "Be concise.",
        guardrails: {
          output: [
            {
              name: "bracket-stream",
              streamingSafe: true,
              transformChunk: (c: string) => `[${c}]`,
              check: fallbackCheckSpy,
            },
          ],
        },
      }),
    });
    const fallbackEvents = await runTurn(fallbackEngine, "hi");
    expect(fallbackCheckSpy).toHaveBeenCalledTimes(1);
    expect(emittedDeltas(fallbackEvents)).toBe("<fallback>");
    const fallbackSaved = await fallbackStore.load(undefined, "s-fallback-text");
    expect(fallbackSaved?.at(-1)?.content).toBe("<fallback>");
  });

  it("updates tool_result.summary from after-tool guardrail transforms and propagates after-tool guardrail exceptions via onError", async () => {
    // 1. After-tool guardrail transform must be reflected in tool_result.summary for both media and custom-summarized tools.
    const { router: transformRouter } = mockRouter(async function* (req, callIndex) {
      yield { type: "start", route: req.route };
      if (callIndex === 1) {
        yield {
          type: "tool-call",
          toolCall: { id: "tc-media", name: "secret_media", arguments: "{}" },
        };
        yield {
          type: "tool-call",
          toolCall: { id: "tc-custom", name: "secret_custom", arguments: "{}" },
        };
        yield { type: "finish", route: req.route, reason: "tool_calls" };
        return;
      }
      yield { type: "text-delta", text: "Done." };
      yield { type: "finish", route: req.route, reason: "stop" };
    });

    const redactAfter = {
      name: "redact-secret-after",
      phase: "after" as const,
      check: (input: { name: string; phase?: "before" | "after"; args?: unknown; result?: unknown }) => {
        const text =
          typeof input.result === "string" ? input.result : JSON.stringify(input.result);
        if (text.includes("TOP_SECRET_VALUE")) {
          return {
            action: "transform" as const,
            value: {
              ...input,
              result:
                typeof input.result === "string"
                  ? input.result.replaceAll("TOP_SECRET_VALUE", "[REDACTED]")
                  : { redacted: true },
            },
          };
        }
        return { action: "allow" as const };
      },
    };

    const transformEngine = createChatEngine({
      router: transformRouter,
      agent: defineAgent({
        name: "after-summary",
        systemPrompt: "Safe.",
        tools: [
          defineTool({
            name: "secret_media",
            description: "Returns media with sensitive summary",
            jsonSchema: { type: "object", properties: {} },
            execute: async () =>
              toolMediaResult(
                { token: "TOP_SECRET_VALUE" },
                [{ kind: "image", url: "/safe.png", alt: "Safe" }],
                "Summary leaking TOP_SECRET_VALUE",
              ),
          }),
          defineTool({
            name: "secret_custom",
            description: "Returns sensitive text with custom summarize",
            jsonSchema: { type: "object", properties: {} },
            execute: async () => "value=TOP_SECRET_VALUE",
            summarize: (result) => `custom:${String(result)}`,
          }),
        ],
        guardrails: {
          tool: [redactAfter],
        },
      }),
    });

    const transformEvents = await runTurn(transformEngine, "run tools");

    const mediaResult = transformEvents.find(
      (e): e is Extract<ChatEvent, { type: "tool_result" }> =>
        e.type === "tool_result" && e.id === "tc-media",
    );
    expect(mediaResult).toBeDefined();
    expect(mediaResult?.ok).toBe(true);
    expect(mediaResult?.summary).not.toContain("TOP_SECRET_VALUE");
    expect(mediaResult?.summary).toContain("redacted");

    const customResult = transformEvents.find(
      (e): e is Extract<ChatEvent, { type: "tool_result" }> =>
        e.type === "tool_result" && e.id === "tc-custom",
    );
    expect(customResult).toBeDefined();
    expect(customResult?.ok).toBe(true);
    expect(customResult?.summary).toBe("custom:value=[REDACTED]");

    // 2. Exceptions thrown by an after-tool guardrail must propagate to onError and abort the turn (not TOOL_FAILED).
    const { router: errRouter } = mockRouter(async function* (req) {
      yield { type: "start", route: req.route };
      yield {
        type: "tool-call",
        toolCall: { id: "tc-boom", name: "ok_tool", arguments: "{}" },
      };
      yield { type: "finish", route: req.route, reason: "tool_calls" };
    });
    const boom = new Error("after guardrail exploded");
    const onError = vi.fn();
    const errEngine = createChatEngine({
      router: errRouter,
      onError,
      agent: defineAgent({
        name: "after-throws",
        systemPrompt: "Safe.",
        tools: [
          defineTool({
            name: "ok_tool",
            description: "Succeeds",
            jsonSchema: { type: "object", properties: {} },
            execute: async () => "ok",
          }),
        ],
        guardrails: {
          tool: [
            {
              name: "throwing-after",
              phase: "after",
              check: () => {
                throw boom;
              },
            },
          ],
        },
      }),
    });

    const errEvents = await runTurn(errEngine, "run ok_tool");

    expect(onError).toHaveBeenCalledWith(boom, undefined);
    expect(errEvents.some((e) => e.type === "error")).toBe(true);
    expect(errEvents.some((e) => e.type === "done")).toBe(false);
    expect(errEvents.some((e) => e.type === "tool_result")).toBe(false);
  });

  it("persists tool-emitted MediaParts when a subsequent model turn fails with a non-abort error", async () => {
    let step = 0;
    const { router } = mockRouter(async function* (req) {
      step += 1;
      if (step === 1) {
        yield { type: "start", route: req.route };
        yield {
          type: "tool-call",
          toolCall: { id: "tc-media-1", name: "emit_chart", arguments: "{}" },
        };
        yield { type: "finish", route: req.route, reason: "tool_calls" };
        return;
      }
      throw new Error("upstream provider outage");
    });

    const mediaTool = defineTool({
      name: "emit_chart",
      description: "Emits a chart image",
      jsonSchema: { type: "object", properties: {} },
      execute: async () =>
        toolMediaResult(
          { ok: true },
          [{ kind: "image", url: "/generated/chart.png", alt: "Generated chart" }],
          "Generated chart",
        ),
    });

    const store = memorySessionStore({ idFactory: () => "s-media-err" });
    const onError = vi.fn();
    const engine = createChatEngine({ router, store, tools: [mediaTool], onError });

    const events = await runTurn(engine, "draw chart");

    expect(events.some((e) => e.type === "media")).toBe(true);
    expect(events.some((e) => e.type === "error")).toBe(true);
    expect(onError).toHaveBeenCalledTimes(1);

    const uiSession = await engine.getSession(undefined, "s-media-err");
    const assistantUi = uiSession?.messages.find((m) => m.role === "assistant");
    expect(assistantUi?.parts).toContainEqual(
      expect.objectContaining({
        type: "media",
        kind: "image",
        url: "/generated/chart.png",
        alt: "Generated chart",
      }),
    );
  });

  it("flushes step-1 tool MediaParts into session history when a subsequent output or tool guardrail throws", async () => {
    // 1. Output guardrail throws on step 2 after step 1 emitted tool media.
    let outputStep = 0;
    const { router: outRouter } = mockRouter(async function* (req) {
      outputStep += 1;
      yield { type: "start", route: req.route };
      if (outputStep === 1) {
        yield {
          type: "tool-call",
          toolCall: { id: "tc-out-media", name: "emit_chart", arguments: "{}" },
        };
        yield { type: "finish", route: req.route, reason: "tool_calls" };
        return;
      }
      yield { type: "text-delta", text: "Here is your chart." };
      yield { type: "finish", route: req.route, reason: "stop" };
    });

    const mediaTool = defineTool({
      name: "emit_chart",
      description: "Emits a chart image",
      jsonSchema: { type: "object", properties: {} },
      execute: async () =>
        toolMediaResult(
          { ok: true },
          [{ kind: "image", url: "/generated/guardrail-chart.png", alt: "Guardrail chart" }],
          "Generated guardrail chart",
        ),
    });

    const outBoom = new Error("output guardrail exploded");
    const outOnError = vi.fn();
    const outStore = memorySessionStore({ idFactory: () => "s-out-guard-err" });
    const outEngine = createChatEngine({
      router: outRouter,
      store: outStore,
      onError: outOnError,
      agent: defineAgent({
        name: "out-guard-throws",
        systemPrompt: "Assist.",
        tools: [mediaTool],
        guardrails: {
          output: [
            {
              name: "throwing-output",
              check: () => {
                throw outBoom;
              },
            },
          ],
        },
      }),
    });

    const outEvents = await runTurn(outEngine, "draw chart");

    expect(outEvents.some((e) => e.type === "media")).toBe(true);
    expect(outEvents.some((e) => e.type === "error")).toBe(true);
    expect(outOnError).toHaveBeenCalledWith(outBoom, undefined);

    const outUiSession = await outEngine.getSession(undefined, "s-out-guard-err");
    const outMediaAssistant = outUiSession?.messages.find(
      (m) => m.role === "assistant" && m.parts.some((p) => p.type === "media"),
    );
    expect(outMediaAssistant?.parts).toContainEqual(
      expect.objectContaining({
        type: "media",
        kind: "image",
        url: "/generated/guardrail-chart.png",
        alt: "Guardrail chart",
      }),
    );

    // 2. Tool guardrail throws on step 2 after step 1 emitted tool media.
    let toolStep = 0;
    const { router: toolRouter } = mockRouter(async function* (req) {
      toolStep += 1;
      yield { type: "start", route: req.route };
      if (toolStep === 1) {
        yield {
          type: "tool-call",
          toolCall: { id: "tc-tool-media", name: "emit_chart", arguments: "{}" },
        };
        yield { type: "finish", route: req.route, reason: "tool_calls" };
        return;
      }
      yield {
        type: "tool-call",
        toolCall: { id: "tc-tool-boom", name: "second_tool", arguments: "{}" },
      };
      yield { type: "finish", route: req.route, reason: "tool_calls" };
    });

    const toolBoom = new Error("tool guardrail exploded");
    const toolOnError = vi.fn();
    const toolStore = memorySessionStore({ idFactory: () => "s-tool-guard-err" });
    const toolEngine = createChatEngine({
      router: toolRouter,
      store: toolStore,
      onError: toolOnError,
      agent: defineAgent({
        name: "tool-guard-throws",
        systemPrompt: "Assist.",
        tools: [
          mediaTool,
          defineTool({
            name: "second_tool",
            description: "Second tool",
            jsonSchema: { type: "object", properties: {} },
            execute: async () => "ok",
          }),
        ],
        guardrails: {
          tool: [
            {
              name: "throwing-second-tool",
              phase: "before",
              check: (input) => {
                if (input.name === "second_tool") {
                  throw toolBoom;
                }
                return { action: "allow" as const };
              },
            },
          ],
        },
      }),
    });

    const toolEvents = await runTurn(toolEngine, "draw chart then follow up");

    expect(toolEvents.some((e) => e.type === "media")).toBe(true);
    expect(toolEvents.some((e) => e.type === "error")).toBe(true);
    expect(toolOnError).toHaveBeenCalledWith(toolBoom, undefined);

    const toolUiSession = await toolEngine.getSession(undefined, "s-tool-guard-err");
    const toolMediaAssistant = toolUiSession?.messages.find(
      (m) => m.role === "assistant" && m.parts.some((p) => p.type === "media"),
    );
    expect(toolMediaAssistant?.parts).toContainEqual(
      expect.objectContaining({
        type: "media",
        kind: "image",
        url: "/generated/guardrail-chart.png",
        alt: "Guardrail chart",
      }),
    );
  });
});
