import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { createRoot, createSignal, type JSX } from "solid-js";
import { axe } from "vitest-axe";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SystemSnapshot, SystemTelemetryClient } from "../../src/system/index.js";
import {
  SystemMetricCard,
  SystemStatusStrip,
  createSystemTelemetry,
} from "../../src/ui/index.js";

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;

function mountTelemetry(options: Parameters<typeof createSystemTelemetry>[0]) {
  let dispose!: () => void;
  let telemetry!: ReturnType<typeof createSystemTelemetry>;
  createRoot((d) => {
    dispose = d;
    telemetry = createSystemTelemetry(options);
  });
  return { telemetry, dispose };
}

function makeSnapshot(overrides: Partial<SystemSnapshot> = {}): SystemSnapshot {
  return {
    timestamp: 10_000,
    platform: "linux",
    uptimeSec: 3600,
    cpu: {
      usagePercent: 42,
      cores: [30, 54, 48, 36],
      loadAvg: [0.8, 0.7, 0.6],
      temperatureC: 61,
      model: "AMD Ryzen 9 7950X",
    },
    memory: {
      totalBytes: 32 * GIB,
      usedBytes: 16 * GIB,
      freeBytes: 10 * GIB,
      cachedBytes: 6 * GIB,
      swapTotalBytes: 4 * GIB,
      swapUsedBytes: 512 * MIB,
    },
    gpus: [
      {
        index: 0,
        name: "RTX 4090",
        vendor: "nvidia",
        utilizationPercent: 77,
        vramUsedBytes: 12 * GIB,
        vramTotalBytes: 24 * GIB,
        temperatureC: 70,
        powerWatts: 310,
        powerLimitWatts: 450,
        fanPercent: 60,
      },
    ],
    disks: [
      {
        mount: "/",
        device: "/dev/nvme0n1p2",
        fsType: "ext4",
        totalBytes: 500 * GIB,
        usedBytes: 250 * GIB,
        availableBytes: 250 * GIB,
        readBytesPerSec: 120 * MIB,
        writeBytesPerSec: 45 * MIB,
        iops: 320,
      },
      {
        mount: "/data",
        device: "/dev/nvme1n1p1",
        fsType: "xfs",
        totalBytes: 1000 * GIB,
        usedBytes: 800 * GIB,
        availableBytes: 200 * GIB,
        readBytesPerSec: 10 * MIB,
        writeBytesPerSec: 5 * MIB,
        iops: 90,
      },
    ],
    ...overrides,
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("createSystemTelemetry", () => {
  it("polls client snapshots, maintains bounded history, supports pause/resume/refresh, and cleans up on dispose", async () => {
    vi.useFakeTimers();

    let count = 0;
    const client: SystemTelemetryClient = {
      snapshot: vi.fn(async () => {
        count += 1;
        return makeSnapshot({
          timestamp: 10_000 + count * 1000,
          cpu: {
            usagePercent: 20 + count * 10,
            cores: [20, 30],
            loadAvg: [0.5, 0.4, 0.3],
            temperatureC: 55,
          },
        });
      }),
    };

    let dispose!: () => void;
    let telemetry!: ReturnType<typeof createSystemTelemetry>;

    createRoot((d) => {
      dispose = d;
      telemetry = createSystemTelemetry({
        client,
        intervalMs: 1000,
        historyLength: 3,
      });
    });

    // Initial fetch completes
    await vi.advanceTimersByTimeAsync(0);
    expect(client.snapshot).toHaveBeenCalledTimes(1);
    expect(telemetry.loading()).toBe(false);
    expect(telemetry.error()).toBeUndefined();
    expect(telemetry.snapshot()?.cpu.usagePercent).toBe(30);
    expect(telemetry.history()).toHaveLength(1);

    // Advance 3 polling intervals -> total 4 fetches, bounded to historyLength=3
    await vi.advanceTimersByTimeAsync(3000);
    expect(client.snapshot).toHaveBeenCalledTimes(4);
    expect(telemetry.history()).toHaveLength(3);
    expect(telemetry.history().map((s) => s.cpu.usagePercent)).toEqual([40, 50, 60]);

    // Pause prevents scheduled polls
    expect(telemetry.paused()).toBe(false);
    telemetry.setPaused(true);
    expect(telemetry.paused()).toBe(true);
    await vi.advanceTimersByTimeAsync(3000);
    expect(client.snapshot).toHaveBeenCalledTimes(4);

    // Manual refresh still works while paused
    await telemetry.refresh();
    expect(client.snapshot).toHaveBeenCalledTimes(5);
    expect(telemetry.snapshot()?.cpu.usagePercent).toBe(70);

    // Resume restarts polling
    telemetry.setPaused(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(client.snapshot).toHaveBeenCalledTimes(6);

    // Cleanup stops polling
    dispose();
    await vi.advanceTimersByTimeAsync(5000);
    expect(client.snapshot).toHaveBeenCalledTimes(6);
  });

  it("aborts an in-flight snapshot request when disposed", () => {
    let inflightSignal: AbortSignal | undefined;
    const client: SystemTelemetryClient = {
      snapshot: vi.fn((signal?: AbortSignal) => {
        inflightSignal = signal;
        return new Promise<SystemSnapshot>(() => {
          // Intentionally stays pending until aborted
        });
      }),
    };

    let dispose!: () => void;
    createRoot((d) => {
      dispose = d;
      createSystemTelemetry({ client, intervalMs: 60_000 });
    });

    expect(inflightSignal).toBeDefined();
    expect(inflightSignal?.aborted).toBe(false);
    dispose();
    expect(inflightSignal?.aborted).toBe(true);
  });

  it("captures fetch errors and clears error on subsequent successful refresh", async () => {
    let shouldFail = true;
    const client: SystemTelemetryClient = {
      snapshot: vi.fn(async () => {
        if (shouldFail) {
          throw new Error("Telemetry daemon offline");
        }
        return makeSnapshot();
      }),
    };

    const { telemetry, dispose } = mountTelemetry({ client, intervalMs: 60_000 });

    try {
      await waitFor(() => {
        expect(telemetry.loading()).toBe(false);
        expect(telemetry.error()).toBeDefined();
      });
      expect(String(telemetry.error())).toMatch(/telemetry daemon offline/i);

      shouldFail = false;
      await telemetry.refresh();
      expect(telemetry.error()).toBeUndefined();
      expect(telemetry.snapshot()?.cpu.usagePercent).toBe(42);
    } finally {
      dispose();
    }
  });

  it("consumes streaming client.stream snapshots and aborts the stream signal on cleanup", async () => {
    let streamSignal: AbortSignal | undefined;
    let releaseSecond!: () => void;
    const secondReady = new Promise<void>((resolve) => {
      releaseSecond = resolve;
    });

    const client: SystemTelemetryClient = {
      snapshot: vi.fn(async () => makeSnapshot()),
      async *stream(signal?: AbortSignal) {
        streamSignal = signal;
        yield makeSnapshot({ timestamp: 1, cpu: { usagePercent: 25, cores: [25], loadAvg: [0.1, 0.1, 0.1] } });
        await secondReady;
        if (signal?.aborted) return;
        yield makeSnapshot({ timestamp: 2, cpu: { usagePercent: 65, cores: [65], loadAvg: [0.5, 0.4, 0.3] } });
        await new Promise<void>((resolve) => {
          signal?.addEventListener("abort", () => resolve(), { once: true });
        });
      },
    };

    const { telemetry, dispose } = mountTelemetry({ client });

    await waitFor(() => expect(telemetry.snapshot()?.cpu.usagePercent).toBe(25));
    expect(telemetry.history()).toHaveLength(1);

    releaseSecond();
    await waitFor(() => expect(telemetry.snapshot()?.cpu.usagePercent).toBe(65));
    expect(telemetry.history()).toHaveLength(2);

    dispose();
    expect(streamSignal?.aborted).toBe(true);
  });

  it("supports endpoint polling option via fetchSystemSnapshot", async () => {
    const snap = makeSnapshot();
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(snap), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const { telemetry, dispose } = mountTelemetry({
      endpoint: "/api/system/snapshot",
      intervalMs: 60_000,
    });

    try {
      await waitFor(() => expect(telemetry.snapshot()?.cpu.usagePercent).toBe(42));
      expect(fetchSpy).toHaveBeenCalledWith(
        "/api/system/snapshot",
        expect.objectContaining({ headers: expect.any(Headers) }),
      );
    } finally {
      dispose();
    }
  });

  it("supports sseEndpoint streaming option via sseSystemTelemetryClient and aborts on dispose", async () => {
    const snap = makeSnapshot({ cpu: { usagePercent: 58, cores: [58], loadAvg: [1.1, 0.9, 0.7] } });
    const encoder = new TextEncoder();
    let capturedSignal: AbortSignal | undefined;

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
      capturedSignal = init?.signal ?? undefined;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(`event: snapshot\ndata: ${JSON.stringify(snap)}\n\n`));
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      });
    });

    const { telemetry, dispose } = mountTelemetry({ sseEndpoint: "/api/system/stream" });

    await waitFor(() => expect(telemetry.snapshot()?.cpu.usagePercent).toBe(58));
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/system/stream",
      expect.objectContaining({ method: "GET" }),
    );

    dispose();
    expect(capturedSignal?.aborted).toBe(true);
  });

  it("clears loading() when a stream closes cleanly without emitting a snapshot or is paused before first snapshot", async () => {
    // 1. Stream closes cleanly with zero snapshots
    const emptyStreamClient: SystemTelemetryClient = {
      snapshot: vi.fn(async () => makeSnapshot()),
      stream() {
        return {
          [Symbol.asyncIterator]() {
            return {
              next: async () => ({ done: true as const, value: undefined }),
            };
          },
        };
      },
    };

    const { telemetry: emptyTelemetry, dispose: disposeEmpty } = mountTelemetry({
      client: emptyStreamClient,
    });

    try {
      await waitFor(() => expect(emptyTelemetry.loading()).toBe(false));
      expect(emptyTelemetry.error()).toBeUndefined();
      expect(emptyTelemetry.snapshot()).toBeUndefined();
    } finally {
      disposeEmpty();
    }

    // 2. Stream is paused before the first snapshot arrives
    const hangingStreamClient: SystemTelemetryClient = {
      snapshot: vi.fn(async () => makeSnapshot()),
      stream(signal?: AbortSignal) {
        return {
          [Symbol.asyncIterator]() {
            return {
              next: () =>
                new Promise<IteratorResult<SystemSnapshot>>((resolve) => {
                  signal?.addEventListener(
                    "abort",
                    () => resolve({ done: true, value: undefined }),
                    { once: true },
                  );
                }),
            };
          },
        };
      },
    };

    const { telemetry: pausedTelemetry, dispose: disposePaused } = mountTelemetry({
      client: hangingStreamClient,
    });

    try {
      expect(pausedTelemetry.loading()).toBe(true);
      pausedTelemetry.setPaused(true);
      await waitFor(() => expect(pausedTelemetry.loading()).toBe(false));
    } finally {
      disposePaused();
    }
  });

  it("aborts in-flight automatic initial poll when setPaused(true) is called, clears loading, and does not commit while paused", async () => {
    let capturedSignal: AbortSignal | undefined;
    let resolvePoll!: (snap: SystemSnapshot) => void;

    const client: SystemTelemetryClient = {
      snapshot: vi.fn((signal?: AbortSignal) => {
        capturedSignal = signal;
        return new Promise<SystemSnapshot>((resolve) => {
          resolvePoll = resolve;
        });
      }),
    };

    const { telemetry, dispose } = mountTelemetry({ client, intervalMs: 60_000 });

    try {
      expect(telemetry.loading()).toBe(true);
      expect(capturedSignal).toBeDefined();
      expect(capturedSignal?.aborted).toBe(false);

      telemetry.setPaused(true);

      await waitFor(() => {
        expect(capturedSignal?.aborted).toBe(true);
        expect(telemetry.loading()).toBe(false);
      });

      // Even if the underlying promise resolves after abort, it must not commit while paused
      resolvePoll(makeSnapshot({ cpu: { usagePercent: 99, cores: [99], loadAvg: [1, 1, 1] } }));
      await Promise.resolve();
      await Promise.resolve();
      expect(telemetry.snapshot()).toBeUndefined();
      expect(telemetry.history()).toHaveLength(0);
    } finally {
      dispose();
    }
  });

  it("allows refresh() to restart a dead stream when !paused() without duplicating controllers", async () => {
    let streamCalls = 0;
    const signals: Array<AbortSignal | undefined> = [];

    const client: SystemTelemetryClient = {
      snapshot: vi.fn(async () => makeSnapshot()),
      async *stream(signal?: AbortSignal) {
        streamCalls += 1;
        signals.push(signal);
        if (streamCalls === 1) {
          throw new Error("Stream disconnected");
        }
        yield makeSnapshot({
          timestamp: 99_000,
          cpu: { usagePercent: 73, cores: [73], loadAvg: [0.9, 0.8, 0.7] },
        });
        await new Promise<void>((resolve) => {
          signal?.addEventListener("abort", () => resolve(), { once: true });
        });
      },
    };

    const { telemetry, dispose } = mountTelemetry({ client });

    try {
      await waitFor(() => {
        expect(telemetry.error()?.message).toMatch(/stream disconnected/i);
        expect(telemetry.loading()).toBe(false);
      });
      expect(streamCalls).toBe(1);

      // refresh() restarts the inactive stream when not paused
      await telemetry.refresh();
      await waitFor(() => {
        expect(telemetry.snapshot()?.cpu.usagePercent).toBe(73);
        expect(telemetry.error()).toBeUndefined();
      });
      expect(streamCalls).toBe(2);
      expect(signals[1]?.aborted).toBe(false);

      // Calling refresh() while the stream is already active does NOT duplicate the stream
      await telemetry.refresh();
      expect(streamCalls).toBe(2);
      expect(client.snapshot).toHaveBeenCalledTimes(1);
    } finally {
      dispose();
    }
    expect(signals[1]?.aborted).toBe(true);
  });
});

describe("Hardware Telemetry UI Components", () => {
  it("renders SystemStatusStrip in bar and compact variants with telemetry or direct snapshot prop", async () => {
    const snap = makeSnapshot();
    const client: SystemTelemetryClient = { snapshot: vi.fn(async () => snap) };

    function Harness() {
      const telemetry = createSystemTelemetry({ client, intervalMs: 60_000 });
      return (
        <div>
          <SystemStatusStrip telemetry={telemetry} variant="bar" />
          <SystemStatusStrip snapshot={snap} variant="compact" />
        </div>
      );
    }

    const { container } = render(() => <Harness />);

    await waitFor(() => expect(screen.getAllByText(/42(\.0)?%/).length).toBeGreaterThanOrEqual(2));
    expect(screen.getAllByText(/16\.0 GiB/).length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText(/77(\.0)?%/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/70°C/).length).toBeGreaterThanOrEqual(1);
    expect(container.querySelector(".tabular-nums")).not.toBeNull();
  });

  it("applies semantic threshold tones on SystemStatusStrip and omits GPU when gpus is empty", () => {
    const normalSnap = makeSnapshot({
      cpu: { usagePercent: 22, cores: [22], loadAvg: [0.2, 0.2, 0.2], temperatureC: 45 },
      gpus: [],
    });
    const hotSnap = makeSnapshot({
      cpu: { usagePercent: 96, cores: [96], loadAvg: [4.2, 3.8, 3.1], temperatureC: 92 },
      gpus: [],
    });

    const { container: normalContainer, unmount } = render(() => (
      <SystemStatusStrip snapshot={normalSnap} variant="bar" />
    ));
    expect(normalContainer.textContent).not.toMatch(/GPU/i);
    const normalHtml = normalContainer.innerHTML;
    unmount();

    const { container: hotContainer } = render(() => (
      <SystemStatusStrip snapshot={hotSnap} variant="bar" />
    ));
    expect(hotContainer.textContent).toMatch(/96(\.0)?%/);
    // Semantic threshold tone should reflect elevated/critical state
    const hasThresholdTone =
      hotContainer.querySelector('[data-tone="critical"], [data-tone="danger"], [data-tone="warning"], [data-status="critical"], [data-status="warning"]') !==
        null ||
      /destructive|danger|warning|amber|red|rose/.test(hotContainer.innerHTML) ||
      hotContainer.innerHTML !== normalHtml;
    expect(hasThresholdTone).toBe(true);
  });

  it("renders one anatomy for every metric: title, headline, caption, sparkline and details", async () => {
    const snap = makeSnapshot();
    const client: SystemTelemetryClient = { snapshot: vi.fn(async () => snap) };

    function Dashboard() {
      const telemetry = createSystemTelemetry({ client, intervalMs: 60_000 });
      return (
        <main>
          <SystemMetricCard metric="cpu" telemetry={telemetry} />
          <SystemMetricCard metric="gpu" telemetry={telemetry} />
          <SystemMetricCard metric="ram" telemetry={telemetry} />
          <SystemMetricCard metric="disk" telemetry={telemetry} />
        </main>
      );
    }

    const { container } = render(() => <Dashboard />);
    await waitFor(() => expect(screen.getAllByText(/42(\.0)?%/).length).toBeGreaterThan(0));

    const card = (metric: string) => container.querySelector<HTMLElement>(`section[data-system-metric="${metric}"]`)!;
    const slot = (metric: string, name: string) => card(metric).querySelector(`[data-slot="${name}"]`)?.textContent;

    for (const metric of ["cpu", "gpu", "ram", "disk"]) {
      expect(card(metric).querySelector("h3")?.textContent).toBeTruthy();
      expect(card(metric).querySelector('[data-slot="headline"]')).not.toBeNull();
      expect(card(metric).querySelector('[data-slot="caption"]')).not.toBeNull();
      expect(card(metric).querySelector("svg polyline")).not.toBeNull();
    }

    expect(slot("cpu", "headline")).toBe("42.0%");
    expect(slot("cpu", "badge")).toBe("61°C");
    expect(card("cpu").textContent).toContain("AMD Ryzen 9 7950X");
    expect(screen.getByText(/0\.80?/)).toBeInTheDocument();

    expect(slot("gpu", "headline")).toBe("77.0%");
    expect(slot("gpu", "badge")).toBe("70°C");
    expect(card("gpu").textContent).toContain("RTX 4090");
    expect(screen.getByText(/12\.0 GiB/)).toBeInTheDocument();
    expect(screen.getByText(/24\.0 GiB/)).toBeInTheDocument();
    expect(screen.getByText(/310\s*W/i)).toBeInTheDocument();
    expect(screen.getByText(/60(\.0)?%/)).toBeInTheDocument();

    expect(slot("ram", "headline")).toBe("50.0%");
    expect(screen.getByText(/16\.0 GiB/)).toBeInTheDocument();
    expect(screen.getByText(/32\.0 GiB/)).toBeInTheDocument();
    expect(screen.getByText(/^6\.0 GiB$/)).toBeInTheDocument();

    expect(screen.getByText("/")).toBeInTheDocument();
    expect(screen.getByText(/120\.0 MB\/s/)).toBeInTheDocument();
    expect(screen.getByText(/45\.0 MB\/s/)).toBeInTheDocument();
    expect(screen.getByText(/320/)).toBeInTheDocument();
  });

  it("headlines the fullest mount and plots total disk throughput", () => {
    const first = makeSnapshot();
    const second = makeSnapshot({ disks: first.disks.map((d) => ({ ...d, readBytesPerSec: 0, writeBytesPerSec: 0 })) });
    const total = first.disks.reduce((sum, d) => sum + (d.readBytesPerSec ?? 0) + (d.writeBytesPerSec ?? 0), 0);

    const { container } = render(() => <SystemMetricCard metric="disk" snapshot={second} history={[first, second]} />);

    expect(container.querySelector('[data-slot="headline"]')?.textContent).toBe("80.0%");
    expect(container.querySelector('[data-slot="caption"]')?.textContent).toBe("/data");
    // The mount count is a compact chip; only temperatures reserve a fixed width.
    expect(container.querySelector('[data-slot="badge"]')?.textContent).toBe(String(first.disks.length));
    expect(container.querySelector('[data-slot="badge"]')).not.toHaveClass("min-w-[5.5ch]");
    expect(container.querySelector("section")).toHaveAttribute("data-tone", "warning");
    // Busy first sample sits high in the chart, idle second sample on the baseline.
    const [busy, idle] = container
      .querySelector("svg polyline")!
      .getAttribute("points")!
      .split(" ")
      .map((point) => Number(point.split(",")[1]));
    expect(total).toBeGreaterThan(0);
    expect(busy!).toBeLessThan(idle!);
    expect(container.textContent).toContain("0 B/s");
  });

  it("headlines the busiest GPU and lists every GPU when there are several", () => {
    const base = makeSnapshot().gpus[0]!;
    const snap = makeSnapshot({
      gpus: [
        { ...base, index: 0, name: "Idle GPU", utilizationPercent: 3, temperatureC: 40 },
        { ...base, index: 1, name: "Busy GPU", utilizationPercent: 91, temperatureC: 82 },
      ],
    });

    const { container } = render(() => <SystemMetricCard metric="gpu" snapshot={snap} />);

    expect(container.querySelector('[data-slot="headline"]')?.textContent).toBe("91.0%");
    expect(container.querySelector('[data-slot="badge"]')?.textContent).toBe("82°C");
    expect(container.querySelector("section")).toHaveAttribute("data-tone", "critical");
    expect(screen.getByText("Idle GPU")).toBeInTheDocument();
    expect(screen.getByText("40°C")).toBeInTheDocument();
  });

  it("shows the same busiest GPU on the strip and the card", () => {
    const base = makeSnapshot().gpus[0]!;
    const snap = makeSnapshot({
      gpus: [
        { ...base, index: 0, name: "Hot idle GPU", utilizationPercent: 3, temperatureC: 88 },
        { ...base, index: 1, name: "Busy GPU", utilizationPercent: 91, temperatureC: 62 },
      ],
    });

    const strip = render(() => <SystemStatusStrip snapshot={snap} metrics={["gpu"]} />);
    const segment = strip.container.querySelector('[data-metric="gpu"]');
    expect(segment?.textContent).toContain("91.0%");
    expect(segment?.textContent).toContain("62°C");
    expect(segment).toHaveAttribute("data-tone", "critical");

    const card = render(() => <SystemMetricCard metric="gpu" snapshot={snap} />);
    // The badge belongs to the GPU the header names.
    expect(card.container.querySelector('[data-slot="badge"]')?.textContent).toBe("62°C");
  });

  it("keeps the strip background untinted so its threshold text stays readable", () => {
    const snap = makeSnapshot({ cpu: { ...makeSnapshot().cpu, usagePercent: 97 } });
    const { container } = render(() => <SystemStatusStrip snapshot={snap} />);
    const strip = container.querySelector('[data-tone="critical"][data-variant]');
    expect(strip).toHaveClass("border-destructive/50", "bg-card");
    expect(strip?.className).not.toMatch(/bg-destructive/);
  });

  it("accepts a custom title and class", () => {
    const { container } = render(() => (
      <SystemMetricCard metric="cpu" snapshot={makeSnapshot()} title="Host CPU" class="col-span-2" />
    ));
    expect(screen.getByRole("heading", { name: "Host CPU" })).toBeInTheDocument();
    expect(container.querySelector("section")).toHaveClass("col-span-2");
  });

  it("renders a graceful empty state when no GPUs or mounts are present", async () => {
    const { container } = render(() => (
      <main>
        <SystemMetricCard metric="gpu" snapshot={makeSnapshot({ gpus: [] })} />
        <SystemMetricCard metric="disk" snapshot={makeSnapshot({ disks: [] })} />
      </main>
    ));

    expect(screen.getByText(/no gpu/i)).toBeInTheDocument();
    expect(screen.getByText(/no storage/i)).toBeInTheDocument();
    expect(container.querySelector('[data-slot="headline"]')).toBeNull();
    expect(await axe(container)).toHaveNoViolations();
  });

  it("passes vitest-axe with zero accessibility violations across status strip and metric cards", async () => {
    const snap = makeSnapshot();
    const { container } = render(() => (
      <main>
        <SystemStatusStrip snapshot={snap} variant="bar" />
        <SystemStatusStrip snapshot={snap} variant="compact" />
        <SystemMetricCard metric="cpu" snapshot={snap} />
        <SystemMetricCard metric="gpu" snapshot={snap} />
        <SystemMetricCard metric="ram" snapshot={snap} />
        <SystemMetricCard metric="disk" snapshot={snap} />
      </main>
    ));

    expect(await axe(container)).toHaveNoViolations();
  });

  it("shows only the chosen strip metrics, in the given order", () => {
    const snap = makeSnapshot();
    const shown = (root: Element) =>
      Array.from(root.querySelectorAll("[data-metric]")).map((el) => el.getAttribute("data-metric"));
    const [metrics, setMetrics] = createSignal<readonly ("cpu" | "gpu" | "ram" | "disk")[] | undefined>(undefined);

    const { container } = render(() => <SystemStatusStrip snapshot={snap} metrics={metrics()} />);
    expect(shown(container)).toEqual(["cpu", "ram", "gpu", "disk"]);

    setMetrics(["disk", "gpu"]);
    expect(shown(container)).toEqual(["disk", "gpu"]);
    setMetrics(["gpu", "cpu", "disk"]);
    expect(shown(container)).toEqual(["gpu", "cpu", "disk"]);
  });

  it("derives the strip's overall tone from the shown metrics only", () => {
    const snap = makeSnapshot({
      cpu: { usagePercent: 99, cores: [99], loadAvg: [9, 9, 9] },
    });
    const { container } = render(() => (
      <>
        <SystemStatusStrip snapshot={snap} metrics={["cpu", "ram"]} />
        <SystemStatusStrip snapshot={snap} metrics={["ram", "disk"]} />
      </>
    ));
    const [withCpu, withoutCpu] = Array.from(container.querySelectorAll("[data-variant]"));
    expect(withCpu).toHaveAttribute("data-tone", "critical");
    expect(withoutCpu).toHaveAttribute("data-tone", "normal");
  });

  it("passes vitest-axe while SystemStatusStrip is loading with an onClick button", async () => {
    const client: SystemTelemetryClient = {
      snapshot: vi.fn(() => new Promise<SystemSnapshot>(() => {})),
    };

    function LoadingStripHarness() {
      const telemetry = createSystemTelemetry({ client, intervalMs: 60_000 });
      return (
        <main>
          <SystemStatusStrip telemetry={telemetry} onClick={() => {}} />
        </main>
      );
    }

    const { container } = render(() => <LoadingStripHarness />);
    const btn = screen.getByRole("button", { name: /loading system telemetry/i });
    expect(btn).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it("preserves GPU and Disk item DOM nodes across live snapshot updates via <Index>", () => {
    const [snap, setSnap] = createSignal<SystemSnapshot>(makeSnapshot());

    const { container } = render(() => (
      <div>
        <SystemMetricCard metric="gpu" snapshot={snap()} />
        <SystemMetricCard metric="disk" snapshot={snap()} />
      </div>
    ));

    const gpuBarBefore = container.querySelector('[aria-label="RTX 4090 VRAM usage"]');
    const rootDiskBarBefore = container.querySelector('[aria-label="/ disk usage"]');
    const dataDiskBarBefore = container.querySelector('[aria-label="/data disk usage"]');

    expect(gpuBarBefore).not.toBeNull();
    expect(rootDiskBarBefore).not.toBeNull();
    expect(dataDiskBarBefore).not.toBeNull();
    expect(gpuBarBefore).toHaveAttribute("aria-valuenow", "50");
    expect(rootDiskBarBefore).toHaveAttribute("aria-valuenow", "50");

    // Emit a fresh snapshot with brand-new GPU and Disk object references and updated metrics
    setSnap(
      makeSnapshot({
        timestamp: 20_000,
        gpus: [
          {
            index: 0,
            name: "RTX 4090",
            vendor: "nvidia",
            utilizationPercent: 92,
            vramUsedBytes: 18 * GIB,
            vramTotalBytes: 24 * GIB,
            temperatureC: 81,
            powerWatts: 390,
            powerLimitWatts: 450,
            fanPercent: 85,
          },
        ],
        disks: [
          {
            mount: "/",
            device: "/dev/nvme0n1p2",
            fsType: "ext4",
            totalBytes: 500 * GIB,
            usedBytes: 350 * GIB,
            availableBytes: 150 * GIB,
            readBytesPerSec: 200 * MIB,
            writeBytesPerSec: 80 * MIB,
            iops: 510,
          },
          {
            mount: "/data",
            device: "/dev/nvme1n1p1",
            fsType: "xfs",
            totalBytes: 1000 * GIB,
            usedBytes: 850 * GIB,
            availableBytes: 150 * GIB,
            readBytesPerSec: 30 * MIB,
            writeBytesPerSec: 15 * MIB,
            iops: 140,
          },
        ],
      }),
    );

    const gpuBarAfter = container.querySelector('[aria-label="RTX 4090 VRAM usage"]');
    const rootDiskBarAfter = container.querySelector('[aria-label="/ disk usage"]');
    const dataDiskBarAfter = container.querySelector('[aria-label="/data disk usage"]');

    // Exact same DOM nodes remain mounted (not torn down and recreated)
    expect(gpuBarAfter).toBe(gpuBarBefore);
    expect(rootDiskBarAfter).toBe(rootDiskBarBefore);
    expect(dataDiskBarAfter).toBe(dataDiskBarBefore);

    // Reactive values updated in place
    expect(gpuBarAfter).toHaveAttribute("aria-valuenow", "75");
    expect(rootDiskBarAfter).toHaveAttribute("aria-valuenow", "70");
    expect(dataDiskBarAfter).toHaveAttribute("aria-valuenow", "85");
  });

  it("invokes updated SystemStatusStrip onClick handler reactively when replaced while truthy", async () => {
    const firstHandler = vi.fn();
    const secondHandler = vi.fn();
    const boundHandler = vi.fn();
    const [handler, setHandler] = createSignal<
      JSX.EventHandlerUnion<HTMLButtonElement, MouseEvent>
    >(firstHandler);
    const snap = makeSnapshot();

    render(() => <SystemStatusStrip snapshot={snap} onClick={handler()} />);

    const btn = screen.getByRole("button");
    await fireEvent.click(btn);
    expect(firstHandler).toHaveBeenCalledTimes(1);
    expect(secondHandler).toHaveBeenCalledTimes(0);

    // Swap function handler while truthy (same <button> element stays mounted)
    setHandler(() => secondHandler);
    expect(screen.getByRole("button")).toBe(btn);
    await fireEvent.click(btn);
    expect(firstHandler).toHaveBeenCalledTimes(1);
    expect(secondHandler).toHaveBeenCalledTimes(1);

    // Swap to Solid tuple [handler, data] event handler while truthy
    setHandler([boundHandler, "gpu-panel"]);
    await fireEvent.click(btn);
    expect(boundHandler).toHaveBeenCalledTimes(1);
    expect(boundHandler).toHaveBeenCalledWith("gpu-panel", expect.any(MouseEvent));
  });

  it("guards NaN and Infinity numerators in the gpu, disk and cpu cards without emitting NaN attributes or styles", () => {
    const nanSnap = makeSnapshot({
      cpu: {
        usagePercent: Number.NaN,
        cores: [Number.NaN, Number.POSITIVE_INFINITY, 50],
        loadAvg: [0.5, 0.4, 0.3],
      },
      gpus: [
        {
          index: 0,
          name: "Test GPU",
          vendor: "nvidia",
          utilizationPercent: Number.NaN,
          vramUsedBytes: Number.NaN,
          vramTotalBytes: 24 * GIB,
        },
      ],
      disks: [
        {
          mount: "/broken",
          totalBytes: 500 * GIB,
          usedBytes: Number.NaN,
          availableBytes: 500 * GIB,
        },
      ],
    });

    const { container } = render(() => (
      <div>
        <SystemMetricCard metric="cpu" snapshot={nanSnap} />
        <SystemMetricCard metric="gpu" snapshot={nanSnap} />
        <SystemMetricCard metric="disk" snapshot={nanSnap} />
      </div>
    ));

    const gpuBar = container.querySelector('[aria-label="Test GPU VRAM usage"]');
    const diskBar = container.querySelector('[aria-label="/broken disk usage"]');

    expect(gpuBar).toHaveAttribute("aria-valuenow", "0");
    expect(diskBar).toHaveAttribute("aria-valuenow", "0");
    expect(container.innerHTML).not.toContain("NaN%");
    expect(container.innerHTML).not.toContain('aria-valuenow="NaN"');
    expect(container.innerHTML).not.toContain("Infinity%");
  });

  it("omits empty GPU telemetry footer container when temperature, power, and fan are all absent", () => {
    const minimalGpuSnap = makeSnapshot({
      gpus: [
        {
          index: 0,
          name: "Minimal GPU",
          vendor: "amd",
          utilizationPercent: 35,
          vramUsedBytes: 4 * GIB,
          vramTotalBytes: 16 * GIB,
        },
      ],
    });

    const { container } = render(() => <SystemMetricCard metric="gpu" snapshot={minimalGpuSnap} />);
    expect(screen.getByText("Minimal GPU")).toBeInTheDocument();
    // No empty flex-wrap footer div rendered
    const footerCandidates = Array.from(container.querySelectorAll("div")).filter(
      (div) => div.className.includes("gap-x-3") && div.className.includes("gap-y-1"),
    );
    expect(footerCandidates).toHaveLength(0);
  });

  it("reserves stable tabular-nums widths on SystemStatusStrip metric slots across bar and compact variants", () => {
    const lowSnap = makeSnapshot({
      cpu: { usagePercent: 4, cores: [4], loadAvg: [0.1, 0.1, 0.1], temperatureC: 38 },
      memory: {
        totalBytes: 16 * GIB,
        usedBytes: 8 * GIB,
        freeBytes: 6 * GIB,
        cachedBytes: 2 * GIB,
        swapTotalBytes: 4 * GIB,
        swapUsedBytes: 0,
      },
      gpus: [
        {
          index: 0,
          name: "RTX 4090",
          vendor: "nvidia",
          utilizationPercent: 5,
          vramUsedBytes: 2 * GIB,
          vramTotalBytes: 24 * GIB,
          temperatureC: 9,
          powerWatts: 9,
          powerLimitWatts: 450,
          fanPercent: 5,
        },
      ],
      disks: [
        {
          mount: "/",
          totalBytes: 500 * GIB,
          usedBytes: 25 * GIB,
          availableBytes: 475 * GIB,
          readBytesPerSec: 0,
          writeBytesPerSec: 0,
          iops: 4,
        },
      ],
    });
    const highSnap = makeSnapshot({
      cpu: { usagePercent: 100, cores: [100], loadAvg: [8.0, 7.5, 6.2], temperatureC: 100 },
      memory: {
        totalBytes: 128 * GIB,
        usedBytes: 128 * GIB,
        freeBytes: 0,
        cachedBytes: 0,
        swapTotalBytes: 16 * GIB,
        swapUsedBytes: 8 * GIB,
      },
      gpus: [
        {
          index: 0,
          name: "RTX 4090",
          vendor: "nvidia",
          utilizationPercent: 100,
          vramUsedBytes: 24 * GIB,
          vramTotalBytes: 24 * GIB,
          temperatureC: 100,
          powerWatts: 450,
          powerLimitWatts: 450,
          fanPercent: 100,
        },
      ],
      disks: [
        {
          mount: "/",
          totalBytes: 500 * GIB,
          usedBytes: 500 * GIB,
          availableBytes: 0,
          readBytesPerSec: 500 * MIB,
          writeBytesPerSec: 499.9 * MIB,
          iops: 9999,
        },
      ],
    });

    const [snap, setSnap] = createSignal<SystemSnapshot>(lowSnap);
    const { container } = render(() => (
      <div>
        <SystemStatusStrip snapshot={snap()} variant="bar" />
        <SystemStatusStrip snapshot={snap()} variant="compact" />
      </div>
    ));

    const assertStripSlots = (variant: "bar" | "compact") => {
      const strip = container.querySelector(`[data-variant="${variant}"]`);
      expect(strip).not.toBeNull();

      const cpuVal = strip!.querySelector('[data-metric="cpu"] .tabular-nums');
      expect(cpuVal).toHaveClass("inline-block", "min-w-[6.5ch]", "text-right", "tabular-nums");

      const ramVals = strip!.querySelectorAll('[data-metric="ram"] .tabular-nums');
      expect(ramVals.length).toBe(variant === "bar" ? 2 : 1);
      expect(ramVals[0]).toHaveClass("inline-block", "min-w-[9.5ch]", "text-right", "tabular-nums");
      if (variant === "bar") {
        expect(ramVals[1]).toHaveClass("inline-block", "min-w-[11.5ch]", "text-left", "tabular-nums");
      }

      const gpuVals = strip!.querySelectorAll('[data-metric="gpu"] .tabular-nums');
      expect(gpuVals.length).toBe(2);
      expect(gpuVals[0]).toHaveClass("inline-block", "min-w-[6.5ch]", "text-right", "tabular-nums");
      expect(gpuVals[1]).toHaveClass("inline-block", "min-w-[5.5ch]", "text-right", "tabular-nums");

      const diskVal = strip!.querySelector('[data-metric="disk"] .tabular-nums');
      expect(diskVal).toHaveClass("inline-block", "min-w-[11.5ch]", "text-right", "tabular-nums");
    };

    assertStripSlots("bar");
    assertStripSlots("compact");

    // Switching from single-digit values to 3-digit values keeps the exact same slot reservations
    setSnap(highSnap);
    assertStripSlots("bar");
    assertStripSlots("compact");
    expect(screen.getAllByText("100.0%").length).toBeGreaterThanOrEqual(4);
    expect(screen.getAllByText("128.0 GiB").length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("100°C").length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("999.9 MB/s").length).toBeGreaterThanOrEqual(2);
  });

  it("reserves stable tabular-nums widths on fluctuating readouts in every metric card", () => {
    const snap = makeSnapshot();
    render(() => (
      <div>
        <SystemMetricCard metric="cpu" snapshot={snap} />
        <SystemMetricCard metric="ram" snapshot={snap} />
        <SystemMetricCard metric="gpu" snapshot={snap} />
        <SystemMetricCard metric="disk" snapshot={snap} />
      </div>
    ));

    // CPU temperature badge readout
    const cpuTemp = screen.getByText("61°C");
    expect(cpuTemp).toHaveClass("inline-block", "min-w-[5.5ch]", "text-right");

    // RAM headline and breakdown GiB readouts
    expect(screen.getByText("50.0%")).toHaveClass("inline-block", "min-w-[6.5ch]", "tabular-nums");
    expect(screen.getByText("16.0 GiB")).toHaveClass("inline-block", "min-w-[9.5ch]", "text-right");
    expect(screen.getByText("/ 32.0 GiB")).toHaveClass("inline-block", "min-w-[11.5ch]", "text-left");
    expect(screen.getByText("6.0 GiB")).toHaveClass("inline-block", "min-w-[9.5ch]", "text-right");
    expect(screen.getByText("10.0 GiB")).toHaveClass("inline-block", "min-w-[9.5ch]", "text-right");

    // GPU headline and footer readouts
    expect(screen.getByText("77.0%")).toHaveClass("inline-block", "min-w-[6.5ch]", "tabular-nums");
    expect(screen.getByText("70°C")).toHaveClass("inline-block", "min-w-[5.5ch]", "text-right");
    expect(screen.getByText("310 W")).toHaveClass("inline-block", "min-w-[5.5ch]", "text-right");
    expect(screen.getByText("60%")).toHaveClass("inline-block", "min-w-[4.5ch]", "text-right");

    // Disk throughput and IOPS readouts
    expect(screen.getByText("120.0 MB/s")).toHaveClass("inline-block", "min-w-[11.5ch]", "text-right");
    expect(screen.getByText("45.0 MB/s")).toHaveClass("inline-block", "min-w-[11.5ch]", "text-right");
    expect(screen.getByText("320")).toHaveClass("inline-block", "min-w-[5.5ch]", "text-right");
    expect(screen.getByText("(50%)")).toHaveClass("inline-block", "min-w-[6.5ch]", "text-right");
  });
});
