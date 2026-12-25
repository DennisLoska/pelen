import { createHash } from "node:crypto";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { processStart } from "../../scripts/lib/verification-evidence.mjs";
import type { RunManifest } from "../../scripts/lib/verification-evidence.mjs";
import type { RowId } from "../../scripts/lib/verification-matrix.mjs";
import {
  acquireLock,
  BlockedError,
  collectRecordings,
  createSession,
  flattenResults,
  hashFiles,
  installKey,
  keyframeArgs,
  ownTempDir,
  parseDemoArgs,
  passedJourneys,
  passedVideos,
  publishHint,
  reapProcessGroups,
  reapTempDirs,
  renderReport,
  rowsSupported,
  specProblems,
  suggestedRows,
  type DemoOptions,
} from "../../scripts/verify-demo.mjs";

const script = fileURLToPath(new URL("../../scripts/verify-demo.mjs", import.meta.url));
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
  vi.restoreAllMocks();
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

describe("command line", () => {
  it.each([["--help"], ["-h"]])("prints the usage for %s and succeeds", (flag) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [script, flag], { encoding: "utf8" });
    expect({ status, stderr }).toEqual({ status: 0, stderr: "" });
    expect(stdout).toMatch(/^Usage: npm run verify:demo/);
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

describe("recorded specs", () => {
  const JOURNEY = "tasks.e2e.ts";
  const ADHOC = "../../demo/.verify/adhoc/pin.e2e.ts";
  const options = { surfaces: ["tasks" as const], adhoc: ["demo/.verify/adhoc/pin.e2e.ts"], record: true };
  const PROJECTS = ["light", "dark", "record", "record-reduced-motion"];
  /** A report of one test per file and project; `statuses` holds the ones that did not pass, by project. */
  const report = (statuses: Record<string, string> = {}) => ({
    config: { rootDir: "/repo/tests/e2e" },
    suites: [[JOURNEY, ""], [ADHOC, "-adhoc"]].map(([title, suffix]) => ({
      title,
      specs: [{
        title: "works",
        tests: PROJECTS.map((name) => `${name}${suffix}`).map((projectName) => {
          const status = statuses[projectName] ?? "passed";
          return {
            projectName,
            status: status === "passed" ? "expected" : status === "skipped" ? "skipped" : "unexpected",
            results: [{ status, duration: 1, attachments: [{ name: "video", path: `/out/${projectName}.webm` }] }],
          };
        }),
      }],
    })),
  });
  const problems = (statuses?: Record<string, string>, overrides = {}) =>
    specProblems(report(statuses), { ...options, ...overrides }, "/repo");

  it("accepts specs that pass in every project", () => {
    expect(problems()).toEqual([]);
  });

  it.each(["record", "record-reduced-motion"])("needs a pass of every journey and ad-hoc spec in %s", (project) => {
    expect(problems({ [project]: "skipped" })).toEqual([expect.stringMatching(/tasks journey.*record/)]);
    expect(problems({ [`${project}-adhoc`]: "skipped" })).toEqual([expect.stringMatching(/pin\.e2e\.ts.*record/)]);
  });

  it("asks for the record projects only with --record, and always for both themes", () => {
    const skipped = { record: "skipped", "record-adhoc": "skipped" };
    expect(problems(skipped, { record: false })).toEqual([]);
    expect(problems({ dark: "skipped", "light-adhoc": "failed" })).toEqual([
      expect.stringMatching(/tasks journey.*light and dark/), expect.stringMatching(/pin\.e2e\.ts.*light and dark/),
    ]);
  });

  it("ignores the videos of tests that did not pass", () => {
    const videos = passedVideos(report({ record: "skipped", "record-reduced-motion-adhoc": "failed", light: "timedOut" }));
    expect(videos.map(({ project }) => project)).not.toEqual(expect.arrayContaining(["record"]));
    expect(videos.map(({ path }) => path)).toEqual([
      "/out/dark.webm", "/out/record-reduced-motion.webm", "/out/light-adhoc.webm", "/out/dark-adhoc.webm", "/out/record-adhoc.webm",
    ]);
  });

  describe("collectRecordings", () => {
    const RECORDED = ["record", "record-reduced-motion", "record-adhoc", "record-reduced-motion-adhoc"];
    const SPECS = ["tests/e2e/tasks.e2e.ts", "demo/.verify/adhoc/pin.e2e.ts"];

    /** Collects the videos of `attached` projects; those not in `existing` have no file, those in `still` no keyframes. */
    async function collect(
      { attached = RECORDED, existing = attached, still = [] }: { attached?: string[]; existing?: string[]; still?: string[] } = {},
    ) {
      const dir = tempDir();
      const runDir = join(dir, "run");
      for (const name of existing) write(join(dir, `${name}.webm`), name);
      const videoOf = (name: string) =>
        attached.includes(name) ? [{ name: "video", path: join(dir, `${name}.webm`) }] : [];
      const { suites } = report();
      const withVideos = {
        config: { rootDir: join(dir, "tests/e2e") },
        suites: suites.map((suite) => ({
          ...suite,
          specs: suite.specs.map((spec) => ({
            ...spec,
            tests: spec.tests.map((test) => ({
              ...test, results: [{ status: "passed", duration: 1, attachments: videoOf(test.projectName) }],
            })),
          })),
        })),
      };
      // Stands in for ffmpeg: the copied video holds the name of its project.
      const run = (_command: string, args: readonly string[]) => {
        const project = readFileSync(args[args.indexOf("-i") + 1]!, "utf8");
        if (!still.includes(project)) write(args.at(-1)!.replace("%02d", "01"), "png");
        return Promise.resolve({ code: 0, output: "" });
      };
      return collectRecordings({ repoRoot: dir, run }, withVideos, options, runDir);
    }

    it("names the spec and the record project of every video", async () => {
      const { recordings, problems: found } = await collect();
      expect(found).toEqual([]);
      expect(recordings.map(({ spec, project, sheets }) => [spec, project, sheets.length])).toEqual(
        SPECS.flatMap((spec) => [[spec, "record", 1], [spec, "record-reduced-motion", 1]]),
      );
    });

    it("needs a video of an ad-hoc spec even if the journey has one", async () => {
      const { problems: found } = await collect({ attached: ["record", "record-reduced-motion"] });
      expect(found).toEqual([
        expect.stringMatching(/pin\.e2e\.ts.*record and record-reduced-motion/),
      ]);
    });

    it.each([
      ["record-reduced-motion", /^the tasks journey.* record-reduced-motion$/],
      ["record", /^the tasks journey.* record$/],
      ["record-reduced-motion-adhoc", /^demo\/\.verify\/adhoc\/pin\.e2e\.ts.* record-reduced-motion$/],
    ])("names the missing video of %s", async (project, message) => {
      const others = RECORDED.filter((name) => name !== project);
      expect((await collect({ attached: others })).problems).toEqual([expect.stringMatching(message)]);
      expect((await collect({ existing: others })).problems).toEqual([expect.stringMatching(message)]);
      expect((await collect({ still: [project] })).problems).toContainEqual(expect.stringMatching(message));
    });

    it("names every selected spec when nothing was recorded", async () => {
      const { recordings, problems: found } = await collect({ attached: [] });
      expect(recordings).toEqual([]);
      expect(found).toEqual([expect.stringMatching(/tasks journey/), expect.stringMatching(/pin\.e2e\.ts/)]);
    });
  });
});

describe("suggestedRows", () => {
  it("leaves rows that need eyes unfinished", () => {
    const rows = suggestedRows(manifest({
      rows: ["V2", "V3", "V4"],
      shots: { surfaces: ["tasks"], before: "b".repeat(40) },
      recordings: [{
        name: "r", spec: "tests/e2e/tasks.e2e.ts", project: "record", video: "recordings/r.webm", sheets: ["recordings/r/sheet-01.png"],
      }],
    }));
    expect(rows.map((row) => row.split(" | ").slice(0, 3))).toEqual([
      ["V2", "PASS", "a".repeat(12)], ["V3", "TODO", "a".repeat(12)], ["V4", "TODO", "a".repeat(12)],
    ]);
  });

  it("does not suggest a PASS for V2 without a journey", () => {
    const [row] = suggestedRows(manifest({ journeys: [], adhoc: ["demo/.verify/adhoc/pin.e2e.ts"] }));
    expect(row).toMatch(/^V2 \| TODO \| a{12} \| <.*planned journeys.*pin\.e2e\.ts/);
    const [both] = suggestedRows(manifest({ adhoc: ["demo/.verify/adhoc/pin.e2e.ts"] }));
    expect(both).toMatch(/^V2 \| PASS \| a{12} \| journeys tasks, demo.*pin\.e2e\.ts/);
  });

  it("suggests nothing for a failed run or uncommitted changes", () => {
    expect(suggestedRows(manifest({ dirty: true }))).toEqual([]);
    expect(suggestedRows(manifest({ result: "failed" }))).toEqual([]);
  });

  it("names the publish command for runs that can back V3 or V4", () => {
    const shots = { surfaces: ["tasks" as const], before: "b".repeat(40) };
    expect(publishHint(manifest({ rows: ["V2", "V3"], shots }))).toMatch(/look at every image.*npm run verify:publish-media$/);
    expect(publishHint(manifest({ rows: ["V2"] }))).toBeNull();
    expect(publishHint(manifest({ rows: ["V2", "V3"], shots, dirty: true }))).toBeNull();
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

describe("reapTempDirs", () => {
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

    expect(reapTempDirs(repoRoot)).toEqual([stale.dir]);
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
    reapTempDirs(repoRoot);
    const listed = git("worktree", "list", "--porcelain");
    expect(listed).not.toContain(stale.dir);
    expect(listed).toContain(unmounted.dir);
    expect(existsSync(stale.record)).toBe(false);
  });

  it("removes a worktree that git refuses to remove, and keeps other missing ones registered", () => {
    const { repoRoot, git, worktree } = repository();
    const stale = worktree("pelen-verify-base-", dead);
    const unmounted = worktree("pelen-verify-demo-", dead);
    // What a killed `git worktree remove` leaves behind.
    rmSync(join(stale.dir, "repo/.git"));
    write(join(stale.dir, "repo/left.txt"), "");
    rmSync(unmounted.dir, { recursive: true });
    expect(() => git("worktree", "remove", "--force", "--force", join(stale.dir, "repo"))).toThrow(/\.git/);

    expect(reapTempDirs(repoRoot)).toEqual([stale.dir]);
    expect(existsSync(stale.dir) || existsSync(stale.record)).toBe(false);
    const listed = git("worktree", "list", "--porcelain");
    expect(listed).not.toContain(stale.dir);
    expect(listed).toContain(unmounted.dir);
  });

  it("warns about a worktree it cannot remove, keeps its record and goes on", () => {
    const { repoRoot, worktree } = repository();
    const first = worktree("pelen-verify-base-", dead);
    const second = worktree("pelen-verify-base-", dead);
    const [stuck, fine] = [first, second].sort((a, b) => (a.dir < b.dir ? -1 : 1)) as [typeof first, typeof first];
    const locked = join(stuck.dir, "locked");
    write(join(locked, "file"), "");
    chmodSync(locked, 0o500);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(reapTempDirs(repoRoot)).toEqual([fine.dir]);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(stuck.dir));
      expect(existsSync(stuck.record)).toBe(true);
    } finally {
      chmodSync(locked, 0o700);
    }
    expect(reapTempDirs(repoRoot)).toEqual([stuck.dir]);
    expect(existsSync(stuck.dir) || existsSync(stuck.record)).toBe(false);
  });

  it.each(["live", "media"] as const)("removes the %s directory of a killed command", async (kind) => {
    const repoRoot = realpathSync(tempDir());
    const session = createSession({ repoRoot });
    const { dir, remove } = ownTempDir(session, kind);
    expect(basename(dir)).toMatch(new RegExp(`^pelen-verify-${kind}-`));
    const record = join(repoRoot, "demo/.verify/state", kind, `${basename(dir)}.json`);
    tempDirs.push(dir);
    write(join(dir, "results.json"), "raw reply");
    expect(reapTempDirs(repoRoot)).toEqual([]);
    write(record, JSON.stringify({ ...JSON.parse(readFileSync(record, "utf8")), ownerPid: 999_999 }));
    expect(reapTempDirs(repoRoot)).toEqual([dir]);
    expect(existsSync(dir) || existsSync(record)).toBe(false);
    await remove();

    const again = ownTempDir(session, kind);
    await session.end();
    expect(existsSync(again.dir)).toBe(false);
    expect(readdirSync(dirname(record))).toEqual([]);
  });
});

describe("process groups", () => {
  const groupsDir = (repoRoot: string) => join(repoRoot, "demo/.verify/state/processes");
  const records = (repoRoot: string) => (existsSync(groupsDir(repoRoot)) ? readdirSync(groupsDir(repoRoot)) : []);
  const isAlive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  const dead = { ownerPid: process.pid, ownerStart: "1" };
  const groups: number[] = [];
  afterEach(() => {
    for (const pid of groups.splice(0)) {
      try {
        process.kill(-pid, "SIGKILL");
      } catch {
        // Already gone, as expected.
      }
    }
  });

  /** A process group of its own, with a record like the one of a run. */
  function group(repoRoot: string, owner: object, overrides: object = {}, command = "exec sleep 60") {
    const child = spawn("sh", ["-c", command], { detached: true, stdio: "ignore" });
    const pid = child.pid!;
    groups.push(pid);
    const exited = new Promise((done) => child.once("exit", done));
    const record = join(groupsDir(repoRoot), `${pid}.json`);
    write(record, JSON.stringify({ pid, start: processStart(pid), stopSignal: "SIGTERM", ...owner, ...overrides }));
    return { pid, record, exited };
  }

  it("records a child while it runs", async () => {
    const repoRoot = tempDir();
    const session = createSession({ repoRoot });
    const running = session.run("sh", ["-c", "read line"], { output: "ignore" }).catch((error: Error) => error.message);
    const [name] = records(repoRoot);
    const pid = Number(name?.replace(".json", ""));
    groups.push(pid);
    expect(JSON.parse(readFileSync(join(groupsDir(repoRoot), name!), "utf8"))).toEqual({
      pid, start: expect.any(String), stopSignal: "SIGTERM", ownerPid: process.pid, ownerStart: processStart(process.pid),
    });
    await running;
    expect(records(repoRoot)).toEqual([]);

    const stopped = session.run("sleep", ["60"]).catch((error: Error) => error.message);
    expect(records(repoRoot)).toHaveLength(1);
    expect(await session.end()).toBe(true);
    expect(await stopped).toBe("interrupted");
    expect(records(repoRoot)).toEqual([]);
  });

  it("stops what a killed run left running", async () => {
    const repoRoot = tempDir();
    const code = `
      const { createSession } = await import(${JSON.stringify(pathToFileURL(script).href)});
      await createSession({ repoRoot: ${JSON.stringify(repoRoot)} }).run("sh", ["-c", "sleep 60; true"]);
    `;
    const owner = spawn(process.execPath, ["--input-type=module", "-e", code], { stdio: "ignore" });
    const exited = new Promise((done) => owner.once("exit", done));
    await vi.waitFor(() => expect(records(repoRoot)).toHaveLength(1), { timeout: 10_000 });
    const pid = Number(records(repoRoot)[0]!.replace(".json", ""));
    groups.push(pid);
    expect(await reapProcessGroups(repoRoot)).toEqual([]);
    owner.kill("SIGKILL");
    await exited;
    expect(isAlive(-pid)).toBe(true);
    expect(await reapProcessGroups(repoRoot)).toEqual([pid]);
    expect(isAlive(-pid)).toBe(false);
    expect(records(repoRoot)).toEqual([]);
  });

  it("kills a group that ignores the stop signal", async () => {
    const repoRoot = tempDir();
    const { pid, exited } = group(repoRoot, dead, {}, "trap '' TERM; while :; do sleep 0.1; done");
    await delay(200);
    expect(await reapProcessGroups(repoRoot, { stopTimeoutMs: 300 })).toEqual([pid]);
    await exited;
    expect(records(repoRoot)).toEqual([]);
  });

  it("never signals a process that only inherited the PID", async () => {
    const repoRoot = tempDir();
    const reused = group(repoRoot, dead, { start: "1" });
    expect(await reapProcessGroups(repoRoot)).toEqual([]);
    expect(isAlive(reused.pid)).toBe(true);
    expect(records(repoRoot)).toEqual([]);
  });

  it("reports a group without its recorded leader instead of signalling it", async () => {
    const repoRoot = tempDir();
    const { pid, exited } = group(repoRoot, dead, {}, "sleep 60 & exit 0");
    await exited;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await reapProcessGroups(repoRoot)).toEqual([]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(`kill -- -${pid}`));
    expect(isAlive(-pid)).toBe(true);
    expect(records(repoRoot)).toEqual([`${pid}.json`]);
    process.kill(-pid, "SIGKILL");
    await vi.waitFor(() => expect(isAlive(-pid)).toBe(false));
    await reapProcessGroups(repoRoot);
    expect(records(repoRoot)).toEqual([]);
  });

  it("ignores records that do not name a process group", async () => {
    const repoRoot = tempDir();
    const kill = vi.spyOn(process, "kill").mockImplementation(() => true);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const pid of [-1, 0, 1, 1.5, "7", null]) {
      write(join(groupsDir(repoRoot), `${pid}.json`), JSON.stringify({ pid, start: "1", stopSignal: "SIGTERM", ...dead }));
    }
    write(join(groupsDir(repoRoot), "8.json"), "{");
    expect(await reapProcessGroups(repoRoot)).toEqual([]);
    expect(kill).not.toHaveBeenCalled();
  });
});
