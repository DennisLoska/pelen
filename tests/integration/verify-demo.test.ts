import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { RunManifest } from "../../scripts/lib/verification-evidence.mjs";
import type { RowId } from "../../scripts/lib/verification-matrix.mjs";
import {
  acquireLock,
  BlockedError,
  flattenResults,
  hashFiles,
  installKey,
  keyframeArgs,
  parseDemoArgs,
  passedJourneys,
  reapWorktrees,
  renderReport,
  rowsSupported,
  suggestedRows,
  type DemoOptions,
} from "../../scripts/verify-demo.mjs";

const tempDirs: string[] = [];

function tempDir(prefix = "pelen-verify-demo-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function write(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

function manifest(overrides: Partial<RunManifest> = {}): RunManifest {
  return {
    version: 1,
    id: "20261222-101500-ab12",
    startedAt: "2026-12-22T10:15:00.000Z",
    finishedAt: "2026-12-22T10:16:00.000Z",
    mode: "offline",
    base: "b".repeat(40),
    head: "a".repeat(40),
    dirty: false,
    result: "passed",
    rows: ["V2"],
    journeys: ["tasks"],
    shots: null,
    recordings: [],
    adhoc: [],
    tests: [],
    live: null,
    files: [],
    ...overrides,
  };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("parseDemoArgs", () => {
  it.each([
    [["--surface", "tasks,chat"], { surfaces: ["tasks", "chat"], shots: [] }],
    [["--surface", "chat", "--shots", "--before"], { surfaces: ["chat"], shots: ["chat"], before: true }],
    [["--surface=tasks", "--shots=tasks,eval"], { surfaces: ["tasks"], shots: ["tasks", "eval"] }],
    [["--serve", "--scenario", "empty"], { serve: true, scenario: "empty" }],
    [["--live", "openai"], { live: "openai" }],
  ])("parses %j", (argv, expected) => expect(parseDemoArgs(argv)).toMatchObject(expected));

  it.each([
    [[]], [["--surface", "nope"]], [["--surface"]], [["--before", "--surface", "tasks"]], [["--record"]], [["--shots"]],
    [["--serve", "--surface", "tasks"]], [["--live", "openai", "--record"]], [["--live", "nope"]], [["--scenario", "x", "--serve"]],
    [["--adhoc", "tests/e2e/tasks.e2e.ts"]], [["--adhoc", "demo/.verify/adhoc/../../server/app.ts"]], [["--wat"]],
  ])("rejects %j", (argv) => expect(() => parseDemoArgs(argv)).toThrow());

  it("names --shots when --before is used without it", () => {
    expect(() => parseDemoArgs(["--surface", "tasks", "--before"])).toThrow(/--shots/);
  });

  it.each([
    [["--surface", "tasks", "--scenario", "empty"]], [["--live", "openai", "--scenario", "empty"]], [["--serve", "--base", "main"]],
    [["--shots", "tasks"]], [["--shots="]], [["--surface", "tasks,"]], [["--surface", "tasks", "--surface", "chat"]],
    [["--before=yes", "--shots=tasks"]], [["--shots=tasks", "--record"]], [["--surface", "--record"]],
  ])("rejects %j, which would silently do something else", (argv) => {
    expect(() => parseDemoArgs(argv)).toThrow();
  });

  it("accepts existing ad-hoc specs and nothing that leaves their directory", () => {
    const repoRoot = tempDir();
    const adhoc = join(repoRoot, "demo/.verify/adhoc");
    write(join(adhoc, "pin.e2e.ts"), "");
    write(join(adhoc, "motion/drag.e2e.ts"), "");
    write(join(adhoc, "a,b.e2e.ts"), "");
    write(join(repoRoot, "outside.e2e.ts"), "");
    symlinkSync(join(repoRoot, "outside.e2e.ts"), join(adhoc, "link.e2e.ts"));
    const parse = (...files: string[]) => parseDemoArgs(files.flatMap((file) => ["--adhoc", file]), { repoRoot }).adhoc;

    const pin = "demo/.verify/adhoc/pin.e2e.ts";
    expect(parse(pin, join(adhoc, "motion/drag.e2e.ts"), pin)).toEqual([pin, "demo/.verify/adhoc/motion/drag.e2e.ts"]);
    for (const name of ["missing.e2e.ts", "link.e2e.ts", "a,b.e2e.ts", "../../../outside.e2e.ts"]) {
      expect(() => parse(`demo/.verify/adhoc/${name}`), name).toThrow(/--adhoc/);
    }
  });
});

describe("flattenResults", () => {
  const result = (status: string, duration: number, workerIndex: number) => ({
    workerIndex,
    parallelIndex: workerIndex,
    status,
    duration,
    errors: [],
    stdout: [],
    stderr: [],
    retry: 0,
    startTime: "2026-12-22T10:15:00.000Z",
    attachments: [],
  });

  const testEntry = (projectName: string, status: string, testStatus: string, duration: number, workerIndex: number) => ({
    timeout: 60_000,
    annotations: [],
    expectedStatus: "passed",
    projectId: projectName,
    projectName,
    status: testStatus,
    results: [result(status, duration, workerIndex)],
  });

  const report = {
    config: {
      rootDir: "/repo",
      projects: [{ name: "chromium-light" }, { name: "chromium-dark" }],
    },
    suites: [
      {
        title: "tasks.e2e.ts",
        file: "tasks.e2e.ts",
        column: 0,
        line: 0,
        specs: [],
        suites: [
          {
            title: "tasks journey",
            file: "tasks.e2e.ts",
            column: 0,
            line: 1,
            specs: [
              {
                title: "creates a task",
                ok: false,
                tags: [],
                tests: [
                  testEntry("chromium-light", "failed", "unexpected", 1500, 0),
                  testEntry("chromium-dark", "passed", "expected", 900, 1),
                ],
              },
            ],
            suites: [
              {
                title: "editing",
                file: "tasks.e2e.ts",
                column: 0,
                line: 20,
                specs: [
                  {
                    title: "keeps the title",
                    ok: true,
                    tags: [],
                    tests: [
                      testEntry("chromium-light", "passed", "expected", 110, 2),
                      testEntry("chromium-dark", "passed", "expected", 120, 3),
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
    errors: [],
    stats: {
      startTime: "2026-12-22T10:15:00.000Z",
      duration: 3000,
      expected: 3,
      skipped: 0,
      unexpected: 1,
      flaky: 0,
    },
  };

  it("flattens nested suites across projects and keeps the failure", () => {
    const flattened = flattenResults(report);
    expect(flattened).toHaveLength(4);
    expect(flattened).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          project: "chromium-light",
          status: "failed",
          durationMs: 1500,
        }),
        expect.objectContaining({
          project: "chromium-dark",
          status: "passed",
          durationMs: 900,
        }),
        expect.objectContaining({
          project: "chromium-light",
          status: "passed",
          durationMs: 110,
        }),
        expect.objectContaining({
          project: "chromium-dark",
          status: "passed",
          durationMs: 120,
        }),
      ]),
    );
    expect(flattened.filter((entry) => entry.title.includes("creates a task"))).toHaveLength(2);
    expect(flattened.filter((entry) => entry.title.includes("keeps the title"))).toHaveLength(2);
  });
});

describe("rowsSupported", () => {
  const cases: Array<[DemoOptions, RowId[]]> = [
    [{ surfaces: ["tasks"] }, ["V2"]],
    [{ surfaces: [], adhoc: ["demo/.verify/adhoc/probe.e2e.ts"] }, ["V2"]],
    [{ surfaces: ["tasks"], shots: ["tasks"] }, ["V2"]],
    [{ surfaces: ["tasks"], shots: ["tasks"], before: true }, ["V2", "V3"]],
    [{ surfaces: ["tasks"], record: true }, ["V2", "V4"]],
    [{ surfaces: ["tasks"], shots: ["tasks"], before: true, record: true }, ["V2", "V3", "V4"]],
    [{ live: "openai" }, ["V7"]],
    [{ serve: true, scenario: "empty" }, []],
  ];

  it.each(cases)("supports %j as %j", (options, expected) => {
    expect(rowsSupported(options)).toEqual(expected);
  });
});

describe("renderReport", () => {
  it("escapes HTML in test titles", () => {
    const html = renderReport(
      manifest({
        tests: [
          {
            title: "shows <script>alert(1)</script>",
            project: "chromium-light",
            status: "passed",
            durationMs: 12,
          },
        ],
      }),
    );
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("pairs before and after images per surface, theme and width", () => {
    const html = renderReport(
      manifest({
        rows: ["V2", "V3"],
        shots: { surfaces: ["tasks"], before: "b".repeat(40) },
      }),
    );
    for (const colorScheme of ["light", "dark"]) {
      for (const width of [1280, 390]) {
        const before = `shots/before/tasks-${colorScheme}-${width}.png`;
        const after = `shots/after/tasks-${colorScheme}-${width}.png`;
        expect(html).toContain(before);
        expect(html).toContain(after);
        expect(html.indexOf(before)).toBeLessThan(html.indexOf(after));
      }
    }
  });
});

describe("hashFiles", () => {
  it("hashes sorted POSIX paths and skips manifest.json and report.html", () => {
    const dir = tempDir();
    const files: Record<string, string> = {
      "manifest.json": "{}\n",
      "report.html": "<!doctype html>\n",
      "z-last.txt": "last\n",
      "a/deep.txt": "nested\n",
    };
    for (const [path, content] of Object.entries(files)) {
      write(join(dir, path), content);
    }
    const expected = ["a/deep.txt", "z-last.txt"].map((path) => {
      const bytes = Buffer.from(files[path]);
      return {
        path,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        bytes: bytes.length,
      };
    });
    expect(hashFiles(dir)).toEqual(expected);
  });
});

describe("keyframeArgs", () => {
  it("lays out deduplicated 640px tiles up to twelve sheets", () => {
    const video = join("demo", ".verify", "runs", "id", "recordings", "tasks.webm");
    const outDir = join("demo", ".verify", "runs", "id", "recordings", "tasks");
    expect(keyframeArgs(video, outDir)).toEqual([
      "-nostdin", "-v", "error", "-y", "-i", video,
      // Drop unchanged frames, then lay the rest out in reading order.
      "-vf", "mpdecimate,scale=640:-2,tile=4x4:padding=6",
      "-fps_mode", "vfr", "-frames:v", "12", join(outDir, "sheet-%02d.png"),
    ]);
  });
});

describe("installKey", () => {
  it("changes when demo/package-lock.json or demo/package.json changes", () => {
    const demoRoot = join(tempDir(), "demo");
    write(join(demoRoot, "package.json"), '{ "name": "pelen-demo" }\n');
    write(join(demoRoot, "package-lock.json"), '{ "lockfileVersion": 3 }\n');
    const first = installKey(demoRoot);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(installKey(demoRoot)).toBe(first);

    write(join(demoRoot, "package-lock.json"), '{ "lockfileVersion": 3, "packages": {} }\n');
    const second = installKey(demoRoot);
    expect(second).not.toBe(first);

    write(join(demoRoot, "package.json"), '{ "name": "pelen-demo", "version": "2.0.0" }\n');
    const third = installKey(demoRoot);
    expect(third).not.toBe(second);
    expect(third).not.toBe(first);
  });
});

describe("passedJourneys", () => {
  const entry = (projectName: string, status: string) => ({
    projectName, status: status === "passed" ? "expected" : status === "skipped" ? "skipped" : "unexpected",
    results: [{ status, duration: 1 }],
  });
  const report = (...tests: object[]) => ({ suites: [{ title: "tasks.e2e.ts", specs: [{ title: "works", tests }] }] });

  it("needs a pass in both themes and no failure anywhere", () => {
    const both = [entry("light", "passed"), entry("dark", "passed")];
    expect(passedJourneys(report(...both), ["tasks", "chat"])).toEqual(["tasks"]);
    expect(passedJourneys(report(entry("light", "passed")), ["tasks"])).toEqual([]);
    expect(passedJourneys(report(entry("light", "passed"), entry("dark", "failed")), ["tasks"])).toEqual([]);
    expect(passedJourneys(report(entry("light", "passed"), entry("dark", "skipped")), ["tasks"])).toEqual([]);
    expect(passedJourneys(report(...both, entry("record", "timedOut")), ["tasks"])).toEqual([]);
    expect(passedJourneys({}, ["tasks"])).toEqual([]);
  });
});

describe("suggestedRows", () => {
  it("leaves rows that need eyes unfinished", () => {
    const rows = suggestedRows(manifest({
      rows: ["V2", "V3", "V4"],
      shots: { surfaces: ["tasks"], before: "b".repeat(40) },
      recordings: [{ name: "r", video: "recordings/r.webm", sheets: ["recordings/r/sheet-01.png"] }],
    }));
    expect(rows.map((row) => row.split(" | ").slice(0, 3))).toEqual([
      ["V2", "PASS", "a".repeat(12)], ["V3", "TODO", "a".repeat(12)], ["V4", "TODO", "a".repeat(12)],
    ]);
  });

  it("suggests nothing for a failed run or uncommitted changes", () => {
    expect(suggestedRows(manifest({ dirty: true }))).toEqual([]);
    expect(suggestedRows(manifest({ result: "failed" }))).toEqual([]);
  });
});

describe("acquireLock", () => {
  const lockOf = (repoRoot: string) => join(repoRoot, "demo/.verify/state/lock");
  const stateOf = (repoRoot: string) => readdirSync(join(repoRoot, "demo/.verify/state"));

  it("admits one run at a time and leaves nothing behind", () => {
    const repoRoot = tempDir();
    const release = acquireLock(repoRoot);
    expect(() => acquireLock(repoRoot)).toThrow(BlockedError);
    expect(() => acquireLock(repoRoot)).toThrow(`PID ${process.pid}`);
    expect(stateOf(repoRoot)).toEqual(["lock"]);
    release();
    expect(stateOf(repoRoot)).toEqual([]);
    acquireLock(repoRoot)();
  });

  it("replaces the lock of a process whose PID now belongs to another one", () => {
    const repoRoot = tempDir();
    acquireLock(repoRoot);
    const path = join(lockOf(repoRoot), "owner.json");
    const owner = JSON.parse(readFileSync(path, "utf8")) as { ownerStart: string; token: string };
    expect(owner.ownerStart).toBeTruthy();
    write(path, JSON.stringify({ ...owner, ownerStart: "1", token: "old" }));
    const release = acquireLock(repoRoot);
    // The name of the replaced lock stays taken, which stops a contender that still sees the old owner.
    expect(stateOf(repoRoot).sort()).toEqual(["lock", "lock-stale-old"]);
    release();
    expect(existsSync(lockOf(repoRoot))).toBe(false);
  });

  it("never releases a lock that has a new owner", () => {
    const repoRoot = tempDir();
    const release = acquireLock(repoRoot);
    write(join(lockOf(repoRoot), "owner.json"), JSON.stringify({ ownerPid: process.pid, token: "other" }));
    release();
    expect(existsSync(lockOf(repoRoot))).toBe(true);
  });
});

describe("reapWorktrees", () => {
  function repository() {
    const repoRoot = realpathSync(tempDir());
    const git = (...args: string[]) => execFileSync("git", args, { cwd: repoRoot, encoding: "utf8", stdio: "pipe" });
    git("init", "-q");
    git("-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "--no-verify", "-m", "x");
    const worktree = (prefix: string, owner: object) => {
      const dir = realpathSync(tempDir(prefix));
      git("worktree", "add", "-q", "--detach", join(dir, "repo"));
      const name = dir.split("/").at(-1);
      const record = join(repoRoot, "demo/.verify/state/worktrees", `${name}.json`);
      write(record, JSON.stringify({ path: dir, ...owner }));
      return { dir, record };
    };
    return { repoRoot, git, worktree };
  }
  const dead = { ownerPid: process.pid, ownerStart: "1" };

  it("removes only base worktrees whose owner is gone", () => {
    const { repoRoot, git, worktree } = repository();
    const stale = worktree("pelen-verify-base-", dead);
    const active = worktree("pelen-verify-base-", { ownerPid: process.pid });
    const foreign = worktree("pelen-verify-demo-", dead);

    expect(reapWorktrees(repoRoot)).toEqual([stale.dir]);
    expect(existsSync(stale.dir) || existsSync(stale.record)).toBe(false);
    for (const { dir, record } of [active, foreign]) expect(existsSync(join(dir, "repo")) && existsSync(record)).toBe(true);
    const listed = git("worktree", "list", "--porcelain");
    expect(listed).not.toContain(stale.dir);
    expect(listed).toContain(active.dir);
    expect(listed).toContain(foreign.dir);
  });

  it("finishes an interrupted removal and keeps other missing worktrees registered", () => {
    const { repoRoot, git, worktree } = repository();
    const stale = worktree("pelen-verify-base-", dead);
    const unmounted = worktree("pelen-verify-demo-", dead);
    rmSync(stale.dir, { recursive: true });
    rmSync(unmounted.dir, { recursive: true });
    reapWorktrees(repoRoot);
    const listed = git("worktree", "list", "--porcelain");
    expect(listed).not.toContain(stale.dir);
    expect(listed).toContain(unmounted.dir);
    expect(existsSync(stale.record)).toBe(false);
  });
});
