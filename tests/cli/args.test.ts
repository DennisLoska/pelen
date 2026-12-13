import { describe, expect, it } from "vitest";
import { CliUsageError, parseArgs, type CliCommand, type PackageManager } from "../../src/cli/args.js";
import { detectPackageManager, detectRuntime } from "../../src/cli/detect.js";
import { validatePackageName } from "../../src/cli/validate-name.js";

describe("parseArgs", () => {
  it.each<[readonly string[], CliCommand]>([
    [[], { kind: "help" }],
    [["--help"], { kind: "help" }],
    [["-h"], { kind: "help" }],
    [["--version"], { kind: "version" }],
    [["create", "my-app"], { kind: "create", dir: "my-app", force: false, install: true }],
    [
      ["create", "my-app", "--force", "--no-install", "--pm", "bun", "--runtime=deno", "--kit", "./x.tgz"],
      { kind: "create", dir: "my-app", force: true, install: false, pm: "bun", runtime: "deno", kit: "./x.tgz" },
    ],
    [["create", "--help"], { kind: "help" }],
  ])("%j", (argv, expected) => {
    expect(parseArgs(argv)).toEqual(expected);
  });

  it.each<[readonly string[], string]>([
    [["init"], "Unknown command: init"],
    [["create"], "Missing <dir>"],
    [["create", "a", "b"], "Unexpected argument: b"],
    [["create", "a", "--pm", "cargo"], "--pm must be one of npm, pnpm, yarn, bun, deno"],
    [["create", "a", "--runtime"], "--runtime requires a value"],
    [["create", "a", "--wat"], "Unknown option: --wat"],
  ])("%j throws CliUsageError(%s)", (argv, message) => {
    expect(() => parseArgs(argv)).toThrow(CliUsageError);
    expect(() => parseArgs(argv)).toThrow(message);
  });
});

describe("validatePackageName", () => {
  it.each<[string, string | undefined]>([["my-app", undefined], ["app.v2", undefined], ["a~b_c", undefined]])(
    "accepts %j",
    (name, reason) => {
      expect(validatePackageName(name)).toBe(reason);
    },
  );

  it.each<[string, string]>([
    ["", "name must not be empty"],
    ["MyApp", "name must be lowercase"],
    [".hidden", "must not start with . or _"],
    ["_x", "must not start with . or _"],
    ["node_modules", "reserved"],
    ["favicon.ico", "reserved"],
    ["a".repeat(215), "at most 214"],
    ["my app", "may only contain"],
    ["émoji", "may only contain"],
  ])("rejects %j (%s)", (name, reason) => {
    expect(validatePackageName(name)).toContain(reason);
  });
});

describe("detection", () => {
  it.each<[string, PackageManager]>([
    ["pnpm/9.0.0 npm/? node/v24", "pnpm"],
    ["yarn/4.1.0 npm/? node/v24", "yarn"],
    ["bun/1.2.0 npm/? node/v24", "bun"],
    ["npm/10.9.0 node/v24", "npm"],
  ])("detects %j as %s", (userAgent, packageManager) => {
    expect(detectPackageManager({ npm_config_user_agent: userAgent }, {})).toBe(packageManager);
  });

  it("falls back to deno, bun, npm by runtime globals", () => {
    expect(detectPackageManager({}, { Deno: {} })).toBe("deno");
    expect(detectPackageManager({}, { Bun: {} })).toBe("bun");
    expect(detectPackageManager({}, {})).toBe("npm");
    expect(detectRuntime({ Deno: {} })).toBe("deno");
    expect(detectRuntime({ Bun: {} })).toBe("bun");
    expect(detectRuntime({})).toBe("node");
  });
});
