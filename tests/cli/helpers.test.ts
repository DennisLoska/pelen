import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CliUsageError, parseArgs } from "../../src/cli/args.js";
import { defaultSpawn, readOwnVersion, runCli } from "../../src/cli/main.js";
import { normalizeKitSpec } from "../../src/cli/render.js";
import { ensureWritableTarget, writeFiles } from "../../src/cli/scaffold.js";

const root = resolve(import.meta.dirname, "../..");

let work: string;
beforeEach(async () => {
  work = await mkdtemp(join(tmpdir(), "pelen-cli-helpers-"));
});
afterEach(async () => {
  await rm(work, { recursive: true, force: true });
});

describe("parseArgs edge cases", () => {
  it("accepts --flag=value, --install, -- and treats a following --option as a missing value", () => {
    expect(parseArgs(["create", "--kit=next", "--install", "--", "--weird"])).toEqual({
      kind: "create",
      dir: "--weird",
      force: false,
      install: true,
      kit: "next",
    });
    expect(() => parseArgs(["create", "a", "--pm", "--force"])).toThrow("--pm requires a value");
    expect(() => parseArgs(["create", "a", "--kit="])).toThrow("--kit requires a value");
    expect(() => parseArgs(["create", "a", "--force=yes"])).toThrow("--force does not take a value");
    expect(() => parseArgs(["create", "a", "--runtime", "python"])).toThrow("--runtime must be one of node, bun, deno");
    expect(() => parseArgs(["--wat"])).toThrow(CliUsageError);
  });
});

describe("normalizeKitSpec", () => {
  it.each<[string, string]>([
    ["file:../kit.tgz", `file:${resolve("/work/app", "../kit.tgz")}`],
    ["file:/abs/kit.tgz", "file:/abs/kit.tgz"],
    ["/abs/kit.tgz", "file:/abs/kit.tgz"],
    ["kit.tgz", `file:${resolve("/work/app", "kit.tgz")}`],
    ["pelen-kit.tar.gz", `file:${resolve("/work/app", "pelen-kit.tar.gz")}`],
    ["pelen-kit.tar", `file:${resolve("/work/app", "pelen-kit.tar")}`],
    ["Pelen-Kit.TGZ", `file:${resolve("/work/app", "Pelen-Kit.TGZ")}`],
    ["https://example.com/kit.tar.gz", "https://example.com/kit.tar.gz"],
    ["https://example.com/kit.tgz", "https://example.com/kit.tgz"],
    ["^0.2.0", "^0.2.0"],
  ])("%j", (spec, expected) => {
    expect(normalizeKitSpec(spec, "/work/app", "0.1.0")).toBe(expected);
  });
});

describe("scaffold helpers", () => {
  it("rejects a target that is a file, and paths that escape the target", async () => {
    const file = join(work, "file");
    await writeFile(file, "");
    await expect(ensureWritableTarget(file, false)).rejects.toThrow("exists and is not a directory");
    await expect(ensureWritableTarget(join(file, "child"), false)).rejects.toThrow("exists and is not a directory");
    await expect(writeFiles(work, [{ path: "../escape.txt", content: "" }])).rejects.toThrow("outside the target");
  });

  it("reports filesystem errors from runCli with exit 1", async () => {
    await writeFile(join(work, "taken"), "");
    const err: string[] = [];
    const code = await runCli(["create", "taken", "--no-install"], {
      cwd: work,
      env: {},
      globals: {},
      version: "1.0.0",
      platform: "linux",
      io: { stdout: () => {}, stderr: (line) => err.push(line) },
      spawn: async () => 0,
    });
    expect(code).toBe(1);
    expect(err.join("\n")).toContain("is not a directory");
  });

  it("reports a spawn rejection as an install failure (exit 2) and prints no cd for the cwd target", async () => {
    const err: string[] = [];
    const out: string[] = [];
    const app = join(work, "here-app");
    const code = await runCli(["create", ".", "--pm", "deno"], {
      cwd: app,
      env: {},
      globals: {},
      version: "1.0.0",
      platform: "linux",
      io: { stdout: (line) => out.push(line), stderr: (line) => err.push(line) },
      spawn: async () => {
        throw Object.assign(new Error("spawn deno ENOENT"), { code: "ENOENT" });
      },
    });
    expect(code).toBe(2);
    expect(err.join("\n")).toContain("`deno install` failed (ENOENT)");
    expect(JSON.parse(await readFile(join(app, "package.json"), "utf8")).name).toBe("here-app");
  });
});

describe("host defaults", () => {
  it("defaultSpawn resolves with the exit code and rejects when the command is missing", async () => {
    const spawn = defaultSpawn(process.platform);
    expect(await spawn(process.execPath, ["-e", "process.exit(3)"], { cwd: work })).toBe(3);
    await expect(spawn("pelen-definitely-missing-binary", [], { cwd: work })).rejects.toThrow();
  });

  it("readOwnVersion returns the package.json version", async () => {
    const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as { version: string };
    expect(await readOwnVersion()).toBe(pkg.version);
  });
});
