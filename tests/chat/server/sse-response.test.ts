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
  it("frames ids, emits heartbeats while open, and closes cleanly on return", async () => {
    vi.useFakeTimers();
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const res = createSSEResponse({
      heartbeatMs: 1000,
      async onStream(w) {
        w.send({ type: "aborted" }, 1);
        await pending;
      },
    });
    await vi.advanceTimersByTimeAsync(2500);
    expect(vi.getTimerCount()).toBe(1);
    finish();
    const text = await res.text();
    expect(text).toContain("id: 1\n");
    expect((text.match(/: ping\n\n/g) ?? []).length).toBe(2);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("zero disables heartbeats", async () => {
    vi.useFakeTimers();
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const res = createSSEResponse({
      heartbeatMs: 0,
      async onStream() {
        await pending;
      },
    });
    await vi.advanceTimersByTimeAsync(3000);
    expect(vi.getTimerCount()).toBe(0);
    finish();
    expect(await res.text()).toBe("");
  });
  it("propagates aborts from signal and reader cancellation while clearing timers", async () => {
    vi.useFakeTimers();
    let signal!: AbortSignal;
    const controller = new AbortController();
    const first = createSSEResponse({
      heartbeatMs: 1000,
      signal: controller.signal,
      onStream(w) {
        signal = w.signal;
        return new Promise<void>((resolve) => {
          w.signal.addEventListener("abort", () => resolve(), { once: true });
        });
      },
    });
    controller.abort();
    expect(signal.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    expect(await first.text()).toBe("");

    let cancelSignal!: AbortSignal;
    const second = createSSEResponse({
      heartbeatMs: 1000,
      onStream(w) {
        cancelSignal = w.signal;
        return new Promise<void>((resolve) => {
          w.signal.addEventListener("abort", () => resolve(), { once: true });
        });
      },
    });
    await vi.advanceTimersByTimeAsync(1000);
    expect(vi.getTimerCount()).toBe(1);
    const reader = second.body!.getReader();
    await reader.cancel();
    expect(cancelSignal.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("frames single-line comments", async () => {
    const res = createSSEResponse({ heartbeatMs: 0, onStream(w) { w.comment("hello"); } });
    expect(await res.text()).toBe(": hello\n\n");
  });
  it("frames multi-line comments so embedded newlines cannot inject SSE fields", async () => {
    const res = createSSEResponse({
      heartbeatMs: 0,
      onStream(w) {
        w.comment("a\ndata: {\"type\":\"aborted\"}\r\nevent: x\rlast");
        w.comment("");
      },
    });
    const text = await res.text();
    expect(text).toBe(': a\n: data: {"type":"aborted"}\n: event: x\n: last\n\n: \n\n');
    expect(text.split("\n").filter((line) => line.length > 0).every((line) => line.startsWith(":"))).toBe(true);
  });
  it("ignores comments after close", async () => {
    let writer!: { comment(text: string): void; close(): void };
    const res = createSSEResponse({ heartbeatMs: 0, onStream(w) { writer = w; w.close(); } });
    writer.comment("late");
    expect(await res.text()).toBe("");
  });
  it("absorbs onStream errors and closes the stream", async () => {
    vi.useFakeTimers();
    const res = createSSEResponse({
      heartbeatMs: 1000,
      onStream() {
        throw new Error("failure");
      },
    });
    expect((await res.body!.getReader().read()).done).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});
