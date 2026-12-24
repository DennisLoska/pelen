import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { crc32 } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { RunManifest } from "../../scripts/lib/verification-evidence.mjs";
import {
  createReceipt, findMediaBlock, MAX_FILE_BYTES, MEDIA_BRANCH, MEDIA_END, MEDIA_START, mediaPath, parseGitHubRemote,
  publishFiles, readReceipt, receiptProblem, renderMediaBlock, renderSummary, scanMedia, selectFiles, upsertMediaBlock,
  writeReceipt, type MediaItem,
} from "../../scripts/lib/verification-media.mjs";

const HEAD = "0123456789abcdef0123456789abcdef01234567";
const COMMIT = "89abcdef0123456789abcdef0123456789abcdef";
const RUN = "20261224-101500-ab12";
const REPOSITORY = "example/pelen";
const body = "a1B2".repeat(6);
const fakeKey = ["sk", "ant", body].join("-");

const tempDirs: string[] = [];
function tempDir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "pelen-media-test-")));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");

function chunk(type: string, data = Buffer.alloc(0)): Buffer {
  const content = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(content));
  return Buffer.concat([length, content, crc]);
}
const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const png = (text = "pixels", ...extra: Buffer[]) =>
  Buffer.concat([signature, chunk("IHDR", Buffer.alloc(13)), ...extra, chunk("IDAT", Buffer.from(text)), chunk("IEND")]);
const webm = (text = "frames") => Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.from(text)]);

const recording = (name: string, spec: string, sheets = 1) => ({
  name, spec, project: "record", video: `recordings/${name}.webm`,
  sheets: Array.from({ length: sheets }, (_, index) => `recordings/${name}/sheet-0${index + 1}.png`),
});
const shotPaths = (surface: string, when: string) =>
  ["dark", "light"].flatMap((theme) => [1280, 390].map((width) => `shots/${when}/${surface}-${theme}-${width}.png`));

/** Writes the files of a run and returns its directory and manifest. */
function makeRun(files: Record<string, Buffer>, overrides: Partial<RunManifest> = {}, repoRoot = tempDir()) {
  const id = overrides.id ?? RUN;
  const dir = join(repoRoot, "demo/.verify/runs", id);
  for (const [path, data] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), data);
  }
  const manifest: RunManifest = {
    version: 1, id, startedAt: "2026-12-24T10:15:00.000Z", finishedAt: "2026-12-24T10:16:00.000Z", mode: "offline",
    base: COMMIT, head: HEAD, dirty: false, result: "passed", rows: ["V2", "V3", "V4"], journeys: ["tasks"],
    shots: { surfaces: ["tasks"], before: COMMIT }, recordings: [], adhoc: [], tests: [], live: null,
    files: Object.entries(files).map(([path, data]) => ({ path, sha256: sha256(data), bytes: data.length })),
    ...overrides,
  };
  return { repoRoot, dir, manifest };
}
const pngs = (paths: string[]) => Object.fromEntries(paths.map((path) => [path, png(path)]));

describe("parseGitHubRemote", () => {
  it.each([
    "git@github.com:example/pelen.git", "github.com:example/pelen", "ssh://git@github.com/example/pelen.git",
    "ssh://git@github.com:22/example/pelen", "https://github.com/example/pelen", "https://github.com/example/pelen.git/",
    `https://user:${"x".repeat(20)}@github.com/example/pelen.git`,
  ])("reads %s", (url) => {
    expect(parseGitHubRemote(url)).toEqual({ owner: "example", repo: "pelen" });
  });

  it.each([
    "/srv/git/pelen.git", "https://gitlab.com/example/pelen.git", "https://github.com.evil.example/example/pelen",
    "https://evil.example/github.com/example/pelen", "http://github.com/example/pelen", "https://github.com/example",
    "https://github.com/example/pelen/extra", "https://github.com/example/..", "https://github.com/ex)ample/pelen", "",
  ])("refuses %j", (url) => {
    expect(parseGitHubRemote(url)).toBeNull();
  });
});

describe("selectFiles", () => {
  const system = recording("record-system", "tests/e2e/system.e2e.ts");
  const tasks = recording("record-tasks", "tests/e2e/tasks.e2e.ts", 2);
  const { manifest } = makeRun(
    pngs([
      "shots/after/tasks-light-390.png", "shots/before/tasks-light-390.png", "shots/after/system-dark-1280.png",
      tasks.video, ...tasks.sheets, system.video, ...system.sheets,
      "results.json", "live.json", "test-results/trace.png", "shots/after/tasks-sepia-390.png", "shots/after/admin-light-390.png",
      "shots/after/tasks-light-390.png.txt", "recordings/unlisted.webm", "recordings/record-tasks/notes.txt",
    ]),
    { recordings: [tasks, system] },
  );
  const publishable = ["shots/after/tasks-light-390.png", "shots/before/tasks-light-390.png", tasks.video, ...tasks.sheets];
  const telemetry = ["shots/after/system-dark-1280.png", system.video, ...system.sheets];

  it("takes only listed screenshots, recordings and sheets, and withholds host telemetry", () => {
    const { published, withheld } = selectFiles(manifest);
    expect(published.map(({ path }) => path)).toEqual(publishable);
    expect(withheld.map(({ path }) => path)).toEqual(telemetry);
    expect(withheld.every(({ reason }) => reason === "host-telemetry")).toBe(true);
  });

  it("publishes host telemetry only on request", () => {
    const { published, withheld } = selectFiles(manifest, { allowHostTelemetry: true });
    expect(published.map(({ path }) => path).sort()).toEqual([...publishable, ...telemetry].sort());
    expect(withheld).toEqual([]);
  });

  it("withholds ad-hoc recordings when the run or spec touches system telemetry", () => {
    const gpu = recording("record-adhoc-gpu", "demo/.verify/adhoc/gpu.e2e.ts", 2);
    const gpuPaths = [gpu.video, ...gpu.sheets];
    const sysSpec = recording("record-adhoc-sys", "demo/.verify/adhoc/system-metrics.e2e.ts");
    const sysSpecPaths = [sysSpec.video, ...sysSpec.sheets];
    const sysUnderscore = recording("record-adhoc-sys-u", "demo/.verify/adhoc/system_metrics.e2e.ts");
    const sysUnderscorePaths = [sysUnderscore.video, ...sysUnderscore.sheets];
    const sysCamel = recording("record-adhoc-sys-c", "demo/.verify/adhoc/systemView.e2e.ts");
    const sysCamelPaths = [sysCamel.video, ...sysCamel.sheets];

    const cases = [
      { files: gpuPaths, overrides: { journeys: ["system"], shots: null, recordings: [gpu] } as Partial<RunManifest> },
      {
        files: gpuPaths,
        overrides: { journeys: ["chat"], shots: { surfaces: ["system"], before: COMMIT }, recordings: [gpu] } as Partial<RunManifest>,
      },
      {
        files: sysSpecPaths,
        overrides: { journeys: ["chat"], shots: { surfaces: ["chat"], before: COMMIT }, recordings: [sysSpec] } as Partial<RunManifest>,
      },
      {
        files: sysUnderscorePaths,
        overrides: { journeys: ["chat"], shots: { surfaces: ["chat"], before: COMMIT }, recordings: [sysUnderscore] } as Partial<RunManifest>,
      },
      {
        files: sysCamelPaths,
        overrides: { journeys: ["chat"], shots: { surfaces: ["chat"], before: COMMIT }, recordings: [sysCamel] } as Partial<RunManifest>,
      },
      {
        files: gpuPaths,
        overrides: { journeys: [], shots: null, recordings: [gpu] } as Partial<RunManifest>,
      },
    ];

    for (const { files, overrides } of cases) {
      const { manifest: runManifest } = makeRun(pngs(files), overrides);
      const denied = selectFiles(runManifest);
      expect(denied.published).toEqual([]);
      expect(denied.withheld.map(({ path }) => path)).toEqual(files);
      expect(denied.withheld.every(({ reason }) => reason === "host-telemetry")).toBe(true);

      const allowed = selectFiles(runManifest, { allowHostTelemetry: true });
      expect(allowed.published.map(({ path }) => path)).toEqual(files);
      expect(allowed.withheld).toEqual([]);
    }
  });

  it("withholds recordings whose spec is missing or empty", () => {
    const missingSpec = {
      name: "record-legacy",
      project: "record",
      video: "recordings/record-legacy.webm",
      sheets: ["recordings/record-legacy/sheet-01.png"],
    } as unknown as RunManifest["recordings"][number];
    const emptySpec = recording("record-empty", "");
    const files = [missingSpec.video, ...missingSpec.sheets, emptySpec.video, ...emptySpec.sheets];
    const { manifest: runManifest } = makeRun(pngs(files), {
      journeys: ["chat"],
      shots: { surfaces: ["chat"], before: COMMIT },
      recordings: [missingSpec, emptySpec],
    });

    const denied = selectFiles(runManifest);
    expect(denied.published).toEqual([]);
    expect(denied.withheld.map(({ path }) => path)).toEqual(files);
    expect(denied.withheld.every(({ reason }) => reason === "host-telemetry")).toBe(true);

    const allowed = selectFiles(runManifest, { allowHostTelemetry: true });
    expect(allowed.published.map(({ path }) => path)).toEqual(files);
    expect(allowed.withheld).toEqual([]);
  });

  it("publishes ad-hoc recordings for non-system runs by default", () => {
    const scroll = recording("record-adhoc-scroll", "demo/.verify/adhoc/scroll.e2e.ts", 2);
    const files = [scroll.video, ...scroll.sheets];
    const { manifest: runManifest } = makeRun(pngs(files), {
      journeys: ["chat"],
      shots: { surfaces: ["chat"], before: COMMIT },
      recordings: [scroll],
    });

    const selected = selectFiles(runManifest);
    expect(selected.published.map(({ path }) => path)).toEqual(files);
    expect(selected.withheld).toEqual([]);
  });

  it("builds paths on the Media Branch from checked parts only", () => {
    expect(mediaPath(manifest, "shots/after/a.png")).toBe(`pr-media/0123456789ab/${RUN}/shots/after/a.png`);
    expect(() => mediaPath({ id: "../x", head: HEAD }, "a")).toThrow(/invalid/);
    expect(() => mediaPath({ id: RUN, head: "main" }, "a")).toThrow(/invalid/);
  });
});

describe("scanMedia", () => {
  const PATH = "shots/after/tasks-light-390.png";
  function scan(data: Buffer, { path = PATH, env = {}, texts = [] as string[] } = {}) {
    const { dir } = makeRun({ [path]: data });
    return scanMedia([{ runDir: dir, path, target: `pr-media/${path}`, sha256: sha256(data) }], { env, texts });
  }

  it("returns the bytes it checked under their path on the Media Branch", () => {
    const data = png(
      "x",
      chunk("pHYs", Buffer.alloc(9)),
      chunk("gAMA", Buffer.alloc(4)),
      chunk("cHRM", Buffer.alloc(32)),
      chunk("sRGB", Buffer.alloc(1)),
      chunk("PLTE", Buffer.alloc(6)),
      chunk("tRNS", Buffer.alloc(2)),
    );
    expect(scan(data)).toEqual({ files: [{ path: `pr-media/${PATH}`, data }], errors: [] });
    expect(scan(webm(), { path: "recordings/a.webm" }).errors).toEqual([]);
  });

  const damaged = png();
  damaged[damaged.length - 1]! ^= 1;
  it.each([
    ["no PNG", Buffer.from("text"), /is not a PNG file/],
    ["a text chunk", png("x", chunk("tEXt", Buffer.from("Comment\0hi"))), /not on the list of safe ones/],
    ["a compressed text chunk", png("x", chunk("zTXt")), /not on the list of safe ones/],
    ["an international text chunk", png("x", chunk("iTXt")), /not on the list of safe ones/],
    ["an EXIF chunk", png("x", chunk("eXIf")), /not on the list of safe ones/],
    ["trailing bytes", Buffer.concat([png(), Buffer.from("x")]), /data after the end/],
    ["a second image", Buffer.concat([png(), png()]), /data after the end/],
    ["a truncated chunk", png().subarray(0, 48), /truncated/],
    ["no end chunk", png().subarray(0, -12), /no PNG end chunk/],
    ["a damaged chunk", damaged, /damaged/],
    ["a second header", png("x", chunk("IHDR", Buffer.alloc(13))), /one PNG header/],
    ["a wrong-sized header", Buffer.concat([signature, chunk("IHDR", Buffer.alloc(12)), chunk("IDAT", Buffer.from("x")), chunk("IEND")]), /IHDR.*length/],
    ["an oversized pHYs chunk", png("x", chunk("pHYs", Buffer.alloc(10))), /pHYs.*length/],
    ["a wrong-sized gAMA chunk", png("x", chunk("gAMA", Buffer.alloc(5))), /gAMA.*length/],
    ["a wrong-sized cHRM chunk", png("x", chunk("cHRM", Buffer.alloc(31))), /cHRM.*length/],
    ["a wrong-sized sRGB chunk", png("x", chunk("sRGB", Buffer.alloc(2))), /sRGB.*length/],
    ["an oversized PLTE chunk", png("x", chunk("PLTE", Buffer.alloc(771))), /PLTE.*length/],
    ["a misaligned PLTE chunk", png("x", chunk("PLTE", Buffer.alloc(4))), /PLTE.*length/],
    ["an oversized tRNS chunk", png("x", chunk("tRNS", Buffer.alloc(257))), /tRNS.*length/],
    ["a PNG without IDAT", Buffer.concat([signature, chunk("IHDR", Buffer.alloc(13)), chunk("IEND")]), /no PNG image data/],
  ])("rejects %s", (_name, data, message) => {
    expect(scan(data).errors).toEqual([expect.stringMatching(message)]);
  });

  it("rejects a recording that is not WebM", () => {
    expect(scan(png(), { path: "recordings/a.webm" }).errors).toEqual([expect.stringMatching(/is not a WebM file/)]);
  });

  it("rejects an oversized file and too much in total", () => {
    expect(scan(Buffer.alloc(MAX_FILE_BYTES + 1)).errors).toEqual([expect.stringMatching(/larger than 10 MiB$/)]);
    const data = webm("x".repeat(9 * 1024 * 1024));
    const { dir } = makeRun({ "recordings/a.webm": data });
    const item: MediaItem = { runDir: dir, path: "recordings/a.webm", target: "a", sha256: sha256(data) };
    expect(scanMedia(Array(6).fill(item), { env: {} }).errors).toEqual([expect.stringMatching(/50 MiB in total/)]);
  });

  it("finds keys in files, paths and generated text without printing them", () => {
    const results = [
      scan(webm(`..${fakeKey}..`), { path: "recordings/a.webm" }),
      scan(webm(), { path: `recordings/${fakeKey}.webm` }),
      scan(png(), { texts: ["fine", `run ${fakeKey}`] }),
    ];
    for (const { errors } of results) {
      expect(errors).toEqual([expect.stringMatching(/shaped like a key \(anthropic\)/)]);
      expect(errors.join()).not.toContain(fakeKey);
    }
  });

  it("finds the values of credentials in the environment, but not short or ordinary ones", () => {
    const data = webm("value-of-cookie");
    const path = "recordings/a.webm";
    for (const env of [
      { SESSION_COOKIE: "value-of-cookie" },
      { AUTHORIZATION: "value-of-cookie" },
      { PROXY_AUTHORIZATION: "value-of-cookie" },
      { DB_PASSWD: "value-of-cookie" },
      { SSH_PASSPHRASE: "value-of-cookie" },
    ]) {
      const [error] = scan(data, { path, env }).errors;
      expect(error).toMatch(/^recordings\/a\.webm contains the value of a credential/);
      expect(error).not.toMatch(/value-of-cookie|SESSION|AUTH|PASS/);
    }
    expect(scan(data, { path, env: { API_KEY: "value", GIT_AUTHOR_NAME: "value-of-cookie", OTHER: "value-of-cookie" } }).errors).toEqual([]);
  });

  it("reads only unchanged regular files inside the run", () => {
    const { dir } = makeRun({ [PATH]: png() });
    const outside = join(tempDir(), "outside.png");
    writeFileSync(outside, png());
    const traversal = relative(dir, outside);
    symlinkSync(outside, join(dir, "shots/after/link.png"));
    symlinkSync(dirname(outside), join(dir, "linked"));
    const errorsOf = (path: string, hash = sha256(png())) =>
      scanMedia([{ runDir: dir, path, target: "t", sha256: hash }], { env: {} }).errors;
    expect(errorsOf(PATH)).toEqual([]);
    expect(errorsOf(PATH, sha256(webm()))).toEqual([expect.stringMatching(/has changed since its run/)]);
    for (const path of ["shots/after/link.png", "linked/outside.png", traversal, "shots/after"]) {
      expect(errorsOf(path)).toEqual([expect.stringMatching(/is not a regular file inside its run/)]);
    }
    expect(errorsOf("missing.png")).toEqual(["missing.png cannot be read"]);
  });
});

describe("Media Receipts", () => {
  const system = recording("record-system", "tests/e2e/system.e2e.ts");
  const run = () => makeRun(pngs([...shotPaths("tasks", "after"), system.video, ...system.sheets]), { recordings: [system] });

  it("survives a round trip and rejects anything that is not a receipt", () => {
    const { repoRoot, manifest } = run();
    const receipt = createReceipt(manifest, selectFiles(manifest), { repository: REPOSITORY, commit: COMMIT });
    writeReceipt(repoRoot, receipt);
    expect(readReceipt(repoRoot, RUN)).toEqual(receipt);
    expect(receiptProblem(manifest, receipt)).toBeNull();
    expect(readReceipt(repoRoot, "20261224-101500-ffff")).toBeNull();
    expect(readReceipt(repoRoot, `../media/${RUN}`)).toBeNull();
    const file = join(repoRoot, "demo/.verify/media", `${RUN}.json`);
    for (const broken of [
      { commit: null }, { repository: null }, { repository: "a/b)c" }, { commit: "main" }, { version: 2 }, { branch: "main" },
      { published: [] }, { withheld: [{ ...receipt.withheld[0], reason: "ugly" }] },
    ]) {
      writeFileSync(file, JSON.stringify({ ...receipt, ...broken }));
      expect(readReceipt(repoRoot, RUN)).toBeNull();
    }
    writeFileSync(file, "{");
    expect(readReceipt(repoRoot, RUN)).toBeNull();
  });

  it("needs no commit when everything is withheld", () => {
    const { repoRoot, manifest } = makeRun(pngs(shotPaths("system", "after")));
    writeReceipt(repoRoot, createReceipt(manifest, selectFiles(manifest), { repository: REPOSITORY, commit: COMMIT }));
    expect(readReceipt(repoRoot, RUN)).toMatchObject({ repository: null, commit: null, published: [] });
  });

  it("rejects writing a receipt with an invalid run ID", () => {
    const { repoRoot, manifest } = run();
    const receipt = createReceipt(manifest, selectFiles(manifest), { repository: REPOSITORY, commit: COMMIT });
    expect(() => writeReceipt(repoRoot, { ...receipt, runId: "../escaped" })).toThrow(/invalid/i);
    expect(existsSync(join(repoRoot, "demo/.verify/escaped.json"))).toBe(false);
    expect(readReceipt(repoRoot, "../escaped")).toBeNull();
  });

  it("must account for exactly the media files of the run", () => {
    const { manifest } = run();
    const receipt = createReceipt(manifest, selectFiles(manifest), { repository: REPOSITORY, commit: COMMIT });
    const [first, ...others] = receipt.published;
    expect(receiptProblem(manifest, { ...receipt, head: COMMIT })).toMatch(/another run/);
    expect(receiptProblem(manifest, { ...receipt, runId: "x" })).toMatch(/another run/);
    expect(receiptProblem(manifest, { ...receipt, published: others })).toMatch(/exactly/);
    expect(receiptProblem(manifest, { ...receipt, published: [...others, { ...first!, sha256: "0".repeat(64) }] })).toMatch(/exactly/);
    expect(receiptProblem(manifest, { ...receipt, published: [...receipt.published, first!] })).toMatch(/exactly/);
    expect(receiptProblem(manifest, {
      ...receipt, published: others, withheld: [...receipt.withheld, { ...first!, reason: "host-telemetry" }],
    })).toMatch(/no host telemetry/);
  });
});

describe("Markdown", () => {
  const tasks = recording("record-tasks", "tests/e2e/tasks.e2e.ts", 2);
  const raw = `https://raw.githubusercontent.com/${REPOSITORY}/${COMMIT}/pr-media/0123456789ab/${RUN}`;
  const page = (kind: string) => `https://github.com/${REPOSITORY}/${kind}/${COMMIT}/pr-media/0123456789ab/${RUN}`;
  function published(paths: string[], overrides: Partial<RunManifest> = {}) {
    const { manifest, dir } = makeRun(pngs(paths), overrides);
    return { dir, manifest, receipt: createReceipt(manifest, selectFiles(manifest), { repository: REPOSITORY, commit: COMMIT }) };
  }

  it("shows screenshots side by side and recordings by their keyframes", () => {
    const run = published(
      ["shots/after/tasks-light-390.png", "shots/before/tasks-light-390.png", "shots/after/chat-dark-1280.png",
        "shots/after/system-dark-1280.png", tasks.video, ...tasks.sheets],
      { recordings: [tasks] },
    );
    const shot = (label: string, path: string) => `[![${label}](${raw}/shots/${path})](${raw}/shots/${path})`;
    expect(renderMediaBlock([run])).toBe([
      `<!-- verification-media:start runs=${RUN} -->`,
      "",
      "### Screenshots",
      "",
      "<details open>",
      `<summary>tasks (run ${RUN})</summary>`,
      "",
      "| View | Before | After |",
      "| --- | --- | --- |",
      `| light, 390 px | ${shot("tasks, light, 390 px, before", "before/tasks-light-390.png")} | ${shot("tasks, light, 390 px, after", "after/tasks-light-390.png")} |`,
      "",
      "</details>",
      "",
      "<details open>",
      `<summary>chat (run ${RUN})</summary>`,
      "",
      "| View | Before | After |",
      "| --- | --- | --- |",
      `| dark, 1280 px | - | ${shot("chat, dark, 1280 px, after", "after/chat-dark-1280.png")} |`,
      "",
      "</details>",
      "",
      "### Recordings",
      "",
      "#### record-tasks",
      "",
      `[![Keyframes of record-tasks](${raw}/recordings/record-tasks/sheet-01.png)](${page("blob")}/recordings/record-tasks.webm)`,
      "",
      `[WebM recording](${page("blob")}/recordings/record-tasks.webm) · [all keyframe sheets](${page("tree")}/recordings/record-tasks)`,
      "",
      "Withheld: 1 files of the `system` surface show host telemetry and stay local.",
      "",
      MEDIA_END,
    ].join("\n"));
  });

  it("closes the details of more than two surfaces", () => {
    const block = renderMediaBlock([published(["tasks", "chat", "eval"].flatMap((surface) => shotPaths(surface, "after")))]);
    expect(block.match(/<details>/g)).toHaveLength(3);
    expect(block).not.toContain("<details open>");
  });

  it("derives recording headings and paths from validated video paths instead of untrusted names", () => {
    const crafted = {
      ...tasks,
      name: "evil](https://evil.example)<script>alert(1)</script>",
    };
    const run = published([crafted.video, ...crafted.sheets], { recordings: [crafted] });
    const block = renderMediaBlock([run]);
    expect(block).not.toContain("evil.example");
    expect(block).not.toContain("<script>");
    expect(block).toContain("#### record-tasks");
    expect(block).toContain(`[![Keyframes of record-tasks](${raw}/recordings/record-tasks/sheet-01.png)](${page("blob")}/recordings/record-tasks.webm)`);
    expect(block).toContain(`[all keyframe sheets](${page("tree")}/recordings/record-tasks)`);

    const summary = renderSummary([{ dir: run.dir, manifest: run.manifest }]);
    expect(summary).not.toContain("evil.example");
    expect(summary).not.toContain("<script>");
    expect(summary).toContain(`![Recording record-tasks](${run.dir}/recordings/record-tasks.webm)`);
  });

  const block = renderMediaBlock([published(shotPaths("tasks", "after"))]);
  const page1 = "# Change\n\n## Verification Evidence\n\nRow | Status\n--- | ---\nV0 | PASS\n\n## Backlog\n\n- one\n";

  it("puts the block at the end of the evidence section, once", () => {
    const text = upsertMediaBlock(page1, block);
    expect(text).toBe(`# Change\n\n## Verification Evidence\n\nRow | Status\n--- | ---\nV0 | PASS\n\n${block}\n\n## Backlog\n\n- one\n`);
    expect(upsertMediaBlock(text, block)).toBe(text);
    const other = block.replaceAll(COMMIT, HEAD);
    expect(upsertMediaBlock(text, other)).toBe(text.replace(block, other));
    expect(findMediaBlock(text)).toEqual({ text: block, runIds: [RUN] });
  });

  it("keeps CRLF line endings and still finds the block", () => {
    const text = upsertMediaBlock(page1.replaceAll("\n", "\r\n"), block);
    expect(text.replaceAll("\r\n", "")).not.toContain("\n");
    expect(findMediaBlock(text)?.text).toBe(block);
  });

  it("ignores headings in code fences", () => {
    const fenced = "```md\n## Verification Evidence\n```\n\n## Verification Evidence\n\n```md\n## Not a heading\n```\n";
    expect(upsertMediaBlock(fenced, block)).toBe(`${fenced}\n${block}\n`);
    expect(() => upsertMediaBlock("```md\n## Verification Evidence\n```\n", block)).toThrow(/no heading/);
  });

  it("refuses a damaged or repeated block", () => {
    for (const text of [`${page1}${MEDIA_START} runs=a -->\n`, `${page1}${MEDIA_END}\n`, `${page1}${block}\n${block}\n`]) {
      expect(findMediaBlock(text)).toBeNull();
      expect(() => upsertMediaBlock(text, block)).toThrow(/damaged media block/);
    }
  });

  it("summarizes a run with local paths, without unchanged before screenshots", () => {
    const [same, changed] = ["tasks-light-390.png", "system-light-390.png"];
    const { dir, manifest } = makeRun({
      [`shots/after/${same}`]: png("same"), [`shots/before/${same}`]: png("same"),
      [`shots/after/${changed}`]: png("new"), [`shots/before/${changed}`]: png("old"),
      [tasks.video]: webm(), "results.json": Buffer.from("{}"),
    }, { recordings: [tasks] });
    expect(renderSummary([{ dir, manifest }]).split("\n\n")).toEqual([
      `![tasks, light, 390 px, after](${dir}/shots/after/${same})`,
      `![system, light, 390 px, after](${dir}/shots/after/${changed})`,
      `![system, light, 390 px, before](${dir}/shots/before/${changed})`,
      `![Recording record-tasks](${dir}/recordings/record-tasks.webm)`,
    ]);
    expect(renderSummary([{ dir: "/home/me/my (repo)", manifest }])).toContain(`(</home/me/my (repo)/shots/after/${same}>)`);
  });
});

describe("publishFiles", () => {
  const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  let remote: string;
  const git = (...args: string[]) => execFileSync("git", args, { cwd: remote, encoding: "utf8", env: gitEnv, stdio: "pipe" }).trimEnd();
  const branch = `refs/heads/${MEDIA_BRANCH}`;
  const log = () => git("rev-list", branch).split("\n");
  const tree = () => git("ls-tree", "-r", "--name-only", branch).split("\n");
  const publish = (files: Record<string, Buffer>, options: { env?: NodeJS.ProcessEnv; remoteUrl?: string } = {}) =>
    publishFiles({
      gitDir: tempDir(), remoteUrl: remote, message: "media: test", identity: { name: "Test User", email: "test@example.com" },
      env: gitEnv, files: Object.entries(files).map(([path, data]) => ({ path, data })), ...options,
    });

  /** Lets another publish win the race: the branch moves after the push was accepted, before it is stored. */
  function moveDuringPush(times: number) {
    const hook = join(remote, "hooks/update");
    mkdirSync(dirname(hook), { recursive: true });
    writeFileSync(hook, [
      "#!/bin/sh",
      `n=$(cat "${remote}/races" 2>/dev/null || echo 0)`,
      `[ "$n" -ge ${times} ] && exit 0`,
      `echo $((n + 1)) > "${remote}/races"`,
      `tip=$(git rev-parse ${branch})`,
      `new=$(GIT_AUTHOR_NAME=o GIT_AUTHOR_EMAIL=o@example.com GIT_COMMITTER_NAME=o GIT_COMMITTER_EMAIL=o@example.com git commit-tree "$tip^{tree}" -p "$tip" -m "race $n")`,
      `git update-ref ${branch} "$new"`,
    ].join("\n"));
    chmodSync(hook, 0o755);
  }

  beforeEach(() => {
    remote = tempDir();
    git("init", "--quiet", "--bare");
    git("config", "uploadpack.allowFilter", "true");
  });

  it("creates an orphan branch with a README, then appends", () => {
    const first = publish({ "pr-media/a/one.png": png("one") });
    expect(first).toEqual({ commit: git("rev-parse", branch), pushed: true });
    expect(tree()).toEqual(["README.md", "pr-media/a/one.png"]);
    expect(git("log", "--format=%an <%ae> %s", branch)).toBe("Test User <test@example.com> media: test");
    const second = publish({ "pr-media/b/two.png": png("two"), "pr-media/a/one.png": png("one") });
    expect(tree()).toEqual(["README.md", "pr-media/a/one.png", "pr-media/b/two.png"]);
    expect(log()).toEqual([second.commit, first.commit]);
    expect(execFileSync("git", ["cat-file", "blob", `${branch}:pr-media/b/two.png`], { cwd: remote })).toEqual(png("two"));
  });

  it("does not push again what is already there", () => {
    const { commit } = publish({ "pr-media/a/one.png": png("one") });
    expect(publish({ "pr-media/a/one.png": png("one") })).toEqual({ commit, pushed: false });
    expect(log()).toEqual([commit]);
  });

  it("refuses to replace a published file", () => {
    const { commit } = publish({ "pr-media/a/one.png": png("one") });
    expect(() => publish({ "pr-media/a/one.png": png("other") })).toThrow(/a\/one\.png is already published with other content/);
    expect(log()).toEqual([commit]);
  });

  it("downloads no published media", () => {
    publish({ "pr-media/a/one.png": png("one") });
    const gitDir = tempDir();
    publishFiles({
      gitDir, remoteUrl: `file://${remote}`, message: "m", identity: { name: "t", email: "t@example.com" }, env: gitEnv,
      files: [{ path: "pr-media/b/two.png", data: png("two") }],
    });
    const old = git("rev-parse", `${branch}:pr-media/a/one.png`);
    expect(() => execFileSync("git", ["cat-file", "-e", old], {
      cwd: gitDir, stdio: "pipe", env: { ...gitEnv, GIT_NO_LAZY_FETCH: "1" },
    })).toThrow();
    expect(tree()).toHaveLength(3);
  });

  it("tries again when another publish wins the race, and keeps both", () => {
    publish({ "pr-media/a/one.png": png("one") });
    moveDuringPush(2);
    const { commit } = publish({ "pr-media/b/two.png": png("two") });
    expect(git("log", "--format=%s", branch).split("\n")).toEqual(["media: test", "race 1", "race 0", "media: test"]);
    expect(git("rev-parse", branch)).toBe(commit);
  });

  it("gives up after three lost races", () => {
    publish({ "pr-media/a/one.png": png("one") });
    moveDuringPush(9);
    expect(() => publish({ "pr-media/b/two.png": png("two") })).toThrow(/moved during 3 attempts/);
    expect(readFileSync(join(remote, "races"), "utf8").trim()).toBe("3");
  });

  it("reports a refused push at once, and hides credentials in remote URLs", () => {
    mkdirSync(join(remote, "hooks"), { recursive: true });
    writeFileSync(join(remote, "hooks/pre-receive"), "#!/bin/sh\necho denied >&2\nexit 1\n", { mode: 0o755 });
    expect(() => publish({ "pr-media/a/one.png": png("one") })).toThrow(/git push failed: .*denied/s);
    let message = "";
    try {
      publish({ "a.png": png() }, { remoteUrl: "https://user:hunter2secret@127.0.0.1:1/example/pelen.git" });
    } catch (error) {
      message = String(error);
    }
    expect(message).toMatch(/git ls-remote failed/);
    expect(message).not.toMatch(/hunter2secret|user:/);
  });

  it("ignores the repository, index and hooks of the caller", () => {
    const checkout = tempDir();
    const local = (...args: string[]) => execFileSync("git", args, { cwd: checkout, encoding: "utf8", env: gitEnv, stdio: "pipe" });
    local("init", "--quiet");
    writeFileSync(join(checkout, "staged.txt"), "x");
    local("add", "staged.txt");
    const before = [local("status", "--porcelain"), local("for-each-ref"), local("worktree", "list")];
    const hooks = join(checkout, "hooks");
    mkdirSync(hooks);
    writeFileSync(join(hooks, "pre-push"), `#!/bin/sh\ntouch "${checkout}/hook-ran"\nexit 1\n`, { mode: 0o755 });
    const config = join(tempDir(), "gitconfig");
    writeFileSync(config, `[core]\n\thooksPath = ${hooks}\n`);
    publish({ "pr-media/a/one.png": png("one") }, {
      env: {
        ...gitEnv, GIT_CONFIG_GLOBAL: config, GIT_DIR: join(checkout, ".git"), GIT_WORK_TREE: checkout,
        GIT_INDEX_FILE: join(checkout, ".git/index"), GIT_OBJECT_DIRECTORY: join(checkout, ".git/objects"),
      },
    });
    expect(tree()).toEqual(["README.md", "pr-media/a/one.png"]);
    rmSync(hooks, { recursive: true });
    expect([local("status", "--porcelain"), local("for-each-ref"), local("worktree", "list")]).toEqual(before);
    expect(existsSync(join(checkout, "hook-ran"))).toBe(false);
  });
});

// Bun has no `node:sqlite`, which `publish-media.mjs` loads via `verify-demo.mjs`.
describe.skipIf(process.versions.bun !== undefined)("verify:publish-media", () => {
  const URL_IN_CONFIG = "https://github.com/example/pelen.git";
  const branch = `refs/heads/${MEDIA_BRANCH}`;
  let repo: string;
  let remote: string;
  let head: string;
  let env: NodeJS.ProcessEnv;
  let publishMain: typeof import("../../scripts/publish-media.mjs").main;
  const gitIn = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", env, stdio: "pipe" }).trimEnd();
  const prFile = () => join(repo, "demo/.verify/pr.md");
  const prText = () => readFileSync(prFile(), "utf8");
  const receipts = () => join(repo, "demo/.verify/media");
  const hasBranch = () => gitIn(remote, "for-each-ref", branch) !== "";
  const leftovers = () => {
    const dir = join(repo, "demo/.verify/state/media");
    return existsSync(dir) ? readdirSync(dir) : [];
  };

  async function run(...argv: string[]) {
    let stdout = "";
    let stderr = "";
    const code = await publishMain(argv, {
      cwd: repo, env, stdout: { write: (text) => (stdout += text) }, stderr: { write: (text) => (stderr += text) },
    });
    return { code, stdout, stderr };
  }

  function writeRun(files: Record<string, Buffer>, overrides: Partial<RunManifest> = {}) {
    const base = gitIn(repo, "rev-parse", "main");
    const { dir, manifest } = makeRun(files, { head, base, shots: { surfaces: ["tasks"], before: base }, ...overrides }, repo);
    writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
    return dir;
  }
  const rows = (v3 = `PASS | ${head} | tasks look right in light and dark`) =>
    writeFileSync(prFile(), `## Verification Evidence\n\nRow | Status | SHA | Evidence or reason\n--- | --- | --- | ---\nV3 | ${v3}\nV4 | N/A | - | no motion in changed rendered lines\n`);

  beforeEach(async () => {
    ({ main: publishMain } = await import("../../scripts/publish-media.mjs"));
    [repo, remote] = [tempDir(), tempDir()];
    const config = join(tempDir(), "gitconfig");
    // Git reaches the local repository, while the configured URL names GitHub.
    writeFileSync(config, `[user]\n\tname = Test User\n\temail = test@example.com\n[url "${remote}"]\n\tinsteadOf = ${URL_IN_CONFIG}\n`);
    env = { PATH: process.env.PATH, HOME: repo, GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: "1" };
    gitIn(remote, "init", "--quiet", "--bare");
    gitIn(repo, "init", "--quiet", "-b", "main");
    gitIn(repo, "remote", "add", "origin", URL_IN_CONFIG);
    const commit = (path: string, text: string) => {
      mkdirSync(dirname(join(repo, path)), { recursive: true });
      writeFileSync(join(repo, path), text);
      gitIn(repo, "add", "--", path);
      gitIn(repo, "commit", "--quiet", "-m", `change ${path}`);
    };
    commit(".gitignore", "demo/.verify/\n");
    gitIn(repo, "update-ref", "refs/remotes/origin/main", "HEAD");
    gitIn(repo, "switch", "--quiet", "-c", "work");
    commit("demo/src/views/TasksView.tsx", "changed\n");
    head = gitIn(repo, "rev-parse", "HEAD");
    writeRun(pngs([...shotPaths("tasks", "after"), ...shotPaths("tasks", "before"), "results.json"]));
    rows();
  });

  it("publishes, writes the receipt and embeds the media, and repeats without a push", async () => {
    const refs = gitIn(repo, "for-each-ref");
    const first = await run();
    expect(first).toMatchObject({ code: 0, stderr: "" });
    const commit = gitIn(remote, "rev-parse", branch);
    expect(first.stdout).toContain(`to feat/screenshots of ${REPOSITORY} at ${commit}`);
    expect(gitIn(remote, "ls-tree", "-r", "--name-only", branch).split("\n")).toEqual([
      "README.md", ...[...shotPaths("tasks", "after"), ...shotPaths("tasks", "before")].map((path) => `pr-media/${head.slice(0, 12)}/${RUN}/${path}`),
    ].sort());
    expect(readReceipt(repo, RUN)).toMatchObject({ repository: REPOSITORY, commit, head, withheld: [] });
    const text = prText();
    expect(findMediaBlock(text)?.runIds).toEqual([RUN]);
    expect(text).toContain(`https://raw.githubusercontent.com/${REPOSITORY}/${commit}/pr-media/`);
    expect(gitIn(repo, "for-each-ref")).toBe(refs);
    expect(gitIn(repo, "status", "--porcelain")).toBe("");
    expect(leftovers()).toEqual([]);

    const second = await run();
    expect(second).toMatchObject({ code: 0, stderr: "" });
    expect(second.stdout).toContain(`already published to feat/screenshots of ${REPOSITORY} at ${commit}`);
    expect(gitIn(remote, "rev-list", "--count", branch)).toBe("1");
    expect(prText()).toBe(text);
  });

  it("writes nothing on a dry run", async () => {
    const before = prText();
    const { code, stdout } = await run("--dry-run");
    expect(code).toBe(0);
    expect(stdout).toMatch(/dry run: 8 files, 0\.0 MiB, passed the scan; nothing was published\n$/);
    expect([prText(), hasBranch(), existsSync(receipts())]).toEqual([before, false, false]);
  });

  it("prints local paths for the final reply and writes nothing", async () => {
    const before = prText();
    gitIn(repo, "remote", "remove", "origin");
    gitIn(repo, "update-ref", "refs/remotes/origin/main", "main");
    const { code, stdout } = await run("--summary");
    expect(code).toBe(0);
    expect(stdout).toContain(`![tasks, light, 390 px, after](${repo}/demo/.verify/runs/${RUN}/shots/after/tasks-light-390.png)`);
    expect([prText(), hasBranch(), existsSync(receipts())]).toEqual([before, false, false]);
  });

  it("withholds host telemetry unless it is allowed, and then needs no remote", async () => {
    writeRun(pngs(shotPaths("system", "after")), { id: "20261225-101500-cd34", shots: { surfaces: ["tasks", "system"], before: gitIn(repo, "rev-parse", "main") } });
    expect(await run()).toMatchObject({ code: 0, stdout: expect.stringContaining("withheld: 4 files show host telemetry") });
    expect(readReceipt(repo, "20261225-101500-cd34")).toMatchObject({ commit: null, published: [] });
    expect(hasBranch()).toBe(false);
    expect(await run("--allow-host-telemetry")).toMatchObject({ code: 0, stderr: "" });
    expect(readReceipt(repo, "20261225-101500-cd34")).toMatchObject({ repository: REPOSITORY, withheld: [] });
  });

  it("publishes nothing for rows that are not PASS", async () => {
    rows(`WAIVED | ${head} | only a comment changed in the view`);
    expect(await run()).toEqual({ code: 0, stdout: "nothing to publish: neither V3 nor V4 is PASS\n", stderr: "" });
    rows(`TODO | ${head} | <fill in: demo tasks view>`);
    expect(await run()).toEqual({ code: 1, stdout: "", stderr: expect.stringMatching(/^V3: unfinished/) });
    expect(hasBranch()).toBe(false);
  });

  it("publishes nothing at all when one file fails the scan", async () => {
    const files = pngs(shotPaths("tasks", "after"));
    writeRun({ ...files, "shots/after/tasks-light-390.png": png("x", chunk("tEXt", Buffer.from(fakeKey))) });
    const { code, stderr } = await run();
    expect(code).toBe(1);
    expect(stderr).toMatch(/tasks-light-390\.png has a PNG chunk/);
    expect(stderr).not.toContain(fakeKey);
    expect([hasBranch(), existsSync(receipts())]).toEqual([false, false]);
  });

  it("refuses a PR text that would become too long, before it pushes", async () => {
    writeFileSync(prFile(), `${prText()}${"x".repeat(63_000)}\n`);
    expect(await run()).toMatchObject({ code: 1, stderr: expect.stringMatching(/more than 65000/) });
    expect(hasBranch()).toBe(false);
  });

  it("exits 3 when the remote is missing, not on GitHub or refuses the push, and cleans up", async () => {
    expect(await run("--remote", "fork")).toMatchObject({ code: 3, stderr: expect.stringMatching(/^BLOCKED: there is no remote "fork"/) });
    gitIn(repo, "remote", "add", "lab", `https://user:${"x".repeat(12)}@gitlab.com/example/pelen.git`);
    const lab = await run("--remote", "lab");
    expect(lab).toMatchObject({ code: 3, stderr: expect.stringMatching(/^BLOCKED: the remote "lab" is not on github\.com/) });
    expect(lab.stderr).not.toContain("xxx");
    rmSync(remote, { recursive: true });
    const before = prText();
    expect(await run()).toMatchObject({ code: 3, stderr: expect.stringMatching(/^BLOCKED: git ls-remote failed/) });
    expect([prText(), existsSync(receipts()), leftovers()]).toEqual([before, false, []]);
  });

  it("exits 1 when other content is already published under the same path", async () => {
    expect((await run()).code).toBe(0);
    writeRun(Object.fromEntries(shotPaths("tasks", "after").map((path) => [path, png("other")])));
    expect(await run()).toMatchObject({ code: 1, stderr: expect.stringMatching(/already published with other content/) });
  });

  it.each([[["--dry-run", "--summary"]], [["--unknown"]], [["extra"]], [["--base"]], [["--base", "nope"]]])(
    "exits 2 with usage for %j",
    async (argv) => {
      expect(await run(...argv)).toMatchObject({ code: 2, stdout: "", stderr: expect.stringContaining("Usage: npm run verify:publish-media") });
    },
  );

  it("prints usage", async () => {
    expect(await run("-h")).toMatchObject({ code: 0, stderr: "", stdout: expect.stringMatching(/^Usage: /) });
  });
});
