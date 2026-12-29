import { describe, expect, it } from "vitest";
import { sseSystemTelemetryClient, type SystemSnapshot } from "../../src/system/index.js";

const MIB = 1_048_576;
const OVER_CAP = "System telemetry SSE event exceeds the maximum size of 4194304 characters";
const encoder = new TextEncoder();

const snapshot: SystemSnapshot = {
  timestamp: 1,
  platform: "linux",
  uptimeSec: 1,
  cpu: { usagePercent: 1, cores: [1], loadAvg: [0, 0, 0] },
  memory: {
    totalBytes: 2,
    usedBytes: 1,
    freeBytes: 1,
    cachedBytes: 0,
    swapTotalBytes: 0,
    swapUsedBytes: 0,
  },
  gpus: [],
  disks: [],
};

function frame(padding = 0): string {
  return `event: snapshot\ndata: ${JSON.stringify({ ...snapshot, padding: "a".repeat(padding) })}\n\n`;
}

/** Streams `head`, then repeats `tail` (forever, or `repeat` times); `cancel()` never settles. */
function clientFor(head: string, tail: string, repeat = Infinity) {
  const state = { cancelled: 0, sent: 0 };
  const chunk = encoder.encode(tail);
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      if (head.length > 0) controller.enqueue(encoder.encode(head));
    },
    pull(controller) {
      if (state.sent >= repeat) {
        controller.close();
        return;
      }
      state.sent += 1;
      controller.enqueue(chunk);
    },
    cancel() {
      state.cancelled += 1;
      return new Promise<void>(() => {});
    },
  });
  return { state, body, client: sseSystemTelemetryClient("/s", { fetch: async () => new Response(body) }) };
}

describe("sseSystemTelemetryClient event cap", () => {
  it.each([
    ["a line that never ends", "data: ", "a".repeat(MIB)],
    ["data lines without a blank line", "", `data: ${"a".repeat(MIB)}\n`],
    ["empty data lines", "", "data:\n".repeat(100_000)],
  ])("rejects stream() and cancels on %s", async (_name, head, tail) => {
    const { state, body, client } = clientFor(frame() + head, tail);
    const seen: SystemSnapshot[] = [];
    await expect(async () => {
      for await (const snap of client.stream!()) seen.push(snap);
    }).rejects.toThrow(OVER_CAP);
    expect(seen).toHaveLength(1);
    expect(state.cancelled).toBe(1);
    expect(state.sent).toBeLessThan(12);
    expect(body.locked).toBe(false);
  });

  it("rejects a stream-backed snapshot()", async () => {
    const { state, client } = clientFor("data: ", "a".repeat(MIB));
    await expect(client.snapshot()).rejects.toThrow(OVER_CAP);
    expect(state.cancelled).toBe(1);
  });

  it("accepts a large snapshot and never trips on many small ones", async () => {
    const { client } = clientFor(frame(4 * MIB - 1_000), frame(65_536), 100);
    let count = 0;
    for await (const snap of client.stream!()) count += snap.timestamp;
    expect(count).toBe(101);
  });
});
