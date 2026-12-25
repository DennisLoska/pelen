import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  checkEvidence as checkPublished,
  parsePrSection,
  planMedia,
  planRange,
  processStart,
  readManifests,
  renderPrSection,
  resolveBase,
  type RunManifest,
} from "../../scripts/lib/verification-evidence.mjs";
import {
  createReceipt,
  MAX_PR_LENGTH,
  readReceipt,
  renderMediaBlock,
  selectFiles,
  upsertMediaBlock,
  writeReceipt,
} from "../../scripts/lib/verification-media.mjs";
import {
  MATRIX_END,
  MATRIX_START,
  ROWS,
  renderMatrixSection,
  type Plan,
  type RowId,
} from "../../scripts/lib/verification-matrix.mjs";
import { main } from "../../scripts/verify-matrix.mjs";

const tempDirs: string[] = [];
const manifestId = "20261222-101500-ab12";
const prFile = "demo/.verify/pr.md";
const fakeAnthropicKey = ["sk", "ant", "a1B2".repeat(6)].join("-");

let root: string;
let base: string;

const selected = (plan: Plan): string =>
  plan.rows
    .filter((row) => row.selected)
    .map((row) => row.id)
    .join(" ");

const pass = (sha: string): string =>
  `PASS | ${sha} | run 20261222-101500-ab12: tasks journey passed in light and dark`;

function git(...args: string[]): string {
  return execFileSync("git", ["--literal-pathspecs", ...args], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 256 * 1024 * 1024,
    env: {
      ...process.env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
    },
  });
}

function write(relativePath: string, content: string): void {
  const full = join(root, relativePath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

function commit(files: Record<string, string>): string {
  const paths = Object.keys(files);
  for (const [path, content] of Object.entries(files)) write(path, content);
  git("add", "--", ...paths);
  git("commit", "-m", `change ${paths.join(", ")}`);
  return git("rev-parse", "HEAD").trim();
}

function manifest(overrides: Partial<RunManifest> = {}): RunManifest {
  const id = overrides.id ?? manifestId;
  const dir = join("demo/.verify/runs", id);
  const content = "evidence\n";
  const bytes = Buffer.from(content);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const recorded = (overrides.recordings ?? []).flatMap(({ video, sheets }) => [video, ...sheets]);
  const shots = overrides.shots === undefined ? { surfaces: ["tasks" as const], before: base } : overrides.shots;
  const shown = (shots?.surfaces ?? []).flatMap((surface) =>
    ["after", ...(shots?.before ? ["before"] : [])].map((when) => `shots/${when}/${surface}-light-1280.png`));
  const files = ["evidence.txt", ...shown, ...recorded].map((path) => ({ path, sha256, bytes: bytes.length }));
  for (const { path } of files) write(`${dir}/${path}`, content);
  const head = overrides.head ?? git("rev-parse", "HEAD").trim();
  const value: RunManifest = {
    version: 1,
    id,
    startedAt: "2026-12-22T10:15:00.000Z",
    finishedAt: "2026-12-22T10:16:00.000Z",
    mode: "offline",
    base,
    head,
    dirty: false,
    result: "passed",
    rows: ["V2", "V3"],
    journeys: ["tasks"],
    shots,
    recordings: [],
    adhoc: [],
    tests: [],
    live: null,
    files,
    ...overrides,
  };
  write(`${dir}/manifest.json`, `${JSON.stringify(value, null, 2)}\n`);
  return value;
}

/** Recordings of one spec, by default in both record projects. */
function recordingsOf(
  spec = "tests/e2e/tasks.e2e.ts",
  projects = ["record", "record-reduced-motion"],
): RunManifest["recordings"] {
  return projects.map((project) => {
    const name = `${project}-${basename(spec, ".e2e.ts")}`;
    return { name, spec, project, video: `recordings/${name}.webm`, sheets: [`recordings/${name}/sheet-01.png`] };
  });
}

function pr(rows: Record<string, string>): void {
  const head = git("rev-parse", "HEAD").trim();
  const plan = planRange({ repoRoot: root, from: resolveBase(root), to: "HEAD" });
  const lines = renderPrSection(plan, head).split("\n");
  for (const [id, value] of Object.entries(rows)) {
    const index = lines.findIndex((line) =>
      new RegExp(`^\\|?\\s*${id}\\s*\\|`).test(line),
    );
    if (index === -1) throw new Error(`renderPrSection did not include ${id}`);
    lines[index] = `${id} | ${value}`;
  }
  write(prFile, `${lines.join("\n")}\n`);
}

function prRows(
  head: string,
  overrides: Record<string, string> = {},
): Record<string, string> {
  return {
    V0: pass(head),
    V2: pass(head),
    V3: pass(head),
    V9: pass(head),
    ...overrides,
  };
}

interface CheckOptions { repoRoot: string; base?: string; file?: string }
const mediaCommit = "89abcdef0123456789abcdef0123456789abcdef";

/** What `verify:publish-media` leaves behind, without a remote. Does nothing while V3 or V4 is not finished. */
function publishMedia(options: CheckOptions = { repoRoot: root }): void {
  const { prFile: file, runs } = planMedia(options);
  if (runs.length === 0) return;
  const published = runs.map((run) => ({
    manifest: run.manifest,
    receipt: createReceipt(run.manifest, selectFiles(run.manifest), { repository: "example/pelen", commit: mediaCommit }),
  }));
  for (const { receipt } of published) writeReceipt(root, receipt);
  writeFileSync(file, upsertMediaBlock(readFileSync(file, "utf8"), renderMediaBlock(published)));
}

/** Checks evidence whose media is published. The media rules have their own tests, with `checkPublished`. */
function checkEvidence(options: CheckOptions) {
  publishMedia(options);
  return checkPublished(options);
}

function accepted(): string {
  const head = commit({ "demo/src/views/TasksView.tsx": "changed\n" });
  manifest({
    head,
    rows: ["V2", "V3"],
    journeys: ["tasks"],
    shots: { surfaces: ["tasks"], before: base },
  });
  pr(prRows(head));
  publishMedia();
  return head;
}

/** Merges a commit on main into work, as "update branch" does, and returns the merge commit. */
function mergeMain(files: Record<string, string>): string {
  git("switch", "main");
  commit(files);
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("switch", "work");
  git("merge", "--no-ff", "-m", "merge main", "main");
  expect(git("rev-list", "--parents", "-n", "1", "HEAD").trim().split(" ")).toHaveLength(3);
  return git("rev-parse", "HEAD").trim();
}

const checkErrors = (): string[] => checkEvidence({ repoRoot: root }).errors;
const failingRows = (): string[] => checkErrors().map((error) => error.slice(0, 2));

/** Runs `action` and returns the git commands it started. */
function traceGit(action: () => void): string[] {
  const file = join(root, ".git/trace.log");
  const previous = process.env.GIT_TRACE;
  process.env.GIT_TRACE = file;
  try {
    action();
  } finally {
    if (previous === undefined) delete process.env.GIT_TRACE;
    else process.env.GIT_TRACE = previous;
  }
  const calls = readFileSync(file, "utf8").split("\n").filter((line) => line.includes("built-in: git"));
  rmSync(file);
  return calls;
}

function mutated(apply: (head: string) => void): string {
  const head = accepted();
  apply(head);
  return checkEvidence({ repoRoot: root }).errors.join("\n");
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pelen-verify-matrix-"));
  tempDirs.push(root);
  git("init", "-b", "main");
  git("config", "user.name", "Test User");
  git("config", "user.email", "test@example.com");
  git("config", "commit.gpgsign", "false");
  write("README.md", "# Test\n");
  write("demo/src/views/TasksView.tsx", "export const view = 1;\n");
  write("src/chat/a.ts", "export const a = 1;\n");
  write(".gitignore", "demo/.verify/\n");
  git(
    "add",
    "--",
    "README.md",
    "demo/src/views/TasksView.tsx",
    "src/chat/a.ts",
    ".gitignore",
  );
  git("commit", "-m", "initial");
  base = git("rev-parse", "HEAD").trim();
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("switch", "-c", "work");
});

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("git planning", () => {
  it("counts committed, staged, unstaged, untracked, renamed and deleted files in a plan", () => {
    commit({ "src/chat/a.ts": "export const a = 2;\n" });
    write("demo/src/views/TasksView.tsx", '<i class="animate-pulse" />\n');
    write("src/system/new.ts", "export {};\n");
    const plan = planRange({ repoRoot: root, from: resolveBase(root) });
    expect(selected(plan)).toBe("V0 V1 V2 V3 V4 V9");
    expect(plan.journeys).toEqual(["tasks", "chat", "eval", "system"]);
    git("mv", "README.md", "src/moved.md");
    expect(
      selected(planRange({ repoRoot: root, from: resolveBase(root) })),
    ).toContain("V1");
  });

  it("scans removed lines and lines that look like diff headers for motion", () => {
    commit({ "demo/src/views/TasksView.tsx": "++ animate-spin\n" });
    expect(
      selected(
        planRange({ repoRoot: root, from: resolveBase(root), to: "HEAD" }),
      ),
    ).toContain("V4");
  });

  it("reads all rendered files with one patch and keeps their lines apart", () => {
    const moving = (path: string) =>
      planRange({ repoRoot: root, from: resolveBase(root), to: "HEAD" }).rows[4]?.reasons.join("\n").includes(path);
    git("config", "diff.noprefix", "true");
    const long = Array.from({ length: 30 }, (_, line) => `line ${line}\n`).join("");
    commit({ "demo/src/views/SystemView.tsx": `${long}animate-spin\n` });
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    git("mv", "demo/src/views/SystemView.tsx", "demo/src/views/Übersicht neu.tsx");
    commit({
      "demo/src/views/Übersicht neu.tsx": `${long}animate-spin\nstill\n`,
      // These lines look like the headers of another file once they carry a + sign.
      "demo/src/views/EvalView.tsx":
        "++ b/demo/src/views/ChatView.tsx\ndiff --git a/x b/demo/src/views/ChatView.tsx\n@@ -1 +1 @@\nanimate-spin\n",
      "demo/src/views/ChatView.tsx": "still\n",
      "demo/src/views/With space.tsx": "animate-spin\n",
    });
    const calls = traceGit(() => {
      const reasons = planRange({ repoRoot: root, from: resolveBase(root), to: "HEAD" }).rows[4]?.reasons;
      expect(reasons).toEqual(["motion in changed lines: demo/src/views/EvalView.tsx (+1 more)"]);
    });
    expect(calls.filter((call) => call.includes("-U0"))).toHaveLength(1);
    git("rm", "-q", "demo/src/views/EvalView.tsx");
    git("commit", "-m", "remove the first moving file");
    expect(moving("demo/src/views/With space.tsx")).toBe(true);
  });

  it.each(['demo/src/views/a"quote.tsx', "demo/src/views/tab\there.tsx", "demo/src/views/back\\slash.tsx"])(
    "attributes changed lines of the quoted path %j",
    (path) => {
      commit({ [path]: "animate-spin\n", "demo/src/views/TasksView.tsx": "still\n" });
      const plan = planRange({ repoRoot: root, from: resolveBase(root), to: "HEAD" });
      expect(plan.rows[4]?.reasons).toEqual([`motion in changed lines: ${path}`]);
    },
  );

  it("prefers --base, then branch config, then origin/main", () => {
    const first = commit({ "src/chat/a.ts": "1\n" });
    commit({ "README.md": "2\n" });
    git("config", "branch.work.verifyBase", first);
    expect(resolveBase(root)).toBe(first);
    expect(resolveBase(root, "origin/main")).not.toBe(first);
  });
});

describe("PR section", () => {
  it("ignores rows in code fences and outside the section, and accepts outer pipes or none", () => {
    const rowIds = ROWS.map((row) => row.id);
    const text = [
      "## Verification Evidence",
      "```md",
      "V0 | PASS | abcdef123456 | fenced row should be ignored",
      "```",
      ...rowIds.map((id) =>
        id === "V2"
          ? "| V2 | N/A | - | piped row detail with | pipes in detail |"
          : `${id} | PASS | abcdef123456 | detail for ${id} is long enough`,
      ),
      "## Next heading",
      "V0 | PASS | abcdef123456 | outside the section is ignored",
    ].join("\n");
    const parsed = parsePrSection(text);
    expect(parsed.errors).toEqual([]);
    expect([...parsed.rows.keys()]).toEqual(rowIds);
    expect(parsed.rows.get("V2")).toEqual({
      id: "V2",
      status: "N/A",
      sha: "-",
      detail: "piped row detail with | pipes in detail",
    });
  });

  it("accepts bold, italic and code formatting around the first three cells only", () => {
    const head = accepted();
    pr(prRows(head, { V0: `**PASS** | \`${head}\` | **guard**, lint and build passed` }));
    const text = readFileSync(join(root, prFile), "utf8");
    write(prFile, text.replace(/^V2 \| PASS \| (\w+)/m, "| **V2** | `PASS` | _$1_"));
    expect(checkErrors()).toEqual([]);
    expect(parsePrSection(readFileSync(join(root, prFile), "utf8")).rows.get("V0")).toEqual({
      id: "V0",
      status: "PASS",
      sha: head,
      detail: "**guard**, lint and build passed",
    });
    pr(prRows(head, { V0: `**pass** | ${head} | guard, lint and build passed` }));
    expect(checkErrors()).toEqual([expect.stringMatching(/^V0: unfinished/)]);
  });

  it("renders all ten rows and rejects unedited output as unfinished", () => {
    const head = commit({ "demo/src/views/TasksView.tsx": "changed\n" });
    const plan = planRange({
      repoRoot: root,
      from: resolveBase(root),
      to: "HEAD",
    });
    const rendered = renderPrSection(plan, head);
    expect(rendered).toContain("## Verification Evidence");
    const parsed = parsePrSection(rendered);
    expect(parsed.errors).toEqual([]);
    expect([...parsed.rows.keys()]).toEqual(ROWS.map((row) => row.id));
    const selectedIds: RowId[] = ["V0", "V2", "V3", "V9"];
    for (const id of selectedIds) {
      expect(parsed.rows.get(id)).toMatchObject({
        status: "TODO",
        sha: head.slice(0, 12),
      });
      expect(parsed.rows.get(id)?.detail).toContain("<fill in");
    }
    expect(parsed.rows.get("V5")).toMatchObject({ status: "N/A", sha: "-" });
    expect(parsed.rows.get("V5")?.detail).toContain("no demo schema");
    write(prFile, rendered);
    const errors = checkEvidence({ repoRoot: root }).errors.join("\n");
    expect(errors).toMatch(/V0: unfinished/);
    expect(errors).toMatch(/V2: unfinished/);
    expect(errors).toMatch(/V3: unfinished/);
    expect(errors).toMatch(/V9: unfinished/);
  });
});

describe("evidence checker", () => {
  it("accepts complete evidence", () => {
    const head = commit({ "demo/src/views/TasksView.tsx": "changed\n" });
    manifest({
      head,
      rows: ["V2", "V3"],
      journeys: ["tasks"],
      shots: { surfaces: ["tasks"], before: base },
    });
    pr({ V0: pass(head), V2: pass(head), V3: pass(head), V9: pass(head) });
    expect(checkEvidence({ repoRoot: root }).errors).toEqual([]);
  });

  it("rejects a missing pr.md", () => {
    expect(
      mutated(() => rmSync(join(root, prFile))),
    ).toMatch(/pr\.md/);
  });

  it("rejects a missing V5 row", () => {
    const errors = mutated(() => {
      const file = join(root, prFile);
      const lines = readFileSync(file, "utf8")
        .split("\n")
        .filter((line) => !/^\|?\s*V5\s*\|/.test(line));
      write(prFile, lines.join("\n"));
    });
    expect(errors).toMatch(/V5: .*missing/);
  });

  it("rejects an unfinished V2 row", () => {
    const errors = mutated((head) => {
      pr(prRows(head, { V2: `TODO | ${head} | <fill in: reasons>` }));
    });
    expect(errors).toMatch(/V2: unfinished/);
  });

  it("rejects a FAIL V2 row", () => {
    const errors = mutated((head) => {
      pr(prRows(head, { V2: `FAIL | ${head} | tasks journey failed` }));
    });
    expect(errors).toMatch(/V2: FAIL/);
  });

  it("rejects a BLOCKED V2 row", () => {
    const errors = mutated((head) => {
      pr(prRows(head, { V2: `BLOCKED | ${head} | browser unavailable` }));
    });
    expect(errors).toMatch(/V2: BLOCKED/);
  });

  it("rejects N/A on a selected V2 row", () => {
    const errors = mutated((head) => {
      pr(prRows(head, { V2: `N/A | - | no demo surface changed` }));
    });
    expect(errors).toMatch(/V2: .*selected/);
  });

  it("rejects a WAIVED V0 row even with a reason", () => {
    const errors = mutated((head) => {
      pr(
        prRows(head, {
          V0: `WAIVED | ${head} | build verified outside the matrix`,
        }),
      );
    });
    expect(errors).toMatch(/V0: .*waived/i);
  });

  it("rejects a V3 WAIVED row with an empty reason", () => {
    const errors = mutated((head) => {
      pr(prRows(head, { V3: `WAIVED | ${head} | ` }));
    });
    expect(errors).toMatch(/V3: .*reason/);
  });

  it("rejects a V3 WAIVED row with a placeholder reason", () => {
    const errors = mutated((head) => {
      pr(prRows(head, { V3: `WAIVED | ${head} | <reason>` }));
    });
    expect(errors).toMatch(/V3: .*reason/);
  });

  it.each([
    ["**TODO** look at the images", "TODO"],
    ["`TBD` until the run is done", "TBD"],
    ["- _TODO_: write this down", "TODO"],
    ["tasks before and after; TODO look at mobile", "TODO"],
    ["tasks before and after; TBD", "TBD"],
    ["**<what you saw>** in the images", "<...>"],
    ["**<What you saw>** in the images", "<...>"],
    ["**<WHAT YOU SAW>** in the images", "<...>"],
    ["<Fill in: every pull request>", "<...>"],
    ["tasks before and after, light and dark, 1280 and 390 px; run 20261222-101500-ab12; <what you saw>", "<...>"],
    [
      "<run the planned journeys with --surface: ad-hoc specs do not replace them>; demo/.verify/adhoc/pin.e2e.ts in light and dark; run 20261222-101500-ab12",
      "<...>",
    ],
    [
      "<Run the planned journeys with --surface: ad-hoc specs do not replace them>; demo/.verify/adhoc/pin.e2e.ts in light and dark; run 20261222-101500-ab12",
      "<...>",
    ],
    ["1 recordings with keyframes, normal and reduced motion; run 20261222-101500-ab12; <what you saw>", "<...>"],
  ])("names the placeholder in %j", (detail, name) => {
    const errors = mutated((head) => pr(prRows(head, { V3: `PASS | ${head} | ${detail}` })));
    expect(errors).toBe(`V3: PASS contains the placeholder "${name}"; replace it with evidence or a reason`);
  });

  it("rejects every TODO line from renderPrSection when only its status is changed to PASS, regardless of case", () => {
    const head = commit({ "demo/src/views/TasksView.tsx": "changed\n" });
    manifest({ head });
    const plan = planRange({ repoRoot: root, from: resolveBase(root), to: "HEAD" });
    const rendered = renderPrSection(plan, head);
    const asPass = rendered.replace(/\|\s*TODO\s*\|/g, "| PASS |");
    write(prFile, `${asPass}\n`);
    expect(checkErrors()).toEqual([
      'V0: PASS contains the placeholder "<...>"; replace it with evidence or a reason',
      'V2: PASS contains the placeholder "<...>"; replace it with evidence or a reason',
      'V3: PASS contains the placeholder "<...>"; replace it with evidence or a reason',
      'V9: PASS contains the placeholder "<...>"; replace it with evidence or a reason',
    ]);
    const recased = asPass.replace(/<fill in:/g, "<Fill In:");
    write(prFile, `${recased}\n`);
    expect(checkErrors()).toEqual([
      'V0: PASS contains the placeholder "<...>"; replace it with evidence or a reason',
      'V2: PASS contains the placeholder "<...>"; replace it with evidence or a reason',
      'V3: PASS contains the placeholder "<...>"; replace it with evidence or a reason',
      'V9: PASS contains the placeholder "<...>"; replace it with evidence or a reason',
    ]);
  });

  // Bun has no `node:sqlite`, which `verify-demo.mjs` loads via `demo-server.mjs`.
  it.skipIf(process.versions.bun !== undefined)(
    "rejects every TODO line from suggestedRows when only its status is changed to PASS, regardless of case",
    async () => {
      const { suggestedRows } = await import("../../scripts/verify-demo.mjs");
      const head = commit({ "demo/src/views/TasksView.tsx": '<i class="animate-pulse" />\n' });
      const withShotsAndMotion = manifest({
        head,
        rows: ["V2", "V3", "V4"],
        journeys: ["tasks"],
        shots: { surfaces: ["tasks"], before: base },
        recordings: recordingsOf(),
      });
      const adhocOnly = manifest({
        id: "20261222-111500-cd34",
        head,
        rows: ["V2"],
        journeys: [],
        shots: null,
        adhoc: ["demo/.verify/adhoc/pin.e2e.ts"],
      });
      const asPass = (lines: string[]) =>
        Object.fromEntries(
          lines
            .filter((line) => /\|\s*TODO\s*\|/.test(line))
            .map((line) => {
              const [id, ...rest] = line.replace(/\|\s*TODO\s*\|/, "| PASS |").split(" | ");
              return [id!, rest.join(" | ")];
            }),
        );
      const suggested = {
        ...asPass(suggestedRows(withShotsAndMotion)),
        ...asPass(suggestedRows(adhocOnly)),
      };
      expect(Object.keys(suggested).sort()).toEqual(["V2", "V3", "V4"]);
      const expectedErrors = [
        'V2: PASS contains the placeholder "<...>"; replace it with evidence or a reason',
        'V3: PASS contains the placeholder "<...>"; replace it with evidence or a reason',
        'V4: PASS contains the placeholder "<...>"; replace it with evidence or a reason',
      ];
      pr(prRows(head, suggested));
      expect(checkErrors()).toEqual(expectedErrors);
      const recased = Object.fromEntries(
        Object.entries(suggested).map(([id, value]) => [
          id,
          value.replace(/<([a-z])([^<>]*)>/g, (_, first: string, rest: string) => `<${first.toUpperCase()}${rest}>`),
        ]),
      );
      pr(prRows(head, recased));
      expect(checkErrors()).toEqual(expectedErrors);
    },
  );

  it("rejects placeholders in WAIVED reasons without quoting cell text", () => {
    const errors = mutated((head) =>
      pr(prRows(head, { V3: `WAIVED | ${head} | comment only; <fill in: ${fakeAnthropicKey}>` })),
    );
    expect(errors).toContain('V3: WAIVED contains the placeholder "<...>"; replace it with evidence or a reason');
    expect(errors).not.toContain(fakeAnthropicKey);
  });

  it.each([
    "Todos journey passed",
    "todo list looks right",
    "TODOS are listed in order",
    "lowercase tbd is not a placeholder",
    "checked <button disabled> state in light and dark",
    "verified <dialog open> focus trap in light and dark",
    "<Button> renders cleanly in light and dark",
    "<ChatSidebar> opens and resizes cleanly",
    "<main> has no horizontal overflow at 390 px",
    "checked <Button>, <ChatSidebar> and <main> in light and dark",
    "latency < 20 ms and > 5 ms across every run",
    'checked <main role="region"> landmark in light and dark',
  ])("accepts %j as evidence", (detail) => {
    expect(mutated((head) => pr(prRows(head, { V0: `PASS | ${head} | ${detail}` })))).toBe("");
  });

  it("does not count formatting as evidence", () => {
    expect(mutated((head) => pr(prRows(head, { V0: `PASS | ${head} | **\`ok\`** ****` })))).toMatch(/^V0: .*at least 10 characters$/);
  });

  it("rejects an unknown V2 commit", () => {
    const errors = mutated((head) => {
      pr(prRows(head, { V2: pass("deadbeef") }));
    });
    expect(errors).toMatch(/V2: .*unknown commit/);
  });

  it("rejects a dirty manifest", () => {
    const errors = mutated((head) => {
      manifest({ head, dirty: true });
    });
    expect(errors).toMatch(/V2: .*manifest/);
  });

  it("rejects a failed manifest", () => {
    const errors = mutated((head) => {
      manifest({ head, result: "failed" });
    });
    expect(errors).toMatch(/V2: .*manifest/);
  });

  it("rejects a manifest for another head", () => {
    const errors = mutated(() => {
      manifest({ head: base });
    });
    expect(errors).toMatch(/V2: .*manifest/);
  });

  it("rejects a manifest with a hash mismatch", () => {
    const errors = mutated((head) => {
      manifest({
        head,
        files: [{ path: "evidence.txt", sha256: "0".repeat(64), bytes: 9 }],
      });
    });
    expect(errors).toMatch(/V2: .*manifest/);
  });

  it("rejects V3 without before shots", () => {
    const errors = mutated((head) => {
      manifest({ head, shots: { surfaces: ["tasks"], before: null } });
    });
    expect(errors).toMatch(/V3: .*manifest/);
  });

  it("rejects a manifest with no journeys", () => {
    const errors = mutated((head) => {
      manifest({ head, journeys: [] });
    });
    expect(errors).toMatch(/V2: .*tasks/);
  });

  it("rejects an untracked file", () => {
    const errors = mutated(() => {
      write("x.txt", "untracked\n");
    });
    expect(errors).toMatch(/uncommitted/);
  });

  it("reports a fake key shape without printing the key", () => {
    const errors = mutated(() => {
      const file = join(root, prFile);
      write(prFile, `${readFileSync(file, "utf8")}\nLeaked ${fakeAnthropicKey}\n`);
    });
    expect(errors).toMatch(/anthropic/);
    expect(errors).not.toContain(fakeAnthropicKey);
  });

  it("rejects a live worktree directory", () => {
    const errors = mutated(() => {
      const directory = join(root, "demo/.verify/base-worktree");
      mkdirSync(directory, { recursive: true });
      write(
        "demo/.verify/state/worktrees/a.json",
        `${JSON.stringify({ path: directory, ownerPid: process.pid })}\n`,
      );
    });
    expect(errors).toMatch(/V9/);
  });

  it("rejects the raw output of a live run", () => {
    const errors = mutated(() => {
      write("demo/.verify/raw/results.json", "{}");
      write("demo/.verify/state/live/a.json", JSON.stringify({ path: join(root, "demo/.verify/raw"), ownerPid: 1 }));
    });
    expect(errors).toMatch(/^V9: .*live run still exists: .*raw$/);
  });

  it("rejects running process groups of a run and ignores records of finished ones", async () => {
    accepted();
    const child = spawn("sleep", ["60"], { detached: true, stdio: "ignore" });
    const exited = new Promise((resolve) => child.once("exit", resolve));
    const pid = child.pid!;
    const record = (start: string | null) =>
      write(`demo/.verify/state/processes/${pid}.json`, JSON.stringify({ pid, start, stopSignal: "SIGTERM", ownerPid: 1 }));
    try {
      record(processStart(pid));
      expect(checkErrors()).toEqual([`V9: process group ${pid} of a verify:demo run is still running; stop it with: kill -- -${pid}`]);
      record("1");
      expect(checkErrors()).toEqual([]);
      record(processStart(pid));
    } finally {
      process.kill(-pid, "SIGKILL");
      await exited;
    }
    expect(checkErrors()).toEqual([]);
    write("demo/.verify/state/processes/8.json", "{");
    expect(checkErrors()).toEqual(["V9: unreadable process record demo/.verify/state/processes/8.json"]);
  });

  it("re-requires only rows that a later commit would select", () => {
    const head = accepted();
    const docs = commit({ "README.md": "later docs\n" });
    expect(
      checkEvidence({ repoRoot: root }).errors.map((error) => error.slice(0, 2)),
    ).toEqual(["V0"]);
    pr(prRows(head, { V0: pass(docs) }));
    expect(checkEvidence({ repoRoot: root }).errors).toEqual([]);
    commit({ "demo/src/views/TasksView.tsx": "again\n" });
    expect(checkEvidence({ repoRoot: root }).errors.join("\n")).toMatch(
      /V0: stale[\s\S]*V2: stale[\s\S]*V3: stale[\s\S]*V9: stale/,
    );
  });

  it("still requires V3 when a rendered file is renamed away", () => {
    accepted();
    mkdirSync(join(root, "docs"), { recursive: true });
    git("mv", "demo/src/views/TasksView.tsx", "docs/TasksView.md");
    git("commit", "-m", "move rendered view to docs");
    expect(checkEvidence({ repoRoot: root }).errors.join("\n")).toMatch(
      /V3: stale/,
    );
  });

  it("rejects a ref name instead of a SHA, which would never go stale", () => {
    const errors = mutated((head) => {
      pr(prRows(head, { V0: pass("HEAD"), V2: pass("work") }));
    });
    expect(errors).toMatch(/V0: .*unknown commit/);
    expect(errors).toMatch(/V2: .*unknown commit/);
  });

  it("never quotes cells of the PR file", () => {
    const errors = mutated((head) => {
      pr(
        prRows(head, {
          V0: `${fakeAnthropicKey} | ${head} | the status cell holds a key`,
          V2: pass(fakeAnthropicKey),
        }),
      );
    });
    expect(errors).toMatch(/V0: unfinished/);
    expect(errors).toMatch(/V2: .*unknown commit/);
    expect(errors).not.toContain(fakeAnthropicKey);
  });

  it("rejects a manifest file entry outside its run directory", () => {
    const errors = mutated((head) => {
      const content = readFileSync(join(root, "README.md"));
      const sha256 = createHash("sha256").update(content).digest("hex");
      manifest({
        head,
        files: [{ path: "../../../../README.md", sha256, bytes: content.length }],
      });
    });
    expect(errors).toMatch(/V2: .*manifest/);
  });

  it("ignores malformed manifests instead of failing", () => {
    const errors = mutated(() => {
      write("demo/.verify/runs/broken/manifest.json", "{");
      write("demo/.verify/runs/partial/manifest.json", '{ "version": 1 }');
    });
    expect(errors).toBe("");
  });

  it("ignores manifests with a missing, empty, or mismatched id", () => {
    const head = commit({ "demo/src/views/TasksView.tsx": "changed\n" });
    pr(prRows(head));
    const valid = manifest({ head });
    rmSync(join(root, "demo/.verify/runs", manifestId), { recursive: true });
    const writeRun = (dirName: string, data: Record<string, unknown>) => {
      for (const { path } of valid.files) write(`demo/.verify/runs/${dirName}/${path}`, "evidence\n");
      write(`demo/.verify/runs/${dirName}/manifest.json`, `${JSON.stringify(data, null, 2)}\n`);
    };
    const withoutId: Partial<RunManifest> = { ...valid };
    delete withoutId.id;
    writeRun("20261223-080000-aa11", withoutId);
    writeRun("20261223-080000-bb22", { ...valid, id: "" });
    writeRun("20261223-080000-cc33", { ...valid, id: "20261223-080000-dd44" });
    expect(readManifests(root)).toEqual([]);
    expect(checkErrors()).toEqual([
      expect.stringMatching(/^V2: no usable run manifest/),
      expect.stringMatching(/^V3: no usable run manifest/),
    ]);
  });

  it("combines the surfaces of several manifests", () => {
    const head = commit({
      "demo/src/views/TasksView.tsx": "changed\n",
      "demo/src/views/EvalView.tsx": "new\n",
    });
    manifest({ head });
    pr(prRows(head));
    expect(checkEvidence({ repoRoot: root }).errors.join("\n")).toMatch(
      /V2: .*eval[\s\S]*V3: .*eval/,
    );
    manifest({
      id: "20261222-111500-cd34",
      head,
      journeys: ["eval"],
      shots: { surfaces: ["eval"], before: base },
    });
    expect(checkEvidence({ repoRoot: root }).errors).toEqual([]);
  });

  it("requires a recording with a keyframe sheet for V4", () => {
    const head = commit({
      "demo/src/views/TasksView.tsx": '<i class="animate-pulse" />\n',
    });
    const rows: RowId[] = ["V2", "V3", "V4"];
    manifest({ head, rows, recordings: recordingsOf().map((recording) => ({ ...recording, sheets: [] })) });
    pr(prRows(head, { V4: pass(head) }));
    expect(checkEvidence({ repoRoot: root }).errors).toEqual([
      expect.stringMatching(/^V4: .*manifest/),
    ]);
    manifest({ head, rows, recordings: recordingsOf() });
    expect(checkEvidence({ repoRoot: root }).errors).toEqual([]);
  });

  const motion = '<i class="animate-pulse" />\n';
  const recordings = recordingsOf();
  const pin = "demo/.verify/adhoc/pin.e2e.ts";
  const second = "20261222-111500-cd34";

  it("needs a V4 recording of the planned surfaces or of an ad-hoc spec", () => {
    const head = commit({ "demo/src/views/TasksView.tsx": motion, "demo/src/views/EvalView.tsx": motion });
    const both = { surfaces: ["tasks" as const, "eval" as const], before: base };
    manifest({ head, journeys: ["tasks", "eval"], shots: both });
    pr(prRows(head, { V4: pass(head) }));
    const record = (overrides: Partial<RunManifest>) =>
      manifest({ id: second, head, rows: ["V2", "V4"], shots: null, recordings, ...overrides });
    record({ journeys: ["system"], recordings: recordingsOf("tests/e2e/system.e2e.ts") });
    expect(checkErrors()).toEqual([expect.stringMatching(/^V4: .*tasks, eval.*--surface tasks,eval --record/)]);
    record({ journeys: ["tasks"] });
    expect(checkErrors()).toEqual([expect.stringMatching(/^V4: .* eval.*--surface eval --record/)]);
    const evalRecordings = recordingsOf("tests/e2e/eval.e2e.ts");
    manifest({ id: "20261222-121500-ef56", head, rows: ["V4"], journeys: ["eval"], recordings: evalRecordings });
    expect(checkErrors()).toEqual([]);
    rmSync(join(root, "demo/.verify/runs/20261222-121500-ef56"), { recursive: true });
    record({ journeys: [], adhoc: [pin], recordings: recordingsOf(pin) });
    expect(checkErrors()).toEqual([]);
  });

  it.each([
    ["no recording of it", recordingsOf()],
    ["only normal motion", [...recordingsOf(), ...recordingsOf(pin, ["record"])]],
    ["only reduced motion", recordingsOf(pin, ["record-reduced-motion"])],
    ["no keyframes in reduced motion", recordingsOf(pin).map((item, index) => (index === 0 ? item : { ...item, sheets: [] }))],
  ])("does not credit an ad-hoc spec for V4 with %s", (_name, incomplete) => {
    const head = commit({ "demo/src/views/TasksView.tsx": motion, "demo/src/views/EvalView.tsx": motion });
    manifest({ head, journeys: ["tasks", "eval"], shots: { surfaces: ["tasks", "eval"], before: base } });
    pr(prRows(head, { V4: pass(head) }));
    manifest({ id: second, head, rows: ["V2", "V4"], shots: null, adhoc: [pin], recordings: incomplete });
    expect(checkErrors()).toEqual([
      expect.stringMatching(/^V4: .*manifest for .*eval.*record and record-reduced-motion.*--record/),
    ]);
  });

  it("needs a journey recording in both record projects", () => {
    const head = commit({ "demo/src/views/TasksView.tsx": motion });
    pr(prRows(head, { V4: pass(head) }));
    manifest({ head, rows: ["V2", "V3", "V4"], recordings: recordingsOf(undefined, ["record"]) });
    expect(checkErrors()).toEqual([expect.stringMatching(/^V4: .*tasks.*record and record-reduced-motion/)]);
  });

  it("rejects an older manifest for V4 only, and says why", () => {
    const head = commit({ "demo/src/views/TasksView.tsx": motion });
    pr(prRows(head, { V4: pass(head) }));
    const older = recordings.map(({ name, video, sheets }) => ({ name, video, sheets })) as RunManifest["recordings"];
    manifest({ head, rows: ["V2", "V3", "V4"], adhoc: [pin], recordings: older });
    expect(checkErrors()).toEqual([
      expect.stringMatching(/^V4: .*tasks.*older verify:demo.*does not name the recorded specs.*--surface tasks --record/),
    ]);
  });

  describe("before screenshots", () => {
    const shotsOf = (before: string) => ({ surfaces: ["tasks" as const], before });
    const abbreviated = (sha: string) => sha.slice(0, 12);

    it("rejects a commit of the branch and names it and the base", () => {
      const broken = commit({ "demo/src/views/TasksView.tsx": "broken\n" });
      const head = commit({ "demo/src/views/TasksView.tsx": "broken\nmore\n" });
      manifest({ head, base: broken, shots: shotsOf(broken) });
      pr(prRows(head));
      expect(checkErrors()).toEqual([
        expect.stringMatching(new RegExp(`^V3: .*tasks.*${abbreviated(broken)}.*expected.*${abbreviated(base)}`)),
      ]);
      expect(checkEvidence({ repoRoot: root, base: broken }).errors).toEqual([]);
      manifest({ id: second, head });
      expect(checkErrors()).toEqual([]);
    });

    it("rejects a branch commit even if it did not touch the surface", () => {
      const docs = commit({ "README.md": "docs\n" });
      const head = accepted();
      manifest({ head, shots: shotsOf(docs) });
      expect(checkErrors()).toEqual([expect.stringMatching(/^V3: .*neither the base nor an ancestor/)]);
    });

    it("accepts an older ancestor of the base until the surface changes in between", () => {
      const older = base;
      git("switch", "main");
      const unrelated = commit({ "demo/src/views/EvalView.tsx": "eval\n", "README.md": "docs\n" });
      git("update-ref", "refs/remotes/origin/main", "HEAD");
      git("switch", "-c", "second", "main");
      const head = commit({ "demo/src/views/TasksView.tsx": "changed\n" });
      manifest({ head, shots: shotsOf(older) });
      pr(prRows(head));
      expect(resolveBase(root)).toBe(unrelated);
      expect(checkErrors()).toEqual([]);

      git("switch", "main");
      const related = commit({ "demo/src/views/TasksView.tsx": "on main\n" });
      git("update-ref", "refs/remotes/origin/main", "HEAD");
      git("switch", "-c", "third", "main");
      const next = commit({ "demo/src/views/TasksView.tsx": "on main\nchanged\n" });
      manifest({ head: next, shots: shotsOf(older) });
      pr(prRows(next));
      expect(checkErrors()).toEqual([
        expect.stringMatching(new RegExp(`^V3: .*tasks.*${abbreviated(older)}.*changed.*expected.*${abbreviated(related)}`)),
      ]);
    });

    it("rejects commits that do not exist, belong to another history or are no SHA", () => {
      const head = accepted();
      manifest({ head, shots: shotsOf("0123456789abcdef".repeat(3).slice(0, 40)) });
      expect(checkErrors()).toEqual([expect.stringMatching(new RegExp(`^V3: .*unknown commit 0123456789ab.*${abbreviated(base)}`))]);
      const foreign = git("commit-tree", "-m", "foreign", `${base}^{tree}`).trim();
      manifest({ head, shots: shotsOf(foreign) });
      expect(checkErrors()).toEqual([expect.stringMatching(new RegExp(`^V3: .*${abbreviated(foreign)}.*neither`))]);
      for (const value of ["origin/main", fakeAnthropicKey]) {
        manifest({ head, shots: shotsOf(value) });
        const errors = checkErrors().filter((error) => error.startsWith("V3")).join("\n");
        expect(errors).toMatch(/^V3: .*not a commit SHA/);
        expect(errors).not.toContain(`name ${value}`);
      }
    });

    it("applies the same rule to a V3 row that the plan does not select", () => {
      const first = commit({ "README.md": "docs\n" });
      const head = commit({ "README.md": "more docs\n" });
      pr({ V0: pass(head), V3: pass(head) });
      manifest({ head, shots: shotsOf(first) });
      expect(checkErrors()).toEqual([expect.stringMatching(new RegExp(`^V3: .*${abbreviated(first)}.*${abbreviated(base)}`))]);
      manifest({ head });
      expect(checkErrors()).toEqual([]);
    });
  });

  // Bun has no `node:sqlite`, which `verify-demo.mjs` loads via `demo-server.mjs`.
  describe.skipIf(process.versions.bun !== undefined)("the printed command", () => {
    /** Runs the command through a shell, then records what `verify:demo` would for these arguments. */
    async function rerun(errors: string[], head: string): Promise<string> {
      const { parseDemoArgs, rowsSupported } = await import("../../scripts/verify-demo.mjs");
      const command = /run (npm run verify:demo -- .*) and enter the SHA/.exec(errors.join("\n"))?.[1] ?? "";
      const printed = execFileSync("sh", ["-c", command.replace("npm run verify:demo --", "printf '%s\\n'")], {
        cwd: root, encoding: "utf8",
      });
      const options = parseDemoArgs(printed.trimEnd().split("\n"));
      const from = resolveBase(root, options.base);
      manifest({
        id: second, head, base: from, rows: rowsSupported(options), journeys: options.surfaces,
        shots: options.shots?.length ? { surfaces: options.shots, before: options.before ? from : null } : null,
        recordings: options.record ? (options.surfaces ?? []).flatMap((id) => recordingsOf(`tests/e2e/${id}.e2e.ts`)) : [],
      });
      return command;
    }

    it("has no --base unless one was given", async () => {
      const head = commit({ "demo/src/views/TasksView.tsx": motion });
      pr(prRows(head, { V4: pass(head) }));
      expect(await rerun(checkErrors(), head)).toBe("npm run verify:demo -- --surface tasks --shots --before --record");
      expect(checkErrors()).toEqual([]);
    });

    it("repeats an explicit base and is accepted by the same check", async () => {
      const parent = commit({ "demo/src/views/TasksView.tsx": "parent\n" });
      const head = commit({ "demo/src/views/TasksView.tsx": motion });
      pr(prRows(head, { V4: pass(head) }));
      git("update-ref", "-d", "refs/remotes/origin/main");
      const check = () => checkEvidence({ repoRoot: root, base: "HEAD~1" }).errors;
      expect(await rerun(check(), head)).toMatch(/ --surface tasks --shots --before --record --base \S*HEAD~1\S*$/);
      expect(resolveBase(root, "HEAD~1")).toBe(parent);
      expect(check()).toEqual([]);
    });

    it("quotes the base for a shell", async () => {
      const ref = "it's;$(touch${IFS}pwned)&x";
      git("branch", ref, "main");
      const head = commit({ "demo/src/views/TasksView.tsx": "changed\n" });
      pr(prRows(head));
      const check = () => checkEvidence({ repoRoot: root, base: ref }).errors;
      expect(await rerun(check(), head)).toContain(" --base ");
      expect(existsSync(join(root, "pwned"))).toBe(false);
      expect(check()).toEqual([]);
    });
  });

  it("makes V4 stale when a later commit changes the look of a planned surface", () => {
    const head = commit({ "demo/src/views/TasksView.tsx": motion });
    manifest({ head, rows: ["V2", "V3", "V4"], recordings });
    pr(prRows(head, { V4: pass(head) }));
    expect(checkErrors()).toEqual([]);
    const other = commit({ "demo/src/views/EvalView.tsx": "still\n" });
    manifest({ id: second, head: other, journeys: ["eval"], shots: { surfaces: ["eval"], before: base } });
    pr(prRows(head, { V0: pass(other), V4: pass(head), V9: pass(other) }));
    expect(checkErrors()).toEqual([]);
    const later = commit({ "demo/src/views/TasksView.tsx": `${motion}still\n` });
    manifest({ id: "20261222-121500-ef56", head: later });
    pr(prRows(later, { V4: pass(head) }));
    expect(checkErrors()).toEqual([expect.stringMatching(/^V4: stale.* tasks.*--surface tasks --record/)]);
  });

  it("keeps evidence of a surface when a follow-up commit changes another one", () => {
    const first = accepted();
    const next = commit({ "src/eval/score.ts": "export {};\n" });
    const rows = { V0: pass(next), V1: pass(next), V9: pass(next) };
    pr(prRows(first, rows));
    const [error, ...rest] = checkErrors();
    expect(rest).toEqual([]);
    expect(error).toMatch(/^V2: .*manifest for eval.*npm run verify:demo -- --surface eval /);
    expect(error).not.toMatch(/stale|tasks/);
    manifest({ id: second, head: next, rows: ["V2"], journeys: ["eval"], shots: null });
    expect(checkErrors()).toEqual([]);
    pr(prRows(first, { ...rows, V2: pass(next) }));
    expect(checkErrors()).toEqual([]);
  });

  it("wants the SHA of a run that contributes coverage", () => {
    const first = accepted();
    const docs = commit({ "README.md": "later docs\n" });
    manifest({ id: second, head: docs, rows: ["V2"], journeys: ["system"], shots: null });
    pr(prRows(first, { V0: pass(docs), V2: pass(docs) }));
    expect(checkErrors()).toEqual([expect.stringMatching(new RegExp(`^V2: ${docs.slice(0, 12)} .*${first.slice(0, 12)}`))]);
  });

  it("suggests one command for everything that still needs a run", () => {
    const head = accepted();
    commit({ "demo/src/styles.css": "a {}\n" });
    pr(prRows(head));
    const command = "npm run verify:demo -- --surface tasks --shots=tasks,chat,insights,eval,settings,system --before";
    const errors = checkErrors();
    expect(errors.filter((error) => error.includes(command)).map((error) => error.slice(0, 9))).toEqual([
      "V2: stale",
      "V3: stale",
    ]);
  });

  it("survives a merge of main that changed another surface only", () => {
    const head = accepted();
    const merged = mergeMain({ "src/eval/score.ts": "export {};\n" });
    expect(failingRows()).toEqual(["V0"]);
    pr(prRows(head, { V0: pass(merged) }));
    expect(checkErrors()).toEqual([]);
    const again = mergeMain({ "demo/src/components/Capture.tsx": "still\n" });
    pr(prRows(head, { V0: pass(again) }));
    expect(checkErrors()).toEqual([
      expect.stringMatching(/^V2: stale.* tasks/),
      expect.stringMatching(/^V3: stale.* tasks/),
      expect.stringMatching(/^V9: stale.*\(tasks\)/),
    ]);
  });

  it("applies the same surface rule to waivers", () => {
    const head = accepted();
    pr(prRows(head, { V3: `WAIVED | ${head} | only a comment changed in the view` }));
    const merged = mergeMain({ "demo/src/views/EvalView.tsx": "still\n" });
    expect(failingRows()).toEqual(["V0"]);
    pr(prRows(head, { V0: pass(merged), V3: `WAIVED | ${head} | only a comment changed in the view` }));
    commit({ "demo/src/views/TasksView.tsx": "again\n" });
    expect(checkErrors().join("\n")).toMatch(/V3: stale at .*tasks/);
  });

  it("rejects a manifest without files or without its referenced recordings", () => {
    const head = commit({ "demo/src/views/TasksView.tsx": motion });
    const rows: RowId[] = ["V2", "V3", "V4"];
    pr(prRows(head, { V4: pass(head) }));
    manifest({ head, rows, recordings, files: [] });
    expect(failingRows()).toEqual(["V2", "V3", "V4"]);
    const { files } = manifest({ head, rows, recordings });
    expect(checkErrors()).toEqual([]);
    for (const missing of [recordings[0]!.video, recordings[1]!.sheets[0]!]) {
      manifest({ head, rows, recordings, files: files.filter(({ path }) => path !== missing) });
      expect(failingRows()).toEqual(["V2", "V3", "V4"]);
    }
  });

  it("computes no diff for manifests that cannot count", () => {
    const old = commit({ "demo/src/views/TasksView.tsx": "old\n" });
    accepted();
    const diffs = () => traceGit(() => expect(checkErrors()).toEqual([])).filter((call) => / diff /.test(call)).length;
    const before = diffs();
    manifest({ id: "live", head: old, mode: "live" });
    manifest({ id: "failed", head: old, result: "failed" });
    manifest({ id: "dirty", head: old, dirty: true });
    manifest({ id: "other-row", head: old, rows: ["V7"] });
    manifest({ id: "other-surface", head: old, journeys: ["eval"], shots: null });
    expect(diffs()).toBe(before);
  });

  it("fails when the base equals HEAD, because then nothing is checked", () => {
    const head = accepted();
    const { errors } = checkEvidence({ repoRoot: root, base: "HEAD" });
    expect(errors).toEqual([expect.stringMatching(`^nothing to check: base equals HEAD.*${head.slice(0, 12)}`)]);
  });

  it.each(["adhoc/probe.spec.ts", `runs/${manifestId}/server.log`])(
    "scans demo/.verify/%s for key shapes",
    (path) => {
      const errors = mutated(() => {
        write(`demo/.verify/${path}`, `const key = "${fakeAnthropicKey}";\n`);
      });
      expect(errors).toContain(`demo/.verify/${path}`);
      expect(errors).toMatch(/anthropic/);
      expect(errors).not.toContain(fakeAnthropicKey);
    },
  );

  // Bun has no `node:sqlite`, which `demo-server.mjs` loads; the check itself runs under Node.
  it.skipIf(process.versions.bun !== undefined)(
    "rejects a running demo server and ignores the record of a dead one",
    async () => {
      accepted();
      const entry = join(root, "demo/server/main.ts");
      // Waits for stdin, and its command line ends like the one of a demo server.
      const child = spawn(
        "git",
        ["hash-object", "--stdin", "--", "--experimental-strip-types", entry],
        { cwd: root, stdio: ["pipe", "ignore", "ignore"] },
      );
      const exited = new Promise((resolve) => child.once("exit", resolve));
      try {
        write(
          `demo/.verify/state/servers/${child.pid}.json`,
          JSON.stringify({
            pid: child.pid,
            runId: "run",
            ownerPid: process.pid,
            entry,
            tempDir: join(root, "temp"),
            startedAt: "2026-12-22T10:15:00.000Z",
          }),
        );
        expect(checkEvidence({ repoRoot: root }).errors).toEqual([
          expect.stringMatching(/^V9: .*running/),
        ]);
      } finally {
        child.kill();
        await exited;
      }
      expect(checkEvidence({ repoRoot: root }).errors).toEqual([]);
    },
  );
});

describe("published media", () => {
  const newer = "20261223-080000-bb22";
  const errorsOf = () => checkPublished({ repoRoot: root }).errors;
  const text = () => readFileSync(join(root, prFile), "utf8");
  const republish = "; run npm run verify:publish-media";

  it("accepts a published run, with either line ending", () => {
    accepted();
    expect(errorsOf()).toEqual([]);
    write(prFile, text().replaceAll("\n", "\r\n"));
    expect(errorsOf()).toEqual([]);
  });

  const damaged = `media: the PR text needs exactly one media block, below "## Verification Evidence"${republish}`;
  it.each([
    ["no block", (value: string) => value.replace(/<!-- verification-media:start[\s\S]*:end -->/, "")],
    ["two blocks", (value: string) => value.replace(/<!-- verification-media:start[\s\S]*:end -->/, "$&\n\n$&")],
    ["no end marker", (value: string) => value.replace("<!-- verification-media:end -->", "")],
    ["a block in a code fence", (value: string) => value.replace(/<!-- verification-media:start[\s\S]*:end -->/, "```\n$&\n```")],
    ["a block below another heading", (value: string) => value.replace("<!-- verification-media:start", "## Media\n\n$&")],
  ])("rejects %s", (_name, change) => {
    accepted();
    write(prFile, change(text()));
    expect(errorsOf()).toEqual([damaged]);
  });

  it.each([
    ["an image of another commit", (value: string) => value.replace(mediaCommit, "f".repeat(40))],
    ["a removed row", (value: string) => value.replace(/^\| light, 1280 px .*\n/m, "")],
    ["added text", (value: string) => value.replace("### Screenshots", "### Screenshots\n\nAll good.")],
  ])("rejects a block with %s", (_name, change) => {
    accepted();
    write(prFile, change(text()));
    expect(errorsOf()).toEqual([`media: the media block was edited or is out of date${republish}`]);
  });

  it("needs a valid Media Receipt that matches the run", () => {
    const head = accepted();
    const receipt = readReceipt(root, manifestId)!;
    writeReceipt(root, { ...receipt, head: base });
    expect(errorsOf()).toEqual([`media: the Media Receipt of run ${manifestId} belongs to another run${republish}`]);
    writeReceipt(root, { ...receipt, published: receipt.published.slice(1) });
    expect(errorsOf()).toEqual([
      `media: the Media Receipt of run ${manifestId} does not list exactly the media files of the run${republish}`,
    ]);
    rmSync(join(root, "demo/.verify/media", `${manifestId}.json`));
    expect(errorsOf()).toEqual([`media: run ${manifestId} has no valid Media Receipt${republish}`]);
    writeReceipt(root, receipt);
    manifest({ head, rows: ["V2", "V3"], recordings: recordingsOf() });
    expect(errorsOf()).toEqual([
      `media: the Media Receipt of run ${manifestId} does not list exactly the media files of the run${republish}`,
    ]);
  });

  it("accepts withheld host telemetry, but nothing else that is withheld", () => {
    const head = commit({ "demo/src/views/SystemView.tsx": "changed\n" });
    manifest({ head, journeys: ["system"], shots: { surfaces: ["system"], before: base } });
    pr(prRows(head));
    publishMedia();
    expect(readReceipt(root, manifestId)).toMatchObject({ published: [], commit: null });
    expect(text()).toContain("Withheld: 2 files of the `system` surface");
    expect(errorsOf()).toEqual([]);

    const tasks = commit({ "demo/src/views/TasksView.tsx": "changed\n" });
    manifest({ id: newer, head: tasks });
    pr(prRows(tasks, { V2: pass(tasks), V3: pass(tasks) }));
    manifest({ head, journeys: ["system"], shots: { surfaces: ["system"], before: base } });
    publishMedia();
    expect(errorsOf()).toEqual([]);
    const receipt = readReceipt(root, newer)!;
    writeReceipt(root, {
      ...receipt, repository: null, commit: null, published: [],
      withheld: receipt.published.map((file) => ({ ...file, reason: "host-telemetry" })),
    });
    expect(errorsOf()).toEqual([
      `media: the Media Receipt of run ${newer} withholds files that show no host telemetry${republish}`,
    ]);
  });

  it("rejects a block that lacks a surface or shows a run that no longer counts", () => {
    const first = accepted();
    const head = commit({ "demo/src/views/EvalView.tsx": "new\n" });
    manifest({ id: newer, head, journeys: ["eval"], shots: { surfaces: ["eval"], before: base } });
    const block = /<!-- verification-media:start[\s\S]*:end -->/.exec(text())![0];
    pr(prRows(first, { V0: pass(head), V9: pass(head) }));
    write(prFile, upsertMediaBlock(text(), block));
    expect(errorsOf()).toEqual([`media: the media block shows no run for V3 on eval${republish}`]);
    publishMedia();
    expect(errorsOf()).toEqual([]);

    const last = commit({ "demo/src/views/TasksView.tsx": "again\n" });
    manifest({ id: "20261224-080000-cc33", head: last });
    const stale = text();
    pr(prRows(last));
    write(prFile, upsertMediaBlock(text(), /<!-- verification-media:start[\s\S]*:end -->/.exec(stale)![0]));
    expect(errorsOf()).toEqual([`media: the media block names a run that does not back V3 or V4${republish}`]);
  });

  it("needs the run of a V4 row as well", () => {
    const head = commit({ "demo/src/views/TasksView.tsx": "changed\n" });
    manifest({ head });
    pr(prRows(head));
    publishMedia();
    manifest({ id: newer, head, rows: ["V4"], shots: null, recordings: recordingsOf() });
    write(prFile, text().replace(/^V4 .*$/m, `V4 | ${pass(head)}`));
    expect(errorsOf()).toEqual([`media: the media block shows no run for V4${republish}`]);
    publishMedia();
    expect(errorsOf()).toEqual([]);
  });

  it("reports only the row while its own evidence is incomplete", () => {
    const head = accepted();
    manifest({ head, dirty: true });
    rmSync(join(root, "demo/.verify/media"), { recursive: true });
    expect(errorsOf().map((error) => error.slice(0, 3))).toEqual(["V2:", "V3:"]);
  });

  it("does not repeat a run ID that nobody can vouch for", () => {
    accepted();
    write(prFile, text().replace(`runs=${manifestId}`, `runs=${fakeAnthropicKey}`));
    expect(errorsOf().join("\n")).toMatch(/names a run that does not back V3 or V4/);
    expect(errorsOf().join("\n")).not.toContain(fakeAnthropicKey);
  });

  it.each([
    "![tasks](/home/me/pelen/demo/.verify/runs/a/shots/after/tasks-light-1280.png)",
    "![tasks](</home/me/my repo/a.png>)",
    "[video](demo/.verify/runs/a/recordings/a.webm)",
    "[video]( ./demo/.verify/runs/a/recordings/a.webm )",
    "[video](file:///tmp/a.webm)",
    "[video]: /tmp/a.webm",
    '<img alt="tasks" src="/tmp/a.png">',
  ])("rejects the local link %s in any PR text", (link) => {
    const head = accepted();
    pr(prRows(head, { V3: `WAIVED | ${head} | only a comment changed in the view` }));
    write(prFile, `${text()}\n${link}\n`);
    expect(errorsOf()).toEqual([
      "demo/.verify/pr.md links to a local path, which nobody else can open; publish the file or remove the link",
    ]);
  });

  it("allows remote links and paths that are only mentioned", () => {
    accepted();
    write(prFile, `${text()}\nSee \`demo/.verify/runs/a\`, [docs](https://pelen.dev/docs), [spec](docs/a.md) and #12.\n`);
    expect(errorsOf()).toEqual([]);
  });

  it("rejects a PR text that GitHub would not take", () => {
    accepted();
    const fill = (length: number) => write(prFile, `${text().trimEnd()}\n`.padEnd(length, "x"));
    fill(MAX_PR_LENGTH);
    expect(errorsOf()).toEqual([]);
    fill(MAX_PR_LENGTH + 1);
    expect(errorsOf()).toEqual([expect.stringMatching(/^demo\/\.verify\/pr\.md has 65001 characters.*65000/)]);
  });

  it("reports the leftover repository of a killed publish", () => {
    accepted();
    const path = join(root, "demo/.verify/pelen-verify-media-x");
    mkdirSync(path);
    write("demo/.verify/state/media/pelen-verify-media-x.json", JSON.stringify({ path, ownerPid: 1 }));
    expect(errorsOf()).toEqual([`V9: temporary repository of a media publish still exists: ${path}`]);
    write("demo/.verify/state/media/pelen-verify-media-x.json", "{");
    expect(errorsOf()).toEqual(["V9: unreadable media publish record demo/.verify/state/media/pelen-verify-media-x.json"]);
  });
});

describe("planMedia", () => {
  const older = "20261221-080000-aa11";
  const newer = "20261223-080000-bb22";
  const view = "demo/src/views/TasksView.tsx";
  const plan = () => {
    const { runs, errors } = planMedia({ repoRoot: root });
    return { runs: runs.map(({ manifest: { id } }) => id), errors };
  };

  it("takes the newest run of every surface, oldest first", () => {
    const head = accepted();
    manifest({ id: older, head });
    expect(plan()).toEqual({ runs: [manifestId], errors: [] });
    manifest({ id: newer, head });
    expect(plan()).toEqual({ runs: [newer], errors: [] });
    const next = commit({ "demo/src/views/EvalView.tsx": "new\n" });
    manifest({ id: older, head: next, journeys: ["eval"], shots: { surfaces: ["eval"], before: base } });
    pr(prRows(head));
    expect(plan()).toEqual({ runs: [older, newer], errors: [] });
    expect(planMedia({ repoRoot: root })).toMatchObject({
      prFile: join(root, prFile), runs: [{ dir: join(root, "demo/.verify/runs", older) }, {}],
    });
  });

  it("ignores runs that the checker does not accept", () => {
    const head = accepted();
    manifest({ id: newer, head, dirty: true });
    manifest({ id: "20261223-080000-cc33", head, mode: "live" });
    manifest({ id: "20261223-080000-dd44", head, result: "failed" });
    manifest({ id: "20261223-080000-ee55", head: base });
    expect(plan().runs).toEqual([manifestId]);
  });

  it("adds the run of a V4 row, also when the plan does not select it", () => {
    const head = commit({ [view]: "changed\n" });
    manifest({ head });
    manifest({ id: newer, head, rows: ["V4"], shots: null, recordings: recordingsOf() });
    pr(prRows(head, { V4: pass(head) }));
    expect(plan()).toEqual({ runs: [manifestId, newer], errors: [] });
  });

  it.each([
    ["is unfinished", (head: string) => `TODO | ${head} | <fill in: demo tasks view>`, /^V3: unfinished/],
    ["still has a placeholder", (head: string) => `PASS | ${head} | tasks; <what you saw>`, /^V3: PASS contains the placeholder/],
    ["failed", (head: string) => `FAIL | ${head} | the sidebar overlaps the list`, /^V3: FAIL/],
  ])("refuses a V3 row that %s, because nobody has accepted the images", (_name, row, message) => {
    const head = accepted();
    pr(prRows(head, { V0: `TODO | ${head} | <fill in: every pull request>`, V3: row(head) }));
    expect(plan()).toEqual({ runs: [], errors: [expect.stringMatching(message)] });
  });

  it("has nothing to publish for waived and unselected rows", () => {
    const head = accepted();
    pr(prRows(head, { V3: `WAIVED | ${head} | only a comment changed in the view` }));
    expect(plan()).toEqual({ runs: [], errors: [] });
  });

  it("reports a missing PR file and a stale run", () => {
    accepted();
    commit({ [view]: "again\n" });
    expect(plan()).toEqual({ runs: [], errors: [expect.stringMatching(/^V3: stale run manifest for tasks/)] });
    rmSync(join(root, prFile));
    expect(plan()).toEqual({ runs: [], errors: [expect.stringMatching(/pr\.md cannot be read/)] });
  });

  it("refuses duplicate V3 or V4 rows and a missing heading without blocking on unrelated rows", () => {
    const head = accepted();
    manifest({ id: newer, head, rows: ["V4"], shots: null, recordings: recordingsOf() });
    pr(prRows(head, { V4: pass(head) }));
    const valid = readFileSync(join(root, prFile), "utf8");

    write(prFile, `${valid}V3 | TODO | ${head} | <fill in: demo tasks view>\n`);
    expect(plan()).toEqual({ runs: [], errors: ["V3: duplicate row"] });

    write(prFile, `${valid}V4 | TODO | ${head} | <fill in: motion in tasks view>\n`);
    expect(plan()).toEqual({ runs: [], errors: ["V4: duplicate row"] });

    // Unrelated non-media duplicate row must not block V3/V4 media planning.
    write(prFile, `${valid}V0 | TODO | ${head} | <fill in: every pull request>\n`);
    expect(plan()).toEqual({ runs: [manifestId, newer], errors: [] });

    // Missing V3 row is reported without blocking on an unrelated missing V0 row.
    const withoutV0AndV3 = valid
      .split("\n")
      .filter((line) => !/^\|?\s*V[03]\s*\|/.test(line))
      .join("\n");
    write(prFile, withoutV0AndV3);
    expect(plan()).toEqual({ runs: [], errors: ["V3: row is missing or incomplete"] });

    write(prFile, "# Notes\n\nNo evidence section here.\n");
    expect(plan()).toEqual({ runs: [], errors: ['missing heading "## Verification Evidence"'] });
  });

  it("rejects base equal to HEAD, even with a V3 PASS row whose before SHA is invalid", () => {
    const head = commit({ [view]: "changed\n" });
    manifest({ head, shots: { surfaces: ["tasks"], before: "0123456789abcdef".repeat(3).slice(0, 40) } });
    pr(prRows(head));
    expect(planMedia({ repoRoot: root, base: "HEAD" })).toEqual({
      prFile: join(root, prFile),
      runs: [],
      errors: [expect.stringMatching(`^nothing to check: base equals HEAD \\(${head.slice(0, 12)}\\)`)],
    });
    rmSync(join(root, prFile));
    expect(planMedia({ repoRoot: root, base: "HEAD" })).toEqual({
      prFile: join(root, prFile),
      runs: [],
      errors: [
        expect.stringMatching(`^nothing to check: base equals HEAD \\(${head.slice(0, 12)}\\)`),
        expect.stringMatching(/pr\.md cannot be read/),
      ],
    });
  });

  it("picks per-surface runs when a newer multi-surface run is stale on one surface and fresh on another", () => {
    const first = commit({ [view]: "changed\n", "demo/src/views/EvalView.tsx": "new\n" });
    const second = commit({ [view]: "changed again\n" });
    manifest({
      id: older,
      head: first,
      journeys: ["eval"],
      shots: { surfaces: ["eval"], before: base },
    });
    manifest({
      id: manifestId,
      head: second,
      journeys: ["tasks"],
      shots: { surfaces: ["tasks"], before: base },
    });
    manifest({
      id: newer,
      head: first,
      journeys: ["tasks", "eval"],
      shots: { surfaces: ["tasks", "eval"], before: base },
    });
    pr(prRows(second));
    expect(plan()).toEqual({ runs: [manifestId, newer], errors: [] });
  });

  it("picks the newest recording run for a planned V4 PASS row", () => {
    const head = commit({ [view]: '<i class="animate-pulse" />\n' });
    expect(
      planRange({ repoRoot: root, from: base, to: "HEAD" }).rows.find((row) => row.id === "V4")?.surfaces,
    ).toEqual(["tasks"]);
    manifest({ head });
    manifest({ id: older, head, rows: ["V4"], shots: null, recordings: recordingsOf() });
    manifest({ id: newer, head, rows: ["V4"], shots: null, recordings: recordingsOf() });
    pr(prRows(head, { V4: pass(head) }));
    expect(plan()).toEqual({ runs: [manifestId, newer], errors: [] });
  });

  it("selects the run matching the row SHA for an unselected V4 PASS row instead of a newer commit", () => {
    const first = commit({ [view]: "changed\n" });
    const second = commit({ "README.md": "docs only\n" });
    expect(
      planRange({ repoRoot: root, from: base, to: "HEAD" }).rows.find((row) => row.id === "V4")?.selected,
    ).toBe(false);
    manifest({ head: second });
    manifest({ id: older, head: first, rows: ["V4"], shots: null, recordings: recordingsOf() });
    manifest({ id: newer, head: second, rows: ["V4"], shots: null, recordings: recordingsOf() });
    pr(prRows(second, { V4: pass(first) }));
    expect(plan()).toEqual({ runs: [older, manifestId], errors: [] });
  });
});

describe("command line", () => {
  function run(...argv: string[]): { code: number; stdout: string; stderr: string } {
    let stdout = "";
    let stderr = "";
    const code = main(argv, {
      cwd: root,
      stdout: { write: (text: string) => (stdout += text) },
      stderr: { write: (text: string) => (stderr += text) },
    });
    return { code, stdout, stderr };
  }

  it("prints one line per row, then the demo command and a hint", () => {
    commit({ "src/chat/a.ts": "2\n", "odd/file.txt": "x\n" });
    const { code, stdout, stderr } = run("plan");
    expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
    const lines = stdout.split("\n");
    expect(lines.slice(0, 10).map((line) => line.slice(0, 2))).toEqual(
      ROWS.map((row) => row.id),
    );
    expect(lines[1]).toMatch(/^V1 run {2}.*src\/chat\/: src\/chat\/a\.ts/);
    expect(lines[2]).toMatch(/^V2 run {2}tasks,chat,\S+ {2}\S/);
    expect(lines[5]).toBe("V5 skip no demo schema, store or seed changed");
    const rest = lines.slice(10).join("\n");
    expect(rest).toContain("odd/file.txt");
    expect(rest).toContain("npm run verify:demo -- --surface");
    expect(rest).toContain(
      "mkdir -p demo/.verify && npm --silent run verify:plan -- --markdown > demo/.verify/pr.md",
    );
    expect(rest).not.toContain("base equals HEAD");
  });

  it("points to an existing PR file instead of a command that overwrites it", () => {
    commit({ "src/chat/a.ts": "2\n" });
    write(prFile, "filled in\n");
    const { stdout } = run("plan");
    expect(stdout).toMatch(/^PR section: demo\/\.verify\/pr\.md exists.*verify:check/m);
    expect(stdout).not.toContain("> demo/.verify/pr.md");
  });

  it("notes a base that equals HEAD without spoiling machine-readable output", () => {
    const note = `base equals HEAD (${base.slice(0, 12)})`;
    write("src/chat/a.ts", "2\n");
    const text = run("plan");
    expect(text).toMatchObject({ code: 0, stderr: "" });
    expect(text.stdout).toContain(`Note: ${note}`);
    expect(text.stdout).toContain("V1 run");
    for (const format of ["--json", "--markdown"]) {
      const { code, stdout, stderr } = run("plan", format);
      expect(code).toBe(0);
      expect(stdout).not.toContain(note);
      expect(stderr).toContain(`Note: ${note}`);
    }
  });

  it("prints the plan with full base and head SHAs as JSON", () => {
    const head = commit({ "src/chat/a.ts": "2\n" });
    const { code, stdout } = run("plan", "--json");
    expect(code).toBe(0);
    const plan = planRange({ repoRoot: root, from: base });
    expect(stdout).toBe(`${JSON.stringify({ base, head, ...plan }, null, 2)}\n`);
  });

  it("repeats an explicit --base in the planned demo command, shell-quoted", () => {
    const parent = commit({ "README.md": "docs\n" });
    const head = commit({ "src/chat/a.ts": "2\n" });
    const text = run("plan", "--base", "HEAD~1");
    expect(text).toMatchObject({ code: 0, stderr: "" });
    expect(text.stdout).toContain("Demo checks: npm run verify:demo -- --surface chat,eval --base 'HEAD~1'\n");
    const json = run("plan", "--base", "HEAD~1", "--json");
    expect(json).toMatchObject({ code: 0, stderr: "" });
    expect(JSON.parse(json.stdout)).toMatchObject({
      base: parent,
      head,
      demoCommand: "npm run verify:demo -- --surface chat,eval --base 'HEAD~1'",
    });
    const plain = run("plan", "--base", "main");
    expect(plain.stdout).toContain("Demo checks: npm run verify:demo -- --surface chat,eval --base main\n");
    const ref = "it's;$(touch${IFS}pwned)&x";
    git("branch", ref, "main");
    const quoted = run("plan", "--base", ref);
    expect(quoted).toMatchObject({ code: 0, stderr: "" });
    const command = /^Demo checks: (npm run verify:demo -- .+)$/m.exec(quoted.stdout)?.[1] ?? "";
    expect(command).toContain(" --base ");
    const argv = execFileSync("sh", ["-c", command.replace("npm run verify:demo --", "printf '%s\\n'")], {
      cwd: root,
      encoding: "utf8",
    })
      .trimEnd()
      .split("\n");
    expect(argv).toEqual(["--surface", "chat,eval", "--base", ref]);
    expect(existsSync(join(root, "pwned"))).toBe(false);
    // When no Demo Surface is selected, there is no demo command even with --base.
    commit({ "README.md": "more docs\n" });
    const docsOnly = run("plan", "--base", "HEAD~1");
    expect(docsOnly.stdout).not.toContain("Demo checks:");
    expect(JSON.parse(run("plan", "--base", "HEAD~1", "--json").stdout).demoCommand).toBeNull();
  });

  it("prints the PR section as Markdown", () => {
    const head = commit({ "src/chat/a.ts": "2\n" });
    const { code, stdout } = run("plan", "--markdown");
    expect(code).toBe(0);
    expect(stdout.trimEnd()).toBe(
      renderPrSection(planRange({ repoRoot: root, from: base }), head).trimEnd(),
    );
  });

  it("prints exactly two lines for --surfaces, also when both are empty", () => {
    expect(run("plan", "--surfaces")).toEqual({
      code: 0,
      stdout: "journeys=\nshots=\n",
      stderr: "",
    });
    commit({ "src/chat/a.ts": "2\n", "demo/src/views/TasksView.tsx": "2\n" });
    expect(run("plan", "--surfaces").stdout).toBe("journeys=tasks,chat,eval\nshots=tasks\n");
    expect(run("plan", "--base", "HEAD", "--surfaces").stdout).toBe("journeys=\nshots=\n");
    expect(run("plan", "--base", "HEAD^1", "--surfaces").stdout).toBe(
      "journeys=tasks,chat,eval\nshots=tasks\n",
    );
  });

  it("finds the repository from a subdirectory", () => {
    commit({ "src/chat/a.ts": "2\n" });
    let stdout = "";
    const code = main(["plan", "--surfaces"], {
      cwd: join(root, "demo/src"),
      stdout: { write: (text: string) => (stdout += text) },
    });
    expect({ code, stdout }).toEqual({ code: 0, stdout: "journeys=chat,eval\nshots=\n" });
  });

  it.each([
    [["--help"]],
    [["-h"]],
    [["plan", "--help"]],
    [["plan", "-h"]],
    [["check", "--help"]],
    [["check", "-h"]],
    [["write", "--help"]],
    [["write", "-h"]],
  ])("prints usage and exits 0 for %j", (argv) => {
    const { code, stdout, stderr } = run(...argv);
    expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
    expect(stdout).toMatch(/^Usage: node scripts\/verify-matrix\.mjs/);
  });

  it.each([
    [[]],
    [["frobnicate"]],
    [["plan", "extra"]],
    [["plan", "--unknown"]],
    [["plan", "--file", "x"]],
    [["plan", "--base"]],
    [["plan", "--json", "--markdown"]],
    [["plan", "--json", "--surfaces"]],
    [["plan", "--markdown", "--surfaces"]],
    [["check", "--json"]],
    [["write", "--base", "main"]],
  ])("exits 2 with usage for %j", (argv) => {
    const { code, stdout, stderr } = run(...argv);
    expect({ code, stdout }).toEqual({ code: 2, stdout: "" });
    expect(stderr).toContain("Usage: node scripts/verify-matrix.mjs");
  });

  it.each(["plan", "check"])("explains an unresolvable base for %s", (command) => {
    expect(run(command, "--base", "nope")).toEqual({
      code: 2,
      stdout: "",
      stderr: "cannot resolve nope; fetch it or pass --base <ref>\n",
    });
    git("update-ref", "-d", "refs/remotes/origin/main");
    expect(run(command).stderr).toBe(
      "cannot resolve origin/main; fetch it or pass --base <ref>\n",
    );
  });

  it("exits 2 outside a repository", () => {
    rmSync(join(root, ".git"), { recursive: true });
    expect(run("plan").code).toBe(2);
  });

  it("checks evidence, one error per line on stderr", () => {
    accepted();
    const against = `(base ${base.slice(0, 12)})`;
    expect(run("check")).toEqual({ code: 0, stdout: `verify:check passed ${against}\n`, stderr: "" });
    const text = readFileSync(join(root, prFile), "utf8");
    write("demo/.verify/other.md", text.replace(/^V[23] .*\n/gm, ""));
    const { code, stdout, stderr } = run("check", "--file", "demo/.verify/other.md");
    expect({ code, stdout }).toEqual({ code: 1, stdout: "" });
    expect(stderr).toMatch(/^V2: [^\n]*missing[^\n]*\nV3: [^\n]*missing[^\n]*\n[^\n]*\n$/);
    expect(stderr.endsWith(`verify:check failed ${against}\n`)).toBe(true);
  });

  it("lists waived rows with their reasons before the final line", () => {
    const head = accepted();
    pr(prRows(head, { V3: `WAIVED | ${head} | only a comment changed in the view` }));
    const { code, stdout } = run("check");
    expect(code).toBe(0);
    expect(stdout.split("\n").slice(0, -1)).toEqual([
      "V3 waived: only a comment changed in the view",
      expect.stringMatching(/^verify:check passed/),
    ]);
    pr(prRows(head, { V3: `WAIVED | ${head} | the old key was ${fakeAnthropicKey}` }));
    const leaked = run("check");
    expect(leaked.code).toBe(1);
    expect(leaked.stderr).toMatch(/secrets: .*anthropic/);
    expect(leaked.stdout + leaked.stderr).not.toContain(fakeAnthropicKey);
    expect(checkEvidence({ repoRoot: root }).waived).toEqual([{ id: "V3", reason: "[redacted reason]" }]);
  });

  it("generates the AGENTS.md block and detects drift", () => {
    const surround = (block: string) => `# Rules\n\n${block}\n\n## After\n`;
    write("AGENTS.md", surround(`${MATRIX_START}\nold $& text\n${MATRIX_END}`));
    const drift = run("write", "--check");
    expect(drift.code).toBe(1);
    expect(drift.stderr).toContain("Run npm run matrix:write");
    expect(readFileSync(join(root, "AGENTS.md"), "utf8")).toContain("old $& text");
    expect(run("write").code).toBe(0);
    expect(readFileSync(join(root, "AGENTS.md"), "utf8")).toBe(surround(renderMatrixSection()));
    expect(run("write", "--check")).toMatchObject({ code: 0, stderr: "" });
  });

  it.each([
    ["no file", null],
    ["no markers", "# Rules\n"],
    ["no end marker", `${MATRIX_START}\n`],
    ["reversed markers", `${MATRIX_END}\n${MATRIX_START}\n`],
    ["two blocks", `${MATRIX_START}\n${MATRIX_END}\n${MATRIX_START}\n${MATRIX_END}\n`],
  ])("refuses to write AGENTS.md with %s", (_name, text) => {
    if (text !== null) write("AGENTS.md", text);
    for (const argv of [["write"], ["write", "--check"]]) {
      const { code, stderr } = run(...argv);
      expect(code).toBe(1);
      expect(stderr).toMatch(/AGENTS\.md .*(?:missing|marker)/);
    }
    if (text !== null) expect(readFileSync(join(root, "AGENTS.md"), "utf8")).toBe(text);
  });
});
