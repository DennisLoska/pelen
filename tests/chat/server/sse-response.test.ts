import { afterEach, describe, expect, it, vi } from "vitest";
import { createSSEResponse } from "../../../src/chat/server/sse-response.js";

afterEach(() => { vi.useRealTimers(); });
describe("createSSEResponse", () => {
  it("sets SSE headers and merges custom headers", () => {
    const res = createSSEResponse({ headers: { "x-test": "yes" }, onStream() {} });
    expect(res.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("no-cache, no-transform");
    expect(res.headers.get("x-accel-buffering")).toBe("no");
    expect(res.headers.get("x-test")).toBe("yes"); void res.body?.cancel();
  });
  it("frames ids and emits/clears heartbeats", async () => {
    vi.useFakeTimers(); let send!: (v: unknown, id?: number | string) => void; let close!: () => void;
    const res = createSSEResponse({ heartbeatMs: 1000, onStream(w) { send = w.send.bind(w); close = () => {}; } });
    send({ type: "aborted" }, 1); await vi.advanceTimersByTimeAsync(2500);
    const reader = res.body!.getReader(); const first = reader.read();
    await expect(first).resolves.toBeTruthy(); expect(new TextDecoder().decode((await first).value)).toContain("id: 1\n");
    expect(vi.getTimerCount()).toBeGreaterThan(0); void close; await reader.cancel();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("zero disables heartbeats", async () => {
    vi.useFakeTimers(); const res = createSSEResponse({ heartbeatMs: 0, onStream() {} });
    await vi.advanceTimersByTimeAsync(3000); expect(vi.getTimerCount()).toBe(0); await res.body!.cancel();
  });
  it("propagates aborts from signal and body cancellation", async () => {
    let signal!: AbortSignal; const controller = new AbortController();
    const first = createSSEResponse({ signal: controller.signal, onStream(w) { signal = w.signal; } });
    controller.abort(); expect(signal.aborted).toBe(true); await first.body!.cancel();
    const second = createSSEResponse({ onStream(w) { signal = w.signal; } }); await second.body!.cancel(); expect(signal.aborted).toBe(true);
  });
  it("absorbs onStream errors and closes the stream", async () => {
    const res = createSSEResponse({ onStream() { throw new Error("failure"); } });
    expect((await res.body!.getReader().read()).done).toBe(true);
  });
});
