import { describe, expect, it } from "vitest";
import {
  createRouter,
  custom,
  type Transport,
} from "../../../src/ai/index.js";
import type { ChatEvent } from "../../../src/chat/index.js";
import {
  createChatEngine,
  memorySessionStore,
  type RouterStreamAdapter,
} from "../../../src/chat/server/index.js";
import {
  createDemoCardStreamAdapter,
  demoProposalTool,
  DEMO_PROPOSAL_PROMPT,
  DEMO_START_PROMPT,
} from "../../../demo/server/agent.js";
import { demoJobTool } from "../../../demo/server/tools.js";

/** A provider that fails loudly so the demo cards can prove they never reach the model. */
function forbiddenRouter() {
  const transport: Transport = {
    async complete() {
      throw new Error("The card demo called the provider");
    },
    // eslint-disable-next-line require-yield
    async *stream(): AsyncIterable<never> {
      throw new Error("The card demo called the provider");
    },
  };
  return createRouter({
    providers: [
      custom({
        id: "mock",
        defaultModel: "mock-1",
        models: [{ id: "mock-1", name: "Mock" }],
        transport,
      }),
    ],
  });
}

/** The wrapped adapter must never run for demo card prompts. */
const forbiddenFallback: RouterStreamAdapter = async () => {
  throw new Error("The card demo called the fallback adapter");
};

async function collect(turn: AsyncGenerator<ChatEvent, void, void>): Promise<ChatEvent[]> {
  const events: ChatEvent[] = [];
  for await (const event of turn) {
    events.push(event);
  }
  return events;
}

describe("demo custom cards", () => {
  it("offers a deterministic proposal and reloads the completed job card", async () => {
    const engine = createChatEngine({
      router: forbiddenRouter(),
      store: memorySessionStore(),
      tools: [demoProposalTool, demoJobTool],
      streamAdapter: createDemoCardStreamAdapter(forbiddenFallback),
    });

    const first = await collect(
      engine.streamTurn(undefined, { message: { content: DEMO_PROPOSAL_PROMPT } }),
    );

    expect(first.find(event => event.type === "custom")).toMatchObject({
      part: { id: "proposal", kind: "demo.proposal" },
    });

    const session = first.find(
      (event): event is Extract<ChatEvent, { type: "session" }> => event.type === "session",
    );
    expect(session).toBeDefined();
    if (session === undefined) {
      throw new Error("Expected a session event from the proposal turn");
    }

    const second = await collect(
      engine.streamTurn(undefined, {
        sessionId: session.sessionId,
        message: { content: DEMO_START_PROMPT },
      }),
    );

    expect(second.flatMap(event => (event.type === "custom" ? [event.part.data] : []))).toEqual([
      { pct: 0 },
      { pct: 25 },
      { pct: 60 },
      { pct: 100 },
    ]);

    const loaded = await engine.getSession(undefined, session.sessionId);
    expect(loaded?.messages.at(-1)?.parts.filter(part => part.type === "custom")).toEqual([
      { type: "custom", id: "job", kind: "demo.job", data: { pct: 100 } },
    ]);
  });

  it("falls back to the wrapped stream adapter for unrelated prompts", async () => {
    const calls: string[] = [];
    const fallback: RouterStreamAdapter = async (input) => {
      calls.push(input.messages.at(-1)?.content ?? "");
      input.onText("Hello from the fallback adapter");
      return {
        text: "Hello from the fallback adapter",
        reasoning: "",
        toolCalls: [],
        finish: "stop",
      };
    };

    const engine = createChatEngine({
      router: forbiddenRouter(),
      store: memorySessionStore(),
      tools: [demoProposalTool, demoJobTool],
      streamAdapter: createDemoCardStreamAdapter(fallback),
    });

    const events = await collect(engine.streamTurn(undefined, { message: { content: "Hello" } }));

    expect(calls).toEqual(["Hello"]);
    expect(events).toContainEqual({ type: "delta", text: "Hello from the fallback adapter" });
    expect(events.filter(event => event.type === "custom")).toEqual([]);
  });
});
