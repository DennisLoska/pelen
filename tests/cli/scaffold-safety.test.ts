import { lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CliUsageError } from "../../src/cli/args.js";
import { runCli, type CliDeps } from "../../src/cli/main.js";
import { writeFiles } from "../../src/cli/scaffold.js";

let work: string;
let outside: string;
beforeEach(async () => {
  work = await mkdtemp(join(tmpdir(), "pelen-cli-safety-"));
  outside = await mkdtemp(join(tmpdir(), "pelen-cli-outside-"));
});
afterEach(async () => {
  await rm(work, { recursive: true, force: true });
  await rm(outside, { recursive: true, force: true });
});

function deps(): CliDeps & { err: string[] } {
  const err: string[] = [];
  return {
    cwd: work,
    env: {},
    globals: {},
    version: "9.9.9",
    platform: "linux",
    io: { stdout: () => {}, stderr: (line) => err.push(line) },
    spawn: vi.fn(async () => 0),
    err,
  };
}

async function entries(dir: string): Promise<string[]> {
  return (await readdir(dir)).sort();
}

describe("pelen create --force path preflight", () => {
  it("refuses a symlinked file inside the target and writes nothing", async () => {
    const app = join(work, "app");
    await mkdir(app);
    const victim = join(outside, "victim.txt");
    await writeFile(victim, "untouched");
    await symlink(victim, join(app, "README.md"));
    const d = deps();
    expect(await runCli(["create", "app", "--no-install", "--force"], d)).toBe(1);
    expect(d.err.join("\n")).toMatch(/symlink/i);
    expect(d.err.join("\n")).toContain("README.md");
    expect(await readFile(victim, "utf8")).toBe("untouched");
    expect(await entries(app)).toEqual(["README.md"]);
    expect(await entries(outside)).toEqual(["victim.txt"]);
  });

  it("refuses a symlinked directory inside the target and writes nothing", async () => {
    const app = join(work, "app");
    await mkdir(app);
    const victimDir = join(outside, "dir");
    await mkdir(victimDir);
    await symlink(victimDir, join(app, "server"));
    const d = deps();
    expect(await runCli(["create", "app", "--no-install", "--force"], d)).toBe(1);
    expect(d.err.join("\n")).toMatch(/symlink/i);
    expect(d.err.join("\n")).toContain("server");
    expect(await entries(victimDir)).toEqual([]);
    expect(await entries(app)).toEqual(["server"]);
  });

  it("allows the target directory itself to be a symlink", async () => {
    const real = join(outside, "real-app");
    await mkdir(real);
    await symlink(real, join(work, "app"));
    expect(await runCli(["create", "app", "--no-install", "--force"], deps())).toBe(0);
    expect(JSON.parse(await readFile(join(real, "package.json"), "utf8")).name).toBe("app");
    expect((await lstat(join(work, "app"))).isSymbolicLink()).toBe(true);
  });

  it("reports a regular file where a directory is needed before writing anything", async () => {
    const app = join(work, "app");
    await mkdir(app);
    await writeFile(join(app, "src"), "not a dir");
    const d = deps();
    expect(await runCli(["create", "app", "--no-install", "--force"], d)).toBe(1);
    expect(d.err.join("\n")).toContain("src");
    expect(d.err.join("\n")).toContain("is not a directory");
    expect(await entries(app)).toEqual(["src"]);
  });

  it("reports a directory where a file goes before writing anything", async () => {
    const app = join(work, "app");
    await mkdir(join(app, "README.md"), { recursive: true });
    const d = deps();
    expect(await runCli(["create", "app", "--no-install", "--force"], d)).toBe(1);
    expect(d.err.join("\n")).toContain("README.md");
    expect(d.err.join("\n")).toContain("is a directory");
    expect(await entries(app)).toEqual(["README.md"]);
    expect(await entries(join(app, "README.md"))).toEqual([]);
  });

  it("writeFiles throws CliUsageError for symlinks and type conflicts", async () => {
    await symlink(join(outside, "nope"), join(work, "link"));
    await expect(writeFiles(work, [{ path: "link", content: "x" }])).rejects.toBeInstanceOf(CliUsageError);
    await expect(writeFiles(work, [{ path: "link/child.txt", content: "x" }])).rejects.toBeInstanceOf(CliUsageError);
    await writeFile(join(work, "plain"), "");
    await expect(writeFiles(work, [{ path: "plain/deep/child.txt", content: "x" }])).rejects.toBeInstanceOf(
      CliUsageError,
    );
    await expect(writeFiles(work, [{ path: "ok.txt", content: "a" }, { path: "plain/x", content: "b" }])).rejects.toBeInstanceOf(
      CliUsageError,
    );
    await expect(lstat(join(work, "ok.txt"))).rejects.toMatchObject({ code: "ENOENT" });
    expect(await entries(outside)).toEqual([]);
  });
});
