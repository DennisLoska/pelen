import { describe, expect, it } from "vitest";
import { currentRuntime, scriptRunnerArgs } from "./runtime.js";

describe("runtime helpers", () => {
  it("detects the runtime from globals", () => {
    expect(currentRuntime({})).toBe("node");
    expect(currentRuntime({ Bun: {} })).toBe("bun");
    expect(currentRuntime({ Deno: {}, Bun: {} })).toBe("deno");
    expect(currentRuntime()).toBe(process.versions.deno ? "deno" : process.versions.bun ? "bun" : "node");
  });

  it("builds a script invocation per runtime", () => {
    expect(scriptRunnerArgs("/tmp/x.mjs", "node", "/bin/node")).toEqual({ command: "/bin/node", args: ["/tmp/x.mjs"] });
    expect(scriptRunnerArgs("/tmp/x.mjs", "bun", "/bin/bun")).toEqual({ command: "/bin/bun", args: ["/tmp/x.mjs"] });
    expect(scriptRunnerArgs("/tmp/x.mjs", "deno", "/bin/deno")).toEqual({ command: "/bin/deno", args: ["run", "-A", "--node-modules-dir=manual", "/tmp/x.mjs"] });
  });
});
