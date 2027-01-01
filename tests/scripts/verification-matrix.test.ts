import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  isRendered, PATH_RULES, planFor, renderMatrixSection, ROWS, rulesFor, SURFACES, type Change, type Plan,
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
    ["src/ui/chat/chat-panel.tsx", "V0 V1 V2 V3 V9", "tasks,chat,eval", "chat"],
    ["src/ui/chat/chat-settings.tsx", "V0 V1 V2 V3 V9", "tasks,chat,eval,settings", "chat,settings"],
    ["src/ui/chat/chat-preferences.tsx", "V0 V1 V2 V3 V9", "settings", "settings"],
    ["src/ui/chat/chat-session-list.tsx", "V0 V1 V2 V3 V9", "chat", "chat"],
    ["src/ui/chat/chat-media.tsx", "V0 V1 V2 V3 V9", "chat", "chat"],
    ["src/ui/chat/attachment-strip.tsx", "V0 V1 V2 V3 V9", "chat,settings,system", "chat,settings,system"],
    ["src/ui/chat/create-voice-recorder.ts", "V0 V1 V2 V3 V9", "tasks,chat,eval,settings", "chat,settings"],
    ["src/ui/voice/browser-speech.ts", "V0 V1 V2 V3 V9", "tasks,chat,settings", "chat,settings"],
    ["src/ui/voice/local-voice-models.tsx", "V0 V1 V2 V3 V9", "settings", "settings"],
    ["src/ui/chat/chat-launcher.tsx", "V0 V1 V2 V3 V9", "tasks,eval", "tasks,eval"],
    ["src/ui/chat/chat-sidebar.tsx", "V0 V1 V2 V3 V9", "tasks,eval", "tasks,eval"],
    ["src/ui/ai/model-manager.tsx", "V0 V1 V2 V3 V9", "settings", "settings"],
    ["src/ui/ai/cost-badge.tsx", "V0 V1 V2 V3 V9", "tasks,chat,eval", "chat,eval"],
    ["src/ui/ai/format-usage.ts", "V0 V1 V2 V3 V9", "tasks,chat,eval,settings", "chat,eval,settings"],
    ["src/ui/eval/eval-lab.tsx", "V0 V1 V2 V3 V9", "eval", "eval"],
    ["src/ui/system/system-metric-card.tsx", "V0 V1 V2 V3 V9", "system", "system"],
    ["src/ui/system/hardware-card.tsx", "V0 V1 V2 V3 V9", "tasks,system", "tasks,eval,settings,system"],
    ["src/ui/system/system-status-strip.tsx", "V0 V1 V2 V3 V9", "system", "system"],
    ["src/ui/primitives/button.tsx", "V0 V1 V2 V3 V9", "tasks,eval", ALL],
    ["src/ui/primitives/progress-bar.tsx", "V0 V1 V2 V3 V9", "tasks,eval,settings", ALL],
    ["src/ui/primitives/card.tsx", "V0 V1 V2 V3 V9", "tasks,eval,settings", ALL],
    ["src/ui/primitives/popover.tsx", "V0 V1 V2 V3 V9", "tasks,eval,settings", ALL],
    ["src/ui/theme/theme-switcher-context.ts", "V0 V1 V2 V3 V9", "tasks,eval,settings", ALL],
    ["src/ui/data/data-table.tsx", "V0 V1 V2 V3 V9", "tasks,eval,system", ALL],
    ["src/ui/data/diff-view.tsx", "V0 V1 V2 V3 V9", "tasks,insights,eval", ALL],
    ["src/ui/shell/app-shell.tsx", "V0 V1 V2 V3 V9", "tasks,insights,eval", ALL],
    ["src/ui/icons/media.tsx", "V0 V1 V2 V3 V9", "tasks,chat,eval", ALL],
    ["src/ui/data/bar-chart.tsx", "V0 V1 V2 V3 V9", "insights,eval", "insights,eval"],
    ["src/ui/media/audio-player.tsx", "V0 V1 V2 V3 V9", "chat,insights", "chat,insights"],
    ["src/ui/primitives/alert.tsx", "V0 V1 V2 V3 V9", "chat", "chat"],
    ["src/ui/primitives/radio-group.tsx", "V0 V1 V2 V3 V9", "settings", "settings"],
    ["src/ui/primitives/dropdown-menu.tsx", "V0 V1 V2 V3 V9", "chat,insights", "chat,insights"],
    ["src/ui/primitives/empty-state.tsx", "V0 V1 V2 V3 V9", "chat,insights,eval", "chat,insights,eval"],
    ["src/ui/primitives/field.tsx", "V0 V1 V2 V3 V9", "eval", "eval"],
    ["src/ui/primitives/label.tsx", "V0 V1 V2 V3 V9", "eval", "eval"],
    ["src/ui/primitives/language-picker.tsx", "V0 V1 V2 V3 V9", "settings", "settings"],
    ["src/ui/primitives/switch.tsx", "V0 V1 V2 V3 V9", "eval,settings", "eval,settings"],
    ["src/ui/code/code-block.tsx", "V0 V1 V2 V3 V6 V9", "eval,settings", "eval,settings"],
    ["src/themes/palettes.ts", "V0 V1 V2 V3 V9", "tasks", ALL],
    ["src/ui/index.ts", "V0 V1 V2 V3 V8 V9", "tasks,eval", ALL],
    ["src/chat/protocol.ts", "V0 V1 V2 V9", "chat,eval", ""],
    ["src/chat/server/tool-loop.ts", "V0 V1 V2 V9", "chat,eval", ""],
    ["src/chat/attachments.ts", "V0 V1 V2 V9", "chat", ""],
    ["src/chat/server/attachments-handler.ts", "V0 V1 V2 V9", "chat", ""],
    ["src/chat/server/origin-guard.ts", "V0 V1 V2 V9", "chat,eval,settings", ""],
    ["src/chat/highlight/scanner.ts", "V0 V1 V2 V3 V6 V9", "eval,settings", "eval,settings"],
    ["src/chat/usage.ts", "V0 V1 V2 V9", "settings", ""],
    ["src/chat/server/usage-service.ts", "V0 V1 V2 V9", "settings", ""],
    ["src/chat/server/ai-settings.ts", "V0 V1 V2 V9", "chat,eval,settings", ""],
    ["src/chat/server/ai-settings-service.ts", "V0 V1 V2 V9", "chat,eval,settings", ""],
    ["src/chat/server/stores/memory.ts", "V0 V1 V2 V9", "eval", ""],
    ["src/ai/router.ts", "V0 V1 V2 V9", "chat,settings", ""],
    ["src/ai/tools/define-tool.ts", "V0 V1 V2 V9", "chat,eval,settings", ""],
    ["src/ai/providers/openai.ts", "V0 V1", "", ""],
    ["src/ai/providers/custom.ts", "V0 V1 V2 V9", "chat,settings", ""],
    ["src/ai/transports/openai-chat.ts", "V0 V1", "", ""],
    ["src/ai/transports/rate-limits.ts", "V0 V1", "", ""],
    ["src/ai/streams/reasoning.ts", "V0 V1", "", ""],
    ["src/ai/env.ts", "V0 V1", "", ""],
    ["src/ai/structured/structured.ts", "V0 V1 V2 V9", "tasks,chat,settings", ""],
    ["src/ai/fs/index.ts", "V0 V1 V2 V8 V9", "chat,settings", ""],
    ["src/ai/fs/prompts.ts", "V0 V1 V2 V9", "chat,settings", ""],
    ["src/rpc/client.ts", "V0 V1 V2 V9", "tasks,eval", ""],
    ["src/rpc/server/adapters.ts", "V0 V1 V2 V9", "tasks", ""],
    ["src/rpc/server/trpc.ts", "V0 V1 V2 V9", "tasks,chat", ""],
    ["src/rpc/schemas.ts", "V0 V1 V2 V9", "chat", ""],
    ["src/rpc/eval-schemas.ts", "V0 V1 V2 V9", "eval", ""],
    ["src/rpc/server/routers/chat.ts", "V0 V1 V2 V9", "chat", ""],
    ["src/rpc/server/routers/eval.ts", "V0 V1 V2 V9", "eval", ""],
    ["src/server/context.ts", "V0 V1 V2 V9", "tasks,chat", ""],
    ["src/server/chat-route.ts", "V0 V1 V2 V9", "eval", ""],
    ["src/server/features/chat.ts", "V0 V1 V2 V9", "chat", ""],
    ["src/server/features/eval.ts", "V0 V1 V2 V9", "eval", ""],
    ["src/server/features/settings.ts", "V0 V1 V2 V9", "settings", ""],
    ["src/server/features/usage.ts", "V0 V1 V2 V9", "settings", ""],
    ["src/server/features/system.ts", "V0 V1 V2 V9", "system", ""],
    ["src/eval/client.ts", "V0 V1 V2 V9", "eval", ""],
    ["src/system/client.ts", "V0 V1 V2 V9", "system", ""],
    ["src/system/server/http.ts", "V0 V1 V2 V9", "system", ""],
    ["demo/server/db/todo-repo.ts", "V0 V1 V2 V5 V9", "tasks,chat,insights,eval,system", ""],
    ["demo/server/db/database.ts", "V0 V1 V2 V5 V9", ALL, ""],
    ["demo/server/db/sqlite.ts", "V0 V1 V2 V5 V9", ALL, ""],
    ["demo/server/db/pelen-stores.ts", "V0 V1 V2 V5 V9", "chat,eval,settings", ""],
    ["demo/shared/types.ts", "V0 V1 V2 V5 V9", "tasks,chat,insights,eval,system", ""],
    ["demo/server/eval/setup.ts", "V0 V1 V2 V5 V9", "eval", ""],
    ["demo/server/app.ts", "V0 V2 V9", ALL, ""],
    ["demo/server/trpc.ts", "V0 V2 V9", ALL, ""],
    ["demo/server/main.ts", "V0 V2 V9", ALL, ""],
    ["demo/server/dev-env.ts", "V0 V2 V9", "tasks", ""],
    ["demo/server/ai/router.ts", "V0 V2 V9", ALL, ""],
    ["demo/server/security/redact.ts", "V0 V2 V9", ALL, ""],
    ["demo/server/security/origin-guard.ts", "V0 V1 V2 V9", ALL, ""],
    ["demo/server/security/tailscale.ts", "V0 V1 V2 V9", ALL, ""],
    ["demo/server/ai/actions.ts", "V0 V2 V9", "tasks,chat,insights,eval", ""],
    ["demo/server/ai/local-provider.ts", "V0 V2 V9", "tasks,chat,insights,eval", ""],
    ["demo/server/ai/tools.ts", "V0 V2 V9", "tasks,chat", ""],
    ["demo/server/artifacts/velocity-png.ts", "V0 V2 V3 V9", "insights", "insights"],
    ["demo/prompts/triage-planner.md", "V0 V2 V9", "tasks,chat,settings", ""],
    ["demo/prompts/magic-capture.md", "V0 V2 V9", "tasks,chat,eval,settings", ""],
    ["demo/prompts/daily-briefing.md", "V0 V2 V9", "insights,settings", ""],
    ["demo/src/views/TasksView.tsx", "V0 V2 V3 V9", "tasks", "tasks"],
    ["demo/src/components/ChatRenderers.tsx", "V0 V2 V3 V9", "tasks,chat", "chat"],
    ["demo/src/components/TaskDetails.tsx", "V0 V2 V3 V9", "tasks,chat,insights", "tasks,chat,insights"],
    ["demo/src/styles.css", "V0 V2 V3 V9", "tasks", ALL],
    ["demo/src/app.tsx", "V0 V2 V3 V9", ALL, ALL],
    ["demo/vite.config.ts", "V0 V2 V3 V9", ALL, ALL],
    ["demo/package.json", "V0 V2 V3 V9", ALL, ALL],
    ["demo/package-lock.json", "V0 V2 V9", "tasks", ""],
    ["tests/e2e/chat.e2e.ts", "V0 V1 V2 V9", "chat", ""],
    ["tests/e2e/fixture.ts", "V0 V1 V2 V9", ALL, ""],
    ["tests/e2e/shots.capture.ts", "V0 V1 V2 V3 V9", ALL, ALL],
    ["tests/e2e/playwright.config.ts", "V0 V1 V2 V3 V9", ALL, ALL],
    ["tests/e2e/live.capture.ts", "V0 V1", "", ""],
    ["scripts/verify-demo.mjs", "V0 V1 V2 V9", ALL, ""],
    ["scripts/lib/demo-server.mjs", "V0 V1 V2 V9", ALL, ""],
    ["scripts/lib/verification-matrix.mjs", "V0 V1 V2 V9", "tasks", ""],
    ["scripts/verify-matrix.mjs", "V0 V1", "", ""],
    ["scripts/publish-media.mjs", "V0 V1", "", ""],
    ["scripts/lib/verification-media.mjs", "V0 V1", "", ""],
    ["src/cli/index.ts", "V0 V1 V8", "", ""],
    ["templates/app/package.json", "V0 V1 V8", "", ""],
    ["package.json", "V0 V1 V8", "", ""],
    ["tsconfig.build.json", "V0 V1 V8", "", ""],
    ["scripts/build-ui.mjs", "V0 V1 V8", "", ""],
    ["scripts/lib/entry-points.mjs", "V0 V1 V8", "", ""],
    ["src/skills/data.ts", "V0 V1 V2 V9", "settings", ""],
    ["src/skills/index.ts", "V0 V1 V2 V8 V9", "settings", ""],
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
    expect(plan.journeys.join(",")).toBe(ALL);
  });

  it("classifies both sides of a rename, and deletions", () => {
    const renamed = planFor({ changes: [{ status: "renamed", oldPath: "src/ui/eval/a.tsx", path: "docs/a.md" }] });
    expect(rowsOf(renamed)).toBe("V0 V1 V2 V3 V9");
    expect(rowsOf(planFor({ changes: [{ status: "deleted", path: "src/system/client.ts" }] }))).toBe("V0 V1 V2 V9");
  });

  it.each([
    // The three tRPC routers without a caller in demo/src, then code the demo replaces or never reaches offline.
    "src/rpc/server/routers/ai-settings.ts",
    "src/rpc/server/routers/usage.ts",
    "src/rpc/server/routers/system.ts",
    "src/rpc/usage-schemas.ts",
    "src/rpc/schemas-system.ts",
    "src/ai/fs/cooldowns/file.ts",
    "src/ai/usage/memory-ledger.ts",
    "src/chat/transports/scripted.ts",
    "src/chat/server/error-map.ts",
    "src/chat/server/ai-settings-store.ts",
    "src/chat/server/sessions-handler.ts",
    "src/chat/server/stores/memory-attachments.ts",
    "src/eval/artifact-url.ts",
    "src/eval/fs/file-store.ts",
    "src/eval/server/errors.ts",
    "src/eval/server/stores/memory.ts",
    "src/eval/server/scorers/media.ts",
    "src/system/native/macos.ts",
    "src/ui/eval/eval-artifact-preview.tsx",
    "demo/server/dev.ts",
  ])("admits that no journey runs %s", (path) => {
    const plan = planFor({ changes: [modified(path)] });
    expect(rowsOf(plan)).toBe("V0 V1");
    expect(plan.journeys).toEqual([]);
    expect(plan.notes.join()).toContain("The demo does not run this code");
  });

  it.each([
    "src/chat/highlight/jsx.ts",
    "src/ui/icons/catalog.tsx",
    "src/ui/primitives/color-input.tsx",
    "src/ui/primitives/combobox.tsx",
    "src/ui/primitives/file-input.tsx",
    "src/ui/primitives/scroll-area.tsx",
    "src/ui/primitives/slider.tsx",
    "src/ui/shell/page-header.tsx",
    "src/ui/chat/tool-call-pill.tsx",
  ])("sends %s to its site preview, because no Demo Surface shows it", (path) => {
    const plan = planFor({ changes: [modified(path)] });
    expect(rowsOf(plan)).toBe("V0 V1 V6");
    expect(plan.journeys).toEqual([]);
    expect(plan.shots).toEqual([]);
    expect(plan.notes.join()).toContain("site");
  });

  it("maps demo/public/media/* and mounted media components to insights", () => {
    const mediaPlan = planFor({ changes: [modified("demo/public/media/gallery-1.webp")] });
    expect(mediaPlan.journeys).toEqual(["insights"]);
    expect(mediaPlan.shots).toEqual(["insights"]);
    const gridPlan = planFor({ changes: [modified("src/ui/media/asset-grid.tsx")] });
    expect(gridPlan.journeys).toContain("insights");
    expect(gridPlan.shots).toContain("insights");
  });

  it("asks for ad-hoc captures of what the screenshots do not open", () => {
    const notes = (path: string) => planFor({ changes: [modified(path)] }).notes.join();
    expect(notes("src/ui/chat/chat-sidebar.tsx")).toContain("open sidebar");
    expect(notes("src/ui/eval/eval-scorer-studio.tsx")).toContain("other tab");
    expect(notes("src/chat/sse.ts")).not.toContain("open sidebar");
    expect(notes("src/themes/palettes.ts")).toContain("light and matte-black");
  });

  it("records the surfaces that open the sidebar when its motion changes", () => {
    const path = "src/ui/chat/chat-sidebar.tsx";
    const plan = planFor({ changes: [modified(path)], changedLines: { [path]: ["animate-[pelen-slide-in-right_200ms]"] } });
    expect(plan.rows[4]?.surfaces).toEqual(["tasks", "eval"]);
  });

  it("does not take the loading selectors of the capture spec for motion", () => {
    const path = "tests/e2e/shots.capture.ts";
    expect(isRendered(path)).toBe(false);
    expect(rowsOf(planFor({ changes: [modified(path)], changedLines: { [path]: ['".animate-pulse"'] } }))).toBe("V0 V1 V2 V3 V9");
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
      .toBe(`npm run verify:demo -- --surface tasks,eval --shots=${ALL} --before --record`);
    expect(planFor({ changes: [modified("src/chat/sse.ts")] }).demoCommand).toBe("npm run verify:demo -- --surface chat,eval");
    expect(planFor({ changes: [modified("README.md")] }).demoCommand).toBeNull();
  });
});

describe("matrix data", () => {
  const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: repoRoot, encoding: "utf8" }).split("\0").filter(Boolean);

  it("names only files that exist, so that a rename cannot fall back to a broader rule unnoticed", () => {
    const named = PATH_RULES.flatMap((item) => [...item.paths, ...(item.except ?? [])]).filter((path) => !/\*|\/$/.test(path));
    expect(named.filter((path) => !tracked.includes(path))).toEqual([]);
  });

  it("overrides only rules that exist", () => {
    const labels = PATH_RULES.map((item) => item.label);
    expect(PATH_RULES.flatMap((item) => item.overrides ?? []).filter((label) => !labels.includes(label))).toEqual([]);
  });

  it("classifies every tracked path", () => {
    expect(tracked.filter((path) => rulesFor(path).length === 0)).toEqual([]);
  });

  it("renders all rows, their skills and the binding rules", () => {
    const section = renderMatrixSection();
    for (const row of ROWS) expect(section).toContain(`| ${row.id} | ${row.trigger} | ${row.verification} |`);
    expect(section).toContain("`npm run verify:check` must pass before review.");
    expect(section).toContain("A feature request never authorizes V7.");
    for (const id of ["V3", "V4"]) {
      expect(ROWS.find((row) => row.id === id)?.verification).toMatch(/; publish with `npm run verify:publish-media`$/);
    }
    expect(section).toContain("append-only `feat/screenshots` branch");
    expect(section).toContain("`npm run verify:publish-media -- --summary`");
    expect(SURFACES.map((surface) => surface.id).join(",")).toBe(ALL);
  });
});
