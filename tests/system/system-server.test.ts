import { afterEach, describe, expect, it, vi } from "vitest";
import type { SystemSnapshot } from "../../src/system/index.js";
import {
  createSystemHandler,
  createSystemSSEHandler,
  createSystemSampler,
} from "../../src/system/server/index.js";
import { createNativeSystemProbe } from "../../src/system/native/index.js";
import {
  parseNvidiaSmiCsv,
  parseRocmSmiJson,
  probeGpus,
} from "../../src/system/native/gpu.js";
import {
  parseLinuxDiskstats,
  parseLinuxMeminfo,
  parseLinuxProcStat,
} from "../../src/system/native/linux.js";
import { testClock } from "../../src/testing/clock.js";
import { scriptedSystemProbe, systemSnapshot } from "../../src/testing/system.js";

function makeSnapshot(timestamp: number, usagePercent = 25): SystemSnapshot {
  return {
    timestamp,
    platform: "linux",
    uptimeSec: 120,
    cpu: { usagePercent, cores: [20, 30], loadAvg: [0.5, 0.4, 0.3] },
    memory: {
      totalBytes: 8 * 1024 ** 3,
      usedBytes: 4 * 1024 ** 3,
      freeBytes: 4 * 1024 ** 3,
      cachedBytes: 1 * 1024 ** 3,
      swapTotalBytes: 0,
      swapUsedBytes: 0,
    },
    gpus: [],
    disks: [],
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("pelen/system/server parsers", () => {
  it("parses Linux /proc/stat overall and per-core deltas", () => {
    const t1 = parseLinuxProcStat("cpu  100 0 50 850 0 0 0 0\ncpu0 50 0 25 425 0 0 0 0\n");
    const t2 = parseLinuxProcStat("cpu  150 0 75 925 0 0 0 0\ncpu0 75 0 50 450 0 0 0 0\n");

    expect(t2.overall.total - t1.overall.total).toBe(150);
    expect(t2.overall.idle - t1.overall.idle).toBe(75);
    expect(t1.cores).toHaveLength(1);
    expect(t2.cores).toHaveLength(1);
    expect(t2.cores[0]!.total - t1.cores[0]!.total).toBe(75);
    expect(t2.cores[0]!.idle - t1.cores[0]!.idle).toBe(25);
  });

  it("parses Linux /proc/meminfo into byte counts", () => {
    const mem = parseLinuxMeminfo(
      [
        "MemTotal:       16384000 kB",
        "MemFree:         2000000 kB",
        "MemAvailable:    8192000 kB",
        "Cached:          4000000 kB",
        "SwapTotal:       2097152 kB",
        "SwapFree:        1048576 kB",
      ].join("\n") + "\n",
    );

    expect(mem.totalBytes).toBe(16384000 * 1024);
    expect(mem.usedBytes).toBe((16384000 - 8192000) * 1024);
    expect(mem.cachedBytes).toBe(4000000 * 1024);
    expect(mem.freeBytes).toBe(2000000 * 1024);
    expect(mem.usedBytes + mem.cachedBytes + mem.freeBytes).toBeLessThanOrEqual(mem.totalBytes);
    expect(mem.swapTotalBytes).toBe(2097152 * 1024);
    expect(mem.swapUsedBytes).toBe(1048576 * 1024);
    expect(mem.freeBytes).toBeGreaterThan(0);

    // When MemFree is missing, freeBytes falls back to total - used - cached without double-counting cache
    const noMemFree = parseLinuxMeminfo(
      [
        "MemTotal:       16384000 kB",
        "MemAvailable:    8192000 kB",
        "Cached:          4000000 kB",
      ].join("\n") + "\n",
    );
    expect(noMemFree.freeBytes).toBe((16384000 - 8192000 - 4000000) * 1024);
    expect(noMemFree.usedBytes + noMemFree.cachedBytes + noMemFree.freeBytes).toBeLessThanOrEqual(
      noMemFree.totalBytes,
    );
  });

  it("subtracts Shmem from Cached, includes Buffers and SReclaimable, and clamps cachedBytes so MemFree stays positive", () => {
    const withShmem = parseLinuxMeminfo(
      [
        "MemTotal:       16384000 kB",
        "MemFree:         1500000 kB",
        "MemAvailable:    4500000 kB",
        "Buffers:          500000 kB",
        "Cached:          6000000 kB",
        "Shmem:           4000000 kB",
        "SReclaimable:     500000 kB",
      ].join("\n") + "\n",
    );

    expect(withShmem.totalBytes).toBe(16384000 * 1024);
    expect(withShmem.usedBytes).toBe((16384000 - 4500000) * 1024);
    expect(withShmem.cachedBytes).toBe((6000000 - 4000000 + 500000 + 500000) * 1024);
    expect(withShmem.freeBytes).toBe(1500000 * 1024);
    expect(withShmem.freeBytes).toBeGreaterThan(0);
    expect(withShmem.usedBytes + withShmem.cachedBytes + withShmem.freeBytes).toBeLessThanOrEqual(
      withShmem.totalBytes,
    );

    // Even when reclaimable cache exceeds MemAvailable, cachedBytes clamps to total - used
    const overCached = parseLinuxMeminfo(
      [
        "MemTotal:       16384000 kB",
        "MemFree:         1000000 kB",
        "MemAvailable:    4000000 kB",
        "Buffers:          500000 kB",
        "Cached:          5000000 kB",
        "Shmem:                 0 kB",
        "SReclaimable:     500000 kB",
      ].join("\n") + "\n",
    );
    expect(overCached.cachedBytes).toBe(4000000 * 1024);
    expect(overCached.freeBytes).toBe(0);
    expect(
      overCached.usedBytes + overCached.cachedBytes + overCached.freeBytes,
    ).toBeLessThanOrEqual(overCached.totalBytes);

    // Shmem > Cached clamps (Cached - Shmem) to 0 instead of going negative
    const shmemExceedsCached = parseLinuxMeminfo(
      [
        "MemTotal:        8000000 kB",
        "MemFree:         2000000 kB",
        "MemAvailable:    3000000 kB",
        "Buffers:          200000 kB",
        "Cached:          1000000 kB",
        "Shmem:           1500000 kB",
        "SReclaimable:     300000 kB",
      ].join("\n") + "\n",
    );
    expect(shmemExceedsCached.cachedBytes).toBe(500000 * 1024);
    expect(shmemExceedsCached.freeBytes).toBe(2000000 * 1024);
    expect(
      shmemExceedsCached.usedBytes + shmemExceedsCached.cachedBytes + shmemExceedsCached.freeBytes,
    ).toBeLessThanOrEqual(shmemExceedsCached.totalBytes);
  });

  it("parses Linux /proc/diskstats for read/write throughput and IOPS deltas", () => {
    const d1 = parseLinuxDiskstats(
      [
        "   7 0 loop0 10 0 20 0 0 0 0 0 0 0 0",
        " 259 0 nvme0n1 1000 0 20000 500 500 0 10000 300 0 400 800",
      ].join("\n") + "\n",
    );
    const d2 = parseLinuxDiskstats(
      [
        "   7 0 loop0 10 0 20 0 0 0 0 0 0 0 0",
        " 259 0 nvme0n1 1200 0 24096 600 600 0 12048 350 0 500 950",
      ].join("\n") + "\n",
    );

    const prev = d1["nvme0n1"];
    const next = d2["nvme0n1"];
    expect(prev).toBeDefined();
    expect(next).toBeDefined();

    const dtSec = 2;
    const readBytesPerSec = ((next!.sectorsRead - prev!.sectorsRead) * 512) / dtSec;
    const writeBytesPerSec = ((next!.sectorsWritten - prev!.sectorsWritten) * 512) / dtSec;
    const iops = (next!.reads - prev!.reads + (next!.writes - prev!.writes)) / dtSec;

    expect(readBytesPerSec).toBe(1024 * 1024);
    expect(writeBytesPerSec).toBe(512 * 1024);
    expect(iops).toBe(150);
  });

  it("parses nvidia-smi CSV including optional [N/A] fields", () => {
    const gpus = parseNvidiaSmiCsv(
      [
        "0, NVIDIA RTX 4090, 62, 12288, 24576, 68, 285.5, 450.0, 55",
        "1, NVIDIA A100-SXM4, 15, 2048, 81920, 41, 65.0, [N/A], [Not Supported]",
      ].join("\n") + "\n",
    );

    expect(gpus).toHaveLength(2);
    expect(gpus[0]).toMatchObject({
      index: 0,
      name: "NVIDIA RTX 4090",
      vendor: "nvidia",
      utilizationPercent: 62,
      vramUsedBytes: 12288 * 1024 * 1024,
      vramTotalBytes: 24576 * 1024 * 1024,
      temperatureC: 68,
      powerWatts: 285.5,
      powerLimitWatts: 450.0,
      fanPercent: 55,
    });
    expect(gpus[1]).toMatchObject({
      index: 1,
      name: "NVIDIA A100-SXM4",
      vendor: "nvidia",
      utilizationPercent: 15,
      vramUsedBytes: 2048 * 1024 * 1024,
      vramTotalBytes: 81920 * 1024 * 1024,
      temperatureC: 41,
      powerWatts: 65.0,
    });
    expect(gpus[1]?.powerLimitWatts).toBeUndefined();
    expect(gpus[1]?.fanPercent).toBeUndefined();
  });

  it("parses rocm-smi JSON and returns empty array on malformed input", () => {
    const raw = JSON.stringify({
      card0: {
        "Card Series": "AMD Radeon RX 7900 XTX",
        "GPU use (%)": "48",
        "VRAM Total Memory (B)": "25753026560",
        "VRAM Total Used Memory (B)": "6442450944",
        "Temperature (Sensor edge) (C)": "64.0",
        "Average Graphics Package Power (W)": "210.5",
        "Max Graphics Package Power (W)": "355.0",
        "Fan speed (%)": "42",
      },
    });

    const gpus = parseRocmSmiJson(raw);
    expect(gpus).toHaveLength(1);
    expect(gpus[0]).toMatchObject({
      index: 0,
      name: "AMD Radeon RX 7900 XTX",
      vendor: "amd",
      utilizationPercent: 48,
      vramUsedBytes: 6442450944,
      vramTotalBytes: 25753026560,
      temperatureC: 64,
      powerWatts: 210.5,
      powerLimitWatts: 355,
      fanPercent: 42,
    });

    expect(parseRocmSmiJson("{not valid json")).toEqual([]);
  });
});

describe("pelen/system/server GPU probe, native probe privacy, and sampler", () => {
  it("enforces shell: false, GPU timeout, 512KB maxBuffer, and 60s ENOENT negative cache", async () => {
    const clock = testClock({ start: 1_000_000 });
    const execFileMock = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" }));

    const nativeProbe = createNativeSystemProbe({
      execFile: execFileMock as never,
      now: clock.now,
    });

    const first = await nativeProbe.sample({ enableGpu: true, includeHostname: false });
    expect(first.gpus).toEqual([]);
    expect(first.hostname).toBeUndefined();

    const callsAfterFirst = execFileMock.mock.calls.length;
    expect(callsAfterFirst).toBeGreaterThan(0);

    for (const call of execFileMock.mock.calls) {
      const opts = call[2] as { shell?: boolean; timeout?: number; maxBuffer?: number } | undefined;
      expect(opts).toMatchObject({
        shell: false,
        timeout: 4000,
        maxBuffer: 512 * 1024,
      });
    }

    // Within 60s negative cache window: should not re-invoke ENOENT binaries
    clock.advance(30_000);
    await nativeProbe.sample({ enableGpu: true, includeHostname: false });
    expect(execFileMock.mock.calls.length).toBe(callsAfterFirst);

    // After 60s TTL expires: should re-probe
    clock.advance(31_000);
    await nativeProbe.sample({ enableGpu: true, includeHostname: false });
    expect(execFileMock.mock.calls.length).toBeGreaterThan(callsAfterFirst);
  });

  it("probes GPUs directly via probeGpus with safe execFile options", async () => {
    const execFileMock = vi.fn(async (file: string) => {
      if (file === "nvidia-smi") {
        return {
          stdout: "0, NVIDIA RTX 4090, 50, 8192, 24576, 61, 220.0, 450.0, 45\n",
          stderr: "",
        };
      }
      throw Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" });
    });

    const gpus = await probeGpus(execFileMock as never, 2_000_000);
    expect(gpus).toHaveLength(1);
    expect(gpus[0]?.vendor).toBe("nvidia");
    expect(execFileMock).toHaveBeenCalledWith(
      "nvidia-smi",
      expect.any(Array),
      expect.objectContaining({
        shell: false,
        timeout: 4000,
        maxBuffer: 512 * 1024,
      }),
    );
  });

  it("keeps the last GPU reading through a transient probe failure, but not a missing binary", async () => {
    let failure: Error | undefined;
    const execFileMock = vi.fn(async (file: string) => {
      if (file !== "nvidia-smi") throw Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" });
      if (failure) throw failure;
      return { stdout: "0, NVIDIA RTX 4090, 50, 8192, 24576, 61, 220.0, 450.0, 45\n", stderr: "" };
    });
    const cache = new Map<string, number>();
    const probe = (nowMs: number) => probeGpus(execFileMock as never, nowMs, cache);

    expect(await probe(1_000)).toHaveLength(1);
    failure = new Error("timed out");
    expect(await probe(2_000)).toHaveLength(1);
    expect(await probe(40_000)).toEqual([]);
    failure = undefined;
    expect(await probe(41_000)).toHaveLength(1);
    failure = Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" });
    expect(await probe(42_000)).toEqual([]);
  });

  it("omits hostname by default and includes it only when includeHostname is true", async () => {
    const execFileMock = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" }));
    const nativeProbe = createNativeSystemProbe({ execFile: execFileMock as never });

    const privateSnap = await nativeProbe.sample({ enableGpu: false });
    expect(privateSnap.hostname).toBeUndefined();

    const namedSnap = await nativeProbe.sample({ enableGpu: false, includeHostname: true });
    expect(typeof namedSnap.hostname).toBe("string");
    expect(namedSnap.hostname!.length).toBeGreaterThan(0);
  });

  it("coalesces concurrent sampler calls, caches within minIntervalMs, and preserves includeHostname: false default", async () => {
    const clock = testClock({ start: 50_000 });
    const probe = scriptedSystemProbe((call) =>
      systemSnapshot({ timestamp: clock.now(), cpu: { usagePercent: (call.index + 1) * 10 } }),
    );

    const sampler = createSystemSampler({
      probe,
      minIntervalMs: 1000,
      now: clock.now,
    });

    // Concurrent calls coalesce to a single probe execution
    const [a, b] = await Promise.all([sampler.sample(), sampler.sample()]);
    expect(probe.calls).toEqual([{ index: 0, options: { includeHostname: false, enableGpu: true } }]);
    expect(a.timestamp).toBe(b.timestamp);
    expect(a.timestamp).toBe(50_000);
    expect(a.cpu.usagePercent).toBe(10);

    // Within minIntervalMs window -> serves cached snapshot
    clock.advance(500);
    const cached = await sampler.sample();
    expect(probe.calls).toHaveLength(1);
    expect(cached.timestamp).toBe(a.timestamp);

    // Past minIntervalMs window -> invokes probe again
    clock.advance(600);
    const fresh = await sampler.sample();
    expect(probe.calls).toHaveLength(2);
    expect(fresh.timestamp).toBe(clock.now());
    expect(fresh.cpu.usagePercent).toBe(20);
  });
});

describe("pelen/system/server HTTP and SSE handlers", () => {
  it("serves 200 JSON with cache-control: no-store, rejects non-GET with 405, and honors authorize", async () => {
    const snap = makeSnapshot(12_345);
    const sampleMock = vi.fn(async () => snap);
    const sampler = { sample: sampleMock };

    const handler = createSystemHandler({ sampler });
    const okRes = await handler(new Request("http://local/api/system"));
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("content-type")).toContain("application/json");
    expect(okRes.headers.get("cache-control")).toContain("no-store");
    expect(await okRes.json()).toEqual(snap);
    expect(sampleMock).toHaveBeenCalledTimes(1);

    const postRes = await handler(new Request("http://local/api/system", { method: "POST" }));
    expect(postRes.status).toBe(405);
    expect(sampleMock).toHaveBeenCalledTimes(1);

    const authedHandler = createSystemHandler({
      sampler,
      authorize: async (req) => req.headers.get("authorization") === "Bearer ok",
    });

    const deniedRes = await authedHandler(new Request("http://local/api/system"));
    expect(deniedRes.status).toBe(401);
    expect(deniedRes.headers.get("cache-control")).toContain("no-store");
    expect(sampleMock).toHaveBeenCalledTimes(1);

    const allowedRes = await authedHandler(
      new Request("http://local/api/system", {
        headers: { authorization: "Bearer ok" },
      }),
    );
    expect(allowedRes.status).toBe(200);
    expect(sampleMock).toHaveBeenCalledTimes(2);
  });

  it("streams initial and periodic SSE snapshot frames and cleans up cleanly on abort/cancel", async () => {
    let seq = 0;
    const sampleMock = vi.fn(async () => {
      seq += 1;
      return makeSnapshot(seq * 1000, seq * 10);
    });
    const sampler = { sample: sampleMock };

    const sseHandler = createSystemSSEHandler({
      sampler,
      intervalMs: 40,
      authorize: async (req) => req.headers.get("x-deny") !== "1",
    });

    // Rejects non-GET
    const postRes = await sseHandler(new Request("http://local/api/system/stream", { method: "POST" }));
    expect(postRes.status).toBe(405);
    expect(sampleMock).toHaveBeenCalledTimes(0);

    // Rejects unauthorized
    const unauthRes = await sseHandler(
      new Request("http://local/api/system/stream", { headers: { "x-deny": "1" } }),
    );
    expect(unauthRes.status).toBe(401);
    expect(sampleMock).toHaveBeenCalledTimes(0);

    // Streams initial snapshot and periodic updates, then tears down cleanly on abort/cancel
    const ac = new AbortController();
    const sseRes = await sseHandler(
      new Request("http://local/api/system/stream", { signal: ac.signal }),
    );
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get("content-type")).toContain("text/event-stream");
    expect(sseRes.body).not.toBeNull();

    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();

    const firstChunk = await reader.read();
    expect(firstChunk.done).toBe(false);
    const firstText = decoder.decode(firstChunk.value);
    expect(firstText).toContain("event: snapshot");
    expect(firstText).toContain('"timestamp":1000');

    // Wait for a periodic frame
    const secondChunk = await reader.read();
    expect(secondChunk.done).toBe(false);
    const secondText = decoder.decode(secondChunk.value);
    expect(secondText).toContain("event: snapshot");

    ac.abort();
    await reader.cancel();

    const callsAtTeardown = sampleMock.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(sampleMock.mock.calls.length).toBe(callsAtTeardown);
  });

  it("includes retryable in system error bodies", async () => {
    const handler = createSystemHandler({
      sampler: { sample: async () => { throw new Error("probe sk-test-SECRET"); } },
    });
    const res = await handler(new Request("http://x/api/system"));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: { code: "internal", message: "Internal server error.", retryable: false } });

    const denied = await createSystemHandler({
      sampler: { sample: async () => { throw new Error(); } },
      authorize: () => null,
    })(new Request("http://x/"));
    expect(await denied.json()).toEqual({ error: { code: "unauthorized", message: "Unauthorized.", retryable: false } });
  });
});
