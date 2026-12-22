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
    ["src/ai/providers/custom.ts", "V0 V1 V2 V9", "chat,settings", ""],
    ["src/ai/transports/openai-chat.ts", "V0 V1", "", ""],
    ["src/ai/transports/rate-limits.ts", "V0 V1 V2 V9", "chat,settings", ""],
    ["src/ai/fs/index.ts", "V0 V1 V2 V8 V9", "chat,settings", ""],
    ["src/ai/fs/prompts.ts", "V0 V1 V2 V9", "chat,settings", ""],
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
    ["demo/package.json", "V0 V2 V3 V9", ALL, ALL],
    ["demo/package-lock.json", "V0 V2 V9", "tasks", ""],
    ["tests/e2e/chat.e2e.ts", "V0 V1 V2 V9", "chat", ""],
    ["tests/e2e/fixture.ts", "V0 V1 V2 V9", ALL, ""],
    ["scripts/verify-demo.mjs", "V0 V1 V2 V9", ALL, ""],
    ["scripts/lib/demo-server.mjs", "V0 V1 V2 V9", ALL, ""],
    ["scripts/verify-matrix.mjs", "V0 V1", "", ""],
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
    expect(rowsOf(planFor({ changes: [modified("tests/e2e/chat.e2e.ts")], changedLines: { "tests/e2e/chat.e2e.ts": ['"animate-pulse"'] } })))
      .toBe("V0 V1 V2 V9");
    for (const path of [
      "src/chat/sse.ts",
      "tests/e2e/chat.e2e.ts",
      "tests/e2e/fixture.ts",
      "scripts/verify-demo.mjs",
      "scripts/lib/demo-server.mjs",
      "demo/package-lock.json",
    ]) {
      expect(isRendered(path), path).toBe(false);
    }
    expect(isRendered(view)).toBe(true);
  });

  it("maps each Demo Surface e2e spec to its own journey and notes the demo lockfile", () => {
    for (const { id } of SURFACES) {
      const path = `tests/e2e/${id}.e2e.ts`;
      const plan = planFor({ changes: [modified(path)] });
      expect(rowsOf(plan), path).toBe("V0 V1 V2 V9");
      expect(plan.journeys, path).toEqual([id]);
      expect(plan.shots, path).toEqual([]);
      expect(rulesFor(path).map((item) => item.label), path).toEqual([`tests/e2e ${id} journey`]);
    }
    for (const path of ["tests/e2e/fixture.ts", "scripts/verify-demo.mjs", "scripts/lib/demo-server.mjs"]) {
      expect(rulesFor(path).map((item) => item.label), path).toEqual(["demo verification harness"]);
    }
    const lockPlan = planFor({ changes: [modified("demo/package-lock.json")] });
    expect(rulesFor("demo/package-lock.json").map((item) => item.label)).toEqual(["demo lockfile"]);
    expect(lockPlan.notes).toEqual([
      "A demo lockfile change selects one journey; add V3 when a UI dependency changed.",
    ]);
  });

  it("gives every row a reason, and never selects V7", () => {
    const plan = planFor({ changes: [modified("src/ai/providers/openai.ts")] });
    expect(plan.rows.map((row) => row.id)).toEqual(ROWS.map((row) => row.id));
    for (const row of plan.rows) expect(row.reasons.length, row.id).toBeGreaterThan(0);
    expect(plan.rows[7]?.selected).toBe(false);
    expect(plan.notes.join()).toContain("V7");
  });

  it("ignores inherited changedLines properties like constructor", () => {
    const plan = planFor({ changes: [modified("constructor")], changedLines: {} });
    expect(plan.unclassified).toEqual(["constructor"]);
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
