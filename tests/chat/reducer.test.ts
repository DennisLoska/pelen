import { describe, expect, it } from "vitest";

import { initialChatState, messageText, reduceChat } from "../../src/chat/index.js";

const delta = (text: string) => ({ type: "delta" as const, text });
const freezeDeep = <T>(value: T): T => {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) freezeDeep(child);
  }
  return value;
};

describe("chat reducer", () => {
  it("starts idle and appends submitted user messages immutably", () => {
    const state = initialChatState();
    expect(state).toEqual({ messages: [], status: "idle" });
    const frozen = freezeDeep(state);
    expect(reduceChat(frozen, { type: "user_message", id: "u1", content: "hi", createdAt: 1000 }))
      .toEqual({ messages: [{ id: "u1", role: "user", parts: [{ type: "text", text: "hi" }], status: "done", createdAt: 1000 }], status: "streaming" });
  });

  it("creates a session assistant message and synthesizes one for an early delta", () => {
    const started = reduceChat(initialChatState(), { type: "session", sessionId: "s1", messageId: "m1" });
    expect(started.sessionId).toBe("s1");
    expect(started.messages[0]).toMatchObject({ id: "m1", role: "assistant", status: "streaming" });
    const withUser = reduceChat(initialChatState(), { type: "user_message", id: "u1", content: "hi", createdAt: 1 });
    expect(reduceChat(withUser, delta("early")).messages.at(-1)?.id).toBe("assistant-1");
    expect(reduceChat(initialChatState(), delta("early")).messages[0]?.id).toBe("assistant-0");
  });

  it("groups adjacent text and reasoning, starting a fresh text part after a tool call", () => {
    let state = reduceChat(initialChatState(), { type: "session", sessionId: "s1", messageId: "m1" });
    state = reduceChat(state, delta("a"));
    state = reduceChat(state, delta("b"));
    state = reduceChat(state, { type: "reasoning", text: "why" });
    state = reduceChat(state, { type: "reasoning", text: "?" });
    state = reduceChat(state, { type: "tool_call", id: "t1", name: "search", args: { q: "x" } });
    state = reduceChat(state, delta("c"));
    expect(state.messages[0]?.parts).toEqual([
      { type: "text", text: "ab" }, { type: "reasoning", text: "why?" },
      { type: "tool", id: "t1", name: "search", args: { q: "x" }, status: "running" },
      { type: "text", text: "c" },
    ]);
    expect(messageText(state.messages[0]!)).toBe("abc");
  });

  it("updates tool results, status labels, and completion metadata", () => {
    let state = reduceChat(initialChatState(), { type: "session", sessionId: "s1", messageId: "m1" });
    state = reduceChat(state, { type: "tool_call", id: "t1", name: "search", args: {} });
    state = reduceChat(state, { type: "tool_result", id: "t1", ok: true, summary: "done", result: 42 });
    expect(state.messages[0]?.parts[0]).toMatchObject({ status: "done", summary: "done", result: 42 });
    state = reduceChat(state, { type: "tool_call", id: "t2", name: "other", args: {} });
    state = reduceChat(state, { type: "tool_result", id: "t2", ok: false, summary: "failed" });
    expect(state.messages[0]?.parts[1]).toMatchObject({ status: "failed" });
    state = reduceChat(state, { type: "status", phase: "working" });
    expect(state.statusLabel).toBe("working");
    state = reduceChat(state, { type: "status", phase: "working", label: "Searching" });
    expect(state.statusLabel).toBe("Searching");
    state = reduceChat(state, {
      type: "done",
      route: { provider: "openai", model: "primary" },
      usage: { inputTokens: 2 },
      finishReason: "stop",
    });
    expect(state).toMatchObject({
      status: "idle",
      statusLabel: undefined,
      route: { provider: "openai", model: "primary" },
      usage: { inputTokens: 2 },
      finishReason: "stop",
    });
    expect(state.messages[0]?.status).toBe("done");
  });

  it("handles aborts, errors, truncation, reset, and load", () => {
    let state = reduceChat(initialChatState(), { type: "session", sessionId: "s1", messageId: "m1" });
    state = reduceChat(state, { type: "tool_call", id: "t1", name: "work", args: {} });
    state = reduceChat(state, { type: "aborted" });
    expect(state.status).toBe("idle");
    expect(state.messages[0]?.status).toBe("aborted");
    expect(state.messages[0]?.parts[0]).toMatchObject({ status: "failed" });
    state = reduceChat(state, { type: "abort" });
    expect(state.messages[0]?.status).toBe("aborted");

    state = reduceChat(state, { type: "error", code: "unavailable", message: "Oops", retryable: true });
    expect(state).toMatchObject({ status: "error", messages: [{ status: "error", error: { code: "unavailable", message: "Oops", retryable: true } }] });
    state = reduceChat(state, {
      type: "load",
      sessionId: "s2",
      messages: [{ id: "m2", role: "assistant", parts: [], status: "done", createdAt: 2000 }],
    });
    expect(state).toMatchObject({ sessionId: "s2", messages: [{ id: "m2" }] });
    state = reduceChat({ ...state, messages: [...state.messages, { ...state.messages[0]!, id: "m3" }] }, { type: "truncate_from", messageId: "m2" });
    expect(state.messages).toEqual([]);
    expect(reduceChat(state, { type: "reset" })).toEqual(initialChatState());
  });

  it("handles initial state overrides, attachments, late session id, missing tool/truncate ids, and fresh errors", () => {
    const seeded = initialChatState({
      sessionId: "s0",
      messages: [
        {
          id: "u0",
          role: "user",
          parts: [{ type: "text", text: "init" }],
          attachments: [{ id: "a1", name: "doc.txt", mimeType: "text/plain", size: 4 }],
          status: "done",
          createdAt: 100,
        },
      ],
    });
    expect(seeded.sessionId).toBe("s0");
    expect(seeded.messages).toHaveLength(1);

    let state = reduceChat(initialChatState(), {
      type: "user_message",
      id: "u1",
      content: "with file",
      attachments: [{ id: "a1", name: "a.txt", mimeType: "text/plain", size: 10 }],
      createdAt: 500,
    });
    expect(state.messages[0]?.attachments).toHaveLength(1);

    // Late session updates existing streaming assistant message id instead of duplicating
    state = reduceChat(state, delta("chunk"));
    state = reduceChat(state, { type: "session", sessionId: "s9", messageId: "m9" });
    expect(state.messages).toHaveLength(2);
    expect(state.messages[1]?.id).toBe("m9");

    // Unmatched tool_result and truncate_from leave state untouched
    expect(reduceChat(state, { type: "tool_result", id: "missing", ok: true })).toBe(state);
    expect(reduceChat(state, { type: "truncate_from", messageId: "missing" })).toBe(state);

    // Error when last message is a user message synthesizes an assistant error message
    const afterUser = reduceChat(initialChatState(), {
      type: "user_message",
      id: "u2",
      content: "hello",
      createdAt: 600,
    });
    const errored = reduceChat(afterUser, {
      type: "error",
      code: "rate_limited",
      message: "Slow down",
      retryable: true,
    });
    expect(errored.status).toBe("error");
    expect(errored.messages).toHaveLength(2);
    expect(errored.messages[1]).toMatchObject({
      id: "assistant-1",
      role: "assistant",
      status: "error",
      error: { code: "rate_limited", message: "Slow down", retryable: true },
    });
  });

  it("uses deterministic timestamps when now is provided", () => {
    const withUser = reduceChat(
      initialChatState(),
      { type: "user_message", id: "u1", content: "hi" },
      12_345,
    );
    expect(withUser.messages[0]?.createdAt).toBe(12_345);

    const withExplicit = reduceChat(
      initialChatState(),
      { type: "user_message", id: "u2", content: "hi", createdAt: 999 },
      12_345,
    );
    expect(withExplicit.messages[0]?.createdAt).toBe(999);

    const withSession = reduceChat(
      initialChatState(),
      { type: "session", sessionId: "s1", messageId: "m1" },
      23_456,
    );
    expect(withSession.messages[0]?.createdAt).toBe(23_456);

    const withDelta = reduceChat(initialChatState(), delta("early"), 34_567);
    expect(withDelta.messages[0]?.createdAt).toBe(34_567);

    const withError = reduceChat(
      initialChatState(),
      { type: "error", code: "internal", message: "fail", retryable: false },
      45_678,
    );
    expect(withError.messages[0]?.createdAt).toBe(45_678);
  });
});

describe("chat reducer active message tracking", () => {
  it("sets activeMessageId while streaming and clears it on terminal events", () => {
    let state = reduceChat(initialChatState(), { type: "user_message", id: "u1", content: "hi", createdAt: 1 });
    expect(state.activeMessageId).toBeUndefined();
    state = reduceChat(state, { type: "session", sessionId: "s1", messageId: "m1" }, 2);
    expect(state.activeMessageId).toBe("m1");
    state = reduceChat(state, delta("a"));
    expect(state.activeMessageId).toBe("m1");

    expect(reduceChat(state, { type: "done", finishReason: "stop" })).not.toHaveProperty("activeMessageId");
    expect(reduceChat(state, { type: "aborted" })).not.toHaveProperty("activeMessageId");
    expect(reduceChat(state, { type: "abort" })).not.toHaveProperty("activeMessageId");
    expect(
      reduceChat(state, { type: "error", code: "unavailable", message: "x", retryable: true }),
    ).not.toHaveProperty("activeMessageId");
    expect(reduceChat(state, { type: "reset" })).not.toHaveProperty("activeMessageId");
    expect(reduceChat(state, { type: "load", messages: [] })).not.toHaveProperty("activeMessageId");
    expect(reduceChat(state, { type: "truncate_from", messageId: "m1" })).not.toHaveProperty("activeMessageId");
  });

  it("sets activeMessageId for synthesized assistants from delta, reasoning, and tool_call", () => {
    expect(reduceChat(initialChatState(), delta("x"), 1).activeMessageId).toBe("assistant-0");
    expect(reduceChat(initialChatState(), { type: "reasoning", text: "r" }, 1).activeMessageId).toBe("assistant-0");
    expect(
      reduceChat(initialChatState(), { type: "tool_call", id: "t", name: "n", args: {} }, 1).activeMessageId,
    ).toBe("assistant-0");
    const renamed = reduceChat(reduceChat(initialChatState(), delta("x"), 1), {
      type: "session",
      sessionId: "s",
      messageId: "late",
    });
    expect(renamed.activeMessageId).toBe("late");
  });

  it("keeps activeMessageId when truncate_from leaves the active message in place", () => {
    const state = initialChatState({
      activeMessageId: "a1",
      status: "streaming",
      messages: [
        { id: "a1", role: "assistant", parts: [], status: "streaming", createdAt: 1 },
        { id: "u2", role: "user", parts: [{ type: "text", text: "q" }], status: "done", createdAt: 2 },
      ],
    });
    expect(reduceChat(state, { type: "truncate_from", messageId: "u2" }).activeMessageId).toBe("a1");
    expect(reduceChat(state, { type: "truncate_from", messageId: "a1" })).not.toHaveProperty("activeMessageId");
  });

  it("finalizes still-running tool parts as failed on done, error, aborted, and abort", () => {
    let state = reduceChat(initialChatState(), { type: "session", sessionId: "s1", messageId: "m1" }, 1);
    state = reduceChat(state, { type: "tool_call", id: "t1", name: "ok", args: {} });
    state = reduceChat(state, { type: "tool_result", id: "t1", ok: true });
    state = reduceChat(state, { type: "tool_call", id: "t2", name: "hang", args: {} });

    for (const terminal of [
      { type: "done", finishReason: "stop" },
      { type: "error", code: "unavailable", message: "x", retryable: true },
      { type: "aborted" },
      { type: "abort" },
    ] as const) {
      const parts = reduceChat(state, terminal).messages[0]?.parts;
      expect(parts, terminal.type).toEqual([
        expect.objectContaining({ id: "t1", status: "done" }),
        expect.objectContaining({ id: "t2", status: "failed" }),
      ]);
    }
  });

  it("resolves terminal events by activeMessageId even when another message follows it", () => {
    let state = reduceChat(initialChatState(), { type: "session", sessionId: "s1", messageId: "m1" }, 1);
    state = reduceChat(state, { type: "tool_call", id: "t1", name: "hang", args: {} });
    state = reduceChat(state, { type: "user_message", id: "u2", content: "follow-up", createdAt: 2 });
    expect(state.activeMessageId).toBe("m1");

    const cases = [
      [{ type: "done", finishReason: "stop" } as const, "done"],
      [{ type: "aborted" } as const, "aborted"],
      [{ type: "abort" } as const, "aborted"],
      [{ type: "error", code: "unavailable", message: "boom", retryable: true } as const, "error"],
    ] as const;

    for (const [terminal, expectedStatus] of cases) {
      const next = reduceChat(state, terminal);
      expect(next, terminal.type).not.toHaveProperty("activeMessageId");
      expect(next.messages, terminal.type).toHaveLength(2);
      expect(next.messages[0], terminal.type).toMatchObject({
        id: "m1",
        status: expectedStatus,
        parts: [expect.objectContaining({ id: "t1", status: "failed" })],
      });
      expect(next.messages[1], terminal.type).toMatchObject({
        id: "u2",
        role: "user",
        status: "done",
      });
    }

    const withoutActive = initialChatState({
      status: "streaming",
      messages: [
        {
          id: "m1",
          role: "assistant",
          status: "streaming",
          parts: [{ type: "tool", id: "t1", name: "hang", args: {}, status: "running" }],
          createdAt: 1,
        },
      ],
    });
    const finishedFallback = reduceChat(withoutActive, { type: "done", finishReason: "stop" });
    expect(finishedFallback.messages[0]).toMatchObject({
      id: "m1",
      status: "done",
      parts: [expect.objectContaining({ id: "t1", status: "failed" })],
    });
  });
});

describe("chat reducer duplicate tool call ID correlation", () => {
  it("matches the latest running tool part when consecutive rounds reuse the same tool call id", () => {
    let state = reduceChat(initialChatState(), {
      type: "session",
      sessionId: "s1",
      messageId: "m1",
    });
    state = reduceChat(state, {
      type: "tool_call",
      id: "gemini-call-0",
      name: "weather",
      args: { city: "Paris" },
    });
    state = reduceChat(state, {
      type: "tool_result",
      id: "gemini-call-0",
      ok: true,
      summary: "first",
      result: { city: "Paris", temp: 18 },
    });
    state = reduceChat(state, {
      type: "tool_call",
      id: "gemini-call-0",
      name: "weather",
      args: { city: "Oslo" },
    });
    state = reduceChat(state, {
      type: "tool_result",
      id: "gemini-call-0",
      ok: true,
      summary: "second",
      result: { city: "Oslo", temp: -3 },
    });
    state = reduceChat(state, delta("Done."));
    state = reduceChat(state, { type: "done", finishReason: "stop" });

    expect(state.messages[0]?.parts).toEqual([
      {
        type: "tool",
        id: "gemini-call-0",
        name: "weather",
        args: { city: "Paris" },
        status: "done",
        summary: "first",
        result: { city: "Paris", temp: 18 },
      },
      {
        type: "tool",
        id: "gemini-call-0",
        name: "weather",
        args: { city: "Oslo" },
        status: "done",
        summary: "second",
        result: { city: "Oslo", temp: -3 },
      },
      { type: "text", text: "Done." },
    ]);
  });

  it("matches the latest running tool part even when an earlier same-id round failed", () => {
    let state = reduceChat(initialChatState(), {
      type: "session",
      sessionId: "s1",
      messageId: "m1",
    });
    state = reduceChat(state, { type: "tool_call", id: "gemini-call-0", name: "lookup", args: { try: 1 } });
    state = reduceChat(state, { type: "tool_result", id: "gemini-call-0", ok: false, summary: "failed first" });
    state = reduceChat(state, { type: "tool_call", id: "gemini-call-0", name: "lookup", args: { try: 2 } });
    state = reduceChat(state, { type: "tool_result", id: "gemini-call-0", ok: true, summary: "ok second" });

    expect(state.messages[0]?.parts).toEqual([
      {
        type: "tool",
        id: "gemini-call-0",
        name: "lookup",
        args: { try: 1 },
        status: "failed",
        summary: "failed first",
      },
      {
        type: "tool",
        id: "gemini-call-0",
        name: "lookup",
        args: { try: 2 },
        status: "done",
        summary: "ok second",
      },
    ]);
  });

  it("falls back to updating the latest matching tool part when a duplicate tool_result arrives after completion", () => {
    let state = reduceChat(initialChatState(), {
      type: "session",
      sessionId: "s1",
      messageId: "m1",
    });
    state = reduceChat(state, { type: "tool_call", id: "gemini-call-0", name: "weather", args: { city: "Paris" } });
    state = reduceChat(state, { type: "tool_result", id: "gemini-call-0", ok: true, summary: "first" });
    state = reduceChat(state, { type: "tool_call", id: "gemini-call-0", name: "weather", args: { city: "Oslo" } });
    state = reduceChat(state, { type: "tool_result", id: "gemini-call-0", ok: true, summary: "second" });
    state = reduceChat(state, { type: "tool_result", id: "gemini-call-0", ok: true, summary: "second-updated" });

    expect(state.messages[0]?.parts).toEqual([
      {
        type: "tool",
        id: "gemini-call-0",
        name: "weather",
        args: { city: "Paris" },
        status: "done",
        summary: "first",
      },
      {
        type: "tool",
        id: "gemini-call-0",
        name: "weather",
        args: { city: "Oslo" },
        status: "done",
        summary: "second-updated",
      },
    ]);
  });

  it("prefers a running match in a newer assistant message over a completed match in an earlier message", () => {
    let state = reduceChat(initialChatState(), {
      type: "session",
      sessionId: "s1",
      messageId: "a1",
    });
    state = reduceChat(state, { type: "tool_call", id: "gemini-call-0", name: "weather", args: { city: "Paris" } });
    state = reduceChat(state, { type: "tool_result", id: "gemini-call-0", ok: true, summary: "turn 1" });
    state = reduceChat(state, { type: "done", finishReason: "stop" });
    state = reduceChat(state, { type: "user_message", id: "u2", content: "Again", createdAt: 2 });
    state = reduceChat(state, { type: "session", sessionId: "s1", messageId: "a2" });
    state = reduceChat(state, { type: "tool_call", id: "gemini-call-0", name: "weather", args: { city: "Oslo" } });
    state = reduceChat(state, { type: "tool_result", id: "gemini-call-0", ok: true, summary: "turn 2" });

    expect(state.messages[0]?.parts).toEqual([
      expect.objectContaining({ id: "gemini-call-0", status: "done", summary: "turn 1" }),
    ]);
    expect(state.messages[2]?.parts).toEqual([
      expect.objectContaining({ id: "gemini-call-0", status: "done", summary: "turn 2" }),
    ]);
  });
});
