import { describe, expect, it } from "vitest";
import { createSystemSampler } from "../../src/system/server/index.js";
import { createNativeSystemProbe, createNativeSystemSampler } from "../../src/system/native/index.js";

describe("createSystemSampler probe requirement", () => {
  it("throws a TypeError with a migration hint when no probe is given", () => {
    expect(() => createSystemSampler(undefined as never)).toThrow(TypeError);
    expect(() => createSystemSampler({} as never)).toThrow(
      'createSystemSampler requires a probe. On Node/Bun/Deno use createNativeSystemSampler() from "@pelen/kit/system/native"; on edge runtimes pass a custom SystemProbe.',
    );
  });
});

describe("@pelen/kit/system/native", () => {
  it("samples through the native probe with injected deps", async () => {
    const sampler = createNativeSystemSampler({ minIntervalMs: 0, enableGpu: false, deps: { platform: "win32" } });
    const snapshot = await sampler.sample();
    expect(snapshot.platform).toBe("win32");
    expect(snapshot.memory.totalBytes).toBeGreaterThan(0);
  });

  it("still exports createNativeSystemProbe", async () => {
    const snapshot = await createNativeSystemProbe({ platform: "win32" }).sample({ enableGpu: false });
    expect(snapshot.hostname).toBeUndefined();
  });
});
