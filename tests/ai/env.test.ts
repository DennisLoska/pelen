import { afterEach, describe, expect, it, vi } from "vitest";
import { detectEnvIn, envAccessDenied, readEnv, withProcessEnvMasked } from "../../src/ai/env.js";
import * as ai from "../../src/ai/index.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("readEnv", () => {
  it("reads trimmed non-empty strings from a record source", () => {
    expect(readEnv("KEY", { KEY: "  value  " })).toBe("value");
    expect(readEnv("KEY", { KEY: "   " })).toBeUndefined();
    expect(readEnv("MISSING", { KEY: "x" })).toBeUndefined();
  });

  it("ignores non-string values such as Workers bindings and prototype members", () => {
    expect(readEnv("KV", { KV: { get: async () => null } })).toBeUndefined();
    expect(readEnv("NUM", { NUM: 42 })).toBeUndefined();
    expect(readEnv("constructor", {})).toBeUndefined();
    expect(readEnv("toString", {})).toBeUndefined();
  });

  it("reads lookup functions and swallows their errors", () => {
    expect(readEnv("A", (name) => (name === "A" ? " a " : undefined))).toBe("a");
    expect(readEnv("A", () => { throw new Error("vault down"); })).toBeUndefined();
  });

  it("treats an explicit source as authoritative", () => {
    vi.stubEnv("PELEN_ENV_TEST", "from-process");
    expect(readEnv("PELEN_ENV_TEST", {})).toBeUndefined();
    expect(readEnv("PELEN_ENV_TEST")).toBe("from-process");
  });

  it("never caches, so rotated secrets are seen", () => {
    const env: Record<string, string> = { KEY: "one" };
    expect(readEnv("KEY", env)).toBe("one");
    env.KEY = "two";
    expect(readEnv("KEY", env)).toBe("two");
    vi.stubEnv("PELEN_ENV_ROTATE", "first");
    expect(readEnv("PELEN_ENV_ROTATE")).toBe("first");
    vi.stubEnv("PELEN_ENV_ROTATE", "second");
    expect(readEnv("PELEN_ENV_ROTATE")).toBe("second");
  });

  it("returns undefined for empty names", () => {
    expect(readEnv("", { "": "x" })).toBeUndefined();
  });

  it("is exported from @pelen/kit/ai", () => {
    expect(ai.readEnv).toBe(readEnv);
  });
});

describe("runtime env detection", () => {
  it("prefers Deno.env, then process.env, then Bun.env", () => {
    const globals = {
      Deno: { env: { get: (name: string) => (name === "SHARED" || name === "ONLY_DENO" ? "deno" : undefined) } },
      process: { env: { SHARED: "process", ONLY_PROCESS: "process" } },
      Bun: { env: { SHARED: "bun", ONLY_BUN: " bun " } },
    };
    expect(detectEnvIn(globals, "SHARED")).toBe("deno");
    expect(detectEnvIn(globals, "ONLY_DENO")).toBe("deno");
    expect(detectEnvIn(globals, "ONLY_PROCESS")).toBe("process");
    expect(detectEnvIn(globals, "ONLY_BUN")).toBe("bun");
  });

  it("returns undefined and remembers the denial when Deno.env.get throws", () => {
    const notCapable = Object.assign(new Error("Requires env access to \"PELEN_DENIED\""), { name: "NotCapable" });
    const globals = { Deno: { env: { get: () => { throw notCapable; } } } };
    expect(detectEnvIn(globals, "PELEN_DENIED")).toBeUndefined();
    expect(envAccessDenied("PELEN_DENIED")).toBe(true);
    expect(envAccessDenied("PELEN_NOT_DENIED")).toBe(false);
  });

  it("survives throwing process.env proxies and missing globals", () => {
    const hostile = { process: { env: new Proxy({}, { get: () => { throw new Error("denied"); } }) } };
    expect(detectEnvIn(hostile, "ANY")).toBeUndefined();
    expect(detectEnvIn({}, "PATH")).toBeUndefined();
  });
});

describe("withProcessEnvMasked", () => {
  it("hides the variable during fn and restores it afterwards", () => {
    vi.stubEnv("PELEN_MASK_TEST", "secret");
    expect(withProcessEnvMasked("PELEN_MASK_TEST", () => process.env.PELEN_MASK_TEST)).toBeUndefined();
    expect(process.env.PELEN_MASK_TEST).toBe("secret");
  });

  it("restores the variable when fn throws", () => {
    vi.stubEnv("PELEN_MASK_TEST", "secret");
    expect(() => withProcessEnvMasked("PELEN_MASK_TEST", () => { throw new Error("boom"); })).toThrow("boom");
    expect(process.env.PELEN_MASK_TEST).toBe("secret");
  });

  it("leaves absent variables absent and returns fn's value", () => {
    delete process.env.PELEN_MASK_ABSENT;
    expect(withProcessEnvMasked("PELEN_MASK_ABSENT", () => 42)).toBe(42);
    expect(Object.hasOwn(process.env, "PELEN_MASK_ABSENT")).toBe(false);
  });
});
