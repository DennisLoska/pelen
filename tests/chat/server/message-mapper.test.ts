import { describe, expect, it } from "vitest";

import { storedToUiMessages } from "../../../src/chat/server/message-mapper.js";

describe("storedToUiMessages duplicate tool call ID correlation", () => {
  it("merges consecutive rounds reusing the same tool call id with distinct summaries and done status", () => {
    const ui = storedToUiMessages([
      { id: "u1", role: "user", content: "Check both cities", createdAt: 100 },
      {
        id: "a1",
        role: "assistant",
        content: "",
        createdAt: 101,
        toolCalls: [{ id: "gemini-call-0", name: "weather", args: { city: "Paris" } }],
      },
      {
        id: "t1",
        role: "tool",
        toolCallId: "gemini-call-0",
        toolName: "weather",
        content: "Paris: 18C",
        ok: true,
        createdAt: 102,
      },
      {
        id: "a2",
        role: "assistant",
        content: "",
        createdAt: 103,
        toolCalls: [{ id: "gemini-call-0", name: "weather", args: { city: "Oslo" } }],
      },
      {
        id: "t2",
        role: "tool",
        toolCallId: "gemini-call-0",
        toolName: "weather",
        content: "Oslo: -3C",
        ok: true,
        createdAt: 104,
      },
      {
        id: "a3",
        role: "assistant",
        content: "Done.",
        createdAt: 105,
      },
    ]);

    expect(ui).toHaveLength(2);
    expect(ui[1]?.parts).toEqual([
      {
        type: "tool",
        id: "gemini-call-0",
        name: "weather",
        args: { city: "Paris" },
        status: "done",
        summary: "Paris: 18C",
      },
      {
        type: "tool",
        id: "gemini-call-0",
        name: "weather",
        args: { city: "Oslo" },
        status: "done",
        summary: "Oslo: -3C",
      },
      { type: "text", text: "Done." },
    ]);
  });

  it("marks unmatched second same-id round as failed while preserving the completed first round", () => {
    const ui = storedToUiMessages([
      { id: "u1", role: "user", content: "Check both cities", createdAt: 100 },
      {
        id: "a1",
        role: "assistant",
        content: "",
        createdAt: 101,
        toolCalls: [{ id: "gemini-call-0", name: "weather", args: { city: "Paris" } }],
      },
      {
        id: "t1",
        role: "tool",
        toolCallId: "gemini-call-0",
        toolName: "weather",
        content: "Paris: 18C",
        ok: true,
        createdAt: 102,
      },
      {
        id: "a2",
        role: "assistant",
        content: "",
        createdAt: 103,
        toolCalls: [{ id: "gemini-call-0", name: "weather", args: { city: "Oslo" } }],
      },
    ]);

    expect(ui).toHaveLength(2);
    expect(ui[1]?.parts).toEqual([
      {
        type: "tool",
        id: "gemini-call-0",
        name: "weather",
        args: { city: "Paris" },
        status: "done",
        summary: "Paris: 18C",
      },
      {
        type: "tool",
        id: "gemini-call-0",
        name: "weather",
        args: { city: "Oslo" },
        status: "failed",
      },
    ]);
  });

  it("handles a failed first round followed by a succeeded second round with the same tool call id", () => {
    const ui = storedToUiMessages([
      { id: "u1", role: "user", content: "Retry lookup", createdAt: 100 },
      {
        id: "a1",
        role: "assistant",
        content: "",
        createdAt: 101,
        toolCalls: [{ id: "gemini-call-0", name: "lookup", args: { attempt: 1 } }],
      },
      {
        id: "t1",
        role: "tool",
        toolCallId: "gemini-call-0",
        toolName: "lookup",
        content: "Tool execution failed",
        ok: false,
        createdAt: 102,
      },
      {
        id: "a2",
        role: "assistant",
        content: "",
        createdAt: 103,
        toolCalls: [{ id: "gemini-call-0", name: "lookup", args: { attempt: 2 } }],
      },
      {
        id: "t2",
        role: "tool",
        toolCallId: "gemini-call-0",
        toolName: "lookup",
        content: "Recovered",
        ok: true,
        createdAt: 104,
      },
    ]);

    expect(ui).toHaveLength(2);
    expect(ui[1]?.parts).toEqual([
      {
        type: "tool",
        id: "gemini-call-0",
        name: "lookup",
        args: { attempt: 1 },
        status: "failed",
        summary: "Tool execution failed",
      },
      {
        type: "tool",
        id: "gemini-call-0",
        name: "lookup",
        args: { attempt: 2 },
        status: "done",
        summary: "Recovered",
      },
    ]);
  });

  it("falls back to updating the latest matching tool part when a duplicate stored tool row arrives", () => {
    const ui = storedToUiMessages([
      { id: "u1", role: "user", content: "Check both", createdAt: 100 },
      {
        id: "a1",
        role: "assistant",
        content: "",
        createdAt: 101,
        toolCalls: [{ id: "gemini-call-0", name: "weather", args: { city: "Paris" } }],
      },
      {
        id: "t1",
        role: "tool",
        toolCallId: "gemini-call-0",
        toolName: "weather",
        content: "Paris: 18C",
        ok: true,
        createdAt: 102,
      },
      {
        id: "a2",
        role: "assistant",
        content: "",
        createdAt: 103,
        toolCalls: [{ id: "gemini-call-0", name: "weather", args: { city: "Oslo" } }],
      },
      {
        id: "t2",
        role: "tool",
        toolCallId: "gemini-call-0",
        toolName: "weather",
        content: "Oslo: -3C",
        ok: true,
        createdAt: 104,
      },
      {
        id: "t3",
        role: "tool",
        toolCallId: "gemini-call-0",
        toolName: "weather",
        content: "Oslo: -2C",
        ok: true,
        createdAt: 105,
      },
    ]);

    expect(ui[1]?.parts).toEqual([
      {
        type: "tool",
        id: "gemini-call-0",
        name: "weather",
        args: { city: "Paris" },
        status: "done",
        summary: "Paris: 18C",
      },
      {
        type: "tool",
        id: "gemini-call-0",
        name: "weather",
        args: { city: "Oslo" },
        status: "done",
        summary: "Oslo: -2C",
      },
    ]);
  });
});
