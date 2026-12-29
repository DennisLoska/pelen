import { describe, expect, it, vi } from "vitest";

import { defineAgent } from "../../../src/ai/agents/define-agent.js";
import { custom } from "../../../src/ai/providers/custom.js";
import { createRouter } from "../../../src/ai/router/router.js";
import type {
  CompletionRequest,
  PromptCacheOption,
  Transport,
} from "../../../src/ai/types.js";
import { isChatUsage, type ChatEvent } from "../../../src/chat/protocol.js";
import { createChatEngine } from "../../../src/chat/server/chat-engine.js";
import { createChatHandler } from "../../../src/chat/server/handler.js";
import { storedToUiMessages } from "../../../src/chat/server/message-mapper.js";
import { deriveChatPromptCacheKey } from "../../../src/chat/server/prompt-cache-key.js";
import { memorySessionStore } from "../../../src/chat/server/stores/memory.js";
import type { ChatTool, StoredChatMessage } from "../../../src/chat/server/types.js";
import { mergeChatUsage } from "../../../src/chat/usage-aggregation.js";
import { ChatUsageSchema } from "../../../src/rpc/schemas.js";

const DERIVED_KEY_RE = /^pelen-chat-[0-9a-f]{32}$/;

const lookupTool: ChatTool<unknown> = {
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

function sessionIdOf(events: readonly ChatEvent[]): string {
  const session = events.find(
    (event): event is Extract<ChatEvent, { type: "session" }> => event.type === "session",
  );
  expect(session, "expected a session event").toBeDefined();
  return session!.sessionId;
}

function createCapturingRouter(options?: {
  promptCache?: PromptCacheOption;
  toolCallOnFirstStep?: boolean;
}) {
  const requests: CompletionRequest[] = [];
  const transport: Transport = {
    async complete({ route, request }) {
      requests.push(request);
      return { route, text: "ok", toolCalls: [], finishReason: "stop" };
    },
    async *stream({ route, request }) {
      requests.push(request);
      yield { type: "start", route };
      if (
        options?.toolCallOnFirstStep === true &&
        !request.messages.some((message) => message.role === "tool")
      ) {
        yield {
          type: "tool-call",
          toolCall: { id: "call-1", name: "lookup", arguments: '{"q":"pelen"}' },
        };
        yield { type: "finish", route, reason: "tool_calls" };
        return;
      }
      yield { type: "text-delta", text: "ok" };
      yield { type: "finish", route, reason: "stop" };
    },
  };

  const router = createRouter({
    providers: [custom({ id: "capture", defaultModel: "capture-1", transport })],
    ...(options?.promptCache !== undefined ? { promptCache: options.promptCache } : {}),
  });

  return { router, requests };
}

describe("deriveChatPromptCacheKey", () => {
  it("returns a 43-char ASCII key matching /^pelen-chat-[0-9a-f]{32}$/", async () => {
    const key = await deriveChatPromptCacheKey("user-1", "session-1");
    expect(key).toMatch(DERIVED_KEY_RE);
    expect(key).toHaveLength(43);
  });

  it("is deterministic for the same (scope, sessionId) and normalizes symbol scopes as default", async () => {
    const a = await deriveChatPromptCacheKey("user-1", "session-1");
    const b = await deriveChatPromptCacheKey("user-1", "session-1");
    expect(a).toBe(b);

    const symA = await deriveChatPromptCacheKey(Symbol("pelen.default-lock"), "session-1");
    const symB = await deriveChatPromptCacheKey(Symbol("other-default"), "session-1");
    const literalDefault = await deriveChatPromptCacheKey("default", "session-1");
    expect(symA).toMatch(DERIVED_KEY_RE);
    expect(symA).toBe(symB);
    expect(symA).toBe(literalDefault);
  });

  it("produces distinct keys across different principals and across different sessions", async () => {
    const userA = await deriveChatPromptCacheKey("user-a", "shared-session");
    const userB = await deriveChatPromptCacheKey("user-b", "shared-session");
    const userASecondSession = await deriveChatPromptCacheKey("user-a", "other-session");

    expect(userA).not.toBe(userB);
    expect(userA).not.toBe(userASecondSession);
    expect(userB).not.toBe(userASecondSession);
  });

  it("leaks neither the raw scope nor the raw sessionId in the output", async () => {
    const rawScope = "alice@example.com";
    const rawSessionId = "secret-session-42";
    const key = await deriveChatPromptCacheKey(rawScope, rawSessionId);

    expect(key).toMatch(DERIVED_KEY_RE);
    expect(key).not.toContain(rawScope);
    expect(key).not.toContain("alice");
    expect(key).not.toContain(rawSessionId);
    expect(key).not.toContain("secret-session");
  });

  it("produces the exact same digest via Web Crypto subtle and the pure-JS SHA-256 fallback", async () => {
    const scope = "tenant:acme/user-42";
    const sessionId = "sess_0123456789abcdef";

    const webCryptoKey = await deriveChatPromptCacheKey(scope, sessionId);
    expect(webCryptoKey).toMatch(DERIVED_KEY_RE);

    vi.stubGlobal("crypto", undefined);
    try {
      const fallbackKey = await deriveChatPromptCacheKey(scope, sessionId);
      expect(fallbackKey).toBe(webCryptoKey);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("Chat Engine promptCache precedence and forwarding", () => {
  it("forwards a derived promptCacheKey identically across tool-loop steps and does not override router promptCache: false", async () => {
    const defaultRig = createCapturingRouter({ toolCallOnFirstStep: true });
    const defaultEngine = createChatEngine({
      router: defaultRig.router,
      tools: [lookupTool],
    });

    await drain(defaultEngine.streamTurn(undefined, { message: { content: "hi" } }));

    expect(defaultRig.requests).toHaveLength(2);
    const firstKey = defaultRig.requests[0]?.promptCacheKey;
    expect(firstKey).toMatch(DERIVED_KEY_RE);
    expect(defaultRig.requests[0]?.promptCache).toEqual({
      mode: "auto",
      retention: "default",
      key: firstKey,
    });
    expect(defaultRig.requests[1]?.promptCacheKey).toBe(firstKey);
    expect(defaultRig.requests[1]?.promptCache).toEqual({
      mode: "auto",
      retention: "default",
      key: firstKey,
    });

    const optOutRig = createCapturingRouter({ promptCache: false });
    const optOutEngine = createChatEngine({ router: optOutRig.router });

    await drain(optOutEngine.streamTurn(undefined, { message: { content: "hi" } }));

    expect(optOutRig.requests).toHaveLength(1);
    expect(optOutRig.requests[0]?.promptCache).toEqual({
      mode: "off",
      retention: "default",
    });
    expect(optOutRig.requests[0]?.promptCacheKey).toBeUndefined();
  });

  it("forwards agent.promptCache with the derived promptCacheKey", async () => {
    const rig = createCapturingRouter();
    const agent = defineAgent({
      name: "cached-agent",
      systemPrompt: "Be concise.",
      promptCache: { mode: "auto", retention: "extended" },
    });
    const engine = createChatEngine({ router: rig.router, agent });

    await drain(engine.streamTurn(undefined, { message: { content: "hi" } }));

    expect(rig.requests).toHaveLength(1);
    const derivedKey = rig.requests[0]?.promptCacheKey;
    expect(derivedKey).toMatch(DERIVED_KEY_RE);
    expect(rig.requests[0]?.promptCache).toEqual({
      mode: "auto",
      retention: "extended",
      key: derivedKey,
    });
  });

  it("applies CreateChatEngineOptions.promptCache precedence for static options and async callbacks", async () => {
    const agent = defineAgent<{ userId: string; mode: string }>({
      name: "agent",
      systemPrompt: "Be concise.",
      promptCache: { mode: "auto", retention: "extended" },
    });

    // Static option overrides agent.promptCache.
    const staticRig = createCapturingRouter();
    const staticEngine = createChatEngine<{ userId: string; mode: string }>({
      router: staticRig.router,
      store: memorySessionStore({ principal: (ctx) => ctx.userId }),
      agent,
      promptCache: { mode: "auto", retention: "default", key: "custom-static-key" },
    });
    await drain(
      staticEngine.streamTurn({ userId: "u1", mode: "static" }, { message: { content: "hi" } }),
    );
    expect(staticRig.requests[0]?.promptCache).toEqual({
      mode: "auto",
      retention: "default",
      key: "custom-static-key",
    });
    expect(staticRig.requests[0]?.promptCacheKey).toBe("custom-static-key");

    // Async callback: override, fallback to agent on undefined, opt-out on false/"off", custom key.
    const cbRig = createCapturingRouter();
    const seenInfos: Array<{ userId: string; sessionId: string }> = [];
    const cbEngine = createChatEngine<{ userId: string; mode: string }>({
      router: cbRig.router,
      store: memorySessionStore({ principal: (ctx) => ctx.userId }),
      agent,
      promptCache: async (ctx, info) => {
        seenInfos.push({ userId: ctx.userId, sessionId: info.sessionId });
        if (ctx.mode === "fallback") return undefined;
        if (ctx.mode === "false") return false;
        if (ctx.mode === "off") return "off";
        if (ctx.mode === "custom") return { mode: "auto", key: "custom-key" };
        return { mode: "auto", retention: "default" };
      },
    });

    // 1. Callback returns explicit option -> overrides agent.promptCache.
    await drain(
      cbEngine.streamTurn({ userId: "u1", mode: "override" }, { message: { content: "one" } }),
    );
    const overrideKey = cbRig.requests[0]?.promptCacheKey;
    expect(overrideKey).toMatch(DERIVED_KEY_RE);
    expect(cbRig.requests[0]?.promptCache).toEqual({
      mode: "auto",
      retention: "default",
      key: overrideKey,
    });

    // 2. Callback returns undefined -> falls back to agent.promptCache.
    await drain(
      cbEngine.streamTurn({ userId: "u1", mode: "fallback" }, { message: { content: "two" } }),
    );
    const fallbackKey = cbRig.requests[1]?.promptCacheKey;
    expect(fallbackKey).toMatch(DERIVED_KEY_RE);
    expect(cbRig.requests[1]?.promptCache).toEqual({
      mode: "auto",
      retention: "extended",
      key: fallbackKey,
    });

    // 3. Callback returns false -> suppresses derived key.
    await drain(
      cbEngine.streamTurn({ userId: "u1", mode: "false" }, { message: { content: "three" } }),
    );
    expect(cbRig.requests[2]?.promptCache).toEqual({ mode: "off", retention: "default" });
    expect(cbRig.requests[2]?.promptCacheKey).toBeUndefined();

    // 4. Callback returns "off" -> suppresses derived key.
    await drain(
      cbEngine.streamTurn({ userId: "u1", mode: "off" }, { message: { content: "four" } }),
    );
    expect(cbRig.requests[3]?.promptCache).toEqual({ mode: "off", retention: "default" });
    expect(cbRig.requests[3]?.promptCacheKey).toBeUndefined();

    // 5. Callback returns custom key -> overrides derived key.
    await drain(
      cbEngine.streamTurn({ userId: "u1", mode: "custom" }, { message: { content: "five" } }),
    );
    expect(cbRig.requests[4]?.promptCache).toEqual({
      mode: "auto",
      retention: "default",
      key: "custom-key",
    });
    expect(cbRig.requests[4]?.promptCacheKey).toBe("custom-key");

    expect(seenInfos).toHaveLength(5);
    for (const info of seenInfos) {
      expect(info.sessionId.length).toBeGreaterThan(0);
    }
  });

  it("keeps the derived key identical across multi-turn and regenerate, and isolates principals", async () => {
    const rig = createCapturingRouter();
    const store = memorySessionStore<{ userId: string }>({
      principal: (ctx) => ctx.userId,
      idFactory: () => "shared-session-id",
    });
    const engine = createChatEngine<{ userId: string }>({
      router: rig.router,
      store,
    });

    const turn1 = await drain(engine.streamTurn({ userId: "alice" }, { message: { content: "t1" } }));
    const aliceSessionId = sessionIdOf(turn1);
    await drain(
      engine.streamTurn(
        { userId: "alice" },
        { sessionId: aliceSessionId, message: { content: "t2" } },
      ),
    );
    await drain(
      engine.streamTurn(
        { userId: "alice" },
        { sessionId: aliceSessionId, message: { content: "" }, regenerate: true },
      ),
    );

    await drain(engine.streamTurn({ userId: "bob" }, { message: { content: "hello" } }));

    expect(rig.requests).toHaveLength(4);
    const aliceKey1 = rig.requests[0]?.promptCacheKey;
    const aliceKey2 = rig.requests[1]?.promptCacheKey;
    const aliceKeyRegen = rig.requests[2]?.promptCacheKey;
    const bobKey = rig.requests[3]?.promptCacheKey;

    expect(aliceKey1).toMatch(DERIVED_KEY_RE);
    expect(aliceKey2).toBe(aliceKey1);
    expect(aliceKeyRegen).toBe(aliceKey1);
    expect(bobKey).toMatch(DERIVED_KEY_RE);
    expect(bobKey).not.toBe(aliceKey1);
  });

  it("forwards promptCache through createChatHandler", async () => {
    const rig = createCapturingRouter();
    const handler = createChatHandler({
      router: rig.router,
      promptCache: { mode: "auto", retention: "extended", key: "handler-key" },
    });

    const res = await handler(
      new Request("https://example.test/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: { content: "hello" } }),
      }),
    );

    expect(res.status).toBe(200);
    await res.text();

    expect(rig.requests).toHaveLength(1);
    expect(rig.requests[0]?.promptCache).toEqual({
      mode: "auto",
      retention: "extended",
      key: "handler-key",
    });
    expect(rig.requests[0]?.promptCacheKey).toBe("handler-key");
  });
});

describe("ChatUsage cacheWriteInputTokens validation, aggregation, storage and RPC schema", () => {
  it("accepts finite non-negative cacheWriteInputTokens including 0 in isChatUsage and ChatUsageSchema", () => {
    const validZero = { inputTokens: 100, outputTokens: 20, cacheWriteInputTokens: 0 };
    const validPositive = { inputTokens: 100, outputTokens: 20, cacheWriteInputTokens: 75 };

    expect(isChatUsage(validZero)).toBe(true);
    expect(isChatUsage(validPositive)).toBe(true);
    expect(ChatUsageSchema.safeParse(validZero).success).toBe(true);
    expect(ChatUsageSchema.safeParse(validPositive).success).toBe(true);
  });

  it("rejects negative, NaN and Infinity cacheWriteInputTokens in isChatUsage and ChatUsageSchema", () => {
    for (const invalid of [-1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const candidate = { inputTokens: 100, cacheWriteInputTokens: invalid };
      expect(isChatUsage(candidate)).toBe(false);
      expect(ChatUsageSchema.safeParse(candidate).success).toBe(false);
    }
  });

  it("sums cacheWriteInputTokens in mergeChatUsage without folding into totalTokens, preserves 0, and omits when absent", () => {
    const summed = mergeChatUsage(
      { inputTokens: 100, outputTokens: 20, totalTokens: 120, cacheWriteInputTokens: 40 },
      { inputTokens: 50, outputTokens: 10, totalTokens: 60, cacheWriteInputTokens: 25 },
    );
    expect(summed).toEqual({
      inputTokens: 150,
      outputTokens: 30,
      totalTokens: 180,
      cacheWriteInputTokens: 65,
    });

    const withZero = mergeChatUsage(
      { inputTokens: 10, outputTokens: 5, cacheWriteInputTokens: 0 },
      { inputTokens: 20, outputTokens: 10 },
    );
    expect(withZero).toEqual({
      inputTokens: 30,
      outputTokens: 15,
      cacheWriteInputTokens: 0,
    });

    const absent = mergeChatUsage(
      { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      { inputTokens: 20, outputTokens: 10, totalTokens: 30 },
    );
    expect(absent).toEqual({ inputTokens: 30, outputTokens: 15, totalTokens: 45 });
    expect(Object.prototype.hasOwnProperty.call(absent, "cacheWriteInputTokens")).toBe(false);
  });

  it("preserves valid cacheWriteInputTokens and drops invalid values in storedToUiMessages", () => {
    const rows: StoredChatMessage[] = [
      { id: "u1", role: "user", content: "hi", createdAt: 1 },
      {
        id: "a1",
        role: "assistant",
        content: "hello",
        createdAt: 2,
        usage: {
          inputTokens: 100,
          outputTokens: 20,
          cacheWriteInputTokens: 60,
        },
      },
      { id: "u2", role: "user", content: "bad", createdAt: 3 },
      {
        id: "a2",
        role: "assistant",
        content: "negative",
        createdAt: 4,
        usage: {
          inputTokens: 50,
          cacheWriteInputTokens: -5,
        },
      },
      { id: "u3", role: "user", content: "nan", createdAt: 5 },
      {
        id: "a3",
        role: "assistant",
        content: "nan",
        createdAt: 6,
        usage: {
          inputTokens: 50,
          cacheWriteInputTokens: Number.NaN,
        },
      },
    ];

    const ui = storedToUiMessages(rows);
    expect(ui[1]?.usage).toEqual({
      inputTokens: 100,
      outputTokens: 20,
      cacheWriteInputTokens: 60,
    });
    expect(ui[3]?.usage).toEqual({ inputTokens: 50 });
    expect(Object.prototype.hasOwnProperty.call(ui[3]?.usage, "cacheWriteInputTokens")).toBe(false);
    expect(ui[5]?.usage).toEqual({ inputTokens: 50 });
    expect(Object.prototype.hasOwnProperty.call(ui[5]?.usage, "cacheWriteInputTokens")).toBe(false);
  });
});
