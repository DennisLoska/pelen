import { describe, expect, it } from "vitest";
import { markdown } from "../../scripts/lib/docs-sync/index.mjs";
import { findingsOf, fixtureContext, md, pick } from "./helpers.js";

const ep = (dir: string) => ({ types: `./dist/${dir}index.d.ts`, import: `./dist/${dir}index.js` });
const EXPORTS = {
  ".": ep(""), "./ai": ep("ai/"), "./system": ep("system/"), "./system/server": ep("system/server/"),
  "./themes/themes.css": "./dist/themes/themes.css", "./package.json": "./package.json",
};
const SITES = [
  { file: "README.md", heading: "## Entry Points", require: ["ts", "css"] as const },
  { file: "GLOSSARY.md", heading: "### Entry Point", require: ["ts"] as const },
];
const README = md([
  "# pelen", "", "## Entry Points", "", "| Specifier | Use |", "| --- | --- |", "| `@pelen/kit` | root |", "| `@pelen/kit/ai` | router |",
  "| `@pelen/kit/system` / `@pelen/kit/system/server` | telemetry |", "| `@pelen/kit/themes/themes.css` | CSS |", "", "## License",
]);
const GLOSSARY = md(["# Glossary", "", "### Entry Point", "", "One of `@pelen/kit`, `@pelen/kit/ai`, `@pelen/kit/system`, `@pelen/kit/system/server`.", "", "### Other"]);
const corpus = [markdown({ id: "root", globs: ["README.md", "GLOSSARY.md", "docs/**/*.md"] })];
const check = (files: Record<string, string>, exports: Record<string, unknown> = EXPORTS) =>
  findingsOf("entry-points", fixtureContext({ "README.md": README, "GLOSSARY.md": GLOSSARY, ...files }, { packageJson: { exports }, config: { entryPointSites: SITES, corpus } }));

describe("entry-points gate", () => {
  it("passes when every site lists every Entry Point (merged rows count)", async () => {
    expect(await check({})).toEqual([]);
  });

  it("names every site when package.json#exports gains an Entry Point", async () => {
    const out = await check({}, { ...EXPORTS, "./testing": ep("testing/") });
    expect(out.map(pick)).toEqual([
      { gate: "entry-points", severity: "error", code: "ENTRY_POINT_MISSING", file: "GLOSSARY.md", line: 3, column: undefined },
      { gate: "entry-points", severity: "error", code: "ENTRY_POINT_MISSING", file: "README.md", line: 3, column: undefined },
    ]);
    expect(out[1]!.message).toBe('`@pelen/kit/testing` (package.json#exports "./testing") is not listed in README.md § ## Entry Points.');
    expect(out[1]!.fix).toBe('add `@pelen/kit/testing` (in backticks) to the "## Entry Points" section of README.md.');
  });

  it("requires CSS subpaths only where configured", async () => {
    const out = await check({}, { ...EXPORTS, "./ui/tailwind.css": "./dist/ui/tailwind.css" });
    expect(out.map((f) => [f.code, f.file])).toEqual([["ENTRY_POINT_MISSING", "README.md"]]);
  });

  it("flags stale specifiers but not globs, package.json or punctuation", async () => {
    const out = await check({
      "docs/a.md": md([
        "Import `@pelen/kit/old` here.",
        "Never deep-import `@pelen/kit/dist/*` or other `@pelen/kit/*` paths.",
        "Read @pelen/kit/package.json and `@pelen/kit/ai`. Then @pelen/kit/ai.",
      ]),
    });
    expect(out.map(pick)).toEqual([{ gate: "entry-points", severity: "error", code: "ENTRY_POINT_STALE", file: "docs/a.md", line: 1, column: 9 }]);
    expect(out[0]!.message).toBe("`@pelen/kit/old` is not an Entry Point in package.json#exports.");
  });

  it("reports a missing site heading and honours ignore markers", async () => {
    expect((await check({ "GLOSSARY.md": md(["# Glossary"]) })).map((f) => [f.code, f.file])).toEqual([["ENTRY_POINT_SITE_MISSING", "GLOSSARY.md"]]);
    expect(await check({ "docs/a.md": md(["<!-- docs-check-ignore entry-points: historical changelog -->", "`@pelen/kit/old`"]) })).toEqual([]);
  });

  it("ignores @pelen/kit matches inside node_modules paths (H3)", async () => {
    expect(
      await check({
        "docs/a.md": md([
          "Installed at node_modules/@pelen/kit/old/index.js on disk.",
          "Vendored copy: node_modules/@pelen/kit/dist/llms.txt",
        ]),
      }),
    ).toEqual([]);
  });
});
