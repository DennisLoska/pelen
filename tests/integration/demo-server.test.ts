import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync,
  unlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  assertHealth, buildServerEnv, buildToolEnv, commandLineOf, liveServerRecords, readServerRecords, reapServers,
  startDemoServer, stateDir, type StartOptions,
} from "../../scripts/lib/demo-server.mjs";

const secret = ["sk", "ant", "a1B2".repeat(6)].join("-");
const hostile = {
  PATH: process.env.PATH, HOME: "/home/real", OPENAI_API_KEY: secret, ANTHROPIC_API_KEY: secret, GEMINI_API_KEY: secret,
  GOOGLE_API_KEY: secret, OPENCODE_API_KEY: secret, OPENCODE_GO_API_KEY: secret, OPENCODE_AUTH_FILE: "/home/real/auth.json",
  LMSTUDIO_BASE_URL: "http://localhost:1234", NODE_OPTIONS: "--env-file=.env", PELENLOTH_DB_PATH: "/home/real/db", DEMO_HOST: "0.0.0.0",
  DEMO_TAILSCALE: "auto",
};

const FAKE = (extra = "") => `
import { createServer } from "node:http";
import { writeFileSync } from "node:fs";
writeFileSync(process.env.PELENLOTH_DB_PATH + ".env.json", JSON.stringify(process.env));
const body = { status: "ok", mode: "offline", activeProviders: ["pelenloth-local"], dbPath: process.env.PELENLOTH_DB_PATH, todoCount: 0 };
process.once("SIGTERM", () => process.exit(0));
${extra}
const server = createServer((req, res) => {
  req.resume();
  if (req.method === "POST" && req.url === "/api/trpc/todos.create") body.todoCount += 1;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(body));
});
server.listen(Number(process.env.DEMO_PORT), "127.0.0.1", () => console.log("pelenloth listening on http://127.0.0.1:" + server.address().port));
`;

let originalTmpdir: string | undefined;
let testTmp: string;
let root: string;
let options: StartOptions;
const fake = (extra?: string) => writeFileSync(join(root, "demo/server/main.ts"), FAKE(extra));
const IGNORE_SIGTERM = 'process.removeAllListeners("SIGTERM"); process.on("SIGTERM", () => {});';

// Root ignores directory permissions, so nothing is undeletable for it.
const isRoot = process.getuid?.() === 0;
/** Read-only directories made by `lock()`; `afterEach` makes them deletable again. */
const locked: string[] = [];
function lock(dir: string) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "file"), "");
  locked.push(dir);
  chmodSync(dir, 0o555);
}
const spyOnWarn = () => vi.spyOn(console, "warn").mockImplementation(() => {});
beforeEach(() => {
  originalTmpdir = process.env.TMPDIR;
  const baseTmp = tmpdir();
  testTmp = realpathSync(mkdtempSync(join(baseTmp, "pelen-demo-tmp-")));
  root = realpathSync(mkdtempSync(join(baseTmp, "pelen-fake-repo-")));
  process.env.TMPDIR = testTmp;
  mkdirSync(join(root, "demo/server"), { recursive: true });
  fake();
  options = {
    demoRoot: join(root, "demo"), repoRoot: root, runId: "run", ownerPid: process.pid, hostEnv: hostile,
    startTimeoutMs: 5_000, stopTimeoutMs: 500,
  };
});
afterEach(async () => {
  try {
    await reapServers(root, { runId: "run" });
  } finally {
    vi.restoreAllMocks();
    for (const dir of locked.splice(0)) if (existsSync(dir)) chmodSync(dir, 0o755);
    if (originalTmpdir === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = originalTmpdir;
    rmSync(root, { recursive: true, force: true });
    rmSync(testTmp, { recursive: true, force: true });
  }
});

describe("environment", () => {
  it("passes only the allowlist", () => {
    expect(buildServerEnv({ hostEnv: hostile, tempDir: "/t" })).toEqual({
      PATH: hostile.PATH, HOME: "/t/home", OPENCODE_AUTH_FILE: "/t/home/opencode-auth.json", DEMO_HOST: "127.0.0.1",
      DEMO_PORT: "0", DEMO_TAILSCALE: "off", PELENLOTH_DB_PATH: "/t/pelenloth.db", PELENLOTH_ATTACHMENTS_DIR: "/t/attachments", TZ: "UTC", LANG: "C.UTF-8",
    });
  });

  it("adds exactly one key in live mode, and refuses a missing one", () => {
    const base = buildServerEnv({ hostEnv: hostile, tempDir: "/t" });
    expect(buildServerEnv({ hostEnv: hostile, tempDir: "/t", live: "gemini" })).toEqual({ ...base, GEMINI_API_KEY: secret });
    expect(() => buildServerEnv({ hostEnv: {}, tempDir: "/t", live: "openai" })).toThrow(/OPENAI_API_KEY/);
  });

  it("removes credentials from tool processes but keeps the rest", () => {
    const env = buildToolEnv(hostile);
    expect(Object.values(env)).not.toContain(secret);
    expect(env).toMatchObject({ PATH: hostile.PATH, HOME: "/home/real" });
    expect(env.NODE_OPTIONS).toBeUndefined();
  });

  it.each([
    [{ mode: "live", dbPath: "/t/db", activeProviders: [] }],
    [{ mode: "offline", dbPath: "/home/real/db", activeProviders: [] }],
    [null],
  ])("rejects health %j", (body) => {
    expect(() => assertHealth(body, { dbPath: "/t/db" })).toThrow();
  });
});

describe("lifecycle", () => {
  it("starts isolated, records the PID, and cleans up on stop", async () => {
    const demo = await startDemoServer(options);
    expect(demo.tempDir.startsWith(`${testTmp}/`)).toBe(true);
    const childEnv = JSON.parse(readFileSync(`${demo.dbPath}.env.json`, "utf8")) as Record<string, string>;
    const allowedEnvNames = new Set([
      "PATH", "TMPDIR", "HOME", "OPENCODE_AUTH_FILE", "DEMO_HOST", "DEMO_PORT", "DEMO_TAILSCALE",
      "PELENLOTH_DB_PATH", "PELENLOTH_ATTACHMENTS_DIR", "TZ", "LANG",
    ]);
    expect(JSON.stringify(childEnv)).not.toContain(secret);
    expect(Object.keys(childEnv).filter((name) => !allowedEnvNames.has(name))).toEqual([]);
    expect((await fetch(`${demo.baseURL}/api/health`)).status).toBe(200);
    expect(liveServerRecords(root).map((record) => record.pid)).toEqual([demo.pid()]);
    const pid = demo.pid();
    await Promise.all([demo.stop(), demo.stop()]);
    expect(commandLineOf(pid)).toBeNull();
    expect(existsSync(demo.tempDir)).toBe(false);
    expect(readServerRecords(root)).toEqual([]);
  });

  it("restarts on the same port and database", async () => {
    const demo = await startDemoServer(options);
    const before = [demo.port, demo.dbPath, demo.pid()];
    await demo.restart();
    expect([demo.port, demo.dbPath]).toEqual(before.slice(0, 2));
    expect(demo.pid()).not.toBe(before[2]);
    await demo.stop();
  });

  it("does not hang or leak when stopped during a failing restart", async () => {
    const demo = await startDemoServer(options);
    fake('console.error("boom"); process.exit(3);');
    const restarted = demo.restart();
    await new Promise((begun) => setImmediate(begun));
    const stopped = demo.stop();
    await expect(restarted).rejects.toThrow(/boom/);
    await stopped;
    await expect(demo.restart()).rejects.toThrow(/already stopped/);
    expect(existsSync(demo.tempDir)).toBe(false);
    expect(readServerRecords(root)).toEqual([]);
  });

  it("cleans up when its process exits without stop()", async () => {
    const script = `
      import { startDemoServer } from ${JSON.stringify(new URL("../../scripts/lib/demo-server.mjs", import.meta.url).href)};
      const demo = await startDemoServer({ ...${JSON.stringify(options)}, ownerPid: process.pid });
      process.stdout.write(JSON.stringify({ pid: demo.pid(), tempDir: demo.tempDir }), () => process.exit(1));`;
    const { status, stdout } = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8" });
    expect(status).toBe(1);
    const { pid, tempDir } = JSON.parse(stdout) as { pid: number; tempDir: string };
    await expect.poll(() => commandLineOf(pid)).toBeNull();
    expect(existsSync(tempDir)).toBe(false);
    expect(readServerRecords(root)).toEqual([]);
  });

  describe.skipIf(isRoot)("with an undeletable temporary directory", () => {
    it("still finishes stop() and names the directory", async () => {
      const warn = spyOnWarn();
      const demo = await startDemoServer(options);
      const pid = demo.pid();
      lock(join(demo.attachmentsDir, "locked"));
      await demo.stop();
      expect(commandLineOf(pid)).toBeNull();
      expect(readServerRecords(root)).toEqual([]);
      expect(warn.mock.calls).toEqual([[expect.stringMatching(/EACCES/)]]);
      expect(warn.mock.calls[0]![0]).toContain(demo.tempDir);
    });

    it("still reports why a start failed", async () => {
      const warn = spyOnWarn();
      fake(`
        import { chmodSync, mkdirSync } from "node:fs";
        const dir = process.env.PELENLOTH_ATTACHMENTS_DIR + "/locked";
        mkdirSync(dir);
        writeFileSync(dir + "/file", "");
        chmodSync(dir, 0o555);
        console.error("boom");
        process.exit(3);`);
      try {
        await expect(startDemoServer(options)).rejects.toThrow(/boom/);
        expect(readServerRecords(root)).toEqual([]);
        expect(warn.mock.calls).toEqual([[expect.stringMatching(/EACCES/)]]);
      } finally {
        for (const name of readdirSync(testTmp)) locked.push(join(testTmp, name, "attachments/locked"));
      }
    });

    it("still removes the record when its process exits without stop()", async () => {
      const script = `
        import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
        import { startDemoServer } from ${JSON.stringify(new URL("../../scripts/lib/demo-server.mjs", import.meta.url).href)};
        const demo = await startDemoServer({ ...${JSON.stringify(options)}, ownerPid: process.pid });
        const dir = demo.attachmentsDir + "/locked";
        mkdirSync(dir);
        writeFileSync(dir + "/file", "");
        chmodSync(dir, 0o555);
        process.stdout.write(JSON.stringify({ pid: demo.pid(), dir, tempDir: demo.tempDir }), () => process.exit(1));`;
      const { stdout, stderr } = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8" });
      const { pid, dir, tempDir } = JSON.parse(stdout) as { pid: number; dir: string; tempDir: string };
      locked.push(dir);
      await expect.poll(() => commandLineOf(pid)).toBeNull();
      expect(readServerRecords(root)).toEqual([]);
      expect(stderr).toContain(tempDir);
      expect(stderr).toContain("EACCES");
    });
  });

  it("kills a server that ignores SIGTERM", async () => {
    fake(IGNORE_SIGTERM);
    const demo = await startDemoServer(options);
    const pid = demo.pid();
    await demo.stop();
    expect(commandLineOf(pid)).toBeNull();
  });

  it.each([
    ["exits early", 'console.error("boom"); process.exit(3);', /boom/],
    ["reports live mode", 'body.mode = "live";', /offline/],
  ])("leaves nothing behind when the server %s", async (_name, extra, message) => {
    fake(extra);
    await expect(startDemoServer(options)).rejects.toThrow(message);
    expect(readServerRecords(root)).toEqual([]);
    expect(readdirSync(testTmp)).toEqual([]);
  });

  it("presets user_version for the empty scenario", async () => {
    const demo = await startDemoServer({ ...options, scenario: "empty" });
    const db = new DatabaseSync(demo.dbPath);
    expect(db.prepare("PRAGMA user_version").get()).toEqual({ user_version: 1 });
    db.close();
    await demo.stop();
  });

  it("sends 240 todos.create requests for the stress scenario", async () => {
    const demo = await startDemoServer({ ...options, scenario: "stress" });
    try {
      const health = (await (await fetch(`${demo.baseURL}/api/health`)).json()) as { todoCount: number };
      expect(health.todoCount).toBe(240);
    } finally {
      await demo.stop();
    }
  });

  it("omits server output from errors on a failing live start", async () => {
    const liveKey = ["sk", "live", "z9Y8".repeat(6)].join("-");
    fake('console.error("secret-leak:" + process.env.OPENAI_API_KEY); process.exit(3);');
    let caught: Error | undefined;
    try {
      await startDemoServer({
        ...options,
        live: "openai",
        hostEnv: { ...hostile, OPENAI_API_KEY: liveKey },
      });
    } catch (error) {
      caught = error as Error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught?.message).not.toContain(liveKey);
    expect(caught?.message).not.toContain("secret-leak:");
    expect(caught?.message).not.toContain("Server output");
    expect(readServerRecords(root)).toEqual([]);
    expect(readdirSync(testTmp)).toEqual([]);
  });
});

describe("reaping", () => {
  const record = (pid: number, ownerPid: number, entry: string, tempDir = "/nonexistent") => {
    const dir = join(stateDir(root), "servers");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${pid}.json`), JSON.stringify({
      pid, runId: "old", ownerPid, entry, tempDir, startedAt: new Date(0).toISOString(),
    }));
  };
  const DEAD = 2 ** 22 + 1; // above the Linux and macOS PID limits

  it("stops a leftover whose owner is gone, but not one whose owner is another live process", async () => {
    const owner = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    const demo = await startDemoServer({ ...options, runId: "other", ownerPid: owner.pid! });
    try {
      expect(await reapServers(root)).toEqual([]);
      expect(commandLineOf(demo.pid())).not.toBeNull();
      const ownerExited = new Promise((done) => owner.once("exit", done));
      owner.kill("SIGKILL");
      await ownerExited;
      expect(await reapServers(root)).toEqual([demo.pid()]);
      expect(commandLineOf(demo.pid())).toBeNull();
      expect(readServerRecords(root)).toEqual([]);
    } finally {
      owner.kill("SIGKILL");
      await demo.stop();
    }
  });

  it("resolves symlinked demoRoot to its real path so reaping works", async () => {
    const repoLink = `${root}-link`;
    symlinkSync(root, repoLink);
    let demo: Awaited<ReturnType<typeof startDemoServer>> | undefined;
    try {
      demo = await startDemoServer({ ...options, demoRoot: join(repoLink, "demo"), runId: "symlink-run" });
      expect(readServerRecords(root).map((r) => r.entry)).toEqual([join(root, "demo/server/main.ts")]);
      expect(await reapServers(repoLink, { runId: "symlink-run" })).toEqual([demo.pid()]);
      expect(commandLineOf(demo.pid())).toBeNull();
      expect(readServerRecords(root)).toEqual([]);
    } finally {
      await demo?.stop();
      unlinkSync(repoLink);
    }
  });

  it.each([
    ["symlink with trailing slash", (victimDir: string) => {
      const linkPath = join(testTmp, "pelen-demo-link");
      symlinkSync(victimDir, linkPath);
      return { tempDir: `${linkPath}/`, linkPath };
    }],
    ["symlink without trailing slash", (victimDir: string) => {
      const linkPath = join(testTmp, "pelen-demo-link");
      symlinkSync(victimDir, linkPath);
      return { tempDir: linkPath, linkPath };
    }],
    ["parent traversal (..)", (victimDir: string) => ({
      tempDir: `${testTmp}/../${basename(root)}/${basename(victimDir)}`,
      linkPath: null as string | null,
    })],
    ["directory outside temp directory", (victimDir: string) => ({
      tempDir: victimDir,
      linkPath: null as string | null,
    })],
  ])("refuses to delete unsafe tempDir (%s) while still removing the record", async (_name, makeTarget) => {
    const victimDir = join(root, "pelen-demo-outside");
    const victimFile = join(victimDir, "keep.txt");
    mkdirSync(victimDir, { recursive: true });
    writeFileSync(victimFile, "precious");
    const { tempDir, linkPath } = makeTarget(victimDir);
    record(DEAD, DEAD, join(root, "demo/server/main.ts"), tempDir);

    expect(await reapServers(root)).toEqual([]);
    expect(existsSync(victimFile)).toBe(true);
    if (linkPath !== null) expect(lstatSync(linkPath).isSymbolicLink()).toBe(true);
    expect(readServerRecords(root)).toEqual([]);
  });

  it("never signals an entry outside the repo", async () => {
    const otherRoot = realpathSync(mkdtempSync(join(dirname(root), "pelen-other-repo-")));
    mkdirSync(join(otherRoot, "demo/server"), { recursive: true });
    writeFileSync(join(otherRoot, "demo/server/main.ts"), FAKE());
    const otherDemo = await startDemoServer({
      ...options,
      demoRoot: join(otherRoot, "demo"),
      repoRoot: otherRoot,
      runId: "other-repo",
    });
    try {
      record(otherDemo.pid(), DEAD, join(otherRoot, "demo/server/main.ts"));
      expect(await reapServers(root)).toEqual([]);
      expect(commandLineOf(otherDemo.pid())).not.toBeNull();
      expect(readServerRecords(root)).toEqual([]);
    } finally {
      await otherDemo.stop();
      rmSync(otherRoot, { recursive: true, force: true });
    }
  });

  it("SIGKILLs a leftover that ignores SIGTERM", async () => {
    fake(IGNORE_SIGTERM);
    const demo = await startDemoServer({ ...options, runId: "stubborn" });
    const pid = demo.pid();
    try {
      record(pid, DEAD, join(root, "demo/server/main.ts"), demo.tempDir);
      expect(await reapServers(root)).toEqual([pid]);
      expect(commandLineOf(pid)).toBeNull();
      expect(existsSync(demo.tempDir)).toBe(false);
      expect(readServerRecords(root)).toEqual([]);
    } finally {
      await demo.stop();
    }
  }, 15_000);

  it.for([
    ["contains a NUL byte", () => join(testTmp, "pelen-demo-\0"), "ERR_INVALID_ARG_VALUE"],
    ["is over-long", () => join(testTmp, `pelen-demo-${"x".repeat(400)}`), "ENAMETOOLONG"],
    ["cannot be deleted", () => {
      const dir = join(testTmp, "pelen-demo-locked");
      lock(join(dir, "child"));
      return dir;
    }, "EACCES"],
  ] as const)("still kills a stubborn leftover beside a record whose tempDir %s", { timeout: 15_000 }, async ([, makeTempDir, code], { skip }) => {
    skip(code === "EACCES" && isRoot, "root can delete it");
    const warn = spyOnWarn();
    fake(IGNORE_SIGTERM);
    const demo = await startDemoServer({ ...options, runId: "stubborn" });
    const pid = demo.pid();
    try {
      const entry = join(root, "demo/server/main.ts");
      record(pid, DEAD, entry, demo.tempDir);
      record(DEAD, DEAD, entry, makeTempDir());
      expect(await reapServers(root)).toEqual([pid]);
      expect(commandLineOf(pid)).toBeNull();
      expect(existsSync(demo.tempDir)).toBe(false);
      expect(readServerRecords(root)).toEqual([]);
      expect(warn.mock.calls).toEqual([[expect.stringMatching(new RegExp(`^[^\0\n]*${code}[^\0\n]*$`))]]);
    } finally {
      await demo.stop();
    }
  });

  it.skipIf(isRoot)("kills every leftover before it reports a record that cannot be removed", async () => {
    fake(IGNORE_SIGTERM);
    const demo = await startDemoServer({ ...options, runId: "stubborn" });
    const pid = demo.pid();
    const servers = join(stateDir(root), "servers");
    try {
      const entry = join(root, "demo/server/main.ts");
      record(pid, DEAD, entry, demo.tempDir);
      record(DEAD, DEAD, entry);
      chmodSync(servers, 0o555);
      await expect(reapServers(root)).rejects.toThrow(/EACCES/);
      expect(commandLineOf(pid)).toBeNull();
    } finally {
      chmodSync(servers, 0o755);
      await demo.stop();
    }
  }, 15_000);

  it.each([
    ["an unrelated command", () => []],
    // For example an editor or a pager that has the entry open.
    ["a command that mentions the entry", () => [join(root, "demo/server/main.ts")]],
  ])("never signals a process that reused a recorded PID: %s", async (_name, args) => {
    const bystander = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", ...args()], { stdio: "ignore" });
    try {
      record(bystander.pid!, DEAD, join(root, "demo/server/main.ts"));
      expect(await reapServers(root)).toEqual([]);
      expect(commandLineOf(bystander.pid!)).not.toBeNull();
      expect(readServerRecords(root)).toEqual([]);
    } finally {
      bystander.kill("SIGKILL");
    }
  });

  it.each([0, -1, 1])("ignores a record with the unsafe PID %i", async (pid) => {
    record(pid, DEAD, join(root, "demo/server/main.ts"));
    expect(readServerRecords(root)).toEqual([]);
    expect(await reapServers(root)).toEqual([]);
  });
});
