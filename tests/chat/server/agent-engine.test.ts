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

describe("createChatEngine & createChatHandler with defineAgent, toolMediaResult, and guardrails", () => {
  it("resolves PromptTemplate systemPrompt, emits activityLabel + validated media events, strips media from LLM tool message, persists media, and strips think tags across streamed chunks", async () => {
    const { transport, requests } = makeScriptedTransport(async function* (req, callIndex) {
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
    });

    const router = createRouter({
      providers: [
        custom({
          id: "mock",
          defaultModel: "mock-1",
          models: [{ id: "mock-1", name: "Mock 1" }],
          transport,
        }),
      ],
    });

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

    const events: ChatEvent[] = [];
    for await (const ev of engine.streamTurn(undefined, {
      message: { content: "plot cpu" },
    })) {
      events.push(ev);
    }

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
    const streamedText = events
      .filter((e): e is Extract<ChatEvent, { type: "delta" }> => e.type === "delta")
      .map((e) => e.text)
      .join("");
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
    const { transport, requests } = makeScriptedTransport(async function* (req) {
      yield { type: "start", route: req.route };
      yield { type: "text-delta", text: "Acknowledged." };
      yield { type: "finish", route: req.route, reason: "stop" };
    });

    const router = createRouter({
      providers: [
        custom({
          id: "mock",
          defaultModel: "mock-1",
          models: [{ id: "mock-1" }],
          transport,
        }),
      ],
    });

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
    const blockedEvents: ChatEvent[] = [];
    for await (const ev of engine.streamTurn(undefined, {
      message: { content: "Please DROP TABLE users" },
    })) {
      blockedEvents.push(ev);
    }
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
    const transformEvents: ChatEvent[] = [];
    for await (const ev of engine.streamTurn(undefined, {
      message: { content: "Reach me at alice@example.com with Bearer sk-secret-1234567890" },
    })) {
      transformEvents.push(ev);
    }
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

    const { transport, requests } = makeScriptedTransport(async function* (req, callIndex) {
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

    const router = createRouter({
      providers: [
        custom({
          id: "mock",
          defaultModel: "mock-1",
          models: [{ id: "mock-1" }],
          transport,
        }),
      ],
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
    const events: ChatEvent[] = [];
    for await (const ev of engine.streamTurn(undefined, {
      message: { content: "check logs" },
    })) {
      events.push(ev);
    }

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
    const { transport } = makeScriptedTransport(async function* (req) {
      yield { type: "start", route: req.route };
      yield { type: "text-delta", text: "TOP SECRET LEAK" };
      yield { type: "finish", route: req.route, reason: "stop" };
    });

    const router = createRouter({
      providers: [
        custom({
          id: "mock",
          defaultModel: "mock-1",
          models: [{ id: "mock-1" }],
          transport,
        }),
      ],
    });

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

    const events: ChatEvent[] = [];
    for await (const ev of engine.streamTurn(undefined, {
      message: { content: "tell me a secret" },
    })) {
      events.push(ev);
    }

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

    const { transport, requests } = makeScriptedTransport(async function* (req, callIndex) {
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
    });

    const router = createRouter({
      providers: [
        custom({
          id: "mock",
          defaultModel: "mock-default",
          models: [{ id: "mock-default" }, { id: "mock-pinned" }],
          transport,
        }),
      ],
    });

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

    const makeRouter = (chunks: string[]) => {
      const { transport } = makeScriptedTransport(async function* (req) {
        yield { type: "start", route: req.route };
        for (const text of chunks) {
          yield { type: "text-delta", text };
        }
        yield { type: "finish", route: req.route, reason: "stop" };
      });
      return createRouter({
        providers: [
          custom({
            id: "mock",
            defaultModel: "mock-1",
            models: [{ id: "mock-1" }],
            transport,
          }),
        ],
      });
    };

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

    const blockedEvents: ChatEvent[] = [];
    for await (const ev of blockedEngine.streamTurn(undefined, {
      message: { content: "hi" },
    })) {
      blockedEvents.push(ev);
    }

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

    const allowEvents: ChatEvent[] = [];
    for await (const ev of allowEngine.streamTurn(undefined, {
      message: { content: "hi" },
    })) {
      allowEvents.push(ev);
    }

    expect(seenByBlocker).toEqual(["<think>safe</think>Visible"]);
    expect(chunkHookSpy).not.toHaveBeenCalled();
    const emittedText = allowEvents
      .filter((e): e is Extract<ChatEvent, { type: "delta" }> => e.type === "delta")
      .map((e) => e.text)
      .join("");
    expect(emittedText).toBe("<Visible>");
    const saved = await allowStore.load(undefined, "s-order-allow");
    expect(saved?.at(-1)?.content).toBe("<Visible>");
  });
});
