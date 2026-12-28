import { describe, expect, it } from "vitest";

import { defineAgent } from "../../src/ai/agents/define-agent.js";
import type { ModelPricing } from "../../src/ai/usage/types.js";
import type { ChatEvent } from "../../src/chat/protocol.js";
import { initialChatState, reduceChat } from "../../src/chat/reducer.js";
import { createChatEngine } from "../../src/chat/server/chat-engine.js";
import { storedToUiMessages } from "../../src/chat/server/message-mapper.js";
import type { RouterStreamAdapter } from "../../src/chat/server/router-adapter.js";
import { defaultRouterStreamAdapter } from "../../src/chat/server/router-adapter.js";
import { memorySessionStore } from "../../src/chat/server/stores/memory.js";
import type { ChatTool, StoredChatMessage } from "../../src/chat/server/types.js";
import {
  createTestRouter,
  reply,
  runChatTurn,
  scriptedModel,
  scriptedProvider,
} from "../../src/testing/index.js";
import { fakeRouter } from "./server/fakes.js";

const PRICING: Readonly<Record<string, ModelPricing>> = {
  "model-a": {
    inputPerMillionUsd: 2,
    outputPerMillionUsd: 8,
    cachedInputPerMillionUsd: 0.5,
  },
  "model-b": {
    inputPerMillionUsd: 10,
    outputPerMillionUsd: 40,
    cachedInputPerMillionUsd: 5,
  },
};

const lookupTool: ChatTool<undefined> = {
  name: "lookup",
  description: "Looks up one record.",
  parameters: { type: "object", properties: { q: { type: "string" } } },
  execute: () => ({ found: true }),
  summarize: () => "found",
};

async function drain(gen: AsyncGenerator<ChatEvent>): Promise<ChatEvent[]> {
  const events: ChatEvent[] = [];
  for await (const event of gen) {
    events.push(event);
  }
  return events;
}

function doneOf(events: readonly ChatEvent[]): Extract<ChatEvent, { type: "done" }> {
  const done = events.find(
    (event): event is Extract<ChatEvent, { type: "done" }> => event.type === "done",
  );
  expect(done, "expected a done event").toBeDefined();
  return done!;
}

function sessionIdOf(events: readonly ChatEvent[]): string {
  const session = events.find(
    (event): event is Extract<ChatEvent, { type: "session" }> => event.type === "session",
  );
  expect(session, "expected a session event").toBeDefined();
  return session!.sessionId;
}

/** Streams each model step through the real default adapter with a different pinned model. */
function steppedAdapter(models: readonly string[]): RouterStreamAdapter {
  let call = 0;
  return async (input) => {
    const model = models[Math.min(call, models.length - 1)]!;
    call += 1;
    return defaultRouterStreamAdapter({ ...input, route: { provider: "openai", model } });
  };
}

function twoStepProvider(firstModel: string, secondModel: string, secondPriced: boolean) {
  const secondUsage = {
    inputTokens: 1_000_000,
    outputTokens: 1_000_000,
    totalTokens: 2_000_000,
    ...(secondPriced ? { cachedInputTokens: 250_000 } : {}),
  };
  return scriptedProvider("openai", [], {
    models: [
      scriptedModel(firstModel, [
        reply.toolCalls([{ name: "lookup", arguments: { q: "pelen" } }], {
          usage: {
            inputTokens: 1_000_000,
            outputTokens: 1_000_000,
            totalTokens: 2_000_000,
            cachedInputTokens: 500_000,
          },
        }),
      ]),
      scriptedModel(secondModel, [reply.text("done", { usage: secondUsage })]),
    ],
  });
}

function singleStepRig() {
  return createTestRouter({
    providers: [
      scriptedProvider(
        "openai",
        [reply.text("hi", { usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 } })],
        { defaultModel: "model-a" },
      ),
    ],
    pricing: PRICING,
  });
}

describe("Chat Engine multi-step usage accounting", () => {
  it("attributes both steps and sums per-step tokens, cached input and cost", async () => {
    const t = createTestRouter({
      providers: [twoStepProvider("model-a", "model-b", true)],
      pricing: PRICING,
    });
    const store = memorySessionStore();
    const engine = createChatEngine({
      router: t.router,
      store,
      tools: [lookupTool],
      streamAdapter: steppedAdapter(["model-a", "model-b"]),
    });

    const events = await drain(engine.streamTurn(undefined, { message: { content: "hi" } }));
    const done = doneOf(events);
    const sessionId = sessionIdOf(events);

    expect(done.usage).toMatchObject({
      inputTokens: 2_000_000,
      outputTokens: 2_000_000,
      totalTokens: 4_000_000,
      cachedInputTokens: 750_000,
      estimatedCostUsd: 58,
    });
    expect(done.usage?.costIncomplete).toBeUndefined();
    expect(done.route).toEqual({ provider: "openai", model: "model-b" });

    expect(t.usage.records).toHaveLength(2);
    expect(t.usage.records[0]?.attribution).toEqual({ scope: "chat", sessionId });
    expect(t.usage.records[1]?.attribution).toEqual({ scope: "chat", sessionId });

    const rows = (await store.load(undefined, sessionId)) as StoredChatMessage[];
    const firstAssistant = rows.findIndex((row) => row.role === "assistant");
    const accounted = rows.filter((row) => row.usage !== undefined);
    expect(accounted).toHaveLength(1);
    expect(rows[firstAssistant]?.usage).toMatchObject({
      inputTokens: 2_000_000,
      outputTokens: 2_000_000,
      totalTokens: 4_000_000,
      cachedInputTokens: 750_000,
      estimatedCostUsd: 58,
    });
    expect(rows[firstAssistant]?.route).toEqual({ provider: "openai", model: "model-b" });
  });

  it("attaches the turn usage to the display snapshot row when custom parts are emitted", async () => {
    const t = createTestRouter({
      providers: [twoStepProvider("model-a", "model-b", true)],
      pricing: PRICING,
    });
    const store = memorySessionStore();
    const engine = createChatEngine({
      router: t.router,
      store,
      tools: [lookupTool],
      streamAdapter: steppedAdapter(["model-a", "model-b"]),
      onTurnStart({ emitCustomPart }) {
        emitCustomPart({
          type: "custom",
          id: "job-1",
          kind: "demo.job_status",
          data: { state: "ready" },
        });
      },
    });

    const events = await drain(engine.streamTurn(undefined, { message: { content: "hi" } }));
    const done = doneOf(events);
    const sessionId = sessionIdOf(events);

    const rows = (await store.load(undefined, sessionId)) as StoredChatMessage[];
    const accounted = rows.filter((row) => row.usage !== undefined);
    expect(accounted).toHaveLength(1);
    expect(accounted[0]?.role).toBe("assistant");
    expect(accounted[0]?.usage).toEqual(done.usage);
    expect(accounted[0]?.route).toEqual({ provider: "openai", model: "model-b" });
    expect(accounted[0]?.displayParts?.some((part) => part.type === "custom")).toBe(true);

    const withDisplay = rows.filter((row) => row.displayParts !== undefined);
    expect(withDisplay).toHaveLength(1);
    expect(withDisplay[0]).toBe(accounted[0]);
  });

  it("keeps the priced step cost and marks the turn incomplete when a step is unpriced", async () => {
    const t = createTestRouter({
      providers: [twoStepProvider("model-a", "model-c", false)],
      pricing: PRICING,
    });
    const engine = createChatEngine({
      router: t.router,
      store: memorySessionStore(),
      tools: [lookupTool],
      streamAdapter: steppedAdapter(["model-a", "model-c"]),
    });

    const done = doneOf(await drain(engine.streamTurn(undefined, { message: { content: "hi" } })));

    expect(done.usage).toMatchObject({
      inputTokens: 2_000_000,
      outputTokens: 2_000_000,
      totalTokens: 4_000_000,
      costIncomplete: true,
    });
    expect(done.usage?.estimatedCostUsd).toBe(9.25);
  });

  it("marks usage costIncomplete when a later tool-loop step omits usage", async () => {
    let call = 0;
    const engine = createChatEngine({
      router: fakeRouter,
      store: memorySessionStore(),
      tools: [lookupTool],
      streamAdapter: async () => {
        call += 1;
        if (call === 1) {
          return {
            text: "",
            reasoning: "",
            toolCalls: [{ id: "call-1", name: "lookup", args: { q: "pelen" } }],
            finish: "tool_calls",
            route: { provider: "openai", model: "model-a" },
            usage: {
              inputTokens: 1_000_000,
              outputTokens: 1_000_000,
              totalTokens: 2_000_000,
              cachedInputTokens: 500_000,
              estimatedCostUsd: 9.25,
            },
          };
        }
        return {
          text: "done",
          reasoning: "",
          toolCalls: [],
          finish: "stop",
          route: { provider: "openai", model: "model-b" },
        };
      },
    });

    const done = doneOf(await drain(engine.streamTurn(undefined, { message: { content: "hi" } })));

    expect(done.usage).toEqual({
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
      totalTokens: 2_000_000,
      cachedInputTokens: 500_000,
      estimatedCostUsd: 9.25,
      costIncomplete: true,
    });
  });

  it("leaves usage undefined when no tool-loop step reports usage", async () => {
    let call = 0;
    const engine = createChatEngine({
      router: fakeRouter,
      store: memorySessionStore(),
      tools: [lookupTool],
      streamAdapter: async () => {
        call += 1;
        if (call === 1) {
          return {
            text: "",
            reasoning: "",
            toolCalls: [{ id: "call-1", name: "lookup", args: { q: "pelen" } }],
            finish: "tool_calls",
            route: { provider: "openai", model: "model-a" },
          };
        }
        return {
          text: "done",
          reasoning: "",
          toolCalls: [],
          finish: "stop",
          route: { provider: "openai", model: "model-b" },
        };
      },
    });

    const done = doneOf(await drain(engine.streamTurn(undefined, { message: { content: "hi" } })));
    expect(done.usage).toBeUndefined();
  });

  it("persists a minimal accounting-bearing assistant row when a completed turn has usage but empty output", async () => {
    const t = createTestRouter({
      providers: [
        scriptedProvider(
          "openai",
          [
            reply.text("redacted", {
              usage: { inputTokens: 1_000_000, outputTokens: 500_000, totalTokens: 1_500_000 },
            }),
            reply.text("follow-up", {
              usage: { inputTokens: 100_000, outputTokens: 50_000, totalTokens: 150_000 },
            }),
          ],
          { defaultModel: "model-a" },
        ),
      ],
      pricing: PRICING,
    });
    const store = memorySessionStore();
    const seenHistory: StoredChatMessage[][] = [];
    const agent = defineAgent({
      name: "scrubbed",
      systemPrompt: "Be concise.",
      guardrails: {
        output: [
          {
            name: "empty-transform",
            check: (text) =>
              text === "redacted" ? { action: "transform", value: "" } : { action: "allow" },
          },
        ],
      },
    });
    const engine = createChatEngine({
      router: t.router,
      store,
      agent,
      streamAdapter: async (input) => {
        seenHistory.push([...input.messages]);
        return defaultRouterStreamAdapter(input);
      },
    });

    const events = await drain(engine.streamTurn(undefined, { message: { content: "hi" } }));
    const session = events.find(
      (event): event is Extract<ChatEvent, { type: "session" }> => event.type === "session",
    );
    expect(session).toBeDefined();
    const done = doneOf(events);
    expect(done.usage).toEqual({
      inputTokens: 1_000_000,
      outputTokens: 500_000,
      totalTokens: 1_500_000,
      estimatedCostUsd: 6,
    });
    expect(done.route).toEqual({ provider: "openai", model: "model-a" });

    const rows = (await store.load(undefined, session!.sessionId)) as StoredChatMessage[];
    const assistantRows = rows.filter((row) => row.role === "assistant");
    expect(assistantRows).toHaveLength(1);
    expect(assistantRows[0]).toMatchObject({
      id: session!.messageId,
      role: "assistant",
      content: "",
      usage: done.usage,
      route: { provider: "openai", model: "model-a" },
    });

    const summaries = await store.list(undefined);
    expect(summaries.find((summary) => summary.id === session!.sessionId)?.usage).toEqual(done.usage);

    const ui = storedToUiMessages(rows);
    expect(ui).toHaveLength(2);
    expect(ui[1]).toMatchObject({
      id: session!.messageId,
      role: "assistant",
      parts: [],
      status: "done",
      usage: done.usage,
      route: { provider: "openai", model: "model-a" },
    });
    const hydrated = reduceChat(initialChatState(), {
      type: "load",
      sessionId: session!.sessionId,
      messages: ui,
    });
    expect(hydrated.sessionUsage).toEqual(done.usage);

    // Follow-up turn must exclude the empty accounting-only assistant row from modelHistory.
    await drain(
      engine.streamTurn(undefined, {
        sessionId: session!.sessionId,
        message: { content: "next" },
      }),
    );
    expect(seenHistory[1]?.some((row) => row.role === "assistant")).toBe(false);
  });

  it("does not persist an empty assistant row on a completed empty turn without usage", async () => {
    const store = memorySessionStore();
    const engine = createChatEngine({
      router: fakeRouter,
      store,
      streamAdapter: async () => ({
        text: "",
        reasoning: "",
        toolCalls: [],
        finish: "stop",
        route: { provider: "openai", model: "model-a" },
      }),
    });

    const events = await drain(engine.streamTurn(undefined, { message: { content: "hi" } }));
    const sessionId = sessionIdOf(events);
    const done = doneOf(events);
    expect(done.usage).toBeUndefined();

    const rows = (await store.load(undefined, sessionId)) as StoredChatMessage[];
    expect(rows.some((row) => row.role === "assistant")).toBe(false);
    expect((await store.list(undefined))[0]?.usage).toBeUndefined();
  });

  it("sums cacheWriteInputTokens across tool-loop steps, persists and aggregates it, and prices with Anthropic cacheWritePerMillionUsd", async () => {
    const t = createTestRouter({
      providers: [
        scriptedProvider(
          "anthropic",
          [
            reply.toolCalls([{ name: "lookup", arguments: { q: "pelen" } }], {
              usage: {
                inputTokens: 1_000_000,
                outputTokens: 200_000,
                totalTokens: 1_200_000,
                cacheWriteInputTokens: 400_000,
              },
            }),
            reply.text("done", {
              usage: {
                inputTokens: 1_000_000,
                outputTokens: 200_000,
                totalTokens: 1_200_000,
                cachedInputTokens: 400_000,
                cacheWriteInputTokens: 200_000,
              },
            }),
          ],
          { defaultModel: "claude-sonnet-4-5" },
        ),
      ],
    });
    const store = memorySessionStore();
    const engine = createChatEngine({
      router: t.router,
      store,
      tools: [lookupTool],
    });

    const events = await drain(engine.streamTurn(undefined, { message: { content: "hi" } }));
    const done = doneOf(events);
    const sessionId = sessionIdOf(events);

    // Step 1: 0.6M * $3 + 0.4M * $3.75 + 0.2M * $15 = $1.80 + $1.50 + $3.00 = $6.30
    // Step 2: 0.4M * $3 + 0.4M * $0.30 + 0.2M * $3.75 + 0.2M * $15 = $1.20 + $0.12 + $0.75 + $3.00 = $5.07
    // Total: $11.37
    expect(done.usage).toMatchObject({
      inputTokens: 2_000_000,
      outputTokens: 400_000,
      totalTokens: 2_400_000,
      cachedInputTokens: 400_000,
      cacheWriteInputTokens: 600_000,
    });
    expect(done.usage?.estimatedCostUsd).toBeCloseTo(11.37, 10);
    expect(done.usage?.costIncomplete).toBeUndefined();

    const rows = (await store.load(undefined, sessionId)) as StoredChatMessage[];
    const accounted = rows.filter((row) => row.usage !== undefined);
    expect(accounted).toHaveLength(1);
    expect(accounted[0]?.usage).toMatchObject({
      inputTokens: 2_000_000,
      outputTokens: 400_000,
      totalTokens: 2_400_000,
      cachedInputTokens: 400_000,
      cacheWriteInputTokens: 600_000,
    });
    expect(accounted[0]?.usage?.estimatedCostUsd).toBeCloseTo(11.37, 10);

    const summaries = await store.list(undefined);
    const summary = summaries.find((item) => item.id === sessionId);
    expect(summary?.usage).toMatchObject({
      inputTokens: 2_000_000,
      outputTokens: 400_000,
      totalTokens: 2_400_000,
      cachedInputTokens: 400_000,
      cacheWriteInputTokens: 600_000,
    });
    expect(summary?.usage?.estimatedCostUsd).toBeCloseTo(11.37, 10);
  });
});

describe("Chat Engine usage attribution precedence", () => {
  it("defaults to chat scope with the session id", async () => {
    const t = singleStepRig();
    const engine = createChatEngine({ router: t.router });

    const events = await drain(engine.streamTurn(undefined, { message: { content: "hi" } }));
    const sessionId = sessionIdOf(events);

    expect(t.usage.records).toHaveLength(1);
    expect(t.usage.records[0]?.attribution).toEqual({ scope: "chat", sessionId });
  });

  it("prefers an explicit attribution object", async () => {
    const t = singleStepRig();
    const engine = createChatEngine({
      router: t.router,
      usageAttribution: { scope: "chat", tags: { feature: "billing" } },
    });

    await drain(engine.streamTurn(undefined, { message: { content: "hi" } }));

    expect(t.usage.records[0]?.attribution).toMatchObject({
      scope: "chat",
      tags: { feature: "billing" },
    });
  });

  it("resolves an async attribution callback with the session id", async () => {
    const t = singleStepRig();
    const engine = createChatEngine<{ tenant: string }>({
      router: t.router,
      store: memorySessionStore<{ tenant: string }>({ principal: (ctx) => ctx.tenant }),
      usageAttribution: async (ctx, info) => ({
        scope: "chat",
        sessionId: info.sessionId,
        tags: { tenant: ctx.tenant },
      }),
    });

    const events = await drain(
      engine.streamTurn({ tenant: "acme" }, { message: { content: "hi" } }),
    );
    const sessionId = sessionIdOf(events);

    expect(t.usage.records[0]?.attribution).toEqual({
      scope: "chat",
      sessionId,
      tags: { tenant: "acme" },
    });
  });

  it("merges agent attribution with the actual session id", async () => {
    const t = singleStepRig();
    const agent = defineAgent({
      name: "copilot",
      systemPrompt: "You are a helpful copilot.",
      usageAttribution: { scope: "eval", tags: { role: "copilot" } },
    });
    const engine = createChatEngine({ router: t.router, agent });

    const events = await drain(engine.streamTurn(undefined, { message: { content: "hi" } }));
    const sessionId = sessionIdOf(events);

    expect(t.usage.records[0]?.attribution).toEqual({
      scope: "eval",
      sessionId,
      tags: { role: "copilot" },
    });
  });

  it("forwards usageAttribution through createChatHandler", async () => {
    const t = singleStepRig();

    const turn = await runChatTurn(
      {
        router: t.router,
        usageAttribution: { scope: "chat", tags: { surface: "handler" } },
      },
      { message: { content: "hi" } },
    );

    expect(turn.status).toBe(200);
    expect(t.usage.records).toHaveLength(1);
    expect(t.usage.records[0]?.attribution).toMatchObject({
      scope: "chat",
      tags: { surface: "handler" },
    });
  });
});

describe("Chat Engine incomplete turns", () => {
  it("persists no completed usage when a turn is aborted", async () => {
    const store = memorySessionStore();
    const engine = createChatEngine({
      router: fakeRouter,
      store,
      streamAdapter: async (input) => {
        input.onText("partial answer");
        await new Promise<void>((resolve) => {
          if (input.signal.aborted) {
            resolve();
            return;
          }
          input.signal.addEventListener("abort", () => resolve(), { once: true });
        });
        throw new DOMException("Aborted", "AbortError");
      },
    });

    const generator = engine.streamTurn(undefined, { message: { content: "hi" } });
    const first = await generator.next();
    const sessionId = (first.value as Extract<ChatEvent, { type: "session" }>).sessionId;
    await generator.return(undefined);

    const rows = (await store.load(undefined, sessionId)) as StoredChatMessage[];
    expect(rows.some((row) => row.role === "assistant")).toBe(true);
    expect(rows.every((row) => row.usage === undefined)).toBe(true);
    expect(rows.every((row) => row.route === undefined)).toBe(true);
  });

  it("persists no completed usage when a later step fails", async () => {
    let call = 0;
    const store = memorySessionStore();
    const engine = createChatEngine({
      router: fakeRouter,
      store,
      tools: [lookupTool],
      streamAdapter: async () => {
        call += 1;
        if (call === 1) {
          return {
            text: "",
            reasoning: "",
            toolCalls: [{ id: "call-1", name: "lookup", args: { q: "pelen" } }],
            finish: "tool_calls",
            route: { provider: "openai", model: "model-a" },
            usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
          };
        }
        throw new Error("upstream exploded");
      },
    });

    const events = await drain(engine.streamTurn(undefined, { message: { content: "hi" } }));
    const sessionId = sessionIdOf(events);

    expect(events.some((event) => event.type === "done")).toBe(false);
    expect(events.some((event) => event.type === "error")).toBe(true);

    const rows = (await store.load(undefined, sessionId)) as StoredChatMessage[];
    expect(rows.filter((row) => row.role === "assistant")).toHaveLength(1);
    expect(rows.every((row) => row.usage === undefined)).toBe(true);
  });
});

describe("memorySessionStore usage accounting", () => {
  function firstTurn(): StoredChatMessage[] {
    return [
      { id: "u1", role: "user", content: "hi", createdAt: 1 },
      {
        id: "a1",
        role: "assistant",
        content: "hello",
        createdAt: 2,
        usage: {
          inputTokens: 100,
          outputTokens: 20,
          totalTokens: 120,
          cachedInputTokens: 40,
          estimatedCostUsd: 0.5,
        },
        route: { provider: "openai", model: "model-a" },
      },
    ];
  }

  function secondTurn(): StoredChatMessage[] {
    return [
      { id: "u2", role: "user", content: "more", createdAt: 3 },
      {
        id: "a2",
        role: "assistant",
        content: "again",
        createdAt: 4,
        usage: { inputTokens: 50, outputTokens: 10, totalTokens: 60, estimatedCostUsd: 0.25 },
        route: { provider: "openai", model: "model-b" },
      },
    ];
  }

  it("clones usage and route on append and load", async () => {
    const store = memorySessionStore();
    const { id } = await store.create(undefined);
    const usage = { inputTokens: 100, outputTokens: 20, totalTokens: 120 };
    const route = { provider: "openai", model: "model-a" };
    await store.append(undefined, id, [
      { id: "a1", role: "assistant", content: "hello", createdAt: 1, usage, route },
    ]);

    usage.inputTokens = 999;
    route.model = "mutated";

    const loaded = (await store.load(undefined, id)) as StoredChatMessage[];
    expect(loaded[0]?.usage).toEqual({ inputTokens: 100, outputTokens: 20, totalTokens: 120 });
    expect(loaded[0]?.route).toEqual({ provider: "openai", model: "model-a" });

    loaded[0]!.usage!.inputTokens = 1;
    loaded[0]!.route!.model = "changed-again";

    const reloaded = (await store.load(undefined, id)) as StoredChatMessage[];
    expect(reloaded[0]?.usage).toEqual({ inputTokens: 100, outputTokens: 20, totalTokens: 120 });
    expect(reloaded[0]?.route).toEqual({ provider: "openai", model: "model-a" });
  });

  it("aggregates session usage in list(), recomputes after truncate and preserves empty sessions", async () => {
    const store = memorySessionStore();
    const withUsage = (await store.create(undefined)).id;
    await store.append(undefined, withUsage, firstTurn());
    await store.append(undefined, withUsage, secondTurn());

    const plain = (await store.create(undefined)).id;
    await store.append(undefined, plain, [
      { id: "u9", role: "user", content: "no usage yet", createdAt: 5 },
    ]);

    let summaries = await store.list(undefined);
    const usedSummary = summaries.find((summary) => summary.id === withUsage);
    expect(usedSummary?.usage).toEqual({
      inputTokens: 150,
      outputTokens: 30,
      totalTokens: 180,
      cachedInputTokens: 40,
      estimatedCostUsd: 0.75,
    });
    const plainSummary = summaries.find((summary) => summary.id === plain);
    expect(plainSummary?.usage).toBeUndefined();

    await store.truncate(undefined, withUsage, 2);

    summaries = await store.list(undefined);
    expect(summaries.find((summary) => summary.id === withUsage)?.usage).toEqual({
      inputTokens: 100,
      outputTokens: 20,
      totalTokens: 120,
      cachedInputTokens: 40,
      estimatedCostUsd: 0.5,
    });
  });
});
