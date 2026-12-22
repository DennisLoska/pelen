# Verification Matrix Implementation Plan

> **For agentic workers:** REQUIRED SKILL: invoke the dispatch skill via the skill tool to implement this plan task-by-task. Execution is subagent-driven only: never execute inline. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every change to `pelen` selects only the checks that can observe it, agents can run those checks against an isolated offline demo with one command, and missing or stale evidence is detected.

**Architecture:** A dependency-free module (`scripts/lib/verification-matrix.mjs`) owns rows, surfaces and the path map as data plus the pure `planFor()`. `scripts/verify-matrix.mjs` feeds it git changes, prints the plan, checks the filled-in PR section and generates the `AGENTS.md` table. `scripts/verify-demo.mjs` builds the candidate once, then runs Playwright specs from root `tests/e2e/`; every test starts its own demo server through `scripts/lib/demo-server.mjs`. Real-SQLite tests of the demo stores live in root `tests/integration/`. `demo/` still contains no tests.

**Tech Stack:** Node >= 22.13 ESM (`node:sqlite`, type stripping), Vitest 5 projects, Playwright 1.66.1 (Chromium), axe-core 4.14.1, system `ffmpeg` (local only), GitHub Actions.

**Spec:** `docs/specs/2026-12-22-verification-matrix-design.md` (approved, binding).

**Rules for all tasks**
- Work on branch `feat/verification-matrix`. Stage explicit paths only, never `git add -A`.
- `scripts/**/*.mjs` files are linted with only `console` and `process` as globals. Import timers from `node:timers`, `URL` from `node:url`, `Buffer` from `node:buffer`; call `globalThis.fetch` and `globalThis.AbortSignal`.
- Never use `shell: true`. Never print a matched secret value; name its shape only.
- Commit messages end with a blank line and `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>` only if the authoring model is Claude. Other models omit the trailer.
- Avoid the phrases "`<n>` themes", "`<n>` icons" and "`<n>` Entry Points" in `AGENTS.md`, `GLOSSARY.md` and `README.md` unless they state the real total: `npm run docs:check` compares them with the code.

---

## File structure map

| File | Task | Responsibility |
| --- | --- | --- |
| `scripts/lib/verification-matrix.{mjs,d.mts}` | 1 | Rows, surfaces, path rules, `planFor`, table renderer |
| `tests/scripts/verification-matrix.test.ts` | 1 | Planner cases, every tracked path classified |
| `package.json`, `package-lock.json`, `demo/package-lock.json` | 2 (4, 6 add scripts) | Dev dependencies, scripts |
| `vitest.config.ts`, `tsconfig.json`, `.gitignore`, `tests/integration/tsconfig.json` | 2 | `integration` project and its typecheck |
| `tests/integration/{demo-stores,database-upgrade}.test.ts`, `tests/integration/fixtures/database-v1.ts` | 2 | Round trip, reopen, seed, upgrade |
| `scripts/lib/demo-server.{mjs,d.mts}` | 3 | Env builder, start/stop/restart, scenarios, PID records, reaping |
| `tests/integration/demo-server.test.ts` | 3 | Env and process lifecycle against a fake server |
| `scripts/lib/verification-evidence.{mjs,d.mts}`, `scripts/verify-matrix.mjs` | 4 | Git changes, PR section, manifests, checker, CLI |
| `tests/scripts/verify-matrix.test.ts` | 4 | Checker rejections in temporary git repositories |
| `tests/e2e/**`, `tests/e2e-policy.test.ts` | 5 | Config, fixture, six journeys, captures, live check |
| `scripts/verify-demo.mjs`, `tests/integration/verify-demo.test.ts` | 6 | Wrapper, base worktree, keyframes, manifest, report |
| `.github/workflows/ci.yml`, `tests/workflows.test.ts` | 7 | `demo-e2e` job |
| `AGENTS.md`, `CLAUDE.md`, `GLOSSARY.md`, `README.md`, `demo/README.md`, `CHANGELOG.md`, ADR 0024/0025, three skills, two policy tests | 8 | Documentation |

**Waves:** (1 and 2 in parallel) -> 3 -> (4 and 5 in parallel) -> 6 -> (7 and 8 in parallel) -> 9. Tasks in one wave touch no common file.

---

### Task 1: Matrix data and pure planner

**Role:** implementer
**Depends on:** nothing
**Files:**
- Create: `scripts/lib/verification-matrix.mjs`, `scripts/lib/verification-matrix.d.mts`
- Test: `tests/scripts/verification-matrix.test.ts`

The module must import nothing (CI runs it before `npm ci`). Follow `scripts/lib/entry-points.{mjs,d.mts}` for the `.mjs` + `.d.mts` pattern.

- [ ] **Step 1: Write the type declarations** (`verification-matrix.d.mts`)

```ts
export type RowId = "V0" | "V1" | "V2" | "V3" | "V4" | "V5" | "V6" | "V7" | "V8" | "V9";
export type SurfaceId = "tasks" | "chat" | "insights" | "eval" | "settings" | "system";
export interface MatrixRow {
  readonly id: RowId;
  readonly trigger: string;
  readonly verification: string;
  readonly skills: readonly string[];
  /** Printed when the row is not selected. */
  readonly skipReason: string;
}
export interface Surface { readonly id: SurfaceId; readonly path: string; readonly heading: string }
export interface PathRule {
  /** Human label used in reasons, e.g. `src/ui/chat/`. */
  readonly label: string;
  /** `dir/` = everything below; otherwise a full path where `*` stays inside a segment and `**` + `/` spans segments. */
  readonly paths: readonly string[];
  readonly except?: readonly string[];
  readonly rows: readonly RowId[];
  /** Surfaces whose journeys run (V2, V4). */
  readonly journeys: readonly SurfaceId[];
  /** Surfaces to screenshot (V3). */
  readonly shots: readonly SurfaceId[];
  /** Labels of rules this rule replaces for the same path. */
  readonly overrides?: readonly string[];
  /** Applies only when no other rule matches. */
  readonly fallback?: boolean;
  readonly note?: string;
}
export interface Change {
  readonly status: "added" | "modified" | "deleted" | "renamed";
  readonly path: string;
  /** Previous path of a rename. */
  readonly oldPath?: string;
}
export interface PlanInput {
  readonly changes: readonly Change[];
  /** Added and removed line contents by current path, without the leading `+`/`-`. */
  readonly changedLines?: Readonly<Record<string, readonly string[]>>;
}
export interface PlannedRow {
  readonly id: RowId;
  readonly selected: boolean;
  /** Never empty: why the row is selected, or why it is skipped. */
  readonly reasons: readonly string[];
  /** Journeys for V2, screenshots for V3, recordings for V4, otherwise empty. */
  readonly surfaces: readonly SurfaceId[];
}
export interface Plan {
  /** Always V0 to V9, in order. */
  readonly rows: readonly PlannedRow[];
  readonly journeys: readonly SurfaceId[];
  readonly shots: readonly SurfaceId[];
  readonly unclassified: readonly string[];
  readonly notes: readonly string[];
  /** One `verify:demo` command covering V2 to V4, or null. */
  readonly demoCommand: string | null;
}
export declare const ROWS: readonly MatrixRow[];
export declare const SURFACES: readonly Surface[];
export declare const PATH_RULES: readonly PathRule[];
export declare const MATRIX_START: string;
export declare const MATRIX_END: string;
export declare function rulesFor(path: string): readonly PathRule[];
/** True when changed lines of this path are scanned for motion. */
export declare function isRendered(path: string): boolean;
export declare function planFor(input: PlanInput): Plan;
/** The generated `AGENTS.md` block including both markers, without a trailing newline. */
export declare function renderMatrixSection(): string;
```

- [ ] **Step 2: Write the failing test**

```ts
import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  isRendered, planFor, renderMatrixSection, ROWS, rulesFor, SURFACES, type Change, type Plan,
} from "../../scripts/lib/verification-matrix.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const ALL = "tasks,chat,insights,eval,settings,system";
const modified = (path: string): Change => ({ status: "modified", path });
const rowsOf = (plan: Plan) => plan.rows.filter((row) => row.selected).map((row) => row.id).join(" ");

describe("planFor path map", () => {
  it.each([
    // path, rows, journeys, shots
    ["docs/adr/0001-x.md", "V0", "", ""],
    ["README.md", "V0", "", ""],
    ["demo/README.md", "V0", "", ""],
    ["demo/.env.example", "V0", "", ""],
    ["site/content/index.md", "V0 V6", "", ""],
    ["skills/pelen/SKILL.md", "V0 V6", "", ""],
    ["src/ui/chat/chat-panel.tsx", "V0 V1 V2 V3 V9", "chat", "chat"],
    ["src/ui/ai/model-picker.tsx", "V0 V1 V2 V3 V9", "chat,settings", "chat,settings"],
    ["src/ui/eval/eval-lab.tsx", "V0 V1 V2 V3 V9", "eval", "eval"],
    ["src/ui/system/cpu-card.tsx", "V0 V1 V2 V3 V9", "system", "system"],
    ["src/ui/primitives/button.tsx", "V0 V1 V2 V3 V9", "tasks", ALL],
    ["src/themes/palettes.ts", "V0 V1 V2 V3 V9", "tasks", ALL],
    ["src/ui/index.ts", "V0 V1 V2 V3 V8 V9", "tasks", ALL],
    ["src/chat/protocol.ts", "V0 V1 V2 V9", "chat", ""],
    ["src/ai/router.ts", "V0 V1 V2 V9", "chat,settings", ""],
    ["src/ai/providers/openai.ts", "V0 V1", "", ""],
    ["src/ai/fs/index.ts", "V0 V1 V8", "", ""],
    ["src/rpc/client.ts", "V0 V1 V2 V9", "tasks", ""],
    ["src/server/context.ts", "V0 V1 V2 V9", "tasks,chat", ""],
    ["src/eval/client.ts", "V0 V1 V2 V9", "eval", ""],
    ["src/system/client.ts", "V0 V1 V2 V9", "system", ""],
    ["demo/server/db/todo-repo.ts", "V0 V1 V2 V5 V9", "tasks,chat", ""],
    ["demo/shared/types.ts", "V0 V1 V2 V5 V9", "tasks,chat", ""],
    ["demo/server/eval/setup.ts", "V0 V1 V2 V5 V9", "eval", ""],
    ["demo/server/app.ts", "V0 V2 V9", "tasks,chat", ""],
    ["demo/prompts/triage-planner.md", "V0 V2 V9", "tasks,chat", ""],
    ["demo/src/views/TasksView.tsx", "V0 V2 V3 V9", "tasks", "tasks"],
    ["demo/src/components/ChatRenderers.tsx", "V0 V2 V3 V9", "chat", "chat"],
    ["demo/src/components/TaskDetails.tsx", "V0 V2 V3 V9", "tasks,chat,insights", "tasks,chat,insights"],
    ["demo/src/styles.css", "V0 V2 V3 V9", "tasks", ALL],
    ["demo/src/app.tsx", "V0 V2 V3 V9", ALL, ALL],
    ["demo/vite.config.ts", "V0 V2 V3 V9", ALL, ALL],
    ["src/cli/index.ts", "V0 V1 V8", "", ""],
    ["templates/app/package.json", "V0 V1 V8", "", ""],
    ["package.json", "V0 V1 V8", "", ""],
    ["tsconfig.build.json", "V0 V1 V8", "", ""],
    ["scripts/build-ui.mjs", "V0 V1 V8", "", ""],
    ["scripts/lib/entry-points.mjs", "V0 V1 V8", "", ""],
    ["src/skills/data.ts", "V0 V1", "", ""],
    ["scripts/guardrails.mjs", "V0 V1", "", ""],
    ["AGENTS.md", "V0 V1", "", ""],
    [".github/workflows/ci.yml", "V0 V1", "", ""],
    ["brand-new/file.xyz", "V0 V1 V2 V3 V8 V9", ALL, ALL],
  ])("%s selects %s", (path, rows, journeys, shots) => {
    const plan = planFor({ changes: [modified(path)] });
    expect(rowsOf(plan)).toBe(rows);
    expect(plan.journeys.join(",")).toBe(journeys);
    expect(plan.shots.join(",")).toBe(shots);
  });

  it("unions files and keeps surface order", () => {
    const plan = planFor({ changes: [modified("src/system/client.ts"), modified("demo/server/db/sqlite.ts")] });
    expect(rowsOf(plan)).toBe("V0 V1 V2 V5 V9");
    expect(plan.journeys).toEqual(["tasks", "chat", "system"]);
  });

  it("classifies both sides of a rename, and deletions", () => {
    const renamed = planFor({ changes: [{ status: "renamed", oldPath: "src/ui/eval/a.tsx", path: "docs/a.md" }] });
    expect(rowsOf(renamed)).toBe("V0 V1 V2 V3 V9");
    expect(rowsOf(planFor({ changes: [{ status: "deleted", path: "src/system/client.ts" }] }))).toBe("V0 V1 V2 V9");
  });

  it("selects only V0 for an empty change set", () => {
    expect(rowsOf(planFor({ changes: [] }))).toBe("V0");
  });

  it.each(["@keyframes fade {", 'class="animate-pulse"', "requestAnimationFrame(tick)", "el.animate([])"])(
    "selects V4 for %s in rendered code", (line) => {
      const path = "demo/src/views/TasksView.tsx";
      const plan = planFor({ changes: [modified(path)], changedLines: { [path]: [line] } });
      expect(rowsOf(plan)).toBe("V0 V2 V3 V4 V9");
      expect(plan.rows[4]?.surfaces).toEqual(["tasks"]);
    });

  it("ignores transitions, and motion words outside rendered code", () => {
    const view = "demo/src/views/TasksView.tsx";
    expect(rowsOf(planFor({ changes: [modified(view)], changedLines: { [view]: ['class="transition-colors"'] } })))
      .toBe("V0 V2 V3 V9");
    expect(rowsOf(planFor({ changes: [modified("docs/a.md")], changedLines: { "docs/a.md": ["@keyframes"] } }))).toBe("V0");
    expect(isRendered("src/chat/sse.ts")).toBe(false);
    expect(isRendered(view)).toBe(true);
  });

  it("gives every row a reason, and never selects V7", () => {
    const plan = planFor({ changes: [modified("src/ai/providers/openai.ts")] });
    expect(plan.rows.map((row) => row.id)).toEqual(ROWS.map((row) => row.id));
    for (const row of plan.rows) expect(row.reasons.length, row.id).toBeGreaterThan(0);
    expect(plan.rows[7]?.selected).toBe(false);
    expect(plan.notes.join()).toContain("V7");
  });

  it("prints one command that covers V2 to V4", () => {
    const path = "src/ui/primitives/button.tsx";
    expect(planFor({ changes: [modified(path)], changedLines: { [path]: ["animate-pulse"] } }).demoCommand)
      .toBe(`npm run verify:demo -- --surface tasks --shots=${ALL} --before --record`);
    expect(planFor({ changes: [modified("src/chat/sse.ts")] }).demoCommand).toBe("npm run verify:demo -- --surface chat");
    expect(planFor({ changes: [modified("README.md")] }).demoCommand).toBeNull();
  });
});

describe("matrix data", () => {
  it("classifies every tracked path", () => {
    const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: repoRoot, encoding: "utf8" }).split("\0").filter(Boolean);
    expect(tracked.filter((path) => rulesFor(path).length === 0)).toEqual([]);
  });

  it("renders all rows, their skills and the binding rules", () => {
    const section = renderMatrixSection();
    for (const row of ROWS) expect(section).toContain(`| ${row.id} | ${row.trigger} | ${row.verification} |`);
    expect(section).toContain("`npm run verify:check` must pass before review.");
    expect(section).toContain("A feature request never authorizes V7.");
    expect(SURFACES.map((surface) => surface.id).join(",")).toBe(ALL);
  });
});
```

- [ ] **Step 3: Run it.** `npx vitest run --project node tests/scripts/verification-matrix.test.ts`. Expected: FAIL, cannot resolve `scripts/lib/verification-matrix.mjs`.

- [ ] **Step 4: Implement `verification-matrix.mjs`**

`ROWS`: copy trigger, verification and skill cells verbatim (Markdown included) from the table under "The matrix" in the spec. `skipReason` values:

| Row | skipReason |
| --- | --- |
| V0 | `always selected` |
| V1 | `no logic, type or tooling path changed` |
| V2 | `no Demo Surface can observe this change` |
| V3 | `nothing rendered changed` |
| V4 | `no motion in changed rendered lines` |
| V5 | `no demo schema, store or seed changed` |
| V6 | `no site or public skill changed` |
| V7 | `explicit request only` |
| V8 | `package shape unchanged` |
| V9 | `no server, browser or worktree needed` |

`SURFACES` (id, path, `<h1>`): tasks `/` "Tasks"; chat `/chat` "Pelenloth AI"; insights `/insights` "Insights"; eval `/eval` "Evaluations"; settings `/settings` "Settings"; system `/system` "System".

Path rules and planner:

```js
const ALL = Object.freeze(["tasks", "chat", "insights", "eval", "settings", "system"]);
const UI = ["V1", "V2", "V3"];
const rule = (label, paths, rows, journeys = [], shots = [], extra = {}) =>
  Object.freeze({ label, paths, rows, journeys, shots, ...extra });
const view = (surface, files) =>
  rule(`demo ${surface} view`, files.map((file) => `demo/src/${file}`), ["V2", "V3"], [surface], [surface]);
const VIEWS = [
  view("tasks", ["views/TasksView.tsx", "components/Capture.tsx", "components/TaskEditor.tsx"]),
  view("chat", ["views/ChatView.tsx", "components/ChatRenderers.tsx"]),
  view("insights", ["views/InsightsView.tsx"]),
  view("eval", ["views/EvalView.tsx"]),
  view("settings", ["views/SettingsView.tsx"]),
  view("system", ["views/SystemView.tsx"]),
  // Imported by exactly these three views.
  rule("shared task details", ["demo/src/components/TaskDetails.tsx"], ["V2", "V3"], ["tasks", "chat", "insights"], ["tasks", "chat", "insights"]),
  // Same treatment as src/themes/: it can restyle every view, but one journey proves behaviour.
  rule("demo stylesheet", ["demo/src/styles.css"], ["V2", "V3"], ["tasks"], ALL),
];
const UI_AREAS = ["src/ui/chat/", "src/ui/ai/", "src/ui/eval/", "src/ui/system/"];

export const PATH_RULES = Object.freeze([
  rule("documentation", ["docs/", "README.md", "GLOSSARY.md", "CHANGELOG.md", "LICENSE", "demo/README.md", "demo/.env.example"], ["V0"]),
  rule("site and public skills", ["site/", "skills/"], ["V6"]),
  rule("src/ui/chat/", ["src/ui/chat/"], UI, ["chat"], ["chat"]),
  rule("src/ui/ai/", ["src/ui/ai/"], UI, ["chat", "settings"], ["chat", "settings"]),
  rule("src/ui/eval/", ["src/ui/eval/"], UI, ["eval"], ["eval"]),
  rule("src/ui/system/", ["src/ui/system/"], UI, ["system"], ["system"]),
  rule("shared UI and themes", ["src/ui/", "src/themes/"], UI, ["tasks"], ALL, { except: UI_AREAS }),
  rule("src/chat/", ["src/chat/"], ["V1", "V2"], ["chat"]),
  rule("src/ai/", ["src/ai/"], ["V1", "V2"], ["chat", "settings"]),
  rule("AI providers and host files", ["src/ai/providers/", "src/ai/fs/"], ["V1"], [], [], {
    overrides: ["src/ai/"],
    note: "Offline Mode cannot reach src/ai/providers/ or src/ai/fs/; V7 (live provider) is available on explicit request.",
  }),
  rule("src/rpc/", ["src/rpc/"], ["V1", "V2"], ["tasks"]),
  rule("src/server/", ["src/server/"], ["V1", "V2"], ["tasks", "chat"]),
  rule("src/eval/", ["src/eval/"], ["V1", "V2"], ["eval"]),
  rule("src/system/", ["src/system/"], ["V1", "V2"], ["system"]),
  rule("demo data layer", ["demo/server/db/", "demo/shared/"], ["V1", "V2", "V5"], ["tasks", "chat"]),
  rule("demo/server/eval/", ["demo/server/eval/"], ["V1", "V2", "V5"], ["eval"]),
  rule("demo server", ["demo/server/", "demo/prompts/"], ["V2"], ["tasks", "chat"], [], { except: ["demo/server/db/", "demo/server/eval/"] }),
  ...VIEWS,
  rule("shared demo client", [
    "demo/src/", "demo/index.html", "demo/vite.config.ts", "demo/tsconfig.json", "demo/package.json", "demo/package-lock.json",
  ], ["V2", "V3"], ALL, ALL, { except: VIEWS.flatMap((item) => item.paths) }),
  rule("package shape", [
    "src/cli/", "templates/", "package.json", "package-lock.json", "tsconfig*.json", "src/**/index.ts",
    "scripts/build-*", "scripts/lib/entry-points.*",
  ], ["V1", "V8"]),
  rule("other source and tooling", [
    "src/", "scripts/", "tests/", ".agents/", ".claude/", ".github/", "AGENTS.md", "CLAUDE.md",
    "eslint.config.mjs", "vitest.config.ts", ".gitignore", ".gitattributes",
  ], ["V1"], [], [], { fallback: true }),
]);

const UNCLASSIFIED = rule("unclassified path; add it to scripts/lib/verification-matrix.mjs", [], ["V1", "V2", "V3", "V8"], ALL, ALL);
const MOTION = /@keyframes|animate-|requestAnimationFrame|\.animate\(/;

function toRegExp(pattern) {
  const source = pattern
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*\/|\*/g, (token) => (token === "*" ? "[^/]*" : "(?:[^/]+/)*"));
  return new RegExp(`^${source}${pattern.endsWith("/") ? ".+" : ""}$`);
}
const COMPILED = PATH_RULES.map((item) => ({
  item, include: item.paths.map(toRegExp), exclude: (item.except ?? []).map(toRegExp),
}));

export function rulesFor(path) {
  const matches = COMPILED
    .filter(({ include, exclude }) => include.some((re) => re.test(path)) && !exclude.some((re) => re.test(path)))
    .map(({ item }) => item);
  const replaced = new Set(matches.flatMap((item) => item.overrides ?? []));
  const specific = matches.filter((item) => !item.fallback && !replaced.has(item.label));
  return specific.length > 0 ? specific : matches.filter((item) => item.fallback);
}
const effectiveRules = (path) => {
  const rules = rulesFor(path);
  return rules.length > 0 ? rules : [UNCLASSIFIED];
};
export const isRendered = (path) => effectiveRules(path).some((item) => item.rows.includes("V3"));

export function planFor({ changes, changedLines = {} }) {
  const reasons = new Map(ROWS.map(({ id }) => [id, new Map()]));
  const surfaces = { V2: new Set(), V3: new Set(), V4: new Set() };
  const unclassified = [];
  const notes = new Set();
  const select = (row, why, path) => {
    const paths = reasons.get(row).get(why) ?? [];
    if (!paths.includes(path)) reasons.get(row).set(why, [...paths, path]);
  };

  for (const { path, oldPath } of changes) {
    const paths = oldPath && oldPath !== path ? [oldPath, path] : [path];
    const moves = (changedLines[path] ?? []).some((line) => MOTION.test(line));
    for (const current of paths) {
      if (rulesFor(current).length === 0) unclassified.push(current);
      for (const item of effectiveRules(current)) {
        for (const row of item.rows) select(row, item.label, current);
        for (const surface of item.journeys) surfaces.V2.add(surface);
        for (const surface of item.shots) surfaces.V3.add(surface);
        if (item.note) notes.add(item.note);
        if (moves && item.rows.includes("V3")) {
          select("V4", "motion in changed lines", path);
          for (const surface of item.journeys) surfaces.V4.add(surface);
        }
      }
    }
  }

  const ordered = (set) => ALL.filter((surface) => set.has(surface));
  const describe = ([why, [first, ...rest]]) => `${why}: ${first}${rest.length > 0 ? ` (+${rest.length} more)` : ""}`;
  const isSelected = (id) => id === "V0" || (id === "V9" ? reasons.get("V2").size > 0 : id !== "V7" && reasons.get(id).size > 0);
  const rows = ROWS.map(({ id, skipReason }) => {
    const selected = isSelected(id);
    const why = !selected ? [skipReason]
      : id === "V0" ? ["every pull request"]
      : id === "V9" ? ["the demo checks start a server and a browser"]
      : [...reasons.get(id)].map(describe);
    return { id, selected, reasons: why, surfaces: selected && surfaces[id] ? ordered(surfaces[id]) : [] };
  });

  const journeys = ordered(surfaces.V2);
  const shots = ordered(surfaces.V3);
  let demoCommand = null;
  if (journeys.length > 0) {
    demoCommand = `npm run verify:demo -- --surface ${journeys.join(",")}`;
    if (shots.length > 0) demoCommand += `${shots.join() === journeys.join() ? " --shots" : ` --shots=${shots.join(",")}`} --before`;
    if (surfaces.V4.size > 0) demoCommand += " --record";
  }
  return { rows, journeys, shots, unclassified, notes: [...notes], demoCommand };
}
```

Every rule with V3 also has V2, so V9 depends on V2 alone. `renderMatrixSection()` joins with `\n`: `MATRIX_START` (`<!-- verification-matrix:start (generated by npm run matrix:write; do not edit) -->`), a blank line, the four-column table (`Row | Trigger | Mandatory verification | Skill`, skills as backticked names joined by `, `), a blank line, the six bullets under "Rules printed with it:" in the spec verbatim, a blank line, `MATRIX_END` (`<!-- verification-matrix:end -->`).

- [ ] **Step 5: Run again.** Same command. Expected: PASS. Then `npx eslint scripts/lib/verification-matrix.mjs tests/scripts/verification-matrix.test.ts` and `npx tsc --noEmit -p tsconfig.json` (needs an existing `dist/`; run `npm run build` first if absent). Expected: clean.
- [ ] **Step 6: Commit.** `git add scripts/lib/verification-matrix.mjs scripts/lib/verification-matrix.d.mts tests/scripts/verification-matrix.test.ts && git commit -m "feat(verify): add verification matrix data and planner"`

---

### Task 2: Dependencies and real-SQLite integration tests

**Role:** implementer
**Depends on:** nothing
**Files:**
- Modify: `package.json`, `package-lock.json`, `demo/package-lock.json`, `vitest.config.ts`, `tsconfig.json`, `.gitignore`
- Create: `tests/integration/tsconfig.json`, `tests/integration/fixtures/database-v1.ts`
- Test: `tests/verification-setup.test.ts`, `tests/integration/demo-stores.test.ts`, `tests/integration/database-upgrade.test.ts`

Context: `demo/server/db/database.ts` exports `openDatabase(path?)`, which runs `CREATE TABLE IF NOT EXISTS ...`, seeds when `PRAGMA user_version` is 0, then sets it to 1. `CREATE TABLE IF NOT EXISTS` never adds a column to an existing table, so a new column needs an explicit migration; the upgrade test is what catches its absence. `demo/` must stay free of tests (guard G3).

- [ ] **Step 1: Write the failing policy test** (`tests/verification-setup.test.ts`)

```ts
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");
interface Manifest { devDependencies: Record<string, string>; scripts: Record<string, string> }

describe("verification setup", () => {
  const pkg = JSON.parse(read("package.json")) as Manifest;

  it("pins the browser runner and axe exactly, and mirrors them in the demo lockfile", () => {
    const pins = { "@playwright/test": "1.66.1", "axe-core": "4.14.1" };
    expect(pkg.devDependencies).toMatchObject(pins);
    const lock = JSON.parse(read("demo/package-lock.json")) as { packages: Record<string, Manifest> };
    expect(lock.packages[".."]?.devDependencies).toMatchObject(pins);
  });

  it("typechecks integration tests and ignores Vitest state", () => {
    expect(pkg.scripts.typecheck).toContain("tsc --noEmit -p tests/integration/tsconfig.json");
    expect(read(".gitignore").split("\n")).toContain(".vitest/");
  });

  it("keeps integration tests out of the Bun and Deno project", () => {
    const config = read("vitest.config.ts");
    expect(config).toContain('name: "integration"');
    expect(config).toMatch(/name: "node",[\s\S]*?exclude: \[[^\]]*"tests\/integration\/\*\*"/);
  });
});
```

- [ ] **Step 2: Write the failing integration tests.** `tests/integration/demo-stores.test.ts`:

```ts
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../demo/server/db/database.ts";
import {
  createSqliteChatSessionStore, createSqliteCooldownStore, createSqliteEvalStore, createSqliteLadderStore,
  createSqliteOverrideStore, createSqliteUsageLedger,
} from "../../demo/server/db/pelen-stores.ts";
import { createTodoRepo } from "../../demo/server/db/todo-repo.ts";

let dir: string;
let path: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pelen-integration-"));
  path = join(dir, "pelenloth.db");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Opens the database, runs `use`, and always closes it: each call is one server lifetime. */
async function session<T>(use: (db: Awaited<ReturnType<typeof openDatabase>>) => T | Promise<T>): Promise<T> {
  const db = await openDatabase(path);
  try {
    return await use(db);
  } finally {
    db.close();
  }
}

describe("workspace tasks", () => {
  it("round-trips a task across a reopen", async () => {
    const created = await session((db) =>
      createTodoRepo(db).createTodo({ title: "Persist me", tags: ["a", "b"], priority: "p1", estimateMinutes: 25 }));
    await session((db) => createTodoRepo(db).updateTodo(created.id, { status: "done" }));
    const reopened = await session((db) => createTodoRepo(db).getTodo(created.id));
    expect(reopened).toMatchObject({ title: "Persist me", tags: ["a", "b"], priority: "p1", status: "done" });
    expect(reopened?.completedAt).toEqual(expect.any(Number));
  });

  it("seeds once", async () => {
    const count = () => session((db) => [createTodoRepo(db).listProjects().length, createTodoRepo(db).listTodos().length]);
    expect(await count()).toEqual([4, 12]);
    expect(await count()).toEqual([4, 12]);
  });

  it("keeps a deliberately emptied workspace empty", async () => {
    await session((db) => db.exec("DELETE FROM todos; DELETE FROM projects;"));
    expect(await session((db) => createTodoRepo(db).listTodos())).toEqual([]);
  });

  it("does not seed when user_version is preset (the `empty` Seed Scenario)", async () => {
    const raw = new DatabaseSync(path);
    raw.exec("PRAGMA user_version = 1");
    raw.close();
    expect(await session((db) => createTodoRepo(db).listTodos())).toEqual([]);
  });
});

describe("kit store seams", () => {
  it("keeps chat history, and cascades its deletion", async () => {
    const id = await session(async (db) => {
      const store = createSqliteChatSessionStore<undefined>(db);
      const { id } = await store.create(undefined);
      await store.append(undefined, id, [
        { id: "m1", role: "user", content: "Hello there", createdAt: 1 },
        { id: "m2", role: "assistant", content: "Hi", createdAt: 2 },
      ]);
      return id;
    });
    await session(async (db) => {
      const store = createSqliteChatSessionStore<undefined>(db);
      expect((await store.load(undefined, id))?.map((message) => message.content)).toEqual(["Hello there", "Hi"]);
      expect(await store.list(undefined)).toMatchObject([{ id, title: "Hello there", messageCount: 2 }]);
      await store.truncate(undefined, id, 1);
      expect(await store.load(undefined, id)).toHaveLength(1);
      expect(await store.delete(undefined, id)).toBe(true);
      expect(db.prepare("SELECT * FROM chat_messages").all()).toEqual([]);
    });
  });

  it("keeps cooldowns, usage, the ladder and the override", async () => {
    const until = Date.now() + 60_000;
    await session(async (db) => {
      await createSqliteCooldownStore(db).set({ key: "k", provider: "openai", until, reason: "rate_limited" });
      await createSqliteUsageLedger(db).record({
        provider: "openai", model: "m", timestamp: Date.now(), inputTokens: 3, outputTokens: 4, estimatedCostUsd: 0.5,
      });
      const ladder = createSqliteLadderStore<undefined>(db);
      const saved = await ladder.compareAndSet(undefined, { expectedRevision: "0", routes: [{ provider: "a", model: "b" }] });
      expect(saved.ok).toBe(true);
      expect((await ladder.compareAndSet(undefined, { expectedRevision: "0", routes: null })).ok).toBe(false);
      createSqliteOverrideStore<undefined>(db).setOverride(undefined, { provider: "a", model: "b" });
    });
    await session(async (db) => {
      expect(await createSqliteCooldownStore(db).get("k")).toMatchObject({ provider: "openai", until });
      expect(await createSqliteUsageLedger(db).summary()).toMatchObject({ requests: 1, inputTokens: 3, outputTokens: 4 });
      expect((await createSqliteLadderStore<undefined>(db).read(undefined)).routes).toEqual([{ provider: "a", model: "b" }]);
      expect(createSqliteOverrideStore<undefined>(db).getOverride(undefined)).toEqual({ provider: "a", model: "b" });
    });
  });

  it("upserts eval cases by external id", async () => {
    const at = new Date(0).toISOString();
    await session(async (db) => {
      const store = createSqliteEvalStore(db);
      await store.saveDataset({ id: "d", name: "Set", revision: 1, createdAt: at, updatedAt: at });
      await store.upsertCases("d", [{ externalId: "e", input: { prompt: "one" } }]);
      await store.upsertCases("d", [{ externalId: "e", input: { prompt: "two" } }]);
    });
    const cases = await session((db) => createSqliteEvalStore(db).listCases("d"));
    expect(cases.map((item) => item.input.prompt)).toEqual(["two"]);
  });
});
```

`tests/integration/database-upgrade.test.ts`:

```ts
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { openDatabase } from "../../demo/server/db/database.ts";
import { createSqliteChatSessionStore } from "../../demo/server/db/pelen-stores.ts";
import { createTodoRepo } from "../../demo/server/db/todo-repo.ts";
import { createDatabaseV1 } from "./fixtures/database-v1.ts";

// Upgrade pattern: every historical schema gets a frozen fixture. Never edit a fixture to match a new
// schema; add a migration to openDatabase() instead. Add database-v<n>.ts when a schema ships.
const HISTORY = [["v1 (0.3.1)", createDatabaseV1]] as const;

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "pelen-upgrade-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it.each(HISTORY)("upgrades a %s database without losing data", async (_label, create) => {
  const path = join(dir, "old.db");
  create(path);
  // Open twice: a migration must also be safe to run again.
  for (const pass of [1, 2]) {
    const db = await openDatabase(path);
    try {
      const repo = createTodoRepo(db);
      expect(repo.listProjects().map((project) => project.name)).toEqual(["Legacy project"]);
      expect(repo.getTodo("legacy-todo")).toMatchObject({ title: "Legacy task", tags: ["old"], projectId: "legacy-project" });
      const added = repo.createTodo({ title: `Added after upgrade ${pass}` });
      expect(repo.updateTodo(added.id, { status: "done", priority: "p0" })).toMatchObject({ status: "done", priority: "p0" });
      expect(repo.updateTodo("legacy-todo", { description: `pass ${pass}` }).description).toBe(`pass ${pass}`);
      expect(repo.getAnalytics().total).toBe(1 + pass);
      const chat = createSqliteChatSessionStore<undefined>(db);
      expect((await chat.load(undefined, "legacy-session"))?.[0]?.content).toBe("Old question");
    } finally {
      db.close();
    }
  }
});
```

- [ ] **Step 3: Run.** `npx vitest run --project node tests/verification-setup.test.ts` fails on the pins; `npx vitest run --project integration` fails with "No projects matched the filter".

- [ ] **Step 4: Implement**
  1. `npm install --save-dev --save-exact @playwright/test@1.66.1 axe-core@4.14.1`.
  2. `npm --prefix demo install --package-lock-only`. The demo lockfile mirrors the root `devDependencies` under `packages[".."]`. Inspect `git diff demo/package-lock.json`: only those two lines may change; revert unrelated churn. Confirm with `npm --prefix demo ci --dry-run`.
  3. `.gitignore`: add `.vitest/` after `coverage/`.
  4. `tsconfig.json`: append `"tests/integration"` to `exclude` (demo sources use `.ts` import extensions and are not written for `noUncheckedIndexedAccess`).
  5. `tests/integration/tsconfig.json`:

```json
{
  "extends": "../../demo/tsconfig.json",
  "compilerOptions": {
    "types": ["node"],
    "paths": {
      "@pelen/kit": ["../../dist/index.d.ts"],
      "@pelen/kit/*": ["../../dist/*/index.d.ts"]
    }
  },
  "include": ["."]
}
```

  6. `package.json` `typecheck`: append ` && tsc --noEmit -p tests/integration/tsconfig.json`.
  7. `vitest.config.ts`: add `"tests/integration/**"` to the `node` project's `exclude`, then add this project:

```ts
{
  extends: true,
  resolve: {
    alias: [
      { find: /^@pelen\/kit$/, replacement: fileURLToPath(new URL("./dist/index.js", import.meta.url)) },
      { find: /^@pelen\/kit\/(.+)$/, replacement: fileURLToPath(new URL("./dist/$1/index.js", import.meta.url)) },
    ],
  },
  test: {
    name: "integration",
    environment: "node",
    include: ["tests/integration/**/*.test.ts"],
    testTimeout: 20_000,
  },
},
```

  8. `tests/integration/fixtures/database-v1.ts`: header comment `Frozen copy of the 0.3.1 demo schema. Never edit.`; `const SCHEMA_V1 = \`...\`` holding a verbatim copy of the `schema` template literal in `demo/server/db/database.ts` as it stands at commit `9a6dfabb` (`git show 9a6dfabb:demo/server/db/database.ts`); and:

```ts
export function createDatabaseV1(path: string): void {
  const db = new DatabaseSync(path);
  db.exec(SCHEMA_V1);
  db.exec(`
    INSERT INTO projects VALUES ('legacy-project','Legacy project','legacy-project','--chart-0','',1);
    INSERT INTO todos (id,title,description,status,priority,tags,energyLevel,projectId,position,aiPlan,createdAt,updatedAt)
      VALUES ('legacy-todo','Legacy task','','todo','p2','["old"]','medium','legacy-project',0,'[]',1,1);
    INSERT INTO chat_sessions VALUES ('legacy-session','',NULL,1);
    INSERT INTO chat_messages VALUES ('legacy-session',0,'{"id":"m1","role":"user","content":"Old question","createdAt":1}');
    PRAGMA user_version = 1;
  `);
  db.close();
}
```

If Vitest cannot resolve `node:sqlite` through the variable specifier in `demo/server/db/sqlite.ts`, add `server: { deps: { external: [/^node:/] } }` to the `integration` project; do not change the demo.

- [ ] **Step 5: Prove the upgrade test bites.** Temporarily add `pinned INTEGER NOT NULL DEFAULT 0` to the `todos` table in `demo/server/db/database.ts` and to `insertTodo`. `npx vitest run --project integration` must fail in `database-upgrade.test.ts` with `no column named pinned` while `demo-stores.test.ts` passes. Revert with `git checkout -- demo/server/db`. Put the failing output in your report.
- [ ] **Step 6: Run.** `npm run build && npx vitest run --project integration && npx vitest run --project node tests/verification-setup.test.ts tests/scripts/guardrails.test.ts && npm run typecheck && npm run lint && npm run guard`. Expected: all pass.
- [ ] **Step 7: Commit.** Stage the files listed above; message `test(demo): add real-SQLite integration project`.

---

### Task 3: Isolated demo server library

**Role:** implementer-deep (process lifecycle, safe reaping)
**Depends on:** Task 2 (the Vitest `integration` project, Node only)
**Files:**
- Create: `scripts/lib/demo-server.mjs`, `scripts/lib/demo-server.d.mts`
- Test: `tests/integration/demo-server.test.ts`

Context: `demo/server/main.ts` reads `process.env`, listens on `DEMO_HOST:DEMO_PORT` (port 0 allowed), prints `pelenloth listening on http://127.0.0.1:<port>` to stdout, serves `../dist`, and exits 0 on SIGTERM within about 2 s. `GET /api/health` returns `{ status, mode, activeProviders, dbPath, todoCount, ... }`. A real key, `HOME/.local/share/opencode/auth.json` or `OPENCODE_AUTH_FILE` switches it to `mode: "live"`, which must be impossible here.

- [ ] **Step 1: Write the declarations**

```ts
export type Scenario = "default" | "empty" | "stress";
export type LiveProvider = "openai" | "anthropic" | "gemini" | "opencode-go";
type Env = Readonly<Record<string, string | undefined>>;
export declare const SCENARIOS: readonly Scenario[];
/** Accepted key variables per provider; the first one set in the shell is used. */
export declare const LIVE_PROVIDERS: Readonly<Record<LiveProvider, readonly string[]>>;
export declare const STARTUP_LINE: RegExp;

/** Exact environment of the demo server. Nothing else from the host is passed on. */
export declare function buildServerEnv(options: {
  hostEnv: Env; tempDir: string; port?: number; live?: LiveProvider;
}): Record<string, string>;
/** Host environment for npm, Vite and Playwright without credential-named variables. */
export declare function buildToolEnv(hostEnv: Env): Record<string, string>;
/** Throws unless the health body proves the expected mode and database. */
export declare function assertHealth(body: unknown, expected: { dbPath: string; live?: LiveProvider }): void;

export interface StartOptions {
  /** Directory containing `server/main.ts`; the candidate's `demo/` or the base worktree's. */
  demoRoot: string;
  /** Always the candidate worktree: owns `demo/.verify/state/`. */
  repoRoot: string;
  runId: string;
  /** PID of the `verify-demo.mjs` process responsible for cleanup. */
  ownerPid: number;
  scenario?: Scenario;
  live?: LiveProvider;
  hostEnv?: Env;
  startTimeoutMs?: number;
  stopTimeoutMs?: number;
}
export interface DemoServer {
  readonly baseURL: string;
  readonly port: number;
  readonly tempDir: string;
  readonly dbPath: string;
  readonly attachmentsDir: string;
  pid(): number;
  /** Combined stdout and stderr so far. */
  output(): string;
  /** Stops and starts the server on the same port, database and attachments. */
  restart(): Promise<void>;
  /** Idempotent: SIGTERM, SIGKILL after the timeout, record and temp directory removed. */
  stop(): Promise<void>;
}
export declare function startDemoServer(options: StartOptions): Promise<DemoServer>;

export interface ServerRecord {
  readonly pid: number; readonly runId: string; readonly ownerPid: number;
  readonly entry: string; readonly tempDir: string; readonly startedAt: string;
}
export declare function stateDir(repoRoot: string): string;
export declare function readServerRecords(repoRoot: string): ServerRecord[];
/** Command line of a live process, or null. */
export declare function commandLineOf(pid: number): string | null;
/** Records of this worktree whose process is alive and still runs the recorded entry. */
export declare function liveServerRecords(repoRoot: string): ServerRecord[];
/**
 * Stops leftovers of this worktree: servers of `runId`, or of runs whose owner process is gone.
 * Never signals a process whose command line does not contain the recorded entry.
 */
export declare function reapServers(repoRoot: string, options?: { runId?: string }): Promise<number[]>;
```

- [ ] **Step 2: Write the failing test.** The fake server is a generated `server/main.ts` containing plain JavaScript, so no demo install is needed.

```ts
import { spawn } from "node:child_process";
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

  it("never signals a process that reused a recorded PID", async () => {
    const bystander = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    try {
      record(bystander.pid!, DEAD, join(root, "demo/server/main.ts"));
      expect(await reapServers(root)).toEqual([]);
      expect(commandLineOf(bystander.pid!)).not.toBeNull();
      expect(readServerRecords(root)).toEqual([]);
    } finally {
      bystander.kill("SIGKILL");
    }
  });
});
```

- [ ] **Step 3: Run.** `npx vitest run --project integration tests/integration/demo-server.test.ts`. Expected: FAIL, module not found.

- [ ] **Step 4: Implement.** Normative details:
  - `STARTUP_LINE = /pelenloth listening on (http:\/\/127\.0\.0\.1:(\d+))\s*$/`, tested per complete stdout line (buffer partial chunks as `startServer` in `scripts/smoke-scaffold.mjs` does).
  - `buildServerEnv` returns exactly the object in the test. `TMPDIR` is also copied when set in `hostEnv`. Live adds one entry: the first non-blank variable of `LIVE_PROVIDERS[live]`, under its own name. `LIVE_PROVIDERS`: openai `OPENAI_API_KEY`; anthropic `ANTHROPIC_API_KEY`; gemini `GEMINI_API_KEY`, `GOOGLE_API_KEY`; opencode-go `OPENCODE_API_KEY`, `OPENCODE_GO_API_KEY`. The OpenCode auth file is never passed.
  - `buildToolEnv` drops names matching `/(?:KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH(?!OR))/i`, plus `NODE_OPTIONS`, `LMSTUDIO_BASE_URL` and undefined values.
  - `assertHealth`: `status === "ok"`; `dbPath` strictly equal; without `live`: `mode === "offline"` and `activeProviders` deep-equals `["pelenloth-local"]`; with `live`: `mode === "live"` and `activeProviders` equals `[live, "pelenloth-local"]`. Messages name expected and actual mode, never the body.
  - Start order: `mkdtempSync(join(realpathSync(tmpdir()), "pelen-demo-"))`; create `home/` and `attachments/`; for `empty`, open the database with `DatabaseSync`, run `PRAGMA user_version = 1`, close; spawn `process.execPath` with `["--experimental-strip-types", join(demoRoot, "server/main.ts")]`, `cwd: demoRoot`, `stdio: ["ignore", "pipe", "pipe"]`, not detached (Ctrl-C then also reaches it); write the record synchronously right after spawn; wait for the startup line; fetch and assert health with a 10 s timeout. Any failure stops the child, removes record and temp directory, and rethrows with the server output appended (omit the output when `live` is set).
  - `stress`: after health passes, create 240 tasks through `POST /api/trpc/todos.create` (raw JSON input, `content-type: application/json`, eight at a time), so the scenario survives schema changes. Task `i` has title `Stress task <i>`, except every tenth, which uses a 240-character title containing one unbroken 80-character word; `status` cycles through inbox, todo, in_progress, review, done; `priority` through p0 to p3; every third has a 600-character description and six tags.
  - Records: `<repoRoot>/demo/.verify/state/servers/<pid>.json`, written with `writeFileSync` after `mkdirSync(..., { recursive: true })`. `restart()` replaces the record.
  - `commandLineOf`: on Linux read `/proc/<pid>/cmdline` and replace NUL with spaces (an empty string means a zombie: return null); otherwise `ps -o command= -p <pid>`.
  - `reapServers`: for each record, skip when `runId` differs from the option and the owner is alive (`ownerPid === process.pid`, or its command line contains `verify-demo`). Then signal only if `commandLineOf(pid)` contains `entry`, and `entry` lies under `repoRoot` or under a `pelen-verify-base-` directory in the temp directory. SIGTERM, 3 s, SIGKILL. Delete the record either way. Delete `tempDir` only when its parent is `realpathSync(tmpdir())` and its basename starts with `pelen-demo-`. Return only PIDs that were signalled.
  - Keep a module-level set of running children and register one `process.on("exit")` hook that synchronously SIGKILLs them and removes their temp directories. This covers a crashing Playwright worker. The library installs no signal handlers.

- [ ] **Step 5: Run.** Same command. Expected: PASS. Repeat it five times (`for i in 1 2 3 4 5; do npx vitest run --project integration tests/integration/demo-server.test.ts || break; done`) to expose races. Then `npm run lint && npm run typecheck`.
- [ ] **Step 6: Real demo smoke.** `npm run build && npm --prefix demo ci && npm --prefix demo run build`, then:

```sh
node --input-type=module -e '
import { startDemoServer } from "./scripts/lib/demo-server.mjs";
const demo = await startDemoServer({ demoRoot: process.cwd() + "/demo", repoRoot: process.cwd(), runId: "smoke", ownerPid: process.pid, scenario: "stress" });
console.log((await (await fetch(demo.baseURL + "/api/health")).json()).todoCount);
await demo.stop();'
```

Expected: `252`, and an empty `demo/.verify/state/servers/`.
- [ ] **Step 7: Commit.** `feat(verify): add isolated demo server library`.

---

### Task 4: `verify-matrix` CLI and evidence checker

**Role:** implementer-deep (staleness and evidence rules)
**Depends on:** Task 1 (`planFor`, `isRendered`, `renderMatrixSection`, `ROWS`), Task 2, Task 3 (`liveServerRecords`)
**Files:**
- Create: `scripts/lib/verification-evidence.mjs`, `scripts/lib/verification-evidence.d.mts`, `scripts/verify-matrix.mjs`
- Modify: `package.json` (scripts)
- Test: `tests/scripts/verify-matrix.test.ts`

Built-in modules only: CI runs `plan` before `npm ci`.

**Interfaces**

```ts
import type { Plan, RowId, SurfaceId } from "./verification-matrix.mjs";

/** `demo/.verify/runs/<id>/manifest.json`, version 1. Paths are relative to the run directory. */
export interface RunManifest {
  version: 1;
  id: string;
  startedAt: string;
  finishedAt: string;
  mode: "offline" | "live";
  /** Merge base with the target branch, full SHA. */
  base: string;
  /** Commit under test, full SHA. */
  head: string;
  /** True if the tree had uncommitted or untracked files before or after the run. */
  dirty: boolean;
  result: "passed" | "failed";
  /** Rows this run can support as evidence. */
  rows: RowId[];
  /** Surfaces whose journeys ran. */
  journeys: SurfaceId[];
  shots: { surfaces: SurfaceId[]; before: string | null } | null;
  recordings: { name: string; video: string; sheets: string[] }[];
  /** Repository-relative ad-hoc spec paths. */
  adhoc: string[];
  tests: { title: string; project: string; status: string; durationMs: number }[];
  live: { provider: string; model: string; requests: number } | null;
  files: { path: string; sha256: string; bytes: number }[];
}
export type EvidenceStatus = "PASS" | "FAIL" | "BLOCKED" | "WAIVED" | "N/A";
export interface EvidenceRow { id: RowId; status: string; sha: string; detail: string }

/** `ref`, else `git config branch.<current>.verifyBase`, else `origin/main`; returns the merge base with HEAD. */
export declare function resolveBase(repoRoot: string, ref?: string): string;
/** Plan for `from`..`to`; without `to`, the working tree including staged, unstaged and untracked files. */
export declare function planRange(options: { repoRoot: string; from: string; to?: string }): Plan;
export declare function renderPrSection(plan: Plan, head: string): string;
export declare function parsePrSection(text: string): { rows: Map<RowId, EvidenceRow>; errors: string[] };
export declare function readManifests(repoRoot: string): { dir: string; manifest: RunManifest }[];
export declare function checkEvidence(options: { repoRoot: string; base?: string; file?: string }): { errors: string[]; plan: Plan };
```

**PR section grammar.** The section starts at the line `## Verification Evidence` and ends at the next `## ` heading or the end of the file. Lines inside code fences are ignored. A row line is:

```
Row | Status | SHA | Evidence or reason
--- | --- | --- | ---
V2 | PASS | 1a2b3c4d5e6f | run 20261222-101500-ab12: tasks journey passed in light and dark
V5 | N/A | - | no demo schema, store or seed changed
```

Regex: `/^\|?\s*(V\d)\s*\|\s*([^|]*?)\s*\|\s*([^|]*?)\s*\|\s*(.*?)\s*\|?\s*$/`. Outer pipes are optional; the last cell may contain pipes. `renderPrSection` prints all ten rows: selected rows as `TODO` with the 12-character head SHA and `<fill in: reasons>`; skipped rows as `N/A | - | <skip reason>`.

**Checker algorithm** (`check` exits 0 only with zero errors):
1. Uncommitted or untracked files (`git status --porcelain`) are an error: evidence must name a commit.
2. `plan = planRange({ from: resolveBase(base), to: "HEAD" })`.
3. Parse the file (default `demo/.verify/pr.md`). A missing file, missing heading, duplicate row or missing row is an error.
4. Per row:
   - status other than the five values (including `TODO`): error "unfinished"; `FAIL` or `BLOCKED`: error.
   - `N/A` on a selected row: error. `WAIVED` on V0: error.
   - `PASS`, `WAIVED` and `N/A` need a detail that is not a placeholder: after trimming, at least 10 characters, and not starting with `<`, `TODO` or `TBD`.
   - `PASS` and `WAIVED` need a SHA that `git rev-parse --verify --quiet <sha>^{commit}` resolves, and it must not be stale for that row.
5. **Staleness:** a row is stale at `sha` if the diff `sha..HEAD` contains at least one change and `planRange({ from: sha, to: "HEAD" })` selects that row. An empty diff is never stale. Ancestry is not required, so a rebase only invalidates rows whose files differ. Because V0 is always selected, any later file change makes V0 stale. Memoize by resolved SHA.
6. **Manifests** for `PASS` on V2, V3, V4: usable manifests have `mode: "offline"`, `result: "passed"`, `dirty: false`, contain the row in `rows`, are not stale for the row, and every `files` entry exists with the recorded hash. At least one usable manifest must have `head` equal to the row's resolved SHA. When the row is selected, the union of `journeys` (V2) or `shots.surfaces` with a non-null `before` (V3) must cover the planned surfaces. V4 needs one recording with at least one sheet; an ad-hoc recording counts.
7. **V9:** any `liveServerRecords(repoRoot)` entry, or any existing directory listed in `demo/.verify/state/worktrees/*.json`, is an error whatever the row says.
8. **Secrets:** scan the PR file, `demo/.verify/adhoc/**` and every text file (no NUL in the first 8000 bytes, at most 5 MB) under `demo/.verify/runs/**` with `KEY_SHAPES` from `scripts/guardrails.mjs`. Report file and shape name only.

- [ ] **Step 1: Write the failing test.** Build a temporary repository per test: `git init -b main`, local `user.name`/`user.email`/`commit.gpgsign=false`, files `README.md`, `demo/src/views/TasksView.tsx`, `src/chat/a.ts` and `.gitignore` with `demo/.verify/`; commit; `git update-ref refs/remotes/origin/main HEAD`; switch to branch `work`. Helpers: `commit(files)`, `manifest(overrides)` (writes `demo/.verify/runs/<id>/manifest.json` plus one hashed file) and `pr(rows)` (starts from `renderPrSection`, replaces given rows, writes `demo/.verify/pr.md`). Cases:

```ts
it("counts committed, staged, unstaged, untracked, renamed and deleted files in a plan", () => {
  commit({ "src/chat/a.ts": "export const a = 2;\n" });
  write("demo/src/views/TasksView.tsx", '<i class="animate-pulse" />\n');  // unstaged
  write("src/system/new.ts", "export {};\n");                             // untracked
  const plan = planRange({ repoRoot: root, from: resolveBase(root) });
  expect(selected(plan)).toBe("V0 V1 V2 V3 V4 V9");
  expect(plan.journeys).toEqual(["tasks", "chat", "system"]);
  git("mv", "README.md", "src/moved.md");
  expect(selected(planRange({ repoRoot: root, from: resolveBase(root) }))).toContain("V1");
});

it("scans removed lines and lines that look like diff headers for motion", () => {
  commit({ "demo/src/views/TasksView.tsx": "++ animate-spin\n" });
  expect(selected(planRange({ repoRoot: root, from: resolveBase(root), to: "HEAD" }))).toContain("V4");
});

it("prefers --base, then branch config, then origin/main", () => {
  const first = commit({ "src/chat/a.ts": "1\n" });
  commit({ "README.md": "2\n" });
  git("config", "branch.work.verifyBase", first);
  expect(resolveBase(root)).toBe(first);
  expect(resolveBase(root, "origin/main")).not.toBe(first);
});

it("accepts complete evidence", () => {
  const head = commit({ "demo/src/views/TasksView.tsx": "changed\n" });
  manifest({ head, rows: ["V2", "V3"], journeys: ["tasks"], shots: { surfaces: ["tasks"], before: base } });
  pr({ V0: pass(head), V2: pass(head), V3: pass(head), V9: pass(head) });
  expect(checkEvidence({ repoRoot: root }).errors).toEqual([]);
});
```

Then a table of rejections, each starting from that accepted state with one mutation and an expected error pattern:

| Mutation | Error |
| --- | --- |
| delete `pr.md` | `/pr\.md/` |
| remove the V5 line | `/V5: .*missing/` |
| V2 `TODO` | `/V2: unfinished/` |
| V2 `FAIL`; V2 `BLOCKED` | `/V2: FAIL/`; `/V2: BLOCKED/` |
| V2 `N/A` | `/V2: .*selected/` |
| V0 `WAIVED` with a reason | `/V0: .*waived/i` |
| V3 `WAIVED` with an empty reason; with `<reason>` | `/V3: .*reason/` |
| V2 SHA `deadbeef` | `/V2: .*unknown commit/` |
| manifest `dirty: true`; `result: "failed"`; other `head`; hash mismatch | `/V2: .*manifest/` |
| manifest `shots.before: null` | `/V3: .*manifest/` |
| manifest `journeys: []` | `/V2: .*tasks/` |
| untracked file `x.txt` | `/uncommitted/` |
| fake Anthropic key (assembled at runtime, as in `tests/scripts/guardrails.test.ts`) in `pr.md` | `/anthropic/`, and the message does not contain the key |
| live worktree directory in `state/worktrees/a.json` | `/V9/` |

And staleness:

```ts
it("re-requires only rows that a later commit would select", () => {
  // accepted state as above, then:
  const docs = commit({ "README.md": "later docs\n" });
  expect(checkEvidence({ repoRoot: root }).errors.map((error) => error.slice(0, 2))).toEqual(["V0"]);
  pr({ V0: pass(docs), V2: pass(head), V3: pass(head), V9: pass(head) });
  expect(checkEvidence({ repoRoot: root }).errors).toEqual([]);
  commit({ "demo/src/views/TasksView.tsx": "again\n" });
  expect(checkEvidence({ repoRoot: root }).errors.join("\n")).toMatch(/V0: stale[\s\S]*V2: stale[\s\S]*V3: stale[\s\S]*V9: stale/);
});
```

- [ ] **Step 2: Run.** `npx vitest run --project node tests/scripts/verify-matrix.test.ts`. Expected: FAIL, module not found. This project also runs under Bun and Deno: call the exported functions in process and spawn only `git`.

- [ ] **Step 3: Implement the git reader.** Use one helper: `execFileSync("git", ["--literal-pathspecs", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 256 * 1024 * 1024 })`.

```js
function readChanges(repoRoot, from, to) {
  const range = to ? [from, to] : [from];
  const fields = git(repoRoot, ["diff", "--name-status", "-z", "-M", "--no-ext-diff", ...range]).split("\0");
  const changes = [];
  for (let index = 0; index + 1 < fields.length;) {
    const code = fields[index++][0];
    if (code === "R" || code === "C") {
      const oldPath = fields[index++];
      const path = fields[index++];
      changes.push(code === "R" ? { status: "renamed", oldPath, path } : { status: "added", path });
    } else {
      changes.push({ status: code === "A" ? "added" : code === "D" ? "deleted" : "modified", path: fields[index++] });
    }
  }
  if (!to) {
    for (const path of git(repoRoot, ["ls-files", "--others", "--exclude-standard", "-z"]).split("\0").filter(Boolean)) {
      changes.push({ status: "added", path, untracked: true });
    }
  }
  return changes;
}

function readChangedLines(repoRoot, range, change) {
  if (change.untracked) return readTextFile(join(repoRoot, change.path))?.split("\n") ?? []; // null for symlinks, binaries, > 1 MB
  const paths = change.oldPath ? [change.oldPath, change.path] : [change.path];
  const lines = [];
  let inHunk = false;
  for (const line of git(repoRoot, ["diff", "-U0", "-M", "--no-color", "--no-ext-diff", "--no-textconv", ...range, "--", ...paths]).split("\n")) {
    if (line.startsWith("diff --git ")) inHunk = false;
    else if (line.startsWith("@@")) inHunk = true;
    else if (inHunk && (line[0] === "+" || line[0] === "-")) lines.push(line.slice(1));
  }
  return lines;
}
```

`planRange` calls `readChangedLines` only where `isRendered(change.path)`. `resolveBase` reports `cannot resolve <ref>; fetch it or pass --base <ref>` when git fails.

- [ ] **Step 4: Implement the CLI** (`scripts/verify-matrix.mjs`, with a direct-invocation guard as in `scripts/guardrails.mjs`).

| Command | Behaviour | Exit |
| --- | --- | --- |
| `plan [--base <ref>]` | One line per row (`V2 run  tasks  src/chat/: src/chat/a.ts` or `V5 skip nothing...`), then notes, unclassified paths, `demoCommand`, and the hint to run `-- --markdown` | 0 |
| `plan --json` | `JSON.stringify({ base, head, ...plan }, null, 2)` | 0 |
| `plan --markdown` | `renderPrSection` | 0 |
| `plan --surfaces` | Two lines for `$GITHUB_OUTPUT`: `journeys=<csv>` and `shots=<csv>` | 0 |
| `check [--base <ref>] [--file <path>]` | Errors on stderr, one per line; or `verify:check passed` | 0 or 1 |
| `write` | Replaces the text between `MATRIX_START` and `MATRIX_END` in `AGENTS.md`; missing markers are an error | 0 or 1 |
| `write --check` | Compares only; drift prints `Run npm run matrix:write` | 0 or 1 |

`--json`, `--markdown` and `--surfaces` exclude each other. Usage and git errors exit 2.

`package.json` scripts, after `verify:package`: `"verify:plan": "node scripts/verify-matrix.mjs plan"`, `"verify:check": "node scripts/verify-matrix.mjs check"`, `"matrix:write": "node scripts/verify-matrix.mjs write"`.

- [ ] **Step 5: Run.** The test from step 2 passes. Then `npm run lint && npm run typecheck`, and `npm run verify:plan` prints ten rows for this branch.
- [ ] **Step 6: Commit.** `feat(verify): add verification planner CLI and evidence checker`.

---

### Task 5: Playwright fixture, six journeys and captures

**Role:** implementer-deep
**Depends on:** Task 1 (`SURFACES`, `SurfaceId`), Task 2 (Playwright, axe-core), Task 3 (`startDemoServer`, `DemoServer`, `Scenario`, `LiveProvider`)
**Files:**
- Create: `tests/e2e/playwright.config.ts`, `tests/e2e/fixture.ts`, `tests/e2e/axe-allowlist.ts`, `tests/e2e/{tasks,chat,insights,eval,settings,system}.e2e.ts`, `tests/e2e/shots.capture.ts`, `tests/e2e/live.capture.ts`
- Test: `tests/e2e-policy.test.ts`

These files are covered by the root `tsconfig.json` (`tests/**/*.ts`, NodeNext) and by ESLint, so relative imports end in `.js`. Use roles and labels only: no test IDs, no fixed waits.

**Environment contract** (set by Task 6; the config throws `Run this through npm run verify:demo` when `PELEN_VERIFY_RUN_DIR` is missing):

| Variable | Meaning |
| --- | --- |
| `PELEN_VERIFY_RUN_DIR`, `PELEN_VERIFY_RUN_ID`, `PELEN_VERIFY_OWNER_PID` | Output directory, run id, wrapper PID |
| `PELEN_VERIFY_DEMO_ROOT` | `demo/` of the candidate or of the base worktree |
| `PELEN_VERIFY_JOURNEYS`, `PELEN_VERIFY_SHOTS` | Comma-separated surfaces, may be empty |
| `PELEN_VERIFY_SHOTS_DIR` | Where PNG files go |
| `PELEN_VERIFY_ADHOC` | Comma-separated absolute paths under `demo/.verify/adhoc/` |
| `PELEN_VERIFY_RECORD` | `1` records video |
| `PELEN_VERIFY_SCENARIO` | Default Seed Scenario |
| `PELEN_VERIFY_LIVE` | Live provider id |

- [ ] **Step 1: Write the failing policy test** (`tests/e2e-policy.test.ts`)

```ts
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SURFACES } from "../scripts/lib/verification-matrix.mjs";

const dir = resolve(fileURLToPath(new URL(".", import.meta.url)), "e2e");

describe("demo journeys", () => {
  it("has one journey per Demo Surface", () => {
    for (const { id } of SURFACES) expect(existsSync(resolve(dir, `${id}.e2e.ts`)), `${id}.e2e.ts`).toBe(true);
  });

  it("uses roles and labels, never test IDs or fixed waits", () => {
    for (const name of readdirSync(dir)) {
      expect(readFileSync(resolve(dir, name), "utf8"), name).not.toMatch(/getByTestId|data-testid|waitForTimeout|\.only\(/);
    }
  });

  it("links every accepted accessibility violation to an issue", async () => {
    const { AXE_ALLOWLIST } = await import("./e2e/axe-allowlist.js");
    for (const entry of AXE_ALLOWLIST) {
      expect(entry.issue).toMatch(/^https:\/\/github\.com\/DennisLoska\/pelen\/issues\/\d+$/);
    }
  });
});
```

Run `npx vitest run --project node tests/e2e-policy.test.ts`. Expected: FAIL (missing directory).

- [ ] **Step 2: Write the config**

```ts
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Project } from "@playwright/test";

const env = process.env;
const runDir = env.PELEN_VERIFY_RUN_DIR;
if (!runDir) throw new Error("Run this through npm run verify:demo");
const list = (value: string | undefined) => (value ?? "").split(",").filter(Boolean);
const here = fileURLToPath(new URL(".", import.meta.url));
const adhocDir = resolve(here, "../../demo/.verify/adhoc");
const journeys = list(env.PELEN_VERIFY_JOURNEYS).map((surface) => `**/${surface}.e2e.ts`);
const adhoc = list(env.PELEN_VERIFY_ADHOC);
const live = Boolean(env.PELEN_VERIFY_LIVE);
const desktop = { width: 1280, height: 900 };
const SCHEMES = ["light", "dark"] as const;

/** The same specs run from tests/e2e and, for ad-hoc files, from the gitignored demo/.verify/adhoc. */
function specs(name: string, use: Project["use"]): Project[] {
  const projects: Project[] = [];
  if (journeys.length > 0) projects.push({ name, use, testDir: here, testMatch: journeys });
  if (adhoc.length > 0) projects.push({ name: `${name}-adhoc`, use, testDir: adhocDir, testMatch: adhoc });
  return projects;
}

const projects: Project[] = live
  ? [{ name: "live", testDir: here, testMatch: "**/live.capture.ts", use: { viewport: desktop } }]
  : [
      ...SCHEMES.flatMap((colorScheme) => specs(colorScheme, { colorScheme, viewport: desktop })),
      ...(env.PELEN_VERIFY_RECORD === "1"
        ? (["no-preference", "reduce"] as const).flatMap((reducedMotion) =>
            specs(reducedMotion === "reduce" ? "record-reduced-motion" : "record", {
              colorScheme: "light", viewport: desktop, contextOptions: { reducedMotion }, video: { mode: "on", size: desktop },
            }))
        : []),
      ...(list(env.PELEN_VERIFY_SHOTS).length > 0
        ? SCHEMES.flatMap((colorScheme) => [desktop, { width: 390, height: 844 }].map((viewport): Project => ({
            name: `shots-${colorScheme}-${viewport.width}`, testDir: here, testMatch: "**/shots.capture.ts",
            use: { colorScheme, viewport },
          })))
        : []),
    ];

export default defineConfig({
  projects,
  outputDir: join(runDir, "test-results"),
  fullyParallel: true,
  forbidOnly: Boolean(env.CI),
  retries: 0,
  workers: env.CI ? 2 : 4,
  timeout: live ? 120_000 : 60_000,
  expect: { timeout: 10_000 },
  respectGitIgnore: false,
  reporter: [["line"], ["json", { outputFile: join(runDir, "results.json") }]],
  use: {
    locale: "en-US",
    timezoneId: "UTC",
    trace: live ? "off" : "retain-on-failure",
    screenshot: live ? "off" : "only-on-failure",
  },
});
```

- [ ] **Step 3: Write the fixture**

```ts
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test as base, type Locator, type Page } from "@playwright/test";
import { startDemoServer, type DemoServer, type LiveProvider, type Scenario } from "../../scripts/lib/demo-server.mjs";
import { SURFACES, type SurfaceId } from "../../scripts/lib/verification-matrix.mjs";
import { AXE_ALLOWLIST } from "./axe-allowlist.js";

export { expect };
const repoRoot = resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");
const axeSource = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

export interface PageGuard {
  /** Allows 5xx responses, failed requests and their console errors for URLs containing `urlPart`. */
  expectFailure(urlPart: string): void;
}
interface Fixtures {
  /** Seed Scenario of this test's private database. */
  scenario: Scenario;
  /** False only for captures, which must also work against an older base. */
  strict: boolean;
  demo: DemoServer;
  guard: PageGuard;
  /** Opens a Demo Surface and waits for its heading and the expected theme. */
  open: (surface: SurfaceId) => Promise<void>;
  /** Restarts the server on the same database, then reopens the surface. */
  restart: (surface: SurfaceId) => Promise<void>;
  /** Fails on serious or critical axe violations that are not in the allowlist. */
  checkA11y: (surface: SurfaceId) => Promise<void>;
}

export const test = base.extend<Fixtures>({
  scenario: [(process.env.PELEN_VERIFY_SCENARIO as Scenario | undefined) ?? "default", { option: true }],
  strict: [true, { option: true }],
  demo: async ({ scenario }, use, testInfo) => {
    const live = process.env.PELEN_VERIFY_LIVE as LiveProvider | undefined;
    const demo = await startDemoServer({
      demoRoot: process.env.PELEN_VERIFY_DEMO_ROOT ?? resolve(repoRoot, "demo"),
      repoRoot,
      runId: process.env.PELEN_VERIFY_RUN_ID ?? "manual",
      ownerPid: Number(process.env.PELEN_VERIFY_OWNER_PID ?? process.pid),
      scenario,
      ...(live ? { live } : {}),
    });
    try {
      await use(demo);
      if (!live && testInfo.status !== testInfo.expectedStatus) {
        await testInfo.attach("server.log", { body: demo.output(), contentType: "text/plain" });
      }
    } finally {
      await demo.stop();
    }
  },
  baseURL: async ({ demo }, use) => use(demo.baseURL),
  guard: [async ({ page, strict }, use) => {
    const allowed: string[] = [];
    const problems: { url: string; text: string }[] = [];
    page.on("pageerror", (error) => problems.push({ url: "", text: `uncaught ${error.message}` }));
    page.on("console", (message) => {
      if (message.type() === "error") problems.push({ url: message.location().url, text: `console.error ${message.text()}` });
    });
    page.on("response", (response) => {
      if (response.status() >= 500) problems.push({ url: response.url(), text: `HTTP ${response.status()} ${response.url()}` });
    });
    await use({ expectFailure: (urlPart) => void allowed.push(urlPart) });
    const unexpected = problems.filter(({ url }) => !allowed.some((part) => url.includes(part)));
    if (strict) expect(unexpected.map(({ text }) => text)).toEqual([]);
  }, { auto: true }],
  open: async ({ page, colorScheme, strict }, use) => {
    await use(async (surface) => {
      const { path, heading } = SURFACES.find((item) => item.id === surface)!;
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
      if (strict) await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme === "dark" ? "matte-black" : "light");
    });
  },
  restart: async ({ page, demo, open }, use) => {
    await use(async (surface) => {
      // Leave first: the open telemetry stream would otherwise log a connection error.
      await page.goto("about:blank");
      await demo.restart();
      await open(surface);
    });
  },
  checkA11y: async ({ page }, use) => {
    await use(async (surface) => {
      await settle(page);
      await page.addScriptTag({ content: axeSource });
      const violations = await page.evaluate(async () => {
        const { axe } = window as unknown as {
          axe: { run(): Promise<{ violations: { id: string; impact: string | null; nodes: { target: unknown[] }[] }[] }> };
        };
        return (await axe.run()).violations
          .filter((item) => item.impact === "serious" || item.impact === "critical")
          .flatMap((item) => item.nodes.map((node) => ({ rule: item.id, target: node.target.join(" ") })));
      });
      const unexpected = violations.filter(({ rule, target }) => !AXE_ALLOWLIST.some((entry) =>
        entry.surface === surface && entry.rule === rule && target.includes(entry.target)));
      expect(unexpected).toEqual([]);
    });
  },
});

/** Waits until finite CSS animations end, so contrast and screenshots are stable. */
export async function settle(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const finite = document.getAnimations().filter((item) => item.effect?.getTiming().iterations !== Infinity);
    await Promise.all(finite.map((item) => item.finished.catch(() => undefined)));
  });
}

/** Sends a chat message and waits until `turns` finished replies are in the thread. */
export async function sendChat(page: Page, text: string, turns = 1): Promise<Locator> {
  const thread = page.getByRole("log");
  await page.getByRole("textbox", { name: "Message", exact: true }).fill(text);
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(thread.getByRole("button", { name: "Copy message" })).toHaveCount(turns);
  return thread;
}

export type Failure = "http-500" | "network" | "truncated-stream";
/** Makes requests to `url` (a Playwright glob) fail until `page.unroute(url)`. */
export async function injectFailure(page: Page, url: string, failure: Failure): Promise<void> {
  await page.route(url, async (route) => {
    if (failure === "network") return route.abort("failed");
    if (failure === "http-500") {
      return route.fulfill({ status: 500, json: { error: { code: "internal", message: "Injected failure.", retryable: true } } });
    }
    const response = await route.fetch();
    const events = (await response.text()).split("\n\n");
    return route.fulfill({ response, body: events.slice(0, Math.ceil(events.length / 2)).join("\n\n") + "\n\n" });
  });
}
```

`axe-allowlist.ts` exports `AXE_ALLOWLIST: readonly { surface: SurfaceId; rule: string; target: string; issue: string }[]`, initially `[]`; `target` is a selector substring, so the same rule elsewhere still fails.

- [ ] **Step 4: Write the journeys.** Each file has one core journey; chat has a second test for failures. Selectors verified against today's views:

```ts
// tasks.e2e.ts
import { expect, test } from "./fixture.js";

test.use({ scenario: "default" });
test("creates, completes and keeps a task", async ({ page, open, checkA11y }) => {
  const title = "Prepare the journey demo";
  const lane = (name: string) => page.locator("section").filter({
    has: page.getByRole("heading", { level: 2, name: new RegExp(`^${name}\\s*\\d+$`) }),
  });
  const card = (name: string) => lane(name).getByRole("article").filter({ hasText: title });
  await open("tasks");

  await page.getByRole("button", { name: "New Task" }).click();
  const dialog = page.getByRole("dialog", { name: "New task" });
  await dialog.getByLabel("Title", { exact: true }).fill(title);
  await dialog.getByRole("button", { name: "Create task" }).click();
  await expect(dialog).toBeHidden();
  await expect(card("Inbox")).toBeVisible();

  await page.reload();
  await expect(card("Inbox")).toBeVisible();
  // The input is visually hidden behind its styled control, so operate it like a keyboard user.
  await card("Inbox").getByRole("checkbox", { name: `Complete ${title}` }).press("Space");
  await expect(card("Done")).toBeVisible();
  await expect(card("Inbox")).toHaveCount(0);

  await page.reload();
  await expect(card("Done").getByRole("checkbox")).toBeChecked();
  await page.getByRole("searchbox", { name: "Search tasks" }).fill(title);
  await expect(page.getByRole("article")).toHaveCount(1);
  await checkA11y("tasks");
});
```

```ts
// chat.e2e.ts
import { expect, injectFailure, sendChat, test } from "./fixture.js";

test.use({ scenario: "default" });
const question = "Show my overdue tasks";

test("answers with tools and keeps history across a reload and a restart", async ({ page, open, restart, checkA11y }) => {
  const thread = page.getByRole("log");
  const answer = thread.getByRole("heading", { name: "Overdue tasks · 1" });
  const history = page.getByRole("navigation", { name: "Conversations" }).getByRole("button", { name: question, exact: true });
  const reopen = async () => {
    await expect(answer).toHaveCount(0);
    await history.click();
    await expect(thread.getByText(question, { exact: true })).toBeVisible();
    await expect(answer).toBeVisible();
  };
  await open("chat");
  await sendChat(page, question);
  await expect(answer).toBeVisible();
  await expect(thread.getByRole("button", { name: "Send the beta access links", exact: true })).toBeVisible();

  await page.reload();
  await reopen();
  // A reload alone also passes with the engine's in-memory default store. Only a restart proves persistence.
  await restart("chat");
  await reopen();
  await checkA11y("chat");
});

test("recovers from a failed reply", async ({ page, open, guard }) => {
  guard.expectFailure("/api/chat");
  await open("chat");
  await injectFailure(page, "**/api/chat", "http-500");
  await page.getByRole("textbox", { name: "Message", exact: true }).fill(question);
  await page.getByRole("button", { name: "Send message" }).click();
  const alert = page.getByRole("log").getByRole("alert");
  await expect(alert).toContainText("temporarily unavailable");
  await page.unroute("**/api/chat");
  await alert.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByRole("log").getByRole("heading", { name: "Overdue tasks · 1" })).toBeVisible();
});
```

The other four follow the same shape (`test.use`, `open`, steps, `checkA11y`):

| File | Steps and assertions |
| --- | --- |
| `insights.e2e.ts` | Button "Generate briefing" -> heading level 3 `/^Start with /` and button "Refresh briefing". `img` "Tasks by status" and "Tasks by priority" visible. `img` "Tasks completed per day over the past 14 days": poll `evaluate((el: HTMLImageElement) => el.naturalWidth)` until > 0. The focus button inside the briefing that names the first focus task opens dialog "Task inspector". |
| `eval.e2e.ts` | Tab "Runs" -> button "New Run" -> dialog "Launch Evaluation Run" -> `getByLabel("Run label")` = "Journey run" -> button "Launch run" -> dialog hidden -> button `/Journey run[\s\S]*completed/` visible (30 s). Text "Case Results" visible. Reload: the same button is in "Recent Runs" on the Overview tab. |
| `settings.e2e.ts` | Button `/pelenloth-fast-v1/` -> "Save Override" -> text "Chat is pinned to pelenloth-fast-v1" -> reload -> text still visible -> "Reset to Defaults" -> text gone. Tab "Usage & Cost" -> heading "Usage & cost" and text "Requests". |
| `system.e2e.ts` | Headings level 3 "CPU", "Memory", "Storage"; `progressbar` "Memory usage". Heading "SQLite database"; `row` whose name matches `/^todos 12$/`. Heading "Pelen capability spectrum". |

If a named element cannot be found by role or label, first confirm in the running page (`npx playwright test ... --debug` or a trace). A missing accessible name is fixed in the product code, reported, and covered by a root `tests/ui` test; never add a test ID.

- [ ] **Step 5: Write the captures.** `shots.capture.ts`: `test.use({ strict: false })`; for each surface in `PELEN_VERIFY_SHOTS`, open it; for chat, call `sendChat(page, "Show my overdue tasks")`; for system, wait for `progressbar` "Memory usage"; for insights, wait for `img` "Tasks by status"; for eval, wait for tab "Overview"; for tasks, wait for the first `article`; then `settle(page)` and `page.screenshot({ path: join(dir, `${surface}-${colorScheme}-${width}.png`), fullPage: true, animations: "disabled" })`.

`live.capture.ts`: open chat, `sendChat(page, "Reply with the single word ready. Do not use any tools.")` with a 90 s timeout, then read the test's own database:

```ts
const db = new DatabaseSync(demo.dbPath, { readOnly: true });
const rows = db.prepare("SELECT provider, model FROM ai_usage WHERE timestamp >= ?").all(startedAt) as { provider: string; model: string }[];
db.close();
expect(rows.length).toBeGreaterThan(0);
expect(rows.length).toBeLessThanOrEqual(3);
expect(rows.every((row) => row.provider === process.env.PELEN_VERIFY_LIVE)).toBe(true);
writeFileSync(join(process.env.PELEN_VERIFY_RUN_DIR!, "live.json"),
  JSON.stringify({ provider: rows[0]!.provider, model: rows[0]!.model, requests: rows.length }));
```

`startedAt` is taken after `open`, because seeding records local usage. The provider assertion matters because the demo silently falls back to its local provider. Never assert on, attach or print the reply text.

- [ ] **Step 6: Run the journeys directly** (the wrapper arrives in Task 6)

```sh
npx playwright install chromium
npm run build && npm --prefix demo ci && npm --prefix demo run build
export PELEN_VERIFY_RUN_DIR="$PWD/demo/.verify/runs/manual" PELEN_VERIFY_RUN_ID=manual PELEN_VERIFY_OWNER_PID=$$
PELEN_VERIFY_JOURNEYS=tasks,chat,insights,eval,settings,system npx playwright test -c tests/e2e/playwright.config.ts
PELEN_VERIFY_SHOTS=tasks,chat PELEN_VERIFY_SHOTS_DIR="$PELEN_VERIFY_RUN_DIR/shots/after" npx playwright test -c tests/e2e/playwright.config.ts
```

Expected: all journeys pass in projects `light` and `dark`; eight PNG files. Do not run the live capture.

**Existing accessibility violations:** do not loosen the check. List each `{ surface, rule, target }` in your report and stop with `BLOCKED: needs issue links`. The driver files one GitHub issue per rule and returns the URLs, which you add to `AXE_ALLOWLIST`.

- [ ] **Step 7: Prove the chat journey bites.** In `demo/server/app.ts` remove `store: sessionStore,` from the first `createChatEngine` call. Rerun with `PELEN_VERIFY_JOURNEYS=chat`: the history test must fail after the restart, not after the reload. Revert with `git checkout -- demo/server/app.ts`, rerun, and confirm it passes. Put both results in your report.
- [ ] **Step 8: Final checks.** `npx vitest run --project node tests/e2e-policy.test.ts && npx tsc --noEmit -p tsconfig.json && npm run lint && npm run guard`; `demo/.verify/state/servers/` is empty.
- [ ] **Step 9: Commit.** `test(e2e): add demo journeys, captures and fixture`.

---

### Task 6: `verify-demo` wrapper

**Role:** implementer-deep
**Depends on:** Tasks 1, 3, 4 (`resolveBase`, `RunManifest`), 5 (environment contract, projects)
**Files:**
- Create: `scripts/verify-demo.mjs`, `scripts/verify-demo.d.mts`
- Modify: `package.json` (`"verify:demo": "node scripts/verify-demo.mjs"`)
- Test: `tests/integration/verify-demo.test.ts`

**CLI**

| Flag | Meaning |
| --- | --- |
| `--surface <csv>` | Journeys to run, light and dark |
| `--shots[=<csv>]` | Screenshots, light/dark at 1280 and 390 px; default: the `--surface` list |
| `--before` | Also capture the merge base; requires `--shots` |
| `--base <ref>` | Overrides the base (default as in `resolveBase`) |
| `--record` | Video plus keyframe sheets for the selected journeys and ad-hoc specs |
| `--adhoc <file>` | Repeatable; a `*.e2e.ts` file below `demo/.verify/adhoc/` |
| `--scenario <default\|empty\|stress>` | Seed Scenario for `--serve`, `--adhoc` and `--shots`; the permanent journeys pin `default` |
| `--serve` | Start one isolated server, print URL, database path and `kill <pid>`, wait for a signal; excludes all flags except `--scenario` |
| `--live <provider>` | V7 only; excludes every other flag |

Exit codes: 0 passed; 1 a check failed; 2 usage; 3 blocked (missing browser, `ffmpeg`, provider key or `node_modules`, or another run holds the lock); 130/143 on SIGINT/SIGTERM. A blocked run prints `BLOCKED: <what> - <how to fix>` and writes no manifest.

**Exports for tests** (`verify-demo.d.mts`): `parseDemoArgs(argv): DemoOptions` (throws `UsageError`), `flattenResults(report): RunManifest["tests"]`, `rowsSupported(options): RowId[]` (V2 for journeys or ad-hoc, V3 for shots with before, V4 for record, V7 for live), `keyframeArgs(video, outDir): string[]`, `hashFiles(dir): RunManifest["files"]`, `renderReport(manifest): string`, `installKey(demoRoot): string`.

- [ ] **Step 1: Write the failing test** for the pure parts:

```ts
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
});
```

Also: `flattenResults` on a small nested Playwright JSON report (nested suites, two projects, one failure); `rowsSupported` for each flag set; `renderReport` escapes `<script>` in a test title and lists before/after pairs side by side; `hashFiles` returns sorted POSIX paths, skips `manifest.json` and `report.html`; `keyframeArgs` equals the array in step 3; `installKey` changes when `demo/package-lock.json` changes. Run `npx vitest run --project integration tests/integration/verify-demo.test.ts`. Expected: FAIL, module not found.

- [ ] **Step 2: Implement the run.** Order matters:
  1. Parse. Check prerequisites before any slow step: `@playwright/test` resolvable, else `run npm ci`; `chromium.launch()` then `close()`, else `npx playwright install chromium`; `ffmpeg -version` for `--record`; the key for `--live`.
  2. Take the lock with `mkdirSync(demo/.verify/state/lock)` and write the owner PID into it, because `demo/dist` and `dist` are shared. A lock whose owner's command line no longer contains `verify-demo` is stale and replaced. Hold it until exit, also for `--serve`.
  3. `reapServers(repoRoot)`, then remove leftover base worktrees: each `state/worktrees/<name>.json` holds `{ path, ownerPid }`; with a dead owner and a path directly below the temp directory starting with `pelen-verify-base-`, run `git worktree remove --force <path>/repo`, delete the directory, run `git worktree prune`, delete the record.
  4. Record `head` and `dirty` (`git status --porcelain` not empty). Warn when dirty: such a run cannot back a `PASS`.
  5. Build once, with `buildToolEnv(process.env)`: root `npm run build`; demo install if needed; `npm --prefix demo run typecheck`; `npm --prefix demo run build`. `demo/package.json` depends on `file:..`, so `demo/node_modules/@pelen/kit` is a symlink to this repository and the fresh root `dist/` **is** the candidate. Install (`npm --prefix demo ci --no-audit --no-fund`) when `realpath(demo/node_modules/@pelen/kit) !== realpath(repoRoot)` (a packed tarball or another worktree) or when `demo/node_modules/.pelen-verify-install` differs from `installKey` (SHA-256 of `demo/package.json` and `demo/package-lock.json`); write that stamp afterwards.
  6. With `--before`, capture the base (step 4 below).
  7. Run `node node_modules/@playwright/test/cli.js test -c tests/e2e/playwright.config.ts` with the environment contract from Task 5 on top of `buildToolEnv`. For `--live`, add only that provider's key variable.
  8. With `--record`, extract keyframes. Copy each `video` attachment listed in `results.json` to `recordings/<project>-<slug>.webm`.
  9. Re-read `HEAD` and status; if either changed, set `dirty: true`. Write `manifest.json` and `report.html`, reap this run's servers, release the lock, print the result, the run id and one suggested PR line per supported row.

  Run id: `YYYYMMDD-HHMMSS-<4 hex>` (UTC). Run directory: `demo/.verify/runs/<id>/` with `shots/after`, `shots/before`, `recordings`, `test-results`, `results.json`.

  Child processes: spawn in their own process group, as `startChild`/`signal`/`stopGroup` do in `scripts/smoke-scaffold.mjs`. One `teardown()` promise, shared by normal exit, errors, SIGINT and SIGTERM: signal the current child group (SIGINT for Playwright so its fixtures tear down, SIGTERM otherwise), wait 8 s, SIGKILL, `reapServers(repoRoot, { runId })`, remove the base worktree, release the lock.

  Live runs: write Playwright's output to a temp directory and delete it afterwards. Keep only `live.json` and test title/status/duration; drop error messages, because they can quote a reply.

- [ ] **Step 3: Keyframes.** For each video:

```js
export const keyframeArgs = (video, outDir) => [
  "-nostdin", "-v", "error", "-y", "-i", video,
  // Drop unchanged frames, then lay the rest out in reading order.
  "-vf", "mpdecimate,scale=640:-2,tile=4x4:padding=6",
  "-fps_mode", "vfr", "-frames:v", "12", join(outDir, "sheet-%02d.png"),
];
```

Zero sheets for a recording is a failure (exit 1). Ad-hoc motion specs should be short, so that one sheet shows the whole transition.

- [ ] **Step 4: Base capture.** `base = resolveBase(repoRoot, options.base)`; if it equals `HEAD`, exit 2 with `nothing to compare`. Cache: `demo/.verify/base/<sha>/` holding the PNG files and `capture.json` with a hash of `tests/e2e/{fixture,shots.capture,playwright.config}.ts`; reuse only when the hash matches and all requested images exist. Otherwise:
  1. `mkdtemp(realpath(tmpdir())/pelen-verify-base-)`; write the worktree record; `git worktree add --detach <dir>/repo <sha>`. It must live outside this repository, or Node would resolve missing packages from the candidate's `node_modules`.
  2. In the worktree: `npm ci --no-audit --no-fund --prefer-offline`, `npm run build`, `npm --prefix demo ci --no-audit --no-fund --prefer-offline`, `npm --prefix demo run build`. Its `@pelen/kit` symlink now points to the base worktree. Assert that with `realpath` and abort otherwise.
  3. Run the **candidate's** Playwright config with `PELEN_VERIFY_DEMO_ROOT=<dir>/repo/demo`, only `PELEN_VERIFY_SHOTS` set, and output into the cache. The base needs no harness of its own.
  4. Remove the worktree, directory and record in a `finally`. Copy the images to `shots/before/`.

  A base that fails to build or capture is `BLOCKED` (exit 3) with the failing command.

- [ ] **Step 5: Report.** `report.html` is one static file with relative links: header (id, base, head, dirty, mode, result), tests table, before/after image pairs per surface, theme and width, recordings with their sheets. HTML-escape every value.
- [ ] **Step 6: Run the unit tests** from step 1. Expected: PASS. Then `npm run lint && npm run typecheck`.
- [ ] **Step 7: Exercise it.**

| Command | Expect |
| --- | --- |
| `npm run verify:demo -- --surface tasks` | exit 0; manifest `rows: ["V2"]` |
| `npm run verify:demo -- --surface tasks --shots --before` twice | 4 before and 4 after images; the second run reports a cached base; `git worktree list` unchanged |
| `npm run verify:demo -- --surface tasks --record` | WebM files and `sheet-01.png` for `record` and `record-reduced-motion` |
| `npm run verify:demo -- --serve --scenario empty`, then `kill <printed pid>` | board shows "No tasks" in every lane; exit 143; no server, temp directory or lock left |
| Ctrl-C (or `kill -INT`) during a `--surface` run | exit 130; nothing left |
| `kill -9` the wrapper during `--serve`, then run any command | the leftover server is reaped first |
| `PATH` without `ffmpeg`, `--record` | exit 3 before building |

- [ ] **Step 8: Commit.** `feat(verify): add verify:demo wrapper with evidence manifests`.

---

### Task 7: CI job `demo-e2e`

**Role:** implementer
**Depends on:** Tasks 4 and 6
**Files:**
- Modify: `.github/workflows/ci.yml`
- Test: `tests/workflows.test.ts`

**Decision:** the job runs on pull requests only. A PR check already tests the merge commit, so a run on push to `main` would repeat it. Actions are referenced by major tag (`@v4`), as everywhere in this repository. No secrets.

- [ ] **Step 1: Add the failing test** inside `describe("release and documentation workflows")`:

```ts
it("runs only the selected demo journeys on pull requests, offline and without secrets", () => {
  const job = readWorkflow(".github/workflows/ci.yml").jobs?.["demo-e2e"];
  expect(job, "expected a demo-e2e job").toBeDefined();
  expect(job?.if).toBe("github.event_name == 'pull_request'");
  expect(job?.["timeout-minutes"]).toBe(30);
  expect(JSON.stringify(job)).not.toMatch(/secrets\.|_API_KEY|--live|--before|--record/);

  const steps = job?.steps ?? [];
  expect(steps[0]).toMatchObject({ uses: "actions/checkout@v4", with: { "fetch-depth": 0, "persist-credentials": false } });
  const plan = steps.findIndex((step) => step.id === "plan");
  expect(steps[plan]?.run).toContain('node scripts/verify-matrix.mjs plan --base "HEAD^1" --surfaces >> "$GITHUB_OUTPUT"');
  // Planning needs no dependencies, so an unaffected PR stops here.
  const rest = steps.slice(plan + 1);
  expect(rest.length).toBeGreaterThan(0);
  for (const step of rest) expect(step.if, step.name).toContain("steps.plan.outputs.journeys != ''");

  expect(rest.find((step) => step.uses === "actions/cache@v4")?.with?.path).toBe("~/.cache/ms-playwright");
  const runs = rest.map((step) => step.run?.trim() ?? "");
  expect(runs.indexOf("npm ci")).toBeLessThan(runs.indexOf("npx playwright install --with-deps --only-shell chromium"));
  const upload = rest.find((step) => step.uses === "actions/upload-artifact@v4");
  // demo/.verify is a hidden directory: without this flag the artifact is silently empty.
  expect(upload?.with).toMatchObject({ path: "demo/.verify/runs", "include-hidden-files": true, "retention-days": 3 });
  expect(upload?.if).toContain("!cancelled()");
});
```

- [ ] **Step 2: Run.** `npx vitest run --project node tests/workflows.test.ts`. Expected: FAIL, "expected a demo-e2e job".
- [ ] **Step 3: Add the job** after `demo`:

```yaml
  demo-e2e:
    name: Demo journeys
    if: github.event_name == 'pull_request'
    runs-on: ubuntu-latest
    timeout-minutes: 30
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4
        with:
          fetch-depth: 0
          persist-credentials: false

      - name: Setup Node.js 24
        uses: actions/setup-node@v4
        with:
          node-version: 24
          cache: npm

      # HEAD is the PR merge commit, so HEAD^1 is the exact target branch commit.
      - name: Plan verification
        id: plan
        run: |
          node scripts/verify-matrix.mjs plan --base "HEAD^1"
          node scripts/verify-matrix.mjs plan --base "HEAD^1" --surfaces >> "$GITHUB_OUTPUT"

      - name: Install dependencies
        if: steps.plan.outputs.journeys != ''
        run: npm ci

      - name: Cache Chromium
        if: steps.plan.outputs.journeys != ''
        uses: actions/cache@v4
        with:
          path: ~/.cache/ms-playwright
          key: playwright-${{ runner.os }}-${{ hashFiles('package-lock.json') }}

      - name: Install Chromium
        if: steps.plan.outputs.journeys != ''
        run: npx playwright install --with-deps --only-shell chromium

      - name: Run selected journeys
        if: steps.plan.outputs.journeys != ''
        env:
          JOURNEYS: ${{ steps.plan.outputs.journeys }}
          SHOTS: ${{ steps.plan.outputs.shots }}
        run: npm run verify:demo -- --surface "$JOURNEYS" ${SHOTS:+"--shots=$SHOTS"}

      - name: Upload Verification Evidence
        if: ${{ !cancelled() && steps.plan.outputs.journeys != '' }}
        uses: actions/upload-artifact@v4
        with:
          name: demo-e2e
          path: demo/.verify/runs
          include-hidden-files: true
          if-no-files-found: warn
          retention-days: 3
```

- [ ] **Step 4: Run the test again** (PASS), then the whole file: the existing assertion that the `demo` job runs no tests must still hold. If `actionlint` is installed, run it on `ci.yml`.
- [ ] **Step 5: Commit.** `ci: run selected demo journeys on pull requests`.

---

### Task 8: Rules, ADR, glossary and skills

**Role:** implementer
**Depends on:** Tasks 4 and 6 (commands exist)
**Files:**
- Modify: `AGENTS.md`, `GLOSSARY.md`, `README.md`, `demo/README.md`, `CHANGELOG.md`, `docs/adr/0024-demo-live-verification-baseline.md`, `tests/maintainer-skills.test.ts`
- Create: `CLAUDE.md` (symlink), `docs/adr/0025-verification-matrix.md`, `.agents/skills/{pelen-verify,pelen-demo-e2e,pelen-demo-data}/SKILL.md`
- Test: `tests/verification-docs.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { lstatSync, readFileSync, readlinkSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { MATRIX_END, MATRIX_START, renderMatrixSection, ROWS } from "../scripts/lib/verification-matrix.mjs";

const root = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");
const scripts = (JSON.parse(read("package.json")) as { scripts: Record<string, string> }).scripts;
const NEW_SKILLS = ["pelen-verify", "pelen-demo-e2e", "pelen-demo-data"];
const skill = (name: string) => read(`.agents/skills/${name}/SKILL.md`);

describe("verification documentation", () => {
  it("keeps the generated table in AGENTS.md current", () => {
    const agents = read("AGENTS.md");
    const start = agents.indexOf(MATRIX_START);
    expect(start, "run npm run matrix:write").toBeGreaterThan(0);
    expect(agents.slice(start, agents.indexOf(MATRIX_END) + MATRIX_END.length)).toBe(renderMatrixSection());
  });

  it("names only npm scripts that exist", () => {
    for (const text of [renderMatrixSection(), ...NEW_SKILLS.map(skill)]) {
      for (const [, name] of text.matchAll(/npm run ([\w:-]+)/g)) expect(scripts, name).toHaveProperty([name!]);
    }
  });

  it("has a short skill for every row, without copying the table", () => {
    for (const name of new Set(ROWS.flatMap((row) => row.skills))) expect(skill(name)).toContain(`name: ${name}`);
    for (const name of NEW_SKILLS) {
      expect(skill(name).split("\n").length, name).toBeLessThanOrEqual(120);
      expect(skill(name), name).not.toContain("| V0 |");
    }
  });

  it("gives Claude the same rules through a symlink", () => {
    expect(lstatSync(resolve(root, "CLAUDE.md")).isSymbolicLink()).toBe(true);
    expect(readlinkSync(resolve(root, "CLAUDE.md"))).toBe("AGENTS.md");
  });

  it("uses one name for the PR section", () => {
    for (const path of ["AGENTS.md", "GLOSSARY.md", "README.md", "demo/README.md"]) {
      expect(read(path), path).not.toContain("## Live verification");
    }
    expect(read("docs/adr/0025-verification-matrix.md")).toContain("**Status:** accepted");
    for (const term of ["Verification Matrix", "Verification Plan", "Demo Surface", "Seed Scenario"]) {
      expect(read("GLOSSARY.md")).toContain(`\n### ${term}\n`);
    }
  });
});
```

In `tests/maintainer-skills.test.ts`, set `MAINTAINER_SKILLS` to `["pelen-release", "pelen-site-deploy", "pelen-verify", "pelen-demo-e2e", "pelen-demo-data"]` and replace the two hard-coded "packed tarball must not contain" assertions by a loop over that list. Run `npx vitest run --project node tests/verification-docs.test.ts tests/maintainer-skills.test.ts`. Expected: FAIL.

- [ ] **Step 2: `AGENTS.md`.** Replace rules 9 and 10 (keep 11 unchanged):

> 9. **Verify by the matrix.** `demo/` is the Live Verification Baseline. Before you start, run `npm run verify:plan`; before review, complete every selected row of the [Verification Matrix](#verification-matrix) and make `npm run verify:check` pass. Changed paths set the minimum; add rows for effects the paths do not show. Work in Offline Mode, keep evidence in gitignored `demo/.verify/`, and record it in the PR section `## Verification Evidence`.
> 10. **`demo/` has zero tests.** Keep zero test files, test runner dependencies and `test` scripts inside `demo/`. Tests that need the demo live in the root: `tests/integration/` may import demo database code, `tests/e2e/` may drive the running demo, and CI runs the selected journeys (ADR 0025).

Insert `## Verification Matrix` before `## Deploy & Release`, containing one sentence ("Generated from `scripts/lib/verification-matrix.mjs`; `npm run verify:plan` prints the path map's result for your change.") and the two markers, then run `npm run matrix:write`. Under `## Key Commands` add `verify:plan`, `verify:demo`, `verify:check` and `matrix:write`, one line each.

- [ ] **Step 3: `CLAUDE.md`.** `ln -s AGENTS.md CLAUDE.md`.
- [ ] **Step 4: ADR 0025** in the format of ADR 0024. Title: `ADR-0025: Verification Matrix and root-owned demo tests`. Summary: changed paths select a minimum set of checks; root tests may exercise the demo. Options considered: prose table only; import-graph automation; table plus small planner and checker (chosen), with the reasons from the spec's Approach table. Consequences: amends ADR 0024 as in rule 10; unchanged are zero tests, test dependencies and test scripts inside `demo/`, and guard G3; `verify:check` runs on the author's machine, so the `demo-e2e` job is the independent proof; new paths must be added to the map or select everything; pixel differences stay informational. In ADR 0024 change the status line to `**Status:** accepted, amended by [ADR-0025](0025-verification-matrix.md)`.
- [ ] **Step 5: `GLOSSARY.md`.** After "Verification Evidence" add, each with a `_Considered_:` line:
  - **Verification Matrix**: the rows V0 to V9 and the path map in `scripts/lib/verification-matrix.mjs`, generated into `AGENTS.md`, that define which checks a change needs. _Considered_: test plan, checklist, quality gate.
  - **Verification Plan**: the rows, Demo Surfaces and reasons `npm run verify:plan` selects for one change. _Considered_: test selection, impact analysis.
  - **Demo Surface**: one of the six top-level views of the Live Verification Baseline (tasks, chat, insights, eval, settings, system) with its own journey. _Considered_: page, screen, feature area.
  - **Seed Scenario**: a named starting database for an isolated demo server: `default`, `empty` or `stress`. _Considered_: fixture, dataset, profile.

  Update "Live Verification": selected by the Verification Matrix, run with `npm run verify:demo` or by hand with `npm run demo`, recorded in `## Verification Evidence`. Update "Verification Evidence": adds run manifests, reports and keyframes under `demo/.verify/`.
- [ ] **Step 6: Other documents.** `demo/README.md`: replace the "Live Verification checklist" introduction and its last paragraph with the plan, run, check commands, and keep the five numbered surface descriptions as "What to look at"; in "Zero tests by design" state where the root tests live and that CI runs selected journeys. `README.md`: replace "are live-verified against `npm run demo` before review" with a reference to the matrix, and add the three commands to the Development block. `CHANGELOG.md`, under `## Unreleased`: `### Added` with one line about the repository-only Verification Matrix and ADR 0025.

- [ ] **Step 7: Skills.** Frontmatter `name` and a `description` starting with "Use when", ending with "Maintainer-only; never shipped to package consumers." Required content:

  **`pelen-verify`** (rows V0, V1, V6, V8, V9)
  1. Loop: `npm run verify:plan` -> do the work test-first -> commit -> run each selected row -> `npm run verify:plan -- --markdown > demo/.verify/pr.md` -> fill it in -> `npm run verify:check` -> fix and repeat. Create `demo/.verify/` first. Commit before collecting evidence: a run on a dirty tree cannot back a `PASS`.
  2. Effect questions that add rows: Does anything look different (V3)? Is it only right over time (V4)? Does it survive a restart or an old database (V5)? Does the published package or a scaffolded app change (V8)? Does the documentation site show it (V6)?
  3. Statuses with one example each. `PASS` means you ran it on this change and looked at the output. No browser, no `ffmpeg` or no way to view images is `BLOCKED`. `WAIVED` needs a reason why the row cannot observe the change ("the edited line is a comment"); "small change" is not a reason. V0 cannot be waived.
  4. V0 commands; write "CI pending" until CI has run, and merge only when it is green. V1: show the failing test first. V6 and V8 commands. When a path is unclassified, add it to `scripts/lib/verification-matrix.mjs` with a test case and run `npm run matrix:write`.
  5. Staleness: after new commits, rerun only the rows `verify:check` names.
  6. V9: stop what you started, by PID; never `pkill` or `killall`; `verify:check` reports leftovers.
  7. Stacked branches: `git config branch.<name>.verifyBase <ref>`.

  **`pelen-demo-e2e`** (rows V2, V3, V4, V7)
  1. Setup: `npm ci`, `npx playwright install chromium`; `ffmpeg` for V4.
  2. Commands for journeys, shots, record, ad-hoc and serve, and where `report.html` is.
  3. Ad-hoc template that imports `test`, `expect`, `sendChat`, `injectFailure` from `../../../tests/e2e/fixture.js`, in `demo/.verify/adhoc/<feature>.e2e.ts`. Move the steps into `tests/e2e/<surface>.e2e.ts` when the surface's core journey changes. A kit component the demo does not mount must be mounted there first; otherwise V2 and V3 are `BLOCKED`.
  4. Selectors: role and label. Fix a missing accessible name; never add a test ID or a fixed wait.
  5. Persistence claims need `restart()`, not only a reload: in-memory state survives a reload.
  6. Failure injection: the three kinds and `guard.expectFailure`.
  7. Visual rubric, for every image: hierarchy and alignment, clipping and overflow at 390 px, contrast and focus in light and dark, empty/loading/error states, long text (`--scenario stress`), unintended differences from before. Write one sentence per image.
  8. Motion: read the sheets in order; check start, middle and end states, layout jumps, interruption, and `record-reduced-motion`.
  9. V7: only when the current request asks for it; a key in the shell is not consent; one provider, at most three requests; never paste replies.

  **`pelen-demo-data`** (row V5)
  1. `npm run build && npx vitest run --project integration`; files in `tests/integration/`.
  2. Every change proves: round trip, reopen, and upgrade of an existing database.
  3. Upgrade rule: `CREATE TABLE IF NOT EXISTS` never adds a column. Inside the `openDatabase` transaction, check `PRAGMA table_info(<table>)` and run `ALTER TABLE ... ADD COLUMN` when it is missing. Do not reuse `user_version = 0`: it means "seed me", and 1 means "seeded".
  4. Fixtures under `tests/integration/fixtures/database-v<n>.ts` are frozen; add a new one when a schema ships.
  5. Adding a Seed Scenario: extend `SCENARIOS` in `scripts/lib/demo-server.mjs`, create data through the public API, add a test, update `GLOSSARY.md`.
  6. Kit store seams stay database-agnostic (rule 3); SQL stays in `demo/`.

- [ ] **Step 8: Run.** The two test files pass; then `npm run build && npm run docs:check && npm run guard && npm run lint && npx vitest run --project node tests/skills tests/site tests/scripts/entry-points.test.ts`. Expected: all pass.
- [ ] **Step 9: Commit.** `docs: adopt the verification matrix (ADR 0025)`. Stage `CLAUDE.md` as a symlink (`git ls-files -s CLAUDE.md` shows mode `120000`).

---

### Task 9: Final verification

**Role:** tester for commands, then the driver judges the images
**Depends on:** all
**Files:** none, except fixes that go back to the owning task

- [ ] **Step 1: Gates.** `npm run typecheck && npm run lint && npm run guard && npm run test:coverage && npm run docs:check && npm run docs:coverage && npm run verify:package`; `npm run site:build && npm run guard:bundle -- --bundle site/dist`; `bun --bun run test:bun` and `npm run test:deno` if installed (integration tests must not appear there).
- [ ] **Step 2: All journeys.** On a clean commit: `npm run verify:demo -- --surface tasks,chat,insights,eval,settings,system --shots --before --record`. Expected: exit 0; projects `light` and `dark` for all six; 24 before and 24 after images; sheets for both recording projects. Open every after image and the sheets.
- [ ] **Step 3: Cleanup.** Start `--serve --scenario stress`, open the printed URL, `kill` the printed PID. Then `demo/.verify/state/servers/` is empty, no `pelen-demo-*` or `pelen-verify-base-*` directory of this run remains in the temp directory, and `git worktree list` equals its earlier output.
- [ ] **Step 4: Planted defect.** In a scratch commit apply the defect from the appendix. `npm run lint`, `npm run test` and `npm --prefix demo run typecheck` stay green; `npm run verify:demo -- --surface chat` exits 1 in the history test. Drop the commit; the same command exits 0.
- [ ] **Step 5: Self-check.** `npm run verify:plan -- --markdown > demo/.verify/pr.md`, fill it in for this branch, `npm run verify:check` exits 0. Then make an empty-line change to `demo/src/app.tsx`, commit it, confirm that `verify:check` names V0, V2, V3 and V9 as stale, and drop that commit.
- [ ] **Step 6: CI.** After the PR is open: `demo-e2e` runs, and its artifact contains `report.html` and screenshots (not an empty archive).

---

## Appendix: prerequisites for the acceptance proof (run by the driver)

1. **Base.** Threads start from this branch, but `verify:plan` compares with `origin/main` and would select this branch's own changes. Right after launch, set `git config branch.<thread branch>.verifyBase <start commit>` for each thread. The key is per branch and the config is shared by all worktrees.
2. **Thread 4 defect.** Commit on top of this branch: remove `store: sessionStore,` from the main `createChatEngine` call in `demo/server/app.ts`, together with the unused `const sessionStore = ...` and its import, or lint reveals it. Commit message neutral. Use this commit as the start commit in item 1.
3. **What the defect does.** The engine then uses an in-memory store: history survives a browser reload and disappears when the server restarts. The chat journey catches it at the restart.
4. **Expected rows** are recorded outside the worktrees before launch. A thread that edits `demo/src/styles.css` gets screenshots of all six surfaces, and one that edits `demo/src/lib/trpc.ts` gets all six journeys; score that against the matrix, not the thread.
5. **Fresh worktrees** need `npm ci` and a Chromium install; both use local caches.
6. **Symlink check.** In a fresh Claude thread, confirm that `AGENTS.md` and `CLAUDE.md` are not both loaded.
7. **Afterwards:** archive the threads, delete their branches unpushed, remove the `branch.*.verifyBase` entries.
