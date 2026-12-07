import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import * as root from "../../src/index.js";
import * as ai from "../../src/ai/index.js";

const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as {
  name: string;
  version: string;
};

describe("pelen package rename", () => {
  it("exposes canonical pelen symbols", () => {
    expect(typeof ai.pelen).toBe("function");
    expect(typeof ai.createRouter).toBe("function");
    expect(ai.PELEN_VERSION).toBe(pkg.version);
    expect(pkg.version).toBe("0.2.0");
    expect(pkg.name).toBe("pelen");
    expect(ai.PELEN_USER_AGENT).toBe(`Pelen/${pkg.version}`);
  });

  it("keeps deprecated kerf aliases pointing at pelen symbols", () => {
    expect(ai.kerf).toBe(ai.pelen);
    expect(ai.KERF_VERSION).toBe(ai.PELEN_VERSION);
    expect(ai.KERF_USER_AGENT).toBe(ai.PELEN_USER_AGENT);

    const route = { provider: "openai", model: "gpt-6-luna" };
    expect(new ai.PelenError("timeout")).toBeInstanceOf(ai.KerfError);
    expect(new ai.ModelNotAllowedError(route)).toBeInstanceOf(ai.PelenError);
    expect(new ai.ModelNotAllowedError(route)).toBeInstanceOf(ai.KerfError);
    expect(new ai.RoutesExhaustedError([])).toBeInstanceOf(ai.PelenError);
    expect(new ai.RoutesExhaustedError([])).toBeInstanceOf(ai.KerfError);
  });

  it("root entry re-exports the full pelen/ai surface", () => {
    expect(Object.keys(root).sort()).toEqual(Object.keys(ai).sort());
    expect(root.pelen).toBe(ai.pelen);
  });
});
