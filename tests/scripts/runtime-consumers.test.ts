import vm from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EDGE_CONDITION_SETS,
  NODE_ONLY_GLOBALS,
  createSandboxTimers,
  createWebGlobalsContext,
  prefixError,
  withDeadline,
} from "../../scripts/lib/runtime-consumers.mjs";

afterEach(() => {
  vi.useRealTimers();
});

describe("withDeadline", () => {
  it("resolves with the work's value and clears its timer", async () => {
    vi.useFakeTimers();
    await expect(withDeadline(async () => "done", 1_000, "late")).resolves.toBe("done");
    expect(vi.getTimerCount()).toBe(0);
  });
  it("rejects with the message once the deadline passes", async () => {
    vi.useFakeTimers();
    const pending = withDeadline(() => new Promise(() => {}), 1_000, "Edge workerd: timed out");
    const assertion = expect(pending).rejects.toThrow("Edge workerd: timed out");
    await vi.advanceTimersByTimeAsync(1_000);
    await assertion;
    expect(vi.getTimerCount()).toBe(0);
  });
  it("propagates the work's own rejection (sync or async) and clears its timer", async () => {
    vi.useFakeTimers();
    await expect(withDeadline(() => Promise.reject(new Error("boom")), 1_000, "late")).rejects.toThrow("boom");
    await expect(
      withDeadline(() => {
        throw new Error("sync boom");
      }, 1_000, "late"),
    ).rejects.toThrow("sync boom");
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("prefixError", () => {
  it("prefixes the message and keeps the original as cause", () => {
    const cause = new TypeError("bad");
    const error = prefixError("Edge workerd", cause);
    expect(error.message).toBe("Edge workerd: bad");
    expect(error.cause).toBe(cause);
  });
  it("does not double-prefix and stringifies non-errors", () => {
    expect(prefixError("Edge workerd", new Error("Edge workerd: smoke failed")).message).toBe("Edge workerd: smoke failed");
    expect(prefixError("Edge workerd", "plain").message).toBe("Edge workerd: plain");
  });
});

describe("createSandboxTimers", () => {
  it("returns numeric ids that clear interchangeably and dispose pending timers", () => {
    vi.useFakeTimers();
    const timers = createSandboxTimers();
    const calls: string[] = [];
    const timeout = timers.setTimeout(() => calls.push("timeout"), 10);
    const interval = timers.setInterval(() => calls.push("interval"), 10);
    const cleared = timers.setTimeout(() => calls.push("cleared"), 10);
    expect([typeof timeout, typeof interval]).toEqual(["number", "number"]);
    expect(new Set([timeout, interval, cleared]).size).toBe(3);
    timers.clearInterval(cleared);
    vi.advanceTimersByTime(25);
    expect(calls).toEqual(["timeout", "interval", "interval"]);
    timers.clearTimeout(interval);
    vi.advanceTimersByTime(20);
    expect(calls).toHaveLength(3);
    timers.setInterval(() => calls.push("leftover"), 10);
    timers.dispose();
    vi.advanceTimersByTime(50);
    expect(calls).toHaveLength(3);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("forwards extra arguments and rejects string callbacks", () => {
    vi.useFakeTimers();
    const timers = createSandboxTimers();
    const seen: unknown[] = [];
    timers.setTimeout((a: unknown, b: unknown) => seen.push(a, b), 0, 1, 2);
    vi.advanceTimersByTime(0);
    expect(seen).toEqual([1, 2]);
    expect(() => timers.setTimeout("alert(1)" as unknown as () => void, 0)).toThrow(TypeError);
    expect(() => timers.clearTimeout(undefined)).not.toThrow();
  });
});

describe("createWebGlobalsContext", () => {
  const run = async (code: string) => {
    const sandbox = createWebGlobalsContext();
    try {
      return await vm.runInContext(code, sandbox.context);
    } finally {
      sandbox.dispose();
    }
  };

  it("hides Node-only globals and blocks string and wasm code generation", async () => {
    for (const name of NODE_ONLY_GLOBALS) expect(await run(`typeof ${name}`)).toBe("undefined");
    await expect(run(`eval("1")`)).rejects.toThrow();
    await expect(run(`new Function("return 1")`)).rejects.toThrow();
    await expect(run(`fetch("https://example.com")`)).rejects.toThrow("unexpected network fetch");
  });

  it("returns numeric timer ids without Node's unref", async () => {
    expect(await run(`typeof setTimeout(() => {}, 1_000)`)).toBe("number");
    expect(await run(`typeof setInterval(() => {}, 1_000)`)).toBe("number");
    await expect(run(`setTimeout(() => {}, 1_000).unref()`)).rejects.toThrow();
  });

  it("bridges instanceof across realms for host-made objects", async () => {
    expect(await run(`new Uint32Array(1).buffer instanceof ArrayBuffer`)).toBe(true);
    expect(await run(`(async () => (await new Response("{}").json()) instanceof Object)()`)).toBe(true);
    expect(await run(`(async () => (await new Response("[]").json()) instanceof Array)()`)).toBe(true);
    expect(await run(`new DOMException("x", "AbortError") instanceof Error`)).toBe(true);
    expect(await run(`(() => { try { new Request("nope"); } catch (error) { return error instanceof TypeError; } })()`)).toBe(true);
  });

  it("keeps ordinary instanceof semantics inside the sandbox", async () => {
    expect(await run(`new TypeError("x") instanceof RangeError`)).toBe(false);
    expect(await run(`(() => { class Boom extends Error {} return new Error("x") instanceof Boom; })()`)).toBe(false);
    expect(await run(`(() => { class Boom extends Error {} return new Boom("x") instanceof Error; })()`)).toBe(true);
    expect(await run(`Object.create(null) instanceof Object`)).toBe(false);
    expect(await run(`new DOMException("x") instanceof TypeError`)).toBe(false);
  });
});

describe("EDGE_CONDITION_SETS", () => {
  it("lists only runtime conditions (esbuild adds import/default itself)", () => {
    expect(EDGE_CONDITION_SETS).toEqual([
      ["workerd", ["workerd", "worker", "browser"]],
      ["edge-light", ["edge-light", "browser"]],
    ]);
  });
});
