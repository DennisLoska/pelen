import { describe, expect, it, vi } from "vitest";
import { createRouter, custom, type Transport } from "../../src/ai/index.js";
import {
  createSSEParser,
  parseChatEvent,
  type ChatEvent,
  type CustomPart,
  type UiMessage,
} from "../../src/chat/index.js";
import {
  toolCustomResult,
  type ChatTool,
  type EmitCustomPart,
} from "../../src/chat/server/index.js";
import { chatFeature, createPelenServer } from "../../src/server/index.js";

const ORIGIN = "http://localhost";

const jobCard = (pct: number): CustomPart => ({
  type: "custom",
  id: "job-1",
  kind: "demo.job",
  data: { pct },
});

/** Router that streams pre-tool text + one tool call, then final assistant text. */
function toolRoundRouter() {
  let round = 0;
  const transport: Transport = {
    async complete(request) {
      return { route: request.route, text: "Done.", toolCalls: [], finishReason: "stop" };
    },
    async *stream(request) {
      round += 1;
      yield { type: "start", route: request.route };
      if (round === 1) {
        yield { type: "text-delta", text: "Starting job." };
        yield { type: "tool-call", toolCall: { id: "tc-1", name: "run_job", arguments: "{}" } };
        yield { type: "finish", route: request.route, reason: "tool_calls" };
        return;
      }
      yield { type: "text-delta", text: "All done." };
      yield { type: "finish", route: request.route, reason: "stop" };
    },
  };

  return createRouter({
    providers: [
      custom({
        id: "mock",
        defaultModel: "mock-1",
        models: [{ id: "mock-1", name: "Mock", capabilities: { tools: true } }],
        transport,
      }),
    ],
  });
}

function postChat(content: string): Request {
  return new Request(`${ORIGIN}/api/chat`, {
    method: "POST",
    headers: {
      "x-pelen-chat": "1",
      "content-type": "application/json",
      origin: ORIGIN,
    },
    body: JSON.stringify({ message: { content } }),
  });
}

async function readSSEChatEvents(response: Response): Promise<{ raw: string; events: ChatEvent[] }> {
  const raw = await response.text();
  const parser = createSSEParser();
  const frames = [...parser.push(raw), ...parser.flush()];
  const events = frames
    .map((frame) => parseChatEvent(frame.data))
    .filter((event): event is ChatEvent => event !== null);
  return { raw, events };
}

describe("createPelenServer + chatFeature custom parts", () => {
  it("streams host onTurnStart, live tool emitCustomPart, and toolCustomResult end-to-end and preserves slot order on session reload", async () => {
    let hookEmitter: EmitCustomPart | undefined;
    let toolEmitter: EmitCustomPart | undefined;
    let cleanupCalls = 0;

    const tool: ChatTool = {
      name: "run_job",
      parameters: { type: "object" },
      execute(_args, { emitCustomPart }) {
        toolEmitter = emitCustomPart;
        expect(emitCustomPart?.(jobCard(50))).toBe(true);
        return toolCustomResult({ ok: true }, [jobCard(100)]);
      },
    };

    const server = createPelenServer({
      router: toolRoundRouter(),
      chat: chatFeature({
        onTurnStart({ emitCustomPart }) {
          hookEmitter = emitCustomPart;
          expect(emitCustomPart(jobCard(0))).toBe(true);
          return () => {
            cleanupCalls += 1;
          };
        },
        tools: [tool],
      }),
    });

    const postRes = await server.fetch(postChat("run the job"));
    expect(postRes.status).toBe(200);

    const { events } = await readSSEChatEvents(postRes);

    const sessionEvent = events.find(
      (event): event is Extract<ChatEvent, { type: "session" }> => event.type === "session",
    );
    expect(sessionEvent).toBeDefined();
    if (sessionEvent === undefined) {
      throw new Error("Expected a session event in the SSE stream");
    }

    const customEvents = events.filter(
      (event): event is Extract<ChatEvent, { type: "custom" }> => event.type === "custom",
    );
    expect(customEvents).toEqual([
      { type: "custom", part: jobCard(0) },
      { type: "custom", part: jobCard(50) },
      { type: "custom", part: jobCard(100) },
    ]);

    expect(events[0]).toEqual(sessionEvent);
    expect(events[1]).toEqual({ type: "custom", part: jobCard(0) });
    expect(events.at(-1)).toMatchObject({ type: "done", finishReason: "stop" });

    expect(cleanupCalls).toBe(1);
    expect(hookEmitter?.(jobCard(10))).toBe(false);
    expect(toolEmitter?.(jobCard(75))).toBe(false);

    const reloadRes = await server.fetch(
      new Request(`${ORIGIN}/api/chat/sessions/${encodeURIComponent(sessionEvent.sessionId)}`, {
        method: "GET",
      }),
    );
    expect(reloadRes.status).toBe(200);

    const reloaded = (await reloadRes.json()) as { id: string; messages: UiMessage[] };
    expect(reloaded.id).toBe(sessionEvent.sessionId);

    const assistantMessages = reloaded.messages.filter((message) => message.role === "assistant");
    expect(assistantMessages).toHaveLength(1);

    const assistant = assistantMessages[0];
    expect(assistant?.id).toBe(sessionEvent.messageId);
    expect(assistant?.parts.map((part) => part.type)).toEqual(["custom", "text", "tool", "text"]);
    expect(assistant?.parts[0]).toEqual(jobCard(100));
    expect(assistant?.parts[1]).toEqual({ type: "text", text: "Starting job." });
    expect(assistant?.parts[2]).toMatchObject({
      type: "tool",
      id: "tc-1",
      name: "run_job",
      status: "done",
    });
    expect(assistant?.parts[3]).toEqual({ type: "text", text: "All done." });
    expect(assistant?.parts.filter((part) => part.type === "custom")).toHaveLength(1);
  });

  it("sanitizes a throwing onTurnStart hook and reports the raw error to server onError with feature 'chat'", async () => {
    const secretMessage = "secret server hook detail";
    const onError = vi.fn();

    const server = createPelenServer({
      router: toolRoundRouter(),
      onError,
      chat: chatFeature({
        onTurnStart() {
          throw new Error(secretMessage);
        },
      }),
    });

    const postRes = await server.fetch(postChat("trigger hook error"));
    expect(postRes.status).toBe(200);

    const { raw, events } = await readSSEChatEvents(postRes);
    expect(raw).not.toContain(secretMessage);
    expect(JSON.stringify(events)).not.toContain(secretMessage);
    expect(events.some((event) => event.type === "session")).toBe(true);
    expect(events.at(-1)).toMatchObject({
      type: "error",
      code: "internal",
      retryable: false,
    });

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ message: secretMessage }),
      expect.objectContaining({ feature: "chat" }),
    );
  });
});
