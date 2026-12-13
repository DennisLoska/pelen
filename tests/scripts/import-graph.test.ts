import { readdirSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as ts from "typescript";
import { describe, expect, it } from "vitest";
import {
  extractModuleSpecifiers,
  hasNodeTypesReference,
  isBuiltinSpecifier,
  resolveExportTarget,
  walkImportGraph,
} from "../../scripts/lib/import-graph.mjs";

const reader = (files: Record<string, string>) => (url: string): string => {
  const text = files[url];
  if (text === undefined) throw new Error(`missing ${url}`);
  return text;
};
const base = "file:///pkg/dist/";

function collectAstModuleSpecifiers(file: string, source: string): Set<string> {
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
  const specifiers = new Set<string>();

  function visit(node: ts.Node): void {
    let specifier: ts.Node | undefined;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      specifier = node.moduleSpecifier;
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      specifier = node.arguments[0];
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      // The extractor's DYNAMIC pattern also matches import("x") in declaration types.
      specifier = node.argument.literal;
    }
    if (specifier && ts.isStringLiteralLike(specifier)) specifiers.add(specifier.text);
    ts.forEachChild(node, visit);
  }

  visit(parsed);
  return specifiers;
}

describe("extractModuleSpecifiers", () => {
  it("agrees with the TypeScript AST for every emitted module", { timeout: 30_000 }, () => {
    const root = resolve(import.meta.dirname, "../..");
    const files = readdirSync(join(root, "dist"), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.(?:jsx?|[mc]js|d\.[mc]?ts)$/.test(entry.name));
    expect(files.length, "emitted modules in dist/ after npm run build").toBeGreaterThan(50);

    for (const entry of files) {
      const file = join(entry.parentPath, entry.name);
      const source = readFileSync(file, "utf8");
      expect.soft(new Set(extractModuleSpecifiers(source)), relative(root, file))
        .toEqual(collectAstModuleSpecifiers(file, source));
    }
  });

  it("finds static, re-export, side-effect, multiline and dynamic imports", () => {
    const source = [
      'import { a } from "./a.js";',
      'import * as b from "./b.js";',
      'import c, { d } from "openai";',
      'export * from "./e.js";',
      'export { f } from "./f.js";',
      'export * as g from "./g.js";',
      'import "./side.js";',
      "import {",
      "  h,",
      "  i,",
      '} from "./multi.js";',
      'const lazy = () => import("./lazy.js");',
    ].join("\n");
    expect(extractModuleSpecifiers(source)).toEqual([
      "./a.js", "./b.js", "openai", "./e.js", "./f.js", "./g.js", "./multi.js", "./side.js", "./lazy.js",
    ]);
  });

  it("ignores JSDoc examples, comments and escaped string contents", () => {
    const source = [
      "/**",
      " * @example",
      ' * import { openCodeAuthFile } from "@pelen/kit/ai/fs";',
      ' * const x = await import("node:fs");',
      " */",
      '// import { y } from "node:os";',
      'export const doc = "import { z } from \\"node:path\\"; import(\\"node:fs\\")";',
    ].join("\n");
    expect(extractModuleSpecifiers(source)).toEqual([]);
  });
});

describe("helpers", () => {
  it("detects reference types=node in declarations", () => {
    expect(hasNodeTypesReference('/// <reference types="node" />\nexport {};')).toBe(true);
    expect(hasNodeTypesReference('/// <reference lib="dom" />\nexport {};')).toBe(false);
  });

  it("classifies built-ins", () => {
    for (const s of ["node:fs", "fs", "fs/promises", "bun:sqlite"]) expect(isBuiltinSpecifier(s, builtinModules), s).toBe(true);
    for (const s of ["openai", "fsx", "./fs.js", "@pelen/kit/ai"]) expect(isBuiltinSpecifier(s, builtinModules), s).toBe(false);
  });

  it("resolves package exports for condition lists", () => {
    const exportsField = {
      ".": { types: "./dist/index.d.ts", import: "./dist/index.js" },
      "./ui": { types: "./dist/ui/index.d.ts", solid: "./dist/ui/index.jsx", import: "./dist/ui/index.js" },
      "./css": "./dist/x.css",
      "./nested": { import: { types: "./n.d.ts", default: "./n.js" } },
    };
    expect(resolveExportTarget(exportsField, ".", ["import", "default"])).toBe("./dist/index.js");
    expect(resolveExportTarget(exportsField, "./ui", ["import", "default"])).toBe("./dist/ui/index.js");
    expect(resolveExportTarget(exportsField, "./ui", ["types"])).toBe("./dist/ui/index.d.ts");
    expect(resolveExportTarget(exportsField, "./css", ["import"])).toBe("./dist/x.css");
    expect(resolveExportTarget(exportsField, "./nested", ["import", "default"])).toBe("./n.js");
    expect(resolveExportTarget(exportsField, "./missing", ["import"])).toBeUndefined();
  });
});

describe("walkImportGraph", () => {
  it("follows relative imports, stops at allowed packages and reports built-ins with their importer", () => {
    const files = {
      [`${base}index.js`]: 'export * from "./a.js";\nimport "openai";\nimport "zod/v4";',
      [`${base}a.js`]: 'import { b } from "./b.js";\nexport const a = b;',
      [`${base}b.js`]: 'import { readFile } from "node:fs/promises";\nimport "./a.js";\nexport const b = readFile;',
    };
    const result = walkImportGraph({
      entries: [`${base}index.js`],
      readText: reader(files),
      resolveBare: () => undefined,
      builtins: builtinModules,
      stopPackages: ["openai", "zod"],
    });
    expect(result.files).toEqual([`${base}index.js`, `${base}a.js`, `${base}b.js`]);
    expect(result.violations).toEqual([{ from: `${base}b.js`, specifier: "node:fs/promises", reason: "builtin" }]);
  });

  it("reports unresolved bare packages and resolves self-references", () => {
    const files = {
      [`${base}index.js`]: 'import "left-pad";\nimport "@pelen/kit/themes";',
      [`${base}themes/index.js`]: "export const t = 1;",
    };
    const result = walkImportGraph({
      entries: [`${base}index.js`],
      readText: reader(files),
      resolveBare: (specifier: string) => (specifier === "@pelen/kit/themes" ? `${base}themes/index.js` : undefined),
      builtins: builtinModules,
      stopPackages: [],
    });
    expect(result.files).toContain(`${base}themes/index.js`);
    expect(result.violations).toEqual([{ from: `${base}index.js`, specifier: "left-pad", reason: "unresolved" }]);
  });

  it("maps .js to .d.ts and flags node type references in dts mode", () => {
    const files = {
      [`${base}index.d.ts`]: 'export * from "./a.js";',
      [`${base}a.d.ts`]: '/// <reference types="node" />\nexport type A = import("node:fs").Stats;',
    };
    const result = walkImportGraph({
      entries: [`${base}index.d.ts`], readText: reader(files), resolveBare: () => undefined, builtins: builtinModules, stopPackages: [], dts: true,
    });
    expect(result.violations).toEqual([
      { from: `${base}a.d.ts`, specifier: "node", reason: "node-types-reference" },
      { from: `${base}a.d.ts`, specifier: "node:fs", reason: "builtin" },
    ]);
  });

  it("fails on the shared node-leak canary fixture", () => {
    const entry = pathToFileURL(resolve(import.meta.dirname, "../fixtures/node-leak/index.js")).href;
    const result = walkImportGraph({
      entries: [entry],
      readText: (url: string) => readFileSync(fileURLToPath(url), "utf8"),
      resolveBare: () => undefined,
      builtins: builtinModules,
      stopPackages: [],
    });
    expect(result.violations.map((violation) => violation.specifier)).toEqual(["node:fs"]);
  });
});

describe("hardening", () => {
  it("never treats bare names of prefix-only built-ins as built-ins", () => {
    const prefixOnly = ["node:sqlite", "node:test", "node:test/reporters", "node:sea", "node:ffi"];
    const builtins = ["fs", ...prefixOnly];
    for (const s of ["sqlite", "test", "test/reporters", "sea", "ffi"]) expect(isBuiltinSpecifier(s, builtins), s).toBe(false);
    for (const s of prefixOnly) expect(isBuiltinSpecifier(s, builtins), s).toBe(true);
    expect(isBuiltinSpecifier("fs", builtins)).toBe(true);
  });

  it("maps .mjs/.cjs to .d.mts/.d.cts and reports unreadable files", () => {
    const files = {
      [`${base}index.d.ts`]: 'export * from "./a.mjs";\nexport * from "./b.cjs";\nexport * from "./gone.js";',
      [`${base}a.d.mts`]: "export {};",
      [`${base}b.d.cts`]: "export {};",
    };
    const result = walkImportGraph({
      entries: [`${base}index.d.ts`], readText: reader(files), resolveBare: () => undefined, builtins: builtinModules, stopPackages: [], dts: true,
    });
    expect(result.files).toEqual([`${base}index.d.ts`, `${base}a.d.mts`, `${base}b.d.cts`]);
    expect(result.violations).toEqual([{ from: `${base}index.d.ts`, specifier: "./gone.js", reason: "unreadable" }]);
  });

  it("matches type-only and namespace re-exports in declarations", () => {
    const source = ['import type { A } from "./a.js";', 'export type * from "./b.js";', 'export type { C } from "node:fs";'].join("\n");
    expect(extractModuleSpecifiers(source)).toEqual(["./a.js", "./b.js", "node:fs"]);
  });
});

describe("extraction hardening", () => {
  it("extracts dynamic imports after closed block comments", () => {
    const source = [
      '/* lazy */ const load = () => import("node:fs");',
      '/* a */ /* b */ await import("node:os");',
    ].join("\n");
    expect(extractModuleSpecifiers(source)).toEqual(["node:fs", "node:os"]);
  });

  it("extracts static and side-effect imports after closed block comments", () => {
    const source = [
      '/* static */ import { readFile } from "node:fs";',
      '/* side effect */ import "node:os";',
    ].join("\n");
    expect(extractModuleSpecifiers(source)).toEqual(["node:fs", "node:os"]);
  });

  it("ignores imports inside line and block comments", () => {
    const source = [
      '/* import("node:fs") */',
      '// import("node:fs")',
      '/*\n * import("node:fs")\n */',
      'const value = 0; /* import("node:fs") */',
      'const another = 1; // import("node:fs")',
      '/*\nimport("node:fs");\nimport "node:os";\nexport * from "node:path";\n*/',
    ].join("\n");
    expect(extractModuleSpecifiers(source)).toEqual([]);
  });

  it("preserves comment markers in quoted strings", () => {
    const source = [
      'const marker = "/*"; const load = () => import("node:fs");',
      'const url = "https://example.test"; await import("node:os");',
      'const remote = import("https://example.test/*");',
    ].join("\n");
    expect(extractModuleSpecifiers(source)).toEqual(["node:fs", "node:os", "https://example.test/*"]);
  });

  it("keeps imports after a regular expression with an escaped slash", () => {
    const source = [
      String.raw`const slashes = /\/*/;`,
      'const load = () => import("node:fs");',
      "/* end */",
    ].join("\n");
    expect(extractModuleSpecifiers(source)).toEqual(["node:fs"]);
  });

  it.each([
    ["block comment marker in a regex", 'const re = /[/*]/;\nimport("node:fs");\n/* end */', "node:fs"],
    ["line comment marker in a regex", 'const re = /[//]/; import("node:os");', "node:os"],
    ["quote in a regex", 'const q = /"/;\nconst s = "/*";\nimport("node:path");\n/* end */', "node:path"],
    ["regex and string on one line", 'const q = /"/; const s = "/*";\nimport("node:path");\n/* end */', "node:path"],
    ["nested template", 'const t = `a ${`/*`} b`;\nimport("node:fs");\n/* end */', "node:fs"],
    ["chained division", 'const x = a / b / c; /* comment */ import("node:crypto");', "node:crypto"],
    ["regex after return", 'return /[/]/; import("node:fs"); /* end */', "node:fs"],
  ])("keeps a live import after %s", (_name, source, specifier) => {
    expect(extractModuleSpecifiers(source)).toEqual([specifier]);
  });

  it("keeps a line-anchored re-export after a regex", () => {
    const source = 'const test = () => /[/*]/;\nexport * from "node:fs";\n/* end */';
    expect(extractModuleSpecifiers(source)).toEqual(["node:fs"]);
  });

  it("preserves line breaks in comments before re-exports", () => {
    const source = 'const n = 1; /* start\nend */ export * from "node:fs";';
    expect(extractModuleSpecifiers(source)).toEqual(["node:fs"]);
  });

  it("strips comments inside template expressions while preserving nested literals and imports", () => {
    const source = [
      'const t = `a ${{ key: `nested ${/[/*]/.test("}")}` }.key} b ${',
      '  /* } import("node:os") */ import("node:fs") // } import("node:path")',
      '}`;',
      'export * from "node:crypto";',
    ].join("\n");
    expect(extractModuleSpecifiers(source)).toEqual(["node:crypto", "node:fs"]);
  });

  it("distinguishes division before a comment from a regex following division", () => {
    const source = [
      'const x = n++ / 2; /* import("node:path") */',
      'const y = f() / /[//]/.test(s); import("node:fs");',
    ].join("\n");
    expect(extractModuleSpecifiers(source)).toEqual(["node:fs"]);
  });

  it("ignores closing braces inside comments within import/export braces", () => {
    const source = [
      'import { a /* } */, b } from "./a.js";',
      "export {",
      "  c, // }",
      "  /* } from \"./decoy.js\" */",
      "  d,",
      '} from "./b.js";',
      'import e, { f /* } */ } from "./c.js";',
    ].join("\n");
    expect(extractModuleSpecifiers(source)).toEqual(["./a.js", "./b.js", "./c.js"]);
  });

  it.each([
    ["specifier on a following line", 'const m = import(\n  "node:fs"\n);'],
    ["leading block comment", 'const m = import(/* @vite-ignore */ "node:fs");'],
    ["trailing block comment", 'const m = import("node:fs" /* why */);'],
    ["import attributes", 'const m = import("node:fs", { with: { type: "json" } });'],
    ["multiline import attributes", 'const m = import(\n  "node:fs",\n  { with: { type: "json" } }\n);'],
    ["substitution-free template literal", "const m = import(`node:fs`);"],
    ["single quotes", "const m = import('node:fs');"],
  ])("extracts dynamic import with %s", (_name, source) => {
    expect(extractModuleSpecifiers(source)).toEqual(["node:fs"]);
  });

  it("ignores template literals with substitutions and commented dynamic imports", () => {
    const source = [
      "const a = import(`node:${name}`);",
      "const b = import(`./${dir}/x.js`);",
      "/**",
      " * const c = await import(",
      ' *   "node:fs"',
      " * );",
      " */",
      '// const d = import(\n"node:os");',
    ].join("\n");
    expect(extractModuleSpecifiers(source)).toEqual([]);
  });

  it("reports dynamic import forms in dts mode", () => {
    const files = {
      [`${base}index.d.ts`]: [
        'export type A = import(\n  "node:fs"\n).Stats;',
        'export type B = import(/* c */ "node:os").CpuInfo;',
        'export type C = import("node:path", { with: { "resolution-mode": "import" } }).ParsedPath;',
        "export type D = import(`node:url`).URL;",
      ].join("\n"),
    };
    const result = walkImportGraph({
      entries: [`${base}index.d.ts`], readText: reader(files), resolveBare: () => undefined, builtins: builtinModules, stopPackages: [], dts: true,
    });
    expect(result.violations.map((violation) => violation.specifier)).toEqual(["node:fs", "node:os", "node:path", "node:url"]);
    expect(result.violations.every((violation) => violation.from === `${base}index.d.ts` && violation.reason === "builtin")).toBe(true);
  });
});

describe("violation provenance", () => {
  it("reports unreadable relative imports with their importer and original specifier", () => {
    const files = { [`${base}index.js`]: 'import { a } from "./lib/a.js";\nexport * from "./gone.js";', [`${base}lib/a.js`]: 'import "../missing.js";' };
    const result = walkImportGraph({
      entries: [`${base}index.js`, `${base}entry-gone.js`], readText: reader(files), resolveBare: () => undefined, builtins: builtinModules, stopPackages: [],
    });
    expect(result.violations).toEqual([
      { from: `${base}entry-gone.js`, specifier: `${base}entry-gone.js`, reason: "unreadable" },
      { from: `${base}index.js`, specifier: "./gone.js", reason: "unreadable" },
      { from: `${base}lib/a.js`, specifier: "../missing.js", reason: "unreadable" },
    ]);
  });

  it("reports unreadable resolved bare specifiers with their importer", () => {
    const files = { [`${base}index.js`]: 'import "@pelen/kit/themes";' };
    const result = walkImportGraph({
      entries: [`${base}index.js`], readText: reader(files), resolveBare: () => `${base}themes/index.js`, builtins: builtinModules, stopPackages: [],
    });
    expect(result.violations).toEqual([{ from: `${base}index.js`, specifier: "@pelen/kit/themes", reason: "unreadable" }]);
  });

  it("reports a throwing resolveBare as unresolved and keeps walking", () => {
    const files = {
      [`${base}index.js`]: 'import "left-pad";\nimport "./a.js";',
      [`${base}a.js`]: 'import "node:fs";',
    };
    const result = walkImportGraph({
      entries: [`${base}index.js`],
      readText: reader(files),
      resolveBare: (specifier: string) => {
        throw new Error(`Cannot find module '${specifier}'`);
      },
      builtins: builtinModules,
      stopPackages: [],
    });
    expect(result.files).toEqual([`${base}index.js`, `${base}a.js`]);
    expect(result.violations).toEqual([
      { from: `${base}index.js`, specifier: "left-pad", reason: "unresolved" },
      { from: `${base}a.js`, specifier: "node:fs", reason: "builtin" },
    ]);
  });
});
