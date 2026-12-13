import { execFileSync } from "node:child_process";
import { link, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Runtime } from "../../src/cli/args.js";
import { runCli, type CliDeps } from "../../src/cli/main.js";
import { TEMPLATE_FILES } from "../../src/cli/template.js";

const root = resolve(import.meta.dirname, "../..");

let work: string;
beforeEach(async () => {
  work = await mkdtemp(join(tmpdir(), "pelen-cli-"));
});
afterEach(async () => {
  await rm(work, { recursive: true, force: true });
});

function deps(over: Partial<CliDeps> = {}): CliDeps & { out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return {
    cwd: work,
    env: {},
    globals: {},
    version: "9.9.9",
    platform: "linux",
    io: { stdout: (line) => out.push(line), stderr: (line) => err.push(line) },
    spawn: vi.fn(async () => 0),
    out,
    err,
    ...over,
  };
}

async function tree(dir: string, prefix = ""): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    out.push(...(entry.isDirectory() ? await tree(join(dir, entry.name), rel) : [rel]));
  }
  return out.sort();
}

describe("pelen create", () => {
  it("scaffolds the exact file tree with placeholders replaced (--no-install)", async () => {
    const d = deps();
    expect(await runCli(["create", "my-app", "--no-install", "--runtime", "node"], d)).toBe(0);
    const app = join(work, "my-app");
    const expected = TEMPLATE_FILES.map((file) => (file.path === "_gitignore" ? ".gitignore" : file.path)).sort();
    expect(await tree(app)).toEqual(expected);
    for (const path of expected) expect(await readFile(join(app, path), "utf8"), path).not.toMatch(/__[A-Z_]+__/);
    const pkg = JSON.parse(await readFile(join(app, "package.json"), "utf8"));
    expect(pkg.name).toBe("my-app");
    expect(pkg.dependencies["@pelen/kit"]).toBe("^9.9.9");
    expect(pkg.scripts).toEqual({
      dev: "vite",
      build: "vite build",
      typecheck: "tsc --noEmit",
      start: "node --env-file-if-exists=.env server/main.ts",
      test: "node tests/smoke.ts",
    });
    expect(d.spawn).not.toHaveBeenCalled();
    expect(d.out.join("\n")).toContain("cd my-app");
  });

  it.each<[Runtime, Record<string, string>]>([
    ["bun", { start: "bun server/main.ts", test: "bun tests/smoke.ts" }],
    ["deno", { start: "deno run -A --env-file server/main.ts", test: "deno run -A tests/smoke.ts" }],
  ])("tailors scripts for --runtime %s", async (runtime, scripts) => {
    await runCli(["create", "app", "--no-install", "--runtime", runtime], deps());
    expect(JSON.parse(await readFile(join(work, "app", "package.json"), "utf8")).scripts).toMatchObject(scripts);
  });

  it("normalizes a relative --kit path to an absolute file: spec and keeps ranges/tags", async () => {
    await runCli(["create", "a", "--no-install", "--kit", "../pelen-kit-0.1.0.tgz"], deps());
    expect(JSON.parse(await readFile(join(work, "a", "package.json"), "utf8")).dependencies["@pelen/kit"]).toBe(
      `file:${resolve(work, "../pelen-kit-0.1.0.tgz")}`,
    );
    await runCli(["create", "b", "--no-install", "--kit", "next"], deps());
    expect(JSON.parse(await readFile(join(work, "b", "package.json"), "utf8")).dependencies["@pelen/kit"]).toBe("next");
  });

  it("refuses a non-empty directory (ignoring .git and .DS_Store) and --force overwrites without deleting", async () => {
    await mkdir(join(work, "x", ".git"), { recursive: true });
    await writeFile(join(work, "x", ".DS_Store"), "");
    expect(await runCli(["create", "x", "--no-install"], deps())).toBe(0);
    await writeFile(join(work, "x", "keep.txt"), "mine");
    await writeFile(join(work, "x", "README.md"), "old");
    const d = deps();
    expect(await runCli(["create", "x", "--no-install"], d)).toBe(1);
    expect(d.err.join("\n")).toContain("not empty");
    expect(await runCli(["create", "x", "--no-install", "--force"], deps())).toBe(0);
    expect(await readFile(join(work, "x", "keep.txt"), "utf8")).toBe("mine");
    expect(await readFile(join(work, "x", "README.md"), "utf8")).not.toBe("old");
  });

  it("refuses a hard-linked file under --force before writing any template files", async () => {
    const d = deps();
    const target = join(work, "app");
    const outside = join(work, "outside.txt");
    await mkdir(target);
    await writeFile(outside, "secret");
    await link(outside, join(target, "README.md"));

    expect(await runCli(["create", "app", "--force", "--no-install"], d)).toBe(1);
    expect(d.err.join("\n")).toContain("hard-linked file inside the target directory: README.md");
    expect(await readFile(outside, "utf8")).toBe("secret");
    expect(await readdir(target)).toEqual(["README.md"]);
  });

  it("installs with the detected package manager and exits 2 on install failure", async () => {
    const ok = deps({ env: { npm_config_user_agent: "pnpm/9 node/v24" } });
    expect(await runCli(["create", "p"], ok)).toBe(0);
    expect(ok.spawn).toHaveBeenCalledWith("pnpm", ["install"], { cwd: join(work, "p") });

    const bad = deps({ spawn: vi.fn(async () => 1) });
    expect(await runCli(["create", "q", "--pm", "npm"], bad)).toBe(2);
    expect(bad.err.join("\n")).toContain("npm install");
  });

  it("lets --pm win over npm_config_user_agent", async () => {
    const d = deps({ env: { npm_config_user_agent: "pnpm/9.0.0 npm/? node/v24" } });
    expect(await runCli(["create", "f", "--pm", "bun"], d)).toBe(0);
    expect(d.spawn).toHaveBeenCalledWith("bun", ["install"], { cwd: join(work, "f") });
    expect(d.spawn).not.toHaveBeenCalledWith("pnpm", expect.anything(), expect.anything());
  });

  it.each<[string, CliDeps["globals"], Record<string, string>]>([
    ["Bun", { Bun: {} }, { start: "bun server/main.ts", test: "bun tests/smoke.ts" }],
    ["Deno", { Deno: {} }, { start: "deno run -A --env-file server/main.ts", test: "deno run -A tests/smoke.ts" }],
  ])("detects the %s runtime from globals when --runtime is omitted", async (_name, globals, scripts) => {
    expect(await runCli(["create", "g", "--no-install"], deps({ globals }))).toBe(0);
    expect(JSON.parse(await readFile(join(work, "g", "package.json"), "utf8")).scripts).toMatchObject(scripts);
  });

  it.each<[string, number]>([
    ["MyApp", 1],
    ["node_modules", 1],
  ])("validates the package name %j -> exit %i", async (dir, code) => {
    expect(await runCli(["create", dir, "--no-install"], deps())).toBe(code);
  });

  it("prints help and version", async () => {
    const d = deps();
    expect(await runCli(["--help"], d)).toBe(0);
    expect(d.out.join("\n")).toContain("pelen create <dir>");

    const v = deps();
    expect(await runCli(["--version"], v)).toBe(0);
    expect(v.out).toEqual(["9.9.9"]);

    expect(await runCli(["bogus"], deps())).toBe(1);
  });
});

// Dist-based checks read `dist/`, so they need `npm run build` before `npx vitest run tests/cli` (as `npm run test` does).
describe("built bin", () => {
  it("dist/cli/index.js starts with the node shebang and prints the package version", () => {
    const bin = resolve(root, "dist/cli/index.js");
    expect(readFileSync(bin, "utf8").startsWith("#!/usr/bin/env node\n")).toBe(true);
    const expected = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")).version as string;
    const printed = execFileSync(process.execPath, [bin, "--version"], { cwd: root, encoding: "utf8" }).trim();
    expect(printed).toBe(expected);
  });

  it("publishes the pelen bin", () => {
    expect(JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")).bin).toEqual({
      pelen: "./dist/cli/index.js",
    });
  });
});
