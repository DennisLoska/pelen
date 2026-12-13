import { describe, expect, it, vi } from "vitest";
import { createRouter, opencodeGo } from "../../../src/ai/index.js";

describe("router default session", () => {
  it("creates the OpenCode Go default session with globalThis.crypto.randomUUID", () => {
    const spy = vi.spyOn(globalThis.crypto, "randomUUID");
    try {
      createRouter({ providers: [opencodeGo({ defaultModel: "deepseek-v4.1-flash", apiKey: "sk-test-go" })] });
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });
});
