import { describe, expect, it, vi } from "vitest";
import type { ChatModelTurn } from "../../../src/chat/server/router-adapter.js";
import type { ChatTool } from "../../../src/chat/server/types.js";
import { runToolLoop } from "../../../src/chat/server/tool-loop.js";
import { fakeAdapter, fakeRouter } from "./fakes.js";
const turn = (patch: Partial<ChatModelTurn> = {}): ChatModelTurn => ({ text: "answer", reasoning: "", toolCalls: [], finish: "stop", ...patch });
const setup = (turns: ChatModelTurn[] | ((i: number) => ChatModelTurn), tools: ChatTool<undefined>[] = [], maxToolSteps = 4) => {
  const { adapter, calls } = fakeAdapter(turns); const events: { type: string; [key: string]: unknown }[] = []; let id = 0;
  return { calls, events, run: (signal = new AbortController().signal) => runToolLoop({ router: fakeRouter, adapter, ctx: undefined, messages: [], tools, maxToolSteps, signal, emit: (e) => events.push(e), newId: () => `id${++id}` }) };
};
describe("runToolLoop", () => {
  it("returns a final assistant message without tools", async () => { const s = setup([turn()]); const result = await s.run(); expect(result.finishReason).toBe("stop"); expect(result.produced).toHaveLength(1); expect(result.produced[0]).toMatchObject({ role: "assistant", content: "answer" }); });
  it("runs tools and adds their messages to the next model turn", async () => {
    const s = setup([turn({ text: "before", toolCalls: [{ id: "t", name: "echo", args: { x: 1 } }], finish: "tool_calls" }), turn({ text: "after" })], [{ name: "echo", description: "", parameters: {}, execute: async () => ({ ok: 1 }) }]);
    await s.run(); expect(s.events.map((e) => e.type)).toEqual(["delta", "tool_call", "tool_result", "delta"]); expect(s.calls[1]!.messages.slice(-2)).toMatchObject([{ role: "assistant", toolCalls: [{ id: "t" }] }, { role: "tool", toolCallId: "t" }]);
  });
  it("uses summarize or truncates JSON, keeps going after unknown and failed tools", async () => {
    const summarizer = vi.fn(() => "custom"); const s = setup([turn({ toolCalls: [{ id: "a", name: "x", args: null }, { id: "b", name: "bad", args: null }], finish: "tool_calls" }), turn()], [{ name: "x", description: "", parameters: {}, execute: async () => ({ ok: true }), summarize: summarizer }, { name: "bad", description: "", parameters: {}, execute: async () => { throw new Error("db password=hunter2"); } }]);
    await s.run(); expect(summarizer).toHaveBeenCalled(); expect(s.events).toContainEqual(expect.objectContaining({ type: "tool_result", id: "b", ok: false, summary: "Tool execution failed" })); expect(JSON.stringify(s.events)).not.toContain("hunter2");
    const unknown = setup([turn({ toolCalls: [{ id: "u", name: "missing", args: {} }], finish: "tool_calls" }), turn()]); await unknown.run(); expect(unknown.events).toContainEqual(expect.objectContaining({ type: "tool_result", id: "u", ok: false, summary: "Unknown tool: missing" }));
    const long = "x".repeat(500); const trunc = setup([turn({ toolCalls: [{ id: "l", name: "long", args: {} }], finish: "tool_calls" }), turn()], [{ name: "long", description: "", parameters: {}, execute: async () => long }]); await trunc.run(); expect((trunc.events.find((e) => e.type === "tool_result") as unknown as { summary: string }).summary).toHaveLength(200); expect((trunc.events.find((e) => e.type === "tool_result") as unknown as { summary: string }).summary.endsWith("…")).toBe(true);
  });
  it("enforces the tool-step limit", async () => { const s = setup(() => turn({ toolCalls: [{ id: "t", name: "x", args: {} }], finish: "tool_calls" }), [{ name: "x", description: "", parameters: {}, execute: async () => null }], 2); expect((await s.run()).finishReason).toBe("tool_limit"); expect(s.calls).toHaveLength(2); });
  it("rejects non-integer or negative maxToolSteps before calling the model", async () => {
    for (const bad of [Infinity, Number.NaN, -1]) {
      const s = setup(() => turn({ toolCalls: [{ id: "t", name: "x", args: {} }], finish: "tool_calls" }), [{ name: "x", description: "", parameters: {}, execute: async () => null }], bad);
      await expect(s.run()).rejects.toThrow(new RangeError("maxToolSteps must be a non-negative integer"));
      expect(s.calls).toHaveLength(0);
    }
  });
  it("passes abort signal into tools and rejects on abort", async () => { const c = new AbortController(); let seen!: AbortSignal; const s = setup([turn({ toolCalls: [{ id: "t", name: "x", args: {} }], finish: "tool_calls" })], [{ name: "x", description: "", parameters: {}, execute: async (_a, o) => { seen = o.signal; c.abort(); return null; } }]); await expect(s.run(c.signal)).rejects.toMatchObject({ name: "AbortError" }); expect(seen.aborted).toBe(true); });
});
