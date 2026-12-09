import type { SystemSampler } from "@pelen/kit/system/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const { loadPromptFileMock } = vi.hoisted(() => ({
  loadPromptFileMock: vi.fn(),
}));

vi.mock("@pelen/kit/ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@pelen/kit/ai")>();
  return {
    ...actual,
    loadPromptFile: (...args: Parameters<typeof actual.loadPromptFile>) =>
      loadPromptFileMock(...args),
  };
});

import { loadPromptFile as realLoadPromptFile } from "@pelen/kit/ai";
import { createDemoAgent } from "../server/agent.js";

const stubSampler: SystemSampler = {
  sample: async () => ({
    timestamp: Date.now(),
    platform: "linux",
    uptimeSec: 120,
    cpu: { model: "test", usagePercent: 12, loadAvg: [0.1, 0.2, 0.3], cores: [12] },
    memory: {
      totalBytes: 8_000_000_000,
      usedBytes: 2_000_000_000,
      freeBytes: 6_000_000_000,
      cachedBytes: 0,
      swapTotalBytes: 0,
      swapUsedBytes: 0,
    },
    gpus: [],
    disks: [],
  }),
};

describe("createDemoAgent resolveSystemPrompt", () => {
  afterEach(() => {
    loadPromptFileMock.mockReset();
  });

  it("clears cachedPrompt on rejection so subsequent calls retry and cache on success", async () => {
    const actualAi = await vi.importActual<typeof import("@pelen/kit/ai")>("@pelen/kit/ai");
    loadPromptFileMock
      .mockRejectedValueOnce(new Error("EAGAIN transient prompt read failure"))
      .mockImplementation((...args: Parameters<typeof realLoadPromptFile>) =>
        actualAi.loadPromptFile(...args),
      );

    const agent = createDemoAgent({
      appName: "pelen Demo",
      liveMode: false,
      sampler: stubSampler,
    });

    expect(typeof agent.systemPrompt).toBe("function");
    const resolvePrompt = agent.systemPrompt as (ctx: undefined) => Promise<string>;

    // First call rejects with transient error.
    await expect(resolvePrompt(undefined)).rejects.toThrow("EAGAIN transient prompt read failure");
    expect(loadPromptFileMock).toHaveBeenCalledTimes(1);

    // Second call must retry (not return poisoned rejected promise) and succeed.
    const prompt = await resolvePrompt(undefined);
    expect(prompt).toContain("pelen Demo");
    expect(loadPromptFileMock).toHaveBeenCalledTimes(2);

    // Third call reuses the successfully cached prompt without re-reading disk.
    const cached = await resolvePrompt(undefined);
    expect(cached).toBe(prompt);
    expect(loadPromptFileMock).toHaveBeenCalledTimes(2);
  });
});
