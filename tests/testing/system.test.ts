import { describe, expect, it } from "vitest";

import { createSystemSampler } from "../../src/system/server/sampler.js";
import { TEST_EPOCH_MS, testClock } from "../../src/testing/clock.js";
import { PelenScriptError } from "../../src/testing/errors.js";
import { scriptedSystemProbe, systemSnapshot } from "../../src/testing/system.js";

describe("systemSnapshot", () => {
  it("builds a deterministic fixture with nested overrides", () => {
    const snapshot = systemSnapshot({ platform: "darwin", cpu: { usagePercent: 90 }, memory: { usedBytes: 1 } });
    expect(snapshot).toMatchObject({ timestamp: TEST_EPOCH_MS, platform: "darwin", uptimeSec: 3_600, gpus: [], disks: [] });
    expect(snapshot.cpu).toEqual({ usagePercent: 90, cores: [20, 30], loadAvg: [0.5, 0.4, 0.3] });
    expect(snapshot.memory).toEqual({
      totalBytes: 8 * 1024 ** 3,
      usedBytes: 1,
      freeBytes: 4 * 1024 ** 3,
      cachedBytes: 1024 ** 3,
      swapTotalBytes: 0,
      swapUsedBytes: 0,
    });
    expect(systemSnapshot()).not.toBe(systemSnapshot());
  });
});

describe("scriptedSystemProbe", () => {
  it("replays snapshots, records options without the signal, and repeats the last", async () => {
    const probe = scriptedSystemProbe([systemSnapshot({ uptimeSec: 1 }), systemSnapshot({ uptimeSec: 2 })]);
    const controller = new AbortController();
    await expect(probe.sample({ enableGpu: false, signal: controller.signal })).resolves.toMatchObject({ uptimeSec: 1 });
    await expect(probe.sample()).resolves.toMatchObject({ uptimeSec: 2 });
    await expect(probe.sample()).resolves.toMatchObject({ uptimeSec: 2 });
    expect(probe.calls).toEqual([
      { index: 0, options: { enableGpu: false } },
      { index: 1, options: {} },
      { index: 2, options: {} },
    ]);
    expect(probe.remaining).toBe(0);
  });

  it("rejects scripted errors and exhausted scripts", async () => {
    const probe = scriptedSystemProbe([new Error("probe down")], { whenExhausted: "throw" });
    await expect(probe.sample()).rejects.toThrow("probe down");
    await expect(probe.sample()).rejects.toBeInstanceOf(PelenScriptError);
    await expect(scriptedSystemProbe([]).sample()).rejects.toBeInstanceOf(PelenScriptError);
  });

  it("drives createSystemSampler deterministically with a Test Clock", async () => {
    const clock = testClock();
    const probe = scriptedSystemProbe((call) => systemSnapshot({ timestamp: clock.now(), uptimeSec: call.index }));
    const sampler = createSystemSampler({ probe, now: clock.now, minIntervalMs: 1_000 });
    const first = await sampler.sample();
    clock.advance(999);
    await expect(sampler.sample()).resolves.toEqual(first);
    clock.advance(1);
    await expect(sampler.sample()).resolves.toMatchObject({ uptimeSec: 1, timestamp: TEST_EPOCH_MS + 1_000 });
    expect(probe.calls).toEqual([
      { index: 0, options: { includeHostname: false, enableGpu: true } },
      { index: 1, options: { includeHostname: false, enableGpu: true } },
    ]);
  });
});
