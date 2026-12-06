import { describe, expect, it, vi } from "vitest";
import type { Router, StreamEvent } from "../../../src/ai/types.js";
import { defaultRouterStreamAdapter } from "../../../src/chat/server/router-adapter.js";

describe("defaultRouterStreamAdapter", () => {
  it("maps streamed text, reasoning, tool calls, route, usage and forwards options", async () => {
    const route = { provider: "p", model: "m" }; const usage = { inputTokens: 2, outputTokens: 3, totalTokens: 5 };
    const events: StreamEvent[] = [
      { type: "start", route }, { type: "text-delta", text: "hello" }, { type: "reasoning-delta", text: "think" },
      { type: "tool-call", toolCall: { id: "t", name: "search", arguments: '{"q":"x"}' } }, { type: "finish", route, reason: "length", usage },
    ];
    const stream = vi.fn(function* () { for (const event of events) yield event; });
    const router = { stream } as unknown as Router;
    const controller = new AbortController(); const onText = vi.fn(); const onReasoning = vi.fn(); const tools = [{ name: "search", description: "s", parameters: {}, execute: async () => null }];
    const result = await defaultRouterStreamAdapter({ router, messages: [], tools, route: { provider: "p", model: "pinned" }, signal: controller.signal, onText, onReasoning });
    expect(onText).toHaveBeenCalledWith("hello"); expect(onReasoning).toHaveBeenCalledWith("think");
    expect(result).toMatchObject({ text: "hello", reasoning: "think", toolCalls: [{ id: "t", name: "search", args: { q: "x" } }], finish: "length", route, usage });
    expect(stream).toHaveBeenCalledWith(expect.objectContaining({ signal: controller.signal, tools: [{ name: "search", description: "s", inputSchema: {} }], provider: "p", model: "pinned" }));
  });
});
