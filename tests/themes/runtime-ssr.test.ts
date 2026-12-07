import { describe, expect, it } from "vitest";

describe("theme runtime without a DOM", () => {
  it("imports without throwing and exposes safe no-DOM operations", async () => {
    const themes = await import("../../src/themes/index.js");
    expect(themes.getTheme()).toEqual({ preference: "system", resolved: "light" });
    expect(() => themes.setTheme("rose-pine")).not.toThrow();
    const unsubscribe = themes.subscribeTheme(() => {});
    expect(unsubscribe).toBeTypeOf("function");
    expect(() => unsubscribe()).not.toThrow();
    const dispose = themes.initTheme();
    expect(dispose).toBeTypeOf("function");
    expect(() => dispose()).not.toThrow();
  });
});
