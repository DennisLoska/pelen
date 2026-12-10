import { describe, expect, it } from "vitest";

import { initialChatState, reduceChat } from "../../../src/chat/reducer.js";
import type { ChatEvent, ChatRequest } from "../../../src/chat/protocol.js";
import {
  createTestRouter,
  expectRoutes,
  fail,
  reply,
  runChatTurn,
  scriptedProvider,
  testSessionStore,
} from "../../../src/testing/index.js";

function send(content: string, sessionId?: string): ChatRequest {
  return sessionId === undefined ? { message: { content } } : { sessionId, message: { content } };
}

function replay(events: readonly ChatEvent[]) {
  return events.reduce((state, event) => reduceChat(state, event), initialChatState());
}

describe("chat handler end to end with @pelen/kit/testing", () => {
  it("falls back before the first token and reports the winning route to the client", async () => {
    const t = createTestRouter({
      providers: [
        scriptedProvider("openai", [fail.rateLimited({ retryAfterMs: 30_000 })]),
        scriptedProvider("anthropic", [reply.text("Hello there", { chunkSize: 5 })]),
      ],
    });

    const turn = await runChatTurn({ router: t.router, store: testSessionStore() }, send("hi"));

    expect(turn.status).toBe(200);
    expect(turn.response.headers.get("x-pelen-chat")).toBe("1");
    expect(turn.text).toBe("Hello there");
    expect(turn.done?.route).toMatchObject({ provider: "anthropic" });
    const state = replay(turn.events);
    expect(state.status).toBe("idle");
    expect(state.sessionId).toBe("session-1");
    expectRoutes(t.trace.last())
      .toHaveFailedWith("openai", "rate_limited")
      .toHaveSetCooldown("openai", { reason: "rate_limited", forMs: 30_000 })
      .toHaveSucceededOn("anthropic");
    t.verify();
  });

  it("surfaces a committed Stream Cut as a sanitized, retryable unavailable error", async () => {
    const t = createTestRouter({ providers: [scriptedProvider("openai", [fail.streamCut(["Hel", "lo"])]), scriptedProvider("anthropic")] });

    const turn = await runChatTurn({ router: t.router, store: testSessionStore() }, send("hi"));

    expect(turn.text).toBe("Hello");
    expect(turn.error).toMatchObject({ type: "error", code: "unavailable", retryable: true });
    expect(turn.done).toBeUndefined();
    const state = replay(turn.events);
    expect(state.status).toBe("error");
    expect(state.error?.code).toBe("unavailable");
    expectRoutes(t.trace.last())
      .toHaveFailedWith("openai", "provider_unavailable")
      .toHaveAttempted(["openai"])
      .toHaveAttemptedTimes("openai", 1);
    t.verify();
  });

  it("skips a cooled-down provider on the next turn of the same session and recovers after expiry", async () => {
    const store = testSessionStore();
    const t = createTestRouter({
      providers: [
        scriptedProvider("openai", [fail.unavailable(), reply.text("openai is back")]),
        scriptedProvider("anthropic", [reply.text("first"), reply.text("second")]),
      ],
    });

    const first = await runChatTurn({ router: t.router, store }, send("one"));
    expect(first.text).toBe("first");

    const second = await runChatTurn({ router: t.router, store }, send("two", first.sessionId));
    expect(second.sessionId).toBe(first.sessionId);
    expect(second.text).toBe("second");
    expectRoutes(t.trace.last()).toHaveSkipped("openai", "cooldown").toHaveSucceededOn("anthropic");

    t.clock.advance(60_000);
    const third = await runChatTurn({ router: t.router, store }, send("three", first.sessionId));
    expect(third.text).toBe("openai is back");
    expect(t.provider("openai").calls.at(-1)?.request.messages.length).toBeGreaterThan(1);
    t.verify();
  });
});
