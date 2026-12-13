import { readFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadApiModel } from "../../scripts/lib/api-model.mjs";
import {
  collectExamples,
  compileExamples,
  compileVirtualModules,
  isAllowedExampleImport,
} from "../../scripts/lib/check-examples.mjs";
import { formatViolation } from "../../scripts/lib/doc-rules.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const fixtureRoot = resolve(repoRoot, "tests/fixtures/api-model");
const model = loadApiModel({ packageRoot: fixtureRoot });
const units = collectExamples(model);
const violations = compileExamples(units, { packageRoot: fixtureRoot });

describe("Doc Example compilation on the fixture package", { timeout: 30_000 }, () => {
  it("creates one virtual module per fenced ts/tsx block", () => {
    const names = units.map((u) => relative(fixtureRoot, u.fileName));
    expect(names).toContain(join("__api_examples__", "core", "createWidget.1.1.ts"));
    expect(names).toContain(join("__api_examples__", "ui", "Panel.1.1.tsx"));
    expect(names.some((n) => n.includes("badExampleFence"))).toBe(false);
    expect(units.every((u) => u.specifier !== "@fixture/kit")).toBe(true);
  });

  it("allows only public package, solid-js, zod, @trpc and node: imports", () => {
    for (const ok of ["@fixture/kit", "@fixture/kit/ui", "solid-js", "solid-js/web", "zod", "@trpc/server", "node:fs"]) {
      expect(isAllowedExampleImport(ok, "@fixture/kit"), ok).toBe(true);
    }
    for (const bad of ["lodash", "../src/core", "@fixture/kitchen", "fs"]) {
      expect(isAllowedExampleImport(bad, "@fixture/kit"), bad).toBe(false);
    }
  });

  it("reports compile errors in the shared format, mapped to the d.ts line", () => {
    const lines = readFileSync(resolve(fixtureRoot, "lib/core/bad.d.ts"), "utf8").split("\n");
    const line = lines.findIndex((l) => l.includes("badExampleCompile(1);")) + 1;
    expect(violations.map(formatViolation)).toContain(
      `@fixture/kit/core#badExampleCompile example 1:2 TS2554: Expected 0 arguments, but got 1. (lib/core/bad.d.ts:${line})`,
    );
    expect(violations.find((v) => v.symbol === "badExampleCompile")?.rule).toBe("example-compiles");
  });

  it("rejects foreign imports without compiling the unit", () => {
    const own = violations.filter((v) => v.symbol === "badExampleImport");
    expect(own.map((v) => [v.rule, v.message])).toEqual([
      ["example-import", 'example 1:1 imports "lodash" (allowed: @fixture/kit*, solid-js*, zod, @trpc/*, node:*)'],
    ]);
  });

  it("compiles every other fixture example cleanly", () => {
    const others = violations.filter((v) => v.symbol !== "badExampleCompile" && v.symbol !== "badExampleImport");
    expect(others.map(formatViolation)).toEqual([]);
  });

  it("exposes a generic virtual-module compiler", () => {
    const fileName = resolve(fixtureRoot, "__virtual__/a.ts");
    const diagnostics = compileVirtualModules(
      [{ fileName, source: 'import { double } from "@fixture/kit/extra";\nconst s: string = double(2);\nexport {};\n' }],
      { packageRoot: fixtureRoot },
    );
    expect(diagnostics).toEqual([
      { fileName, line: 2, column: 7, code: 2322, message: "Type 'number' is not assignable to type 'string'." },
    ]);
  });
});

describe("Doc Example compiler hardening (T1c fix 2)", { timeout: 30_000 }, () => {
  const examplesRoot = resolve(repoRoot, "tests/fixtures/api-model/review/examples");
  const examplesModel = loadApiModel({ packageRoot: examplesRoot });
  const exampleUnits = collectExamples(examplesModel);
  let compiled: ReturnType<typeof compileExamples> | undefined;
  const compile = () => (compiled ??= compileExamples(exampleUnits, { packageRoot: examplesRoot }));
  const of = (symbol: string, member?: string) =>
    compile().filter((v) => v.symbol === symbol && v.member === member);
  const codes = (symbol: string, member?: string) =>
    of(symbol, member).map((v) => `${v.rule} ${v.detail} ${/TS\d+/.exec(v.message)?.[0] ?? ""}`.trim());
  const srcLines = readFileSync(resolve(examplesRoot, "src/index.ts"), "utf8").split("\n");
  const dtsLines = readFileSync(resolve(examplesRoot, "lib/index.d.ts"), "utf8").split("\n");
  const lineOf = (lines: string[], needle: string) => lines.findIndex((l) => l.includes(needle)) + 1;

  it("compiles exports whose names differ only in casing (finding 1)", () => {
    expect(compile).not.toThrow();
    expect(codes("ToolResult")).toEqual(["example-compiles 1.1 TS2322"]);
    expect(codes("toolResult")).toEqual(["example-compiles 1.1 TS2322"]);
  });

  it("gives every unit a file name that is unique ignoring case and never a declaration file (findings 1, 3)", () => {
    const names = exampleUnits.map((u) => u.fileName.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
    expect(exampleUnits.filter((u) => /\.d\./.test(basename(u.fileName)))).toEqual([]);
  });

  it("type-checks examples of a member named `d` and of members whose sanitized names collide (finding 3)", () => {
    expect(codes("PathCommands", "d")).toEqual(["example-compiles 1.1 TS2322"]);
    expect(codes("PathCommands", "x y")).toEqual(["example-compiles 1.1 TS2322"]);
    expect(codes("PathCommands", "x_y")).toEqual(["example-compiles 1.1 TS2322"]);
  });

  it("declares the package's CSS exports, but a misspelled stylesheet still fails (finding 2)", () => {
    expect(codes("stylesheet")).toEqual(["example-compiles 2.1 TS2882"]);
    const real = compileVirtualModules(
      [{ fileName: resolve(fixtureRoot, "__virtual__/css.ts"), source: 'import "@fixture/kit/core/styles.css";\nexport {};\n' }],
      { packageRoot: fixtureRoot },
    );
    expect(real).toEqual([]);
  });

  it("rejects `declare global` and `declare module` instead of leaking them into other examples (finding 4)", () => {
    const augmenting = of("augmenting");
    expect(augmenting.map((v) => [v.rule, v.detail, v.message])).toEqual([
      ["example-compiles", "1.1", expect.stringMatching(/^example 1:1 .*declare global/)],
      ["example-compiles", "2.1", expect.stringMatching(/^example 2:1 .*declare module/)],
    ]);
    expect(augmenting[0]!.location.line).toBe(lineOf(dtsLines, "declare global {"));
    expect(codes("leakReader")).toEqual(["example-compiles 1.1 TS2339", "example-compiles 1.1 TS2339"]);
  });

  it("requires `import type` for type-only imports like a verbatimModuleSyntax consumer (finding 5)", () => {
    expect(codes("verbatimImport")).toEqual(["example-compiles 1.1 TS1484"]);
  });

  it("maps the src line through line comments between the doc comment and the declaration (finding 6)", () => {
    const [mapped] = of("mapped");
    expect(mapped?.location).toEqual({
      dts: "lib/index.d.ts",
      line: lineOf(dtsLines, "const mappedThroughComments"),
      src: "src/index.ts",
      srcLine: lineOf(srcLines, "const mappedThroughComments"),
    });
    // Unchanged for declarations without comments in between.
    const [upper] = of("ToolResult");
    expect(upper?.location.srcLine).toBe(lineOf(srcLines, "const caseUpper"));
    const [memberD] = of("PathCommands", "d");
    expect(memberD?.location.srcLine).toBe(lineOf(srcLines, "const memberD"));
  });

  it("resolves relative imports between virtual modules (finding 9)", () => {
    const dir = resolve(fixtureRoot, "__virtual__/rel");
    const diagnostics = compileVirtualModules(
      [
        { fileName: join(dir, "m1.ts"), source: "export const one = 1;\n" },
        { fileName: join(dir, "nested/m3.ts"), source: 'export const three = "3";\n' },
        {
          fileName: join(dir, "m2.ts"),
          source: 'import { one } from "./m1.js";\nimport { three } from "./nested/m3.js";\nexport const two: string = one;\nexport const t: string = three;\n',
        },
      ],
      { packageRoot: fixtureRoot },
    );
    expect(diagnostics).toEqual([
      { fileName: join(dir, "m2.ts"), line: 3, column: 14, code: 2322, message: "Type 'number' is not assignable to type 'string'." },
    ]);
  });
});

describe("Doc Example import checks", { timeout: 30_000 }, () => {
  const rejected = [
    ["relative require", 'const { pelen } = require("../../src/ai/index.js");', /use ESM import.*@pelen\/kit/],
    ["public require", 'const mod = require("@pelen/kit/ai");', /use ESM import.*@pelen\/kit/],
    ["computed require argument", 'const p = "@pelen/kit/ai"; require(p);', /use ESM import.*@pelen\/kit/],
    ["property require", 'globalThis.require("@pelen/kit/ai");', /use ESM import.*@pelen\/kit/],
    ["parenthesized require", '(require)("../../src/ai/index.js");', /use ESM import.*@pelen\/kit/],
    ["comma expression require", '(0, require)("../../src/ai/index.js");', /use ESM import.*@pelen\/kit/],
    ["element access require", 'globalThis["require"]("../../src/ai/index.js");', /use ESM import.*@pelen\/kit/],
    ["createRequire", 'import { createRequire } from "node:module"; createRequire(import.meta.url);', /use ESM import.*@pelen\/kit/],
    ["import equals require", 'import mod = require("@pelen/kit/ai");', /use ESM import.*@pelen\/kit/],
    ["computed dynamic import", 'const p = "../private"; await import(p);', /static string literal/],
    ["dynamic import with options", 'await import("@pelen/kit/ai", {});', /static string literal/],
    ["relative dynamic import", 'await import("../private");', /imports "\.\.\/private"/],
  ] as const;
  const examples = [...rejected, ["public dynamic import", 'await import("@pelen/kit/ai");'] as const];
  let compiled: ReturnType<typeof compileExamples> | undefined;
  const diagnostics = (name: string) => {
    compiled ??= compileExamples(examples.map(([symbol, code], index) => ({
      code,
      symbol,
      fileName: resolve(repoRoot, `__api_examples__/import-check-${index}.ts`),
      specifier: "@pelen/kit/ai",
      lang: "ts",
      exampleIndex: 1,
      blockIndex: 1,
      location: { dts: "dist/ai/index.d.ts", line: 42 },
    })), { packageRoot: repoRoot });
    return compiled.filter((violation) => violation.symbol === name);
  };

  it.each(rejected)("rejects %s before compiling", (name, _code, message) => {
    expect(diagnostics(name)).toMatchObject([
      { rule: "example-import", message: expect.stringMatching(message), location: { line: 42 } },
    ]);
  });

  it("compiles a public string-literal dynamic import", () => {
    expect(diagnostics("public dynamic import")).toEqual([]);
  });
});

describe("Doc Examples of the real @pelen/kit package", { timeout: 60_000 }, () => {
  it("all compile against the published types", () => {
    const real = loadApiModel({ packageRoot: repoRoot });
    expect(compileExamples(collectExamples(real), { packageRoot: repoRoot }).map(formatViolation)).toEqual([]);
  }, 60_000);
});
