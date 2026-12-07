import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createTelemetryHistory,
  fetchSystemSnapshot,
  formatBytesPerSec,
  formatGib,
  formatPercent,
  formatTempC,
  sseSystemTelemetryClient,
  type SystemSnapshot,
  type SystemTelemetryClient,
} from "../../src/system/index.js";

const encoder = new TextEncoder();

function makeSnapshot(timestamp: number, usagePercent = 25): SystemSnapshot {
  return {
    timestamp,
    platform: "linux",
    uptimeSec: Math.floor(timestamp / 1000),
    cpu: {
      usagePercent,
      cores: [usagePercent],
      loadAvg: [0.5, 0.4, 0.3],
      temperatureC: 58,
      model: "Mock CPU",
    },
    memory: {
      totalBytes: 16 * 1024 ** 3,
      usedBytes: 8 * 1024 ** 3,
      freeBytes: 8 * 1024 ** 3,
      cachedBytes: 2 * 1024 ** 3,
      swapTotalBytes: 2 * 1024 ** 3,
      swapUsedBytes: 256 * 1024 ** 2,
    },
    gpus: [],
    disks: [
      {
        mount: "/",
        device: "/dev/nvme0n1p1",
        fsType: "ext4",
        totalBytes: 500 * 1024 ** 3,
        usedBytes: 200 * 1024 ** 3,
        availableBytes: 300 * 1024 ** 3,
        readBytesPerSec: 64 * 1024 ** 2,
        writeBytesPerSec: 32 * 1024 ** 2,
        iops: 120,
      },
    ],
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("pelen/system isomorphic helpers", () => {
  it("keeps bounded ring buffer history with eviction, latest, and clear", () => {
    const history = createTelemetryHistory(3);
    expect(history.points()).toEqual([]);
    expect(history.latest()).toBeUndefined();

    for (let i = 1; i <= 5; i += 1) {
      history.push(makeSnapshot(i * 1000, i * 10));
    }

    expect(history.points().map((p) => p.timestamp)).toEqual([3000, 4000, 5000]);
    expect(history.latest()?.timestamp).toBe(5000);
    expect(history.latest()?.cpu.usagePercent).toBe(50);

    history.clear();
    expect(history.points()).toEqual([]);
    expect(history.latest()).toBeUndefined();
  });

  it("defaults telemetry history capacity to 60 points", () => {
    const history = createTelemetryHistory();
    for (let i = 1; i <= 65; i += 1) {
      history.push(makeSnapshot(i * 1000));
    }

    const points = history.points();
    expect(points).toHaveLength(60);
    expect(points[0]?.timestamp).toBe(6000);
    expect(points[59]?.timestamp).toBe(65000);
  });

  it("formats GiB, bytes per second, percentages, and Celsius temperatures", () => {
    expect(formatGib(1024 ** 3 * 4.5)).toBe("4.5 GiB");
    expect(formatGib(0)).toBe("0.0 GiB");
    expect(formatGib(1024 ** 3 * 16)).toBe("16.0 GiB");

    expect(formatBytesPerSec(1024 ** 2 * 125)).toBe("125.0 MB/s");
    expect(formatBytesPerSec(1024 ** 3 * 2.5)).toBe("2.5 GB/s");
    expect(formatBytesPerSec(1024 * 512)).toBe("512.0 KB/s");
    expect(formatBytesPerSec(512)).toMatch(/^512(\.0)? B\/s$/);

    expect(formatPercent(0)).toMatch(/^0(\.0)?%$/);
    expect(formatPercent(42)).toMatch(/^42(\.0)?%$/);
    expect(formatPercent(100)).toMatch(/^100(\.0)?%$/);

    expect(formatTempC(45)).toMatch(/^45(\.0)?\s?°C$/);
    expect(formatTempC(68)).toMatch(/^68(\.0)?\s?°C$/);
  });

  it("fetches a system snapshot via fetchSystemSnapshot and rejects non-OK responses", async () => {
    const snap = makeSnapshot(10_000, 44);
    const ac = new AbortController();
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.signal).toBe(ac.signal);
      const headers = new Headers(init?.headers);
      expect(headers.get("x-test")).toBe("1");
      return new Response(JSON.stringify(snap), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await fetchSystemSnapshot("/api/system", {
      signal: ac.signal,
      headers: { "x-test": "1" },
    });
    expect(result).toEqual(snap);
    expect(fetchMock).toHaveBeenCalledWith("/api/system", expect.any(Object));

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("Service unavailable", { status: 503 })),
    );
    await expect(fetchSystemSnapshot("/api/system")).rejects.toThrow(/503/);
  });

  it("streams chunked event: snapshot SSE frames and honors AbortSignal cleanup", async () => {
    const s1 = makeSnapshot(1000, 15);
    const s2 = makeSnapshot(2000, 35);
    const wire = [
      ": ping\n\n",
      `event: snapshot\ndata: ${JSON.stringify(s1)}\n\n`,
      `event: other\ndata: {"ignored":true}\n\n`,
      `event: snapshot\ndata: ${JSON.stringify(s2)}\n\n`,
    ].join("");
    const wireBytes = encoder.encode(wire);
    const midpoint = Math.floor(wireBytes.length / 2);

    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      expect(headers.get("accept")).toContain("text/event-stream");
      return new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(wireBytes.slice(0, 19));
            controller.enqueue(wireBytes.slice(19, midpoint));
            controller.enqueue(wireBytes.slice(midpoint));
            controller.close();
          },
        }),
        { status: 200, headers: { "content-type": "text/event-stream" } },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const client: SystemTelemetryClient = sseSystemTelemetryClient("/api/system/stream");
    expect(typeof client.stream).toBe("function");

    const received: SystemSnapshot[] = [];
    for await (const snap of client.stream!(new AbortController().signal)) {
      received.push(snap);
    }
    expect(received).toEqual([s1, s2]);

    // Verify abort cancels the underlying stream cleanly
    const cancelSpy = vi.fn();
    const ac = new AbortController();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        expect(init?.signal).toBe(ac.signal);
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(encoder.encode(`event: snapshot\ndata: ${JSON.stringify(s1)}\n\n`));
            },
            cancel: cancelSpy,
          }),
          { status: 200, headers: { "content-type": "text/event-stream" } },
        );
      }),
    );

    const abortedReceived: SystemSnapshot[] = [];
    for await (const snap of client.stream!(ac.signal)) {
      abortedReceived.push(snap);
      ac.abort();
    }
    expect(abortedReceived).toEqual([s1]);
    expect(cancelSpy).toHaveBeenCalled();
  });
});
