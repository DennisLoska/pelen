import os from "node:os";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createTelemetryHistory,
  fetchSystemSnapshot,
  sseSystemTelemetryClient,
  type DiskTelemetry,
  type SystemSnapshot,
} from "../../src/system/index.js";
import {
  createSystemHandler,
  createSystemSSEHandler,
  createSystemSampler,
  type SystemProbe,
} from "../../src/system/server/index.js";
import {
  createNativeSystemProbe,
  type ExecFileLike,
} from "../../src/system/native/index.js";
import { probeGpus } from "../../src/system/native/gpu.js";
import { parseLinuxMounts } from "../../src/system/native/linux.js";
import {
  parseMacOsDf,
  parseMacOsIostat,
  parseMacOsSysctl,
  parseMacOsVmStat,
} from "../../src/system/native/macos.js";

const encoder = new TextEncoder();

function makeSnapshot(timestamp: number, usagePercent = 25): SystemSnapshot {
  return {
    timestamp,
    platform: "linux",
    uptimeSec: 120,
    cpu: { usagePercent, cores: [usagePercent], loadAvg: [0.5, 0.4, 0.3] },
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
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("pelen/system edge cases", () => {
  it("defensively clones pushed and returned telemetry history snapshots and bounds maxPoints", () => {
    const history = createTelemetryHistory(0);
    expect(history.maxPoints).toBe(1);

    const snap = makeSnapshot(1000, 12);
    history.push(snap);
    snap.cpu.usagePercent = 99;
    snap.cpu.cores[0] = 99;

    const latest = history.latest()!;
    expect(latest.cpu.usagePercent).toBe(12);
    expect(latest.cpu.cores).toEqual([12]);

    latest.cpu.usagePercent = 77;
    expect(history.points()[0]?.cpu.usagePercent).toBe(12);
  });

  it("supports sseSystemTelemetryClient.snapshot() from SSE stream or dedicated snapshotEndpoint", async () => {
    const snap = makeSnapshot(42_000, 33);
    const cancelSpy = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(encoder.encode("event: snapshot\ndata: {bad json\n\n"));
              controller.enqueue(encoder.encode(`event: snapshot\ndata: ${JSON.stringify(snap)}\n\n`));
            },
            cancel: cancelSpy,
          }),
          { status: 200, headers: { "content-type": "text/event-stream" } },
        ),
      ),
    );

    const sseClient = sseSystemTelemetryClient("/api/system/stream");
    expect(await sseClient.snapshot()).toEqual(snap);
    expect(cancelSpy).toHaveBeenCalled();

    const jsonFetch = vi.fn(async (input: RequestInfo | URL) => {
      expect(input).toBe("/api/system");
      return new Response(JSON.stringify(snap), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    const splitClient = sseSystemTelemetryClient("/api/system/stream", {
      snapshotEndpoint: "/api/system",
      fetch: jsonFetch as unknown as typeof fetch,
    });
    expect(await splitClient.snapshot()).toEqual(snap);
  });

  it("returns cleanly from stream() on pre-header abort and rejects snapshot() with the abort reason", async () => {
    const abortingFetch = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        const onAbort = () => {
          reject(signal?.reason ?? new DOMException("The operation was aborted.", "AbortError"));
        };
        if (signal?.aborted) {
          onAbort();
          return;
        }
        signal?.addEventListener("abort", onAbort, { once: true });
      });
    });

    const client = sseSystemTelemetryClient("/api/system/stream", {
      fetch: abortingFetch as unknown as typeof fetch,
    });

    const streamAc = new AbortController();
    const received: SystemSnapshot[] = [];
    const streamDone = (async () => {
      for await (const snap of client.stream!(streamAc.signal)) {
        received.push(snap);
      }
    })();
    streamAc.abort();
    await expect(streamDone).resolves.toBeUndefined();
    expect(received).toEqual([]);

    const snapAc = new AbortController();
    const customReason = new Error("caller-cancelled");
    const snapPromise = client.snapshot(snapAc.signal);
    snapAc.abort(customReason);
    await expect(snapPromise).rejects.toBe(customReason);

    const defaultAc = new AbortController();
    const defaultSnapPromise = client.snapshot(defaultAc.signal);
    defaultAc.abort();
    await expect(defaultSnapPromise).rejects.toMatchObject({ name: "AbortError" });
  });

  it("allows DiskTelemetry entries without a device identifier", () => {
    const disk: DiskTelemetry = {
      mount: "/data",
      totalBytes: 1000,
      usedBytes: 400,
      availableBytes: 600,
    };
    const snap: SystemSnapshot = { ...makeSnapshot(5000), disks: [disk] };
    const history = createTelemetryHistory(2);
    history.push(snap);
    expect(history.latest()?.disks).toEqual([disk]);
    expect(history.latest()?.disks[0]?.device).toBeUndefined();
  });
});

describe("pelen/system/server platform parsers, error hygiene, and coalescing", () => {
  it("filters virtual pseudo-filesystems in parseLinuxMounts and samples Linux mounts/thermals", async () => {
    const mountsText = [
      "proc /proc proc rw,nosuid,nodev,noexec 0 0",
      "tmpfs /run tmpfs rw,nosuid,nodev 0 0",
      "overlay /var/lib/docker/overlay2/abc overlay rw 0 0",
      "/dev/nvme0n1p1 / ext4 rw,relatime 0 0",
      "/dev/sda1 /mnt/my\\040drive ext4 rw,relatime 0 0",
    ].join("\n");

    const mounts = parseLinuxMounts(mountsText);
    expect(mounts).toEqual([
      { device: "/dev/nvme0n1p1", mount: "/", fsType: "ext4" },
      { device: "/dev/sda1", mount: "/mnt/my drive", fsType: "ext4" },
    ]);

    let nowMs = 10_000;
    let tick = 0;
    const files = new Map<string, string>([
      ["/proc/meminfo", "MemTotal: 8000000 kB\nMemFree: 2000000 kB\nMemAvailable: 4000000 kB\nCached: 1000000 kB\n"],
      ["/proc/mounts", mountsText],
      ["/sys/class/thermal/thermal_zone0/type", "acpitz\n"],
      ["/sys/class/thermal/thermal_zone0/temp", "41000\n"],
      ["/sys/class/thermal/thermal_zone1/type", "x86_pkg_temp\n"],
      ["/sys/class/thermal/thermal_zone1/temp", "57500\n"],
    ]);

    const probe = createNativeSystemProbe({
      platform: "linux",
      now: () => nowMs,
      execFile: vi.fn().mockRejectedValue(Object.assign(new Error("ENOENT"), { code: "ENOENT" })) as never,
      readdir: async () => ["thermal_zone0", "thermal_zone1"],
      readFile: async (path) => {
        if (path === "/proc/stat") {
          return tick === 0
            ? "cpu  100 0 50 850 0 0 0 0\ncpu0 50 0 25 425 0 0 0 0\n"
            : "cpu  150 0 75 925 0 0 0 0\ncpu0 75 0 50 450 0 0 0 0\n";
        }
        if (path === "/proc/diskstats") {
          return tick === 0
            ? " 259 0 nvme0n1 1000 0 20000 0 500 0 10000 0 0 0 0\n"
            : " 259 0 nvme0n1 1200 0 24096 0 600 0 12048 0 0 0 0\n";
        }
        const content = files.get(path);
        if (content === undefined) throw new Error(`ENOENT ${path}`);
        return content;
      },
      statfs: async () => ({ bsize: 4096, blocks: 1000, bfree: 400, bavail: 350 }),
    });

    await probe.sample({ enableGpu: false });
    tick = 1;
    nowMs += 2000;
    const second = await probe.sample({ enableGpu: false });

    expect(second.cpu.usagePercent).toBe(50);
    expect(second.cpu.temperatureC).toBe(57.5);
    const rootDisk = second.disks.find((d) => d.mount === "/");
    expect(rootDisk).toMatchObject({
      device: "/dev/nvme0n1p1",
      fsType: "ext4",
      totalBytes: 4096 * 1000,
      usedBytes: 4096 * 600,
      availableBytes: 4096 * 350,
      readBytesPerSec: 1024 * 1024,
      writeBytesPerSec: 512 * 1024,
      iops: 150,
    });
  });

  it("retains real mounts whose names share prefixes with virtual mount roots", () => {
    const mountsText = [
      "/dev/sda1 /system ext4 rw,relatime 0 0",
      "/dev/sdb1 /snapshots btrfs rw,relatime 0 0",
      "/dev/sdc1 /development ext4 rw,relatime 0 0",
      "/dev/sdd1 /runner xfs rw,relatime 0 0",
      "/dev/sde1 /proc ext4 rw 0 0",
      "/dev/sdf1 /proc/sys ext4 rw 0 0",
      "/dev/sdg1 /sys ext4 rw 0 0",
      "/dev/sdh1 /sys/fs/cgroup ext4 rw 0 0",
      "/dev/sdi1 /dev ext4 rw 0 0",
      "/dev/sdj1 /dev/pts ext4 rw 0 0",
      "/dev/sdk1 /run ext4 rw 0 0",
      "/dev/sdl1 /run/user/1000 ext4 rw 0 0",
      "/dev/sdm1 /snap ext4 rw 0 0",
      "/dev/sdn1 /snap/core/123 ext4 rw 0 0",
    ].join("\n");

    expect(parseLinuxMounts(mountsText)).toEqual([
      { device: "/dev/sda1", mount: "/system", fsType: "ext4" },
      { device: "/dev/sdb1", mount: "/snapshots", fsType: "btrfs" },
      { device: "/dev/sdc1", mount: "/development", fsType: "ext4" },
      { device: "/dev/sdd1", mount: "/runner", fsType: "xfs" },
    ]);
  });

  it("parses macOS sysctl, vm_stat, df -kP, and iostat outputs with safe execFile options", async () => {
    const sysctl = parseMacOsSysctl(
      [
        "hw.memsize: 17179869184",
        "machdep.cpu.brand_string: Apple M3 Pro",
        "vm.swapusage: total = 2048.00M  used = 512.00M  free = 1536.00M",
      ].join("\n"),
    );
    expect(sysctl.totalBytes).toBe(17179869184);
    expect(sysctl.cpuModel).toBe("Apple M3 Pro");
    expect(sysctl.swapTotalBytes).toBe(2048 * 1024 * 1024);
    expect(sysctl.swapUsedBytes).toBe(512 * 1024 * 1024);

    const vm = parseMacOsVmStat(
      [
        "Mach Virtual Memory Statistics: (page size of 16384 bytes)",
        "Pages active: 200000.",
        "Pages wired down: 100000.",
        "Pages occupied by compressor: 50000.",
        "File-backed pages: 40000.",
      ].join("\n"),
      17179869184,
      sysctl.swapTotalBytes,
      sysctl.swapUsedBytes,
    );
    expect(vm.usedBytes).toBe(350000 * 16384);
    expect(vm.cachedBytes).toBe(40000 * 16384);
    expect(vm.freeBytes).toBe(17179869184 - 350000 * 16384 - 40000 * 16384);
    expect(vm.usedBytes + vm.cachedBytes + vm.freeBytes).toBeLessThanOrEqual(vm.totalBytes);

    const vmWithFreePages = parseMacOsVmStat(
      [
        "Mach Virtual Memory Statistics: (page size of 16384 bytes)",
        "Pages free: 120000.",
        "Pages active: 200000.",
        "Pages wired down: 100000.",
        "Pages occupied by compressor: 50000.",
        "File-backed pages: 40000.",
      ].join("\n"),
      17179869184,
      sysctl.swapTotalBytes,
      sysctl.swapUsedBytes,
    );
    expect(vmWithFreePages.freeBytes).toBe(120000 * 16384);
    expect(
      vmWithFreePages.usedBytes + vmWithFreePages.cachedBytes + vmWithFreePages.freeBytes,
    ).toBeLessThanOrEqual(vmWithFreePages.totalBytes);

    const df = parseMacOsDf(
      [
        "Filesystem 1024-blocks Used Available Capacity Mounted on",
        "devfs 200 200 0 100% /dev",
        "/dev/disk3s1s1 482797652 10000000 300000000 4% /",
        "/dev/disk3s6 482797652 200000 300000000 1% /System/Volumes/VM",
      ].join("\n"),
    );
    expect(df).toHaveLength(1);
    expect(df[0]?.mount).toBe("/");

    const io = parseMacOsIostat(
      [
        "              disk0               cpu    load average",
        "    KB/t  tps  MB/s  us sy id   1m   5m   15m",
        "   32.00  200  6.25  18  7 75  1.2  1.1  0.9",
      ].join("\n"),
    );
    expect(io.cpuUsagePercent).toBe(25);
    expect(io.iops).toBe(200);

    const execFileMock = vi.fn<ExecFileLike>(async (file) => {
      if (file === "sysctl") return { stdout: "hw.memsize: 17179869184\nmachdep.cpu.brand_string: Apple M3 Pro\n", stderr: "" };
      if (file === "vm_stat") return { stdout: "Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages active: 100000.\n", stderr: "" };
      if (file === "df") return { stdout: "Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/disk3s1 1000 400 600 40% /\n", stderr: "" };
      if (file === "iostat") return { stdout: " disk0 cpu\n KB/t tps MB/s us sy id\n 16 100 1.5 10 5 85\n", stderr: "" };
      throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
    });

    const darwinProbe = createNativeSystemProbe({ platform: "darwin", execFile: execFileMock });
    const snap = await darwinProbe.sample({ enableGpu: false });
    expect(snap.platform).toBe("darwin");
    expect(snap.cpu.model).toBe("Apple M3 Pro");
    expect(snap.cpu.usagePercent).toBe(15);
    expect(snap.disks).toHaveLength(1);
    for (const call of execFileMock.mock.calls) {
      expect(call[2]).toMatchObject({ shell: false, timeout: 1500, maxBuffer: 512 * 1024 });
    }
  });

  it("falls back to node:os metrics on unsupported platforms", async () => {
    const winProbe = createNativeSystemProbe({ platform: "win32" });
    const snap = await winProbe.sample({ enableGpu: false });
    expect(snap.platform).toBe("win32");
    expect(snap.memory.totalBytes).toBeGreaterThan(0);
    expect(snap.hostname).toBeUndefined();
  });

  it("prevents raw error leakage on 500 and enforces no-store on custom authorize Responses", async () => {
    const secretError = new Error("SECRET_API_KEY=/etc/shadow/boom");
    const sampler = { sample: vi.fn(async () => { throw secretError; }) };
    const onError = vi.fn();

    const errorHandler = createSystemHandler({ sampler, onError });
    const res500 = await errorHandler(new Request("http://local/api/system"));
    expect(res500.status).toBe(500);
    expect(res500.headers.get("cache-control")).toContain("no-store");
    const bodyText = await res500.text();
    expect(bodyText).not.toContain("SECRET_API_KEY");
    expect(bodyText).not.toContain("/etc/shadow");
    expect(onError).toHaveBeenCalledWith(secretError);

    const customAuthHandler = createSystemHandler({
      sampler,
      authorize: () => new Response("Forbidden", { status: 403 }),
    });
    const res403 = await customAuthHandler(new Request("http://local/api/system"));
    expect(res403.status).toBe(403);
    expect(res403.headers.get("cache-control")).toContain("no-store");

    const sseAuthHandler = createSystemSSEHandler({
      sampler,
      authorize: () => new Response("Denied", { status: 403 }),
    });
    const sse403 = await sseAuthHandler(new Request("http://local/api/system/stream"));
    expect(sse403.status).toBe(403);
    expect(sse403.headers.get("cache-control")).toContain("no-store");
  });

  it("isolates individual caller AbortSignal from other coalesced sampler callers", async () => {
    let resolveProbe!: (snap: SystemSnapshot) => void;
    const probe: SystemProbe = {
      sample: vi.fn(
        () =>
          new Promise<SystemSnapshot>((resolve) => {
            resolveProbe = resolve;
          }),
      ),
    };
    const sampler = createSystemSampler({ probe, minIntervalMs: 1000 });
    const ac1 = new AbortController();

    const p1 = sampler.sample(ac1.signal);
    const p2 = sampler.sample();

    ac1.abort();
    await expect(p1).rejects.toThrow();

    const expected = makeSnapshot(99_000, 60);
    resolveProbe(expected);
    expect(await p2).toEqual(expected);
    expect(probe.sample).toHaveBeenCalledTimes(1);
  });

  it("cancels response body on !response.ok and binds default globalThis.fetch receiver", async () => {
    const cancelSpy = vi.fn();
    let boundToGlobalThis = false;
    const strictFetch = function (this: unknown): Promise<Response> {
      boundToGlobalThis = this === globalThis;
      if (!boundToGlobalThis) {
        return Promise.reject(new TypeError("Illegal invocation"));
      }
      return Promise.resolve(
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(encoder.encode("error payload"));
            },
            cancel: cancelSpy,
          }),
          { status: 503 },
        ),
      );
    };
    vi.stubGlobal("fetch", strictFetch);

    await expect(fetchSystemSnapshot("/api/system")).rejects.toThrow(/503/);
    expect(boundToGlobalThis).toBe(true);
    expect(cancelSpy).toHaveBeenCalledTimes(1);

    const cancelSpy2 = vi.fn();
    const strictSseFetch = function (this: unknown): Promise<Response> {
      if (this !== globalThis) {
        return Promise.reject(new TypeError("Illegal invocation"));
      }
      return Promise.resolve(
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(encoder.encode("denied"));
            },
            cancel: cancelSpy2,
          }),
          { status: 502 },
        ),
      );
    };
    vi.stubGlobal("fetch", strictSseFetch);

    const client = sseSystemTelemetryClient("/api/system/stream", {
      snapshotEndpoint: "/api/system",
    });
    await expect(client.snapshot()).rejects.toThrow(/502/);
    expect(cancelSpy2).toHaveBeenCalledTimes(1);
  });

  it("skips empty or whitespace-only Linux thermal files instead of reporting 0°C", async () => {
    const files = new Map<string, string>([
      ["/proc/stat", "cpu  100 0 50 850 0 0 0 0\ncpu0 50 0 25 425 0 0 0 0\n"],
      ["/proc/meminfo", "MemTotal: 8000000 kB\nMemFree: 2000000 kB\nMemAvailable: 4000000 kB\n"],
      ["/proc/mounts", ""],
      ["/proc/diskstats", ""],
      ["/sys/class/thermal/thermal_zone0/type", "x86_pkg_temp\n"],
      ["/sys/class/thermal/thermal_zone0/temp", "   \n"],
    ]);

    const probeEmptyOnly = createNativeSystemProbe({
      platform: "linux",
      execFile: vi.fn().mockRejectedValue(Object.assign(new Error("ENOENT"), { code: "ENOENT" })) as never,
      readdir: async () => ["thermal_zone0"],
      readFile: async (path) => {
        const content = files.get(path);
        if (content === undefined) throw new Error(`ENOENT ${path}`);
        return content;
      },
      statfs: async () => ({ bsize: 4096, blocks: 1000, bfree: 400, bavail: 350 }),
    });

    const snapEmpty = await probeEmptyOnly.sample({ enableGpu: false });
    expect(snapEmpty.cpu.temperatureC).toBeUndefined();

    files.set("/sys/class/thermal/thermal_zone1/type", "acpitz\n");
    files.set("/sys/class/thermal/thermal_zone1/temp", "48000\n");

    const probeWithFallback = createNativeSystemProbe({
      platform: "linux",
      execFile: vi.fn().mockRejectedValue(Object.assign(new Error("ENOENT"), { code: "ENOENT" })) as never,
      readdir: async () => ["thermal_zone0", "thermal_zone1"],
      readFile: async (path) => {
        const content = files.get(path);
        if (content === undefined) throw new Error(`ENOENT ${path}`);
        return content;
      },
      statfs: async () => ({ bsize: 4096, blocks: 1000, bfree: 400, bavail: 350 }),
    });

    const snapFallback = await probeWithFallback.sample({ enableGpu: false });
    expect(snapFallback.cpu.temperatureC).toBe(48);
  });

  it("ignores Object.prototype keys in Linux diskstats lookup", async () => {
    const files = new Map<string, string>([
      ["/proc/stat", "cpu  100 0 50 850 0 0 0 0\n"],
      ["/proc/meminfo", "MemTotal: 8000000 kB\nMemFree: 2000000 kB\nMemAvailable: 4000000 kB\n"],
      ["/proc/mounts", "/dev/toString /data ext4 rw 0 0\n"],
      ["/proc/diskstats", " 259 0 nvme0n1 1000 0 20000 0 500 0 10000 0 0 0 0\n"],
    ]);
    let nowMs = 10_000;
    const probe = createNativeSystemProbe({
      platform: "linux",
      now: () => nowMs,
      readdir: async () => [],
      readFile: async (path) => {
        const content = files.get(path);
        if (content === undefined) throw new Error(`ENOENT ${path}`);
        return content;
      },
      statfs: async () => ({ bsize: 4096, blocks: 1000, bfree: 400, bavail: 350 }),
    });

    await probe.sample({ enableGpu: false });
    nowMs += 2000;
    const second = await probe.sample({ enableGpu: false });
    expect(second.disks).toHaveLength(1);
    expect(second.disks[0]?.readBytesPerSec).toBeUndefined();
    expect(second.disks[0]?.writeBytesPerSec).toBeUndefined();
    expect(second.disks[0]?.iops).toBeUndefined();
  });

  it("rejects cleanly when probe.sample({ signal }) is pre-aborted or aborted mid-flight", async () => {
    const preAborted = new AbortController();
    const preReason = new Error("pre-aborted");
    preAborted.abort(preReason);

    const execFileSpy = vi.fn<ExecFileLike>();
    const readFileSpy = vi.fn(async () => "");
    const linuxProbe = createNativeSystemProbe({
      platform: "linux",
      execFile: execFileSpy,
      readFile: readFileSpy,
    });
    await expect(linuxProbe.sample({ signal: preAborted.signal })).rejects.toBe(preReason);
    expect(execFileSpy).not.toHaveBeenCalled();
    expect(readFileSpy).not.toHaveBeenCalled();

    // Mid-flight abort during GPU + macOS execFile should reject instead of returning empty telemetry
    const midAc = new AbortController();
    const midReason = new Error("mid-flight-abort");
    const hangingExec: ExecFileLike = (_file, _args, opts) =>
      new Promise((_resolve, reject) => {
        const onAbort = () => reject(opts.signal?.reason ?? new DOMException("Aborted", "AbortError"));
        if (opts.signal?.aborted) {
          onAbort();
          return;
        }
        opts.signal?.addEventListener("abort", onAbort, { once: true });
      });

    const darwinProbe = createNativeSystemProbe({
      platform: "darwin",
      execFile: hangingExec,
    });
    const pendingDarwin = darwinProbe.sample({ enableGpu: true, signal: midAc.signal });
    midAc.abort(midReason);
    await expect(pendingDarwin).rejects.toBe(midReason);

    // Mid-flight abort during Linux readFile should also reject cleanly
    const linuxMidAc = new AbortController();
    const linuxMidReason = new Error("linux-abort");
    const slowLinuxProbe = createNativeSystemProbe({
      platform: "linux",
      readFile: () => new Promise<string>(() => {}),
    });
    const pendingLinux = slowLinuxProbe.sample({ enableGpu: false, signal: linuxMidAc.signal });
    linuxMidAc.abort(linuxMidReason);
    await expect(pendingLinux).rejects.toBe(linuxMidReason);
  });

  it("emits heartbeatMs comment frames and aborts sampler on reader.cancel()-only SSE teardown", async () => {
    const snap = makeSnapshot(77_000, 22);
    const heartbeatHandler = createSystemSSEHandler({
      sampler: { sample: vi.fn(async () => snap) },
      intervalMs: 5000,
      heartbeatMs: 25,
    });

    const hbRes = await heartbeatHandler(new Request("http://local/api/system/stream"));
    const hbReader = hbRes.body!.getReader();
    const decoder = new TextDecoder();

    const first = await hbReader.read();
    expect(first.done).toBe(false);
    expect(decoder.decode(first.value)).toContain("event: snapshot");

    const hbChunk = await hbReader.read();
    expect(hbChunk.done).toBe(false);
    expect(decoder.decode(hbChunk.value)).toBe(": ping\n\n");
    await hbReader.cancel();

    // reader.cancel() without req.signal abort must abort the signal passed to sampler.sample
    let receivedSignal: AbortSignal | undefined;
    const onError = vi.fn();
    const hangingSampler = {
      sample: vi.fn(
        (signal?: AbortSignal) =>
          new Promise<SystemSnapshot>((_resolve, reject) => {
            receivedSignal = signal;
            signal?.addEventListener(
              "abort",
              () => reject(signal.reason ?? new DOMException("Aborted", "AbortError")),
              { once: true },
            );
          }),
      ),
    };

    const cancelOnlyHandler = createSystemSSEHandler({
      sampler: hangingSampler,
      intervalMs: 25,
      heartbeatMs: 0,
      onError,
    });
    const cancelRes = await cancelOnlyHandler(new Request("http://local/api/system/stream"));
    const cancelReader = cancelRes.body!.getReader();
    await Promise.resolve();
    expect(receivedSignal).toBeDefined();
    expect(receivedSignal?.aborted).toBe(false);

    await cancelReader.cancel();
    expect(receivedSignal?.aborted).toBe(true);

    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(hangingSampler.sample).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
  });

  it("rejects parseMacOsIostat column mismatches and omits unsplit macOS disk byte throughput", async () => {
    expect(
      parseMacOsIostat(
        [
          "              disk0               cpu    load average",
          "    KB/t  tps  MB/s  us sy id   1m   5m   15m",
          "   32.00  200  6.25  18  7 75",
        ].join("\n"),
      ),
    ).toEqual({});

    expect(
      parseMacOsIostat(
        [
          "              disk0               cpu",
          "    KB/t  tps  MB/s  us sy id",
          "   32.00  200  6.25  18  7 75  1.2",
        ].join("\n"),
      ),
    ).toEqual({});

    const execFileMock = vi.fn<ExecFileLike>(async (file) => {
      if (file === "sysctl") return { stdout: "hw.memsize: 17179869184\n", stderr: "" };
      if (file === "vm_stat") return { stdout: "Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages active: 1000.\n", stderr: "" };
      if (file === "df") return { stdout: "Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/disk3s1 1000 400 600 40% /\n", stderr: "" };
      if (file === "iostat") return { stdout: " disk0 cpu\n KB/t tps MB/s us sy id\n 16 100 12.5 10 5 85\n", stderr: "" };
      throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
    });

    const darwinProbe = createNativeSystemProbe({ platform: "darwin", execFile: execFileMock });
    const cpusSpy = vi.spyOn(os, "cpus");
    cpusSpy.mockReturnValueOnce([
      { model: "Apple M3", speed: 3000, times: { user: 100, nice: 0, sys: 0, idle: 900, irq: 0 } },
      { model: "Apple M3", speed: 3000, times: { user: 500, nice: 0, sys: 0, idle: 500, irq: 0 } },
    ]);
    const snap1 = await darwinProbe.sample({ enableGpu: false });
    expect(snap1.disks[0]?.iops).toBe(100);
    expect(snap1.disks[0]?.readBytesPerSec).toBeUndefined();
    expect(snap1.disks[0]?.writeBytesPerSec).toBeUndefined();
    expect(snap1.cpu.cores).toEqual([10, 50]);

    cpusSpy.mockReturnValueOnce([
      { model: "Apple M3", speed: 3000, times: { user: 180, nice: 0, sys: 0, idle: 920, irq: 0 } },
      { model: "Apple M3", speed: 3000, times: { user: 520, nice: 0, sys: 0, idle: 580, irq: 0 } },
    ]);
    const snap2 = await darwinProbe.sample({ enableGpu: false });
    expect(snap2.cpu.cores).toEqual([80, 20]);
  });

  it("drops SSE frames under backpressure when consumer stops reading and resumes when drained", async () => {
    let seq = 0;
    const handler = createSystemSSEHandler({
      sampler: {
        sample: vi.fn(async () => {
          seq += 1;
          return makeSnapshot(seq * 1000, seq * 5);
        }),
      },
      intervalMs: 15,
      heartbeatMs: 15,
    });

    const res = await handler(new Request("http://local/api/system/stream"));
    // Wait several intervals without reading so desiredSize hits 0 and frames are dropped
    await new Promise((resolve) => setTimeout(resolve, 90));
    expect(seq).toBeGreaterThanOrEqual(3);

    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    // First read drains the single buffered initial chunk (seq=1)
    const first = await reader.read();
    expect(first.done).toBe(false);
    expect(decoder.decode(first.value)).toContain('"timestamp":1000');

    // Subsequent read receives a fresh post-drain snapshot (dropped intermediate frames aren't queued)
    let nextText = "";
    for (let i = 0; i < 3; i += 1) {
      const chunk = await reader.read();
      if (chunk.done) break;
      nextText = decoder.decode(chunk.value);
      if (nextText.includes("event: snapshot")) break;
    }
    expect(nextText).toContain("event: snapshot");
    expect(nextText).not.toContain('"timestamp":2000');
    await reader.cancel();
  });

  it("isolates default GPU ENOENT caches per execFile and invalidates on backward clock jumps", async () => {
    const missingExecA = vi
      .fn<ExecFileLike>()
      .mockRejectedValue(Object.assign(new Error("ENOENT"), { code: "ENOENT" }));
    const missingExecB = vi
      .fn<ExecFileLike>()
      .mockRejectedValue(Object.assign(new Error("ENOENT"), { code: "ENOENT" }));

    await probeGpus(missingExecA, 500_000);
    expect(missingExecA).toHaveBeenCalledTimes(2);

    // Distinct execFile function must not share missingExecA's default ENOENT cache
    await probeGpus(missingExecB, 500_000);
    expect(missingExecB).toHaveBeenCalledTimes(2);

    // Backward clock jump exceeding TTL must invalidate stale cache entry
    await probeGpus(missingExecA, 100_000);
    expect(missingExecA).toHaveBeenCalledTimes(4);
  });
});
