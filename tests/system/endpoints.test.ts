import { afterEach, describe, expect, it, vi } from "vitest";

import {
  fetchSystemSnapshot,
  sseSystemTelemetryClient,
  systemEndpoints,
} from "../../src/system/index.js";
import type { SystemSnapshot } from "../../src/system/index.js";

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

const snapshotStream = (snapshot: SystemSnapshot) =>
  new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(`event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`));
        controller.close();
      },
    }),
    { status: 200, headers: { "content-type": "text/event-stream" } },
  );

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("systemEndpoints", () => {
  it.each([
    [undefined, { snapshot: "/api/system", stream: "/api/system/stream" }],
    ["/api", { snapshot: "/api/system", stream: "/api/system/stream" }],
    ["/api/", { snapshot: "/api/system", stream: "/api/system/stream" }],
    ["/v1/pelen//", { snapshot: "/v1/pelen/system", stream: "/v1/pelen/system/stream" }],
    ["", { snapshot: "/system", stream: "/system/stream" }],
    ["/", { snapshot: "/system", stream: "/system/stream" }],
    [
      "https://api.example.com/api/",
      {
        snapshot: "https://api.example.com/api/system",
        stream: "https://api.example.com/api/system/stream",
      },
    ],
  ])("derives endpoints from apiBase %j", (apiBase, expected) => {
    expect(systemEndpoints(apiBase)).toEqual(expected);
  });

  it.each(["/api?x=1", "/api#frag"])("rejects %j with TypeError", (apiBase) => {
    expect(() => systemEndpoints(apiBase)).toThrow(/apiBase/);
    expect(() => systemEndpoints(apiBase)).toThrow(TypeError);
  });
});

describe("system client defaults", () => {
  it("fetches /api/system when fetchSystemSnapshot is called without an endpoint", async () => {
    const snap = makeSnapshot(1000, 20);
    const fetchMock = vi.fn<typeof globalThis.fetch>(
      async () =>
        new Response(JSON.stringify(snap), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    expect(await fetchSystemSnapshot()).toEqual(snap);
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/system");
  });

  it("lets an explicit endpoint win", async () => {
    const snap = makeSnapshot(2000, 30);
    const fetchMock = vi.fn<typeof globalThis.fetch>(
      async () =>
        new Response(JSON.stringify(snap), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await fetchSystemSnapshot("/x");
    expect(fetchMock.mock.calls[0]![0]).toBe("/x");
  });

  it("streams from /api/system/stream when no endpoint is given", async () => {
    const snap = makeSnapshot(3000, 40);
    const fetchMock = vi.fn<typeof globalThis.fetch>(async () => snapshotStream(snap));
    vi.stubGlobal("fetch", fetchMock);

    const received: SystemSnapshot[] = [];
    for await (const point of sseSystemTelemetryClient(undefined, { fetch: fetchMock }).stream!()) {
      received.push(point);
    }

    expect(received).toEqual([snap]);
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/system/stream");
  });

  it("keeps snapshotEndpoint semantics unchanged", async () => {
    const snap = makeSnapshot(4000, 50);
    const fetchMock = vi.fn<typeof globalThis.fetch>(
      async () =>
        new Response(JSON.stringify(snap), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await sseSystemTelemetryClient("/s", {
      fetch: fetchMock,
      snapshotEndpoint: "/snap",
    }).snapshot!();

    expect(result).toEqual(snap);
    expect(fetchMock.mock.calls[0]![0]).toBe("/snap");
  });
});
