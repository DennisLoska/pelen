import { describe, expect, it } from "vitest";
import { checkRuntimeConsumer, parseRuntimeFlags, resolveRuntimeSelection } from "../../scripts/lib/runtime-flags.mjs";

const available = (names: string[]) => (runtime: string) => runtime === "edge" || names.includes(runtime);

describe("parseRuntimeFlags", () => {
  it("defaults to every available runtime", () => {
    expect(parseRuntimeFlags([])).toEqual({ runtimes: undefined, requireRuntimes: false, runtimeOnly: false });
  });
  it("parses lists, requirement and runtime-only", () => {
    expect(parseRuntimeFlags(["--runtimes=deno,edge", "--require-runtimes", "--runtime-only"])).toEqual({
      runtimes: ["deno", "edge"], requireRuntimes: true, runtimeOnly: true,
    });
  });
  it("keeps --bun as an alias for --runtimes=bun --require-runtimes", () => {
    expect(parseRuntimeFlags(["--bun"])).toEqual({ runtimes: ["bun"], requireRuntimes: true, runtimeOnly: false });
  });
  it("rejects unknown runtimes, empty lists and unknown flags", () => {
    expect(() => parseRuntimeFlags(["--runtimes=workerd"])).toThrow('Unknown runtime "workerd"');
    expect(() => parseRuntimeFlags(["--runtimes="])).toThrow("--runtimes= needs at least one of bun, deno, edge");
    expect(() => parseRuntimeFlags(["--fast"])).toThrow("Unknown verify-package flag: --fast");
  });
});

describe("resolveRuntimeSelection", () => {
  it("selects available runtimes by default and skips missing ones", () => {
    expect(resolveRuntimeSelection(parseRuntimeFlags([]), available(["bun"]))).toEqual({ selected: ["bun", "edge"], skipped: ["deno"], runtimeOnly: false });
    expect(resolveRuntimeSelection(parseRuntimeFlags([]), available([]))).toEqual({ selected: ["edge"], skipped: ["bun", "deno"], runtimeOnly: false });
    expect(resolveRuntimeSelection(parseRuntimeFlags(["--runtimes=deno"]), available([]))).toEqual({ selected: [], skipped: ["deno"], runtimeOnly: false });
  });
  it("fails when a required runtime binary is missing", () => {
    expect(() => resolveRuntimeSelection(parseRuntimeFlags(["--runtimes=deno", "--require-runtimes"]), available([]))).toThrow(
      "deno runtime required by --require-runtimes but its binary was not found",
    );
  });
  it("fails --require-runtimes without --runtimes= when any default runtime is missing", () => {
    expect(() => resolveRuntimeSelection(parseRuntimeFlags(["--require-runtimes"]), available(["bun"]))).toThrow(
      "deno runtime required by --require-runtimes but its binary was not found",
    );
    expect(resolveRuntimeSelection(parseRuntimeFlags(["--require-runtimes"]), available(["bun", "deno"]))).toEqual({
      selected: ["bun", "deno", "edge"], skipped: [], runtimeOnly: false,
    });
  });
  it("refuses --runtime-only with nothing selected", () => {
    expect(() => resolveRuntimeSelection(parseRuntimeFlags(["--runtimes=bun", "--runtime-only"]), available([]))).toThrow(
      "--runtime-only selected no runtime to verify",
    );
  });
});

describe("checkRuntimeConsumer", () => {
  it("runs a registered consumer", () => {
    expect(checkRuntimeConsumer("bun", true, parseRuntimeFlags(["--bun"]))).toBe("run");
    expect(checkRuntimeConsumer("edge", true, parseRuntimeFlags([]))).toBe("run");
  });
  it("reports a missing consumer as not implemented only when the runtime is not required", () => {
    expect(checkRuntimeConsumer("deno", false, parseRuntimeFlags([]))).toBe("unimplemented");
    expect(checkRuntimeConsumer("deno", false, parseRuntimeFlags(["--runtimes=deno", "--runtime-only"]))).toBe("unimplemented");
  });
  it("fails a required runtime whose consumer is missing instead of passing silently", () => {
    const message = "deno runtime required by --require-runtimes but its consumer is not implemented yet";
    expect(() => checkRuntimeConsumer("deno", false, parseRuntimeFlags(["--runtimes=deno", "--require-runtimes"]))).toThrow(message);
    expect(() => checkRuntimeConsumer("deno", false, parseRuntimeFlags(["--require-runtimes"]))).toThrow(message);
  });
});
