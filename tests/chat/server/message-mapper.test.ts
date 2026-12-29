import { describe, expect, it } from "vitest";

import { storedToUiMessages } from "../../../src/chat/server/message-mapper.js";
import type { StoredChatMessage } from "../../../src/chat/server/types.js";

const callMsg = (
  id: string,
  createdAt: number,
  name: string,
  args: Record<string, unknown>,
  callId = "gemini-call-0",
): StoredChatMessage => ({
  id,
  role: "assistant",
  content: "",
  createdAt,
  toolCalls: [{ id: callId, name, args }],
});

const toolMsg = (
  id: string,
  createdAt: number,
  toolName: string,
  content: string,
  ok: boolean,
  toolCallId = "gemini-call-0",
): StoredChatMessage => ({
  id,
  role: "tool",
  toolCallId,
  toolName,
  content,
  ok,
  createdAt,
});

const toolPart = (
  name: string,
  args: Record<string, unknown>,
  status: "done" | "failed",
  summary?: string,
  id = "gemini-call-0",
) => ({
  type: "tool" as const,
  id,
  name,
  args,
  status,
  ...(summary !== undefined ? { summary } : {}),
});

describe("storedToUiMessages duplicate tool call ID correlation", () => {
  it("merges consecutive rounds reusing the same tool call id with distinct summaries and done status", () => {
    const ui = storedToUiMessages([
      { id: "u1", role: "user", content: "Check both cities", createdAt: 100 },
      callMsg("a1", 101, "weather", { city: "Paris" }),
      toolMsg("t1", 102, "weather", "Paris: 18C", true),
      callMsg("a2", 103, "weather", { city: "Oslo" }),
      toolMsg("t2", 104, "weather", "Oslo: -3C", true),
      { id: "a3", role: "assistant", content: "Done.", createdAt: 105 },
    ]);

    expect(ui).toHaveLength(2);
    expect(ui[1]?.parts).toEqual([
      toolPart("weather", { city: "Paris" }, "done", "Paris: 18C"),
      toolPart("weather", { city: "Oslo" }, "done", "Oslo: -3C"),
      { type: "text", text: "Done." },
    ]);
  });

  it("marks unmatched second same-id round as failed while preserving the completed first round", () => {
    const ui = storedToUiMessages([
      { id: "u1", role: "user", content: "Check both cities", createdAt: 100 },
      callMsg("a1", 101, "weather", { city: "Paris" }),
      toolMsg("t1", 102, "weather", "Paris: 18C", true),
      callMsg("a2", 103, "weather", { city: "Oslo" }),
    ]);

    expect(ui).toHaveLength(2);
    expect(ui[1]?.parts).toEqual([
      toolPart("weather", { city: "Paris" }, "done", "Paris: 18C"),
      toolPart("weather", { city: "Oslo" }, "failed"),
    ]);
  });

  it("handles a failed first round followed by a succeeded second round with the same tool call id", () => {
    const ui = storedToUiMessages([
      { id: "u1", role: "user", content: "Retry lookup", createdAt: 100 },
      callMsg("a1", 101, "lookup", { attempt: 1 }),
      toolMsg("t1", 102, "lookup", "Tool execution failed", false),
      callMsg("a2", 103, "lookup", { attempt: 2 }),
      toolMsg("t2", 104, "lookup", "Recovered", true),
    ]);

    expect(ui).toHaveLength(2);
    expect(ui[1]?.parts).toEqual([
      toolPart("lookup", { attempt: 1 }, "failed", "Tool execution failed"),
      toolPart("lookup", { attempt: 2 }, "done", "Recovered"),
    ]);
  });

  it("falls back to updating the latest matching tool part when a duplicate stored tool row arrives", () => {
    const ui = storedToUiMessages([
      { id: "u1", role: "user", content: "Check both", createdAt: 100 },
      callMsg("a1", 101, "weather", { city: "Paris" }),
      toolMsg("t1", 102, "weather", "Paris: 18C", true),
      callMsg("a2", 103, "weather", { city: "Oslo" }),
      toolMsg("t2", 104, "weather", "Oslo: -3C", true),
      toolMsg("t3", 105, "weather", "Oslo: -2C", true),
    ]);

    expect(ui[1]?.parts).toEqual([
      toolPart("weather", { city: "Paris" }, "done", "Paris: 18C"),
      toolPart("weather", { city: "Oslo" }, "done", "Oslo: -2C"),
    ]);
  });
});
