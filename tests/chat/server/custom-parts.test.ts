import { describe, expect, it, vi } from "vitest";
import {
  createRouter,
  custom,
  defineAgent,
  toolMediaResult,
  type Message,
  type Transport,
} from "../../../src/ai/index.js";
import {
  createSSEParser,
  parseChatEvent,
  type ChatEvent,
  type CustomPart,
  type UiMessage,
} from "../../../src/chat/index.js";
import {
  createChatEngine,
  createChatHandler,
  memorySessionStore,
  storedToUiMessages,
  toolCustomResult,
  type ChatTool,
  type EmitCustomPart,
} from "../../../src/chat/server/index.js";
import { fakeRouter } from "./fakes.js";

const zero = { type: "custom", id: "job", kind: "demo.job", data: { pct: 0 } } as const;
const finished = { ...zero, data: { pct: 100 } };

const card = (pct: number): CustomPart => ({
  type: "custom",
  id: "job",
  kind: "demo.job",
  data: { pct },
});

function textRouter(chunks: readonly string[]) {
  const transport: Transport = {
    async complete(request) {
      return { route: request.route, text: chunks.join(""), toolCalls: [], finishReason: "stop" };
    },
    async *stream(request) {
      yield { type: "start", route: request.route };
      for (const text of chunks) {
        yield { type: "text-delta", text };
      }
      yield { type: "finish", route: request.route, reason: "stop" };
    },
  };
  return createRouter({
    providers: [
      custom({ id: "mock", defaultModel: "mock-1", models: [{ id: "mock-1", name: "Mock" }], transport }),
    ],
  });
}

/** A provider that streams no text and no tool calls, capturing every provider prompt. */
function emptyTurnRouter() {
  const requests: Message[][] = [];
  const transport: Transport = {
    async complete(request) {
      return { route: request.route, text: "", toolCalls: [], finishReason: "stop" };
    },
    async *stream(request) {
      requests.push([...request.request.messages]);
      yield { type: "start", route: request.route };
      yield { type: "finish", route: request.route, reason: "stop" };
    },
  };
  const router = createRouter({
    providers: [
      custom({ id: "mock", defaultModel: "mock-1", models: [{ id: "mock-1", name: "Mock" }], transport }),
    ],
  });
  return { router, requests };
}

/**
 * Two tool rounds: `Intro` text + tool one, then tool two, then the final `Done` text.
 * Event order is text, tool one, its live/returned cards and media, tool two, then text.
 */
function twoToolRoundRouter() {
  let round = 0;
  const transport: Transport = {
    async complete(request) {
      return { route: request.route, text: "", toolCalls: [], finishReason: "stop" };
    },
    async *stream(request) {
      round += 1;
      yield { type: "start", route: request.route };
      if (round === 1) {
        yield { type: "text-delta", text: "Intro" };
        yield { type: "tool-call", toolCall: { id: "t1", name: "first_tool", arguments: "{}" } };
        yield { type: "finish", route: request.route, reason: "tool_calls" };
        return;
      }
      if (round === 2) {
        yield { type: "tool-call", toolCall: { id: "t2", name: "second_tool", arguments: "{}" } };
        yield { type: "finish", route: request.route, reason: "tool_calls" };
        return;
      }
      yield { type: "text-delta", text: "Done" };
      yield { type: "finish", route: request.route, reason: "stop" };
    },
  };
  const router = createRouter({
    providers: [
      custom({
        id: "mock",
        defaultModel: "mock-1",
        models: [{ id: "mock-1", name: "Mock", capabilities: { tools: true } }],
        transport,
      }),
    ],
  });
  return router;
}

async function readHandlerEvents(response: Response): Promise<ChatEvent[]> {
  const parser = createSSEParser();
  const messages = [...parser.push(await response.text()), ...parser.flush()];
  return messages
    .map((message) => parseChatEvent(message.data))
    .filter((event): event is ChatEvent => event !== null);
}

function postChat(content: string): Request {
  return new Request("http://local/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message: { content } }),
  });
}

describe("custom display parts persistence", () => {
  it("deep-clones stored display snapshots and consumes a grouped transcript once", async () => {
    const store = memorySessionStore();
    const { id } = await store.create(undefined);
    const data = { pct: 100 };
    await store.append(undefined, id, [
      {
        id: "a",
        role: "assistant",
        content: "Before",
        createdAt: 1,
        toolCalls: [{ id: "tc", name: "work", args: {} }],
        displayParts: [
          { type: "text", text: "Before" },
          { ...zero, data },
          { type: "media", kind: "image", url: "javascript:alert(1)" },
          { type: "tool", id: "tc", name: "work", args: {}, status: "done", summary: "Done" },
          { type: "text", text: "After" },
        ],
      },
      { id: "t", role: "tool", content: "model result", createdAt: 2, toolCallId: "tc" },
      { id: "b", role: "assistant", content: "After", createdAt: 3 },
    ]);

    data.pct = -1;
    const loaded = (await store.load(undefined, id))!;
    const loadedPart = loaded[0]?.displayParts?.[1];
    expect(loadedPart).toEqual(finished);

    if (loadedPart?.type === "custom") {
      (loadedPart.data as { pct: number }).pct = -2;
    }

    const [message] = storedToUiMessages((await store.load(undefined, id))!);
    expect(message?.id).toBe("a");
    expect(message?.parts).toEqual([
      { type: "text", text: "Before" },
      finished,
      { type: "tool", id: "tc", name: "work", args: {}, status: "done", summary: "Done" },
      { type: "text", text: "After" },
    ]);
  });

  it("persists a custom-only aborted turn and excludes it from later model input", async () => {
    const { router, requests } = emptyTurnRouter();
    const store = memorySessionStore();
    const abort = new AbortController();
    const emitters: EmitCustomPart[] = [];
    const cleanups: string[] = [];

    const engine = createChatEngine({
      router,
      store,
      onTurnStart({ emitCustomPart, request, messageId }) {
        emitters.push(emitCustomPart);
        if (request.message.content === "first") {
          expect(emitCustomPart(zero)).toBe(true);
          expect(emitCustomPart(finished)).toBe(true);
          abort.abort();
          expect(emitCustomPart(zero)).toBe(false);
        }
        return () => {
          cleanups.push(messageId);
          throw new Error("cleanup detail");
        };
      },
    });

    const first: ChatEvent[] = [];
    for await (const event of engine.streamTurn(
      undefined,
      { message: { content: "first" } },
      abort.signal,
    )) {
      first.push(event);
    }

    const session = first.find((event) => event.type === "session");
    expect(session).toBeDefined();
    expect(first.at(-1)?.type).toBe("aborted");

    const sessionId = session?.type === "session" ? session.sessionId : "";
    const messageId = session?.type === "session" ? session.messageId : "";
    const rows = await store.load(undefined, sessionId);
    expect(rows?.find((row) => row.role === "assistant")).toMatchObject({
      id: messageId,
      content: "",
      displayParts: [finished],
    });
    expect(cleanups).toEqual([messageId]);
    expect(emitters[0]?.(zero)).toBe(false);
    expect(requests).toHaveLength(0);

    const second: ChatEvent[] = [];
    for await (const event of engine.streamTurn(undefined, {
      sessionId,
      message: { content: "second" },
    })) {
      second.push(event);
    }
    expect(second.some((event) => event.type === "error")).toBe(false);
    expect(requests).toHaveLength(1);
    expect(requests.at(-1)?.some((message) => message.role === "assistant")).toBe(false);
  });

  it("streams hook cards through the Fetch handler and sanitizes a throwing hook", async () => {
    const handler = createChatHandler({
      router: textRouter(["card ready"]),
      onTurnStart({ emitCustomPart }) {
        expect(emitCustomPart(zero)).toBe(true);
        expect(emitCustomPart(finished)).toBe(true);
      },
    });

    const response = await handler(postChat("make a card"));
    expect(response.status).toBe(200);
    const events = await readHandlerEvents(response);
    expect(events[0]).toMatchObject({ type: "session" });
    expect(events[1]).toEqual({ type: "custom", part: zero });
    expect(events[2]).toEqual({ type: "custom", part: finished });

    const throwing = createChatHandler({
      router: textRouter(["never streamed"]),
      onTurnStart() {
        throw new Error("private hook detail");
      },
    });
    const failed = await throwing(postChat("boom"));
    expect(failed.status).toBe(200);
    const failedEvents = await readHandlerEvents(failed);
    expect(failedEvents.some((event) => event.type === "session")).toBe(true);
    expect(failedEvents.at(-1)).toMatchObject({ type: "error", code: "internal" });
    expect(JSON.stringify(failedEvents)).not.toContain("private hook detail");
  });

  it("closes the turn emitter immediately when the session is deleted mid-turn", async () => {
    const store = memorySessionStore({ idFactory: () => "held-1" });
    const { id: sessionId } = await store.create(undefined);
    let emitter: EmitCustomPart | undefined;
    let cleanups = 0;

    let started!: () => void;
    const inStream = new Promise<void>((resolve) => {
      started = resolve;
    });

    const engine = createChatEngine({
      router: fakeRouter,
      store,
      streamAdapter: async (input) => {
        input.onText("held");
        started();
        await new Promise<void>((_, reject) => {
          input.signal.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true },
          );
        });
        return { text: "never", reasoning: "", toolCalls: [], finish: "stop" };
      },
      onTurnStart({ emitCustomPart }) {
        emitter = emitCustomPart;
        return () => {
          cleanups += 1;
        };
      },
    });

    const events: ChatEvent[] = [];
    const collect = (async () => {
      for await (const event of engine.streamTurn(undefined, {
        sessionId,
        message: { content: "held turn" },
      })) {
        events.push(event);
      }
    })();

    await inStream;
    expect(typeof emitter).toBe("function");
    expect(await engine.deleteSession(undefined, sessionId)).toBe(true);
    expect(emitter?.(zero)).toBe(false);

    await collect;
    expect(events.at(-1)).toEqual({ type: "aborted" });
    expect(events.some((event) => event.type === "error")).toBe(false);
    expect(cleanups).toBe(1);
    expect(await store.load(undefined, sessionId)).toBeNull();
  });

  it("discards the assistant row when an output guardrail blocks after a host card", async () => {
    const store = memorySessionStore();
    const agent = defineAgent({
      name: "blocked",
      systemPrompt: "",
      guardrails: {
        output: [{ name: "block", check: () => ({ action: "block", reason: "Blocked" }) }],
      },
    });

    const engine = createChatEngine({
      router: textRouter(["leaked answer"]),
      store,
      agent,
      onTurnStart({ emitCustomPart }) {
        expect(emitCustomPart(zero)).toBe(true);
      },
    });

    const events: ChatEvent[] = [];
    for await (const event of engine.streamTurn(undefined, { message: { content: "block me" } })) {
      events.push(event);
    }

    expect(events.find((event) => event.type === "custom")).toEqual({
      type: "custom",
      part: zero,
    });
    expect(events.at(-1)).toMatchObject({ type: "error", code: "bad_output" });

    const session = events.find((event) => event.type === "session");
    const sessionId = session?.type === "session" ? session.sessionId : "";
    const rows = await store.load(undefined, sessionId);
    expect(rows?.map((row) => row.role)).toEqual(["user"]);
  });

  it("orders a multi-tool-round snapshot, updates the custom slot in place, and appends once", async () => {
    const store = memorySessionStore({ idFactory: () => "multi-1" });
    const appendSpy = vi.spyOn(store, "append");

    const tools: ChatTool[] = [
      {
        name: "first_tool",
        parameters: { type: "object" },
        execute(_args, { emitCustomPart }) {
          expect(emitCustomPart?.(card(25))).toBe(true);
          return toolCustomResult(
            toolMediaResult({ ok: true }, [{ kind: "image", url: "/chart.png" }], "Chart"),
            [finished],
          );
        },
      },
      {
        name: "second_tool",
        parameters: { type: "object" },
        execute() {
          return { ok: true };
        },
      },
    ];

    const engine = createChatEngine({ router: twoToolRoundRouter(), store, tools });
    const events: ChatEvent[] = [];
    for await (const event of engine.streamTurn(undefined, { message: { content: "run both" } })) {
      events.push(event);
    }
    expect(events.at(-1)).toMatchObject({ type: "done", finishReason: "stop" });

    const session = events.find((event) => event.type === "session");
    const sessionId = session?.type === "session" ? session.sessionId : "";

    // The turn's assistant/tool batch is persisted in one write, never per progress update.
    const nonUserBatches = appendSpy.mock.calls.filter(([, , batch]) =>
      batch.some((row) => row.role !== "user"),
    );
    expect(appendSpy).toHaveBeenCalledTimes(2);
    expect(nonUserBatches).toHaveLength(1);
    expect(nonUserBatches[0]?.[2]).toHaveLength(5);

    const rows = (await store.load(undefined, sessionId))!;
    const assistant = rows.find((row) => row.role === "assistant" && row.displayParts !== undefined);
    const parts = assistant?.displayParts;
    expect(parts?.map((part) => part.type)).toEqual([
      "text",
      "tool",
      "custom",
      "media",
      "tool",
      "text",
    ]);
    expect(parts?.[0]).toEqual({ type: "text", text: "Intro" });
    expect(parts?.[1]).toMatchObject({ type: "tool", id: "t1", name: "first_tool", status: "done" });
    expect(parts?.[2]).toEqual(finished);
    expect(parts?.[3]).toEqual({ type: "media", kind: "image", url: "/chart.png" });
    expect(parts?.[4]).toMatchObject({ type: "tool", id: "t2", name: "second_tool", status: "done" });
    expect(parts?.[5]).toEqual({ type: "text", text: "Done" });
    expect(parts?.filter((part) => part.type === "custom")).toHaveLength(1);

    const ui: UiMessage[] = storedToUiMessages(rows);
    const reloaded = ui.filter((message) => message.role === "assistant");
    expect(reloaded).toHaveLength(1);
    expect(reloaded[0]?.parts).toEqual(parts);
  });

  it("preserves consecutive assistant rows after a displayParts snapshot while collapsing tool-grouped rows", () => {
    const plainFollowUp = storedToUiMessages([
      {
        id: "a1",
        role: "assistant",
        content: "",
        createdAt: 1,
        displayParts: [zero],
      },
      {
        id: "a2",
        role: "assistant",
        content: "Second",
        createdAt: 2,
        toolCalls: [{ id: "tc-plain", name: "lookup", args: {} }],
      },
      { id: "t-plain", role: "tool", content: "found", createdAt: 3, toolCallId: "tc-plain" },
      { id: "a3", role: "assistant", content: "Done", createdAt: 4 },
    ]);

    expect(plainFollowUp).toEqual([
      {
        id: "a1",
        role: "assistant",
        parts: [zero],
        status: "done",
        createdAt: 1,
      },
      {
        id: "a2",
        role: "assistant",
        parts: [
          { type: "text", text: "Second" },
          {
            type: "tool",
            id: "tc-plain",
            name: "lookup",
            args: {},
            status: "done",
            summary: "found",
          },
          { type: "text", text: "Done" },
        ],
        status: "done",
        createdAt: 2,
      },
    ]);

    const snapshotFollowUp = storedToUiMessages([
      {
        id: "s1",
        role: "assistant",
        content: "",
        createdAt: 10,
        displayParts: [card(10)],
      },
      {
        id: "s2",
        role: "assistant",
        content: "Before",
        createdAt: 11,
        toolCalls: [{ id: "tc-snap", name: "work", args: {} }],
        displayParts: [
          { type: "text", text: "Before" },
          finished,
          { type: "tool", id: "tc-snap", name: "work", args: {}, status: "done", summary: "ok" },
          { type: "text", text: "After" },
        ],
      },
      { id: "t-snap", role: "tool", content: "model result", createdAt: 12, toolCallId: "tc-snap" },
      { id: "s3", role: "assistant", content: "After", createdAt: 13 },
    ]);

    expect(snapshotFollowUp).toEqual([
      {
        id: "s1",
        role: "assistant",
        parts: [card(10)],
        status: "done",
        createdAt: 10,
      },
      {
        id: "s2",
        role: "assistant",
        parts: [
          { type: "text", text: "Before" },
          finished,
          { type: "tool", id: "tc-snap", name: "work", args: {}, status: "done", summary: "ok" },
          { type: "text", text: "After" },
        ],
        status: "done",
        createdAt: 11,
      },
    ]);
  });
});
