import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  assertHealth, buildServerEnv, buildToolEnv, commandLineOf, liveServerRecords, readServerRecords, reapServers,
  startDemoServer, stateDir, type StartOptions,
} from "../../scripts/lib/demo-server.mjs";

const secret = ["sk", "ant", "a1B2".repeat(6)].join("-");
const hostile = {
  PATH: process.env.PATH, HOME: "/home/real", OPENAI_API_KEY: secret, ANTHROPIC_API_KEY: secret, GEMINI_API_KEY: secret,
  GOOGLE_API_KEY: secret, OPENCODE_API_KEY: secret, OPENCODE_GO_API_KEY: secret, OPENCODE_AUTH_FILE: "/home/real/auth.json",
  LMSTUDIO_BASE_URL: "http://localhost:1234", NODE_OPTIONS: "--env-file=.env", PELENLOTH_DB_PATH: "/home/real/db", DEMO_HOST: "0.0.0.0",
};

const FAKE = (extra = "") => `
import { createServer } from "node:http";
import { writeFileSync } from "node:fs";
writeFileSync(process.env.PELENLOTH_DB_PATH + ".env.json", JSON.stringify(process.env));
const body = { status: "ok", mode: "offline", activeProviders: ["pelenloth-local"], dbPath: process.env.PELENLOTH_DB_PATH };
process.once("SIGTERM", () => process.exit(0));
${extra}
const server = createServer((req, res) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(body)); });
server.listen(Number(process.env.DEMO_PORT), "127.0.0.1", () => console.log("pelenloth listening on http://127.0.0.1:" + server.address().port));
`;

let root: string;
let options: StartOptions;
const fake = (extra?: string) => writeFileSync(join(root, "demo/server/main.ts"), FAKE(extra));
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "pelen-fake-repo-")));
  mkdirSync(join(root, "demo/server"), { recursive: true });
  fake();
  options = {
    demoRoot: join(root, "demo"), repoRoot: root, runId: "run", ownerPid: process.pid, hostEnv: hostile,
    startTimeoutMs: 5_000, stopTimeoutMs: 500,
  };
});
afterEach(async () => {
  await reapServers(root, { runId: "run" });
  rmSync(root, { recursive: true, force: true });
});

describe("environment", () => {
  it("passes only the allowlist", () => {
    expect(buildServerEnv({ hostEnv: hostile, tempDir: "/t" })).toEqual({
      PATH: hostile.PATH, HOME: "/t/home", OPENCODE_AUTH_FILE: "/t/home/opencode-auth.json", DEMO_HOST: "127.0.0.1",
      DEMO_PORT: "0", PELENLOTH_DB_PATH: "/t/pelenloth.db", PELENLOTH_ATTACHMENTS_DIR: "/t/attachments", TZ: "UTC", LANG: "C.UTF-8",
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

  it("kills a server that ignores SIGTERM", async () => {
    fake('process.removeAllListeners("SIGTERM"); process.on("SIGTERM", () => {});');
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
    const before = readdirSync(tmpdir()).filter((name) => name.startsWith("pelen-demo-"));
    await expect(startDemoServer(options)).rejects.toThrow(message);
    expect(readServerRecords(root)).toEqual([]);
    expect(readdirSync(tmpdir()).filter((name) => name.startsWith("pelen-demo-") && !before.includes(name))).toEqual([]);
  });

  it("presets user_version for the empty scenario", async () => {
    const demo = await startDemoServer({ ...options, scenario: "empty" });
    const db = new DatabaseSync(demo.dbPath);
    expect(db.prepare("PRAGMA user_version").get()).toEqual({ user_version: 1 });
    db.close();
    await demo.stop();
  });
});

describe("reaping", () => {
  const record = (pid: number, ownerPid: number, entry: string) => {
    const dir = join(stateDir(root), "servers");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${pid}.json`), JSON.stringify({
      pid, runId: "old", ownerPid, entry, tempDir: "/nonexistent", startedAt: new Date(0).toISOString(),
    }));
  };
  const DEAD = 2 ** 22 + 1; // above the Linux and macOS PID limits

  it("stops a leftover whose owner is gone, but not one with a live owner", async () => {
    const demo = await startDemoServer({ ...options, runId: "other" });
    expect(await reapServers(root)).toEqual([]);
    record(demo.pid(), DEAD, join(root, "demo/server/main.ts"));
    expect(await reapServers(root)).toEqual([demo.pid()]);
    expect(commandLineOf(demo.pid())).toBeNull();
    await demo.stop();
  });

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
