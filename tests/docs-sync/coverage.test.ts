import { describe, expect, it } from "vitest";
import { DOCS_SYNC_CONFIG, type ApiModel, type CoverageRule, type PublicExport } from "../../scripts/lib/docs-sync/index.mjs";
import { findingsOf, fixtureContext, md, pick } from "./helpers.js";

const BASELINE_PATH = DOCS_SYNC_CONFIG.baselinePath;
const ui = (names: [string, "value" | "type"][]): PublicExport[] => names.map(([name, kind]) => ({ specifier: "@pelen/kit/ui", name, kind, file: "src/ui/index.ts" }));
const UI_EXPORTS = ui([
  ["Button", "value"], ["ButtonProps", "type"], ["Card", "value"], ["CardProps", "type"], ["CardHeader", "value"], ["CardHeaderProps", "type"],
  ["ShellLink", "value"], ["ShellLinkProps", "type"], ["cn", "value"],
]);
const FANCY = ui([["Fancy", "value"], ["FancyProps", "type"]]);
const entry = (slug: string, exp: string) => ({ slug, name: exp, export: exp, category: "primitives", description: "d", usage: `<${exp} />`, propsInterface: `${exp}Props` });
const COMPONENTS = JSON.stringify([entry("button", "Button"), entry("card", "Card")], null, 2);
const api = (exports: PublicExport[] = UI_EXPORTS): ApiModel => ({
  exports: async () => exports,
  exportsOf: async (specifier) => exports.filter((e) => e.specifier === specifier),
  unionLiterals: async () => [],
});
const uiComponents = { specifier: "@pelen/kit/ui", componentsJson: "docs/components.json", skill: "skills/pelen-ui/SKILL.md" };
const baseFiles = {
  "docs/components.json": COMPONENTS,
  "skills/pelen-ui/SKILL.md": md(["Use `Button` and `Card`."]),
  [BASELINE_PATH]: JSON.stringify({ version: 1, "exports-documented": {}, "ui-components": ["ShellLink"] }, null, 2),
};
const run = (files: Record<string, string>, coverage: CoverageRule[] = [], exports?: PublicExport[]) =>
  findingsOf("coverage", fixtureContext({ ...baseFiles, ...files }, { api: api(exports), config: { coverage, uiComponents } }));

describe("coverage gate", () => {
  it("is green for the base fixture (subparts by prefix, baselined components)", async () => {
    expect(await run({})).toEqual([]);
  });

  it("requires every Chat Event in each target, honouring GLOSSARY sections", async () => {
    const rule: CoverageRule = {
      id: "chat-events", label: "Chat Event", match: "quoted", items: async () => ["delta", "media", "brand_new"],
      targets: [{ file: "skills/pelen-chat/SKILL.md" }, { file: "GLOSSARY.md", section: "### Chat Event" }],
    };
    const out = await run({
      "skills/pelen-chat/SKILL.md": md(["Events: `delta`, `media`."]),
      "GLOSSARY.md": md(["# Glossary", "", "### Chat Event", "", "One of `delta` or `brand_new`.", "", "### Other", "", "`media` appears here only."]),
    }, [rule]);
    expect(out.map(pick)).toEqual([
      { gate: "coverage", severity: "error", code: "COVERAGE_MISSING", file: "GLOSSARY.md", line: 3, column: undefined },
      { gate: "coverage", severity: "error", code: "COVERAGE_MISSING", file: "skills/pelen-chat/SKILL.md", line: undefined, column: undefined },
    ]);
    expect(out[0]!.message).toBe('Chat Event "media" (rule chat-events) is not mentioned in GLOSSARY.md § ### Chat Event.');
    expect(out[1]!.subject).toBe("chat-events:brand_new");
    expect(out[1]!.fix).toBe("mention `brand_new` in skills/pelen-chat/SKILL.md, then run `npm run skills:write`.");
  });

  it("checks range rules by first and last item and line-scoped targets", async () => {
    const chart: CoverageRule = { id: "chart-tokens", label: "Chart token", match: "token", range: true, items: async () => Array.from({ length: 9 }, (_, i) => `--chart-${i}`), targets: [{ file: "docs/themes.md" }] };
    const themes: CoverageRule = { id: "theme-ids", label: "Theme", match: "quoted", items: async () => ["tokyo-night", "new-theme"], targets: [{ file: "README.md", line: "@pelen/kit/themes/themes.css" }] };
    const out = await run({
      "docs/themes.md": md(["`--chart-0` through `--chart-7`."]),
      "README.md": md(["| `@pelen/kit/themes/themes.css` | `tokyo-night` |", "`new-theme` elsewhere"]),
    }, [chart, themes]);
    expect(out.map((f) => [f.file, f.line, f.subject])).toEqual([
      ["README.md", 1, "theme-ids:new-theme"],
      ["docs/themes.md", undefined, "chart-tokens:--chart-8"],
    ]);
  });

  it("flags a new UI component with Props and no components.json entry", async () => {
    const out = await run({ [BASELINE_PATH]: JSON.stringify({ version: 1, "exports-documented": {}, "ui-components": ["ShellLink", "Removed"] }, null, 2) }, [], [...UI_EXPORTS, ...FANCY]);
    expect(out.map((f) => [f.code, f.subject])).toEqual([
      ["UI_COMPONENT_UNLISTED", "ui-components::Fancy"],
      ["BASELINE_STALE", "ui-components::Removed"],
    ]);
  });

  it("flags components.json entries that are not exported or not in the pelen-ui skill", async () => {
    const withGhost = JSON.stringify([entry("button", "Button"), entry("card", "Card"), entry("ghost", "Ghost")], null, 2);
    const out = await run({ "docs/components.json": withGhost, "skills/pelen-ui/SKILL.md": md(["Use `Button`, `Ghost`."]) });
    expect(out.map((f) => [f.code, f.file, f.line])).toEqual([
      ["COMPONENT_EXPORT_MISSING", "docs/components.json", 23],
      ["COMPONENT_EXPORT_MISSING", "docs/components.json", 27],
      ["COVERAGE_MISSING", "skills/pelen-ui/SKILL.md", undefined],
    ]);
    expect(out[2]!.subject).toBe("ui-skill:Card");
  });
});

describe("coverage gate UI specifier exports", { timeout: 30_000 }, () => {
  it("uses undeduped per-specifier ui exports so a cross-Entry-Point re-export is not a false COMPONENT_EXPORT_MISSING (H8)", async () => {
    const files = {
      "__fixtures__/dist/chat/index.d.ts": "export declare function useThing(): void;\n",
      "__fixtures__/dist/ui/index.d.ts": [
        'export * from "../chat/index.js";',
        "export declare function Widget(): void;",
        "export type WidgetProps = { a: string };",
        "",
      ].join("\n"),
      "docs/components.json": JSON.stringify(
        [{ slug: "use-thing", name: "useThing", export: "useThing", category: "primitives", description: "d", usage: "useThing()" }],
        null,
        2,
      ),
      "skills/pelen-ui/SKILL.md": md(["Use `useThing`."]),
    };
    const packageJson = {
      exports: {
        "./chat": { types: "./__fixtures__/dist/chat/index.d.ts" },
        "./ui": { types: "./__fixtures__/dist/ui/index.d.ts" },
      },
    };
    const out = await findingsOf(
      "coverage",
      fixtureContext(files, { packageJson, config: { coverage: [], uiComponents } }),
    );
    expect(out.map((f) => [f.code, f.subject])).toEqual([["UI_COMPONENT_UNLISTED", "ui-components::Widget"]]);
  });
});
