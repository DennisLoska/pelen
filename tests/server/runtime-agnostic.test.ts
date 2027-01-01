import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { hostImportGuard } from "../../scripts/lib/entry-points.mjs";

const dist = resolve(dirname(fileURLToPath(import.meta.url)), "../../dist");

interface Specifiers {
  /** Statically resolvable specifiers (string or no-substitution template literals). */
  literal: string[];
  /** Source text of every `import()` / `import("x")` type argument that is not a plain literal. */
  computed: string[];
}

/**
 * Collects module specifiers of a dist `.js` or `.d.ts` file: import/export declarations, dynamic
 * `import()` (string or no-substitution template; anything else is reported as `computed`), and
 * `import("x")` type nodes. Mirrors `tests/boundaries.test.ts`.
 */
function specifiersOfSource(fileName: string, content: string): Specifiers {
  const src = ts.createSourceFile(fileName, content, ts.ScriptTarget.Latest, true);
  const literal: string[] = [];
  const computed: string[] = [];
  const visit = (n: ts.Node) => {
    if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) literal.push(n.moduleSpecifier.text);
    if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const arg = n.arguments[0];
      if (arg && (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg))) literal.push(arg.text);
      else computed.push(arg ? arg.getText(src) : "<missing>");
    }
    if (ts.isImportTypeNode(n)) {
      if (ts.isLiteralTypeNode(n.argument) && ts.isStringLiteral(n.argument.literal)) literal.push(n.argument.literal.text);
      else computed.push(n.argument.getText(src));
    }
    if (ts.isExternalModuleReference(n) && ts.isStringLiteral(n.expression)) literal.push(n.expression.text);
    ts.forEachChild(n, visit);
  };
  visit(src);
  return { literal, computed };
}

interface Closure {
  files: string[];
  bare: string[];
  computed: string[];
}

/** Walks the relative-import graph from `entry`; `.d.ts` entries map `./x.js` specifiers to `./x.d.ts`. */
function closure(entry: string): Closure {
  const dts = entry.endsWith(".d.ts");
  const seen = new Set<string>();
  const bare = new Set<string>();
  const computed: string[] = [];
  const queue = [resolve(dist, entry)];
  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    if (!existsSync(file)) throw new Error(`closure(${entry}): unresolved ${relative(dist, file)}`);
    seen.add(file);
    const rel = relative(dist, file).replaceAll("\\", "/");
    const found = specifiersOfSource(file, readFileSync(file, "utf8"));
    computed.push(...found.computed.map((c) => `${rel}: import(${c})`));
    for (const s of found.literal) {
      if (s.startsWith(".")) queue.push(resolve(dirname(file), dts ? s.replace(/\.js$/, ".d.ts") : s));
      else bare.add(s);
    }
  }
  return {
    files: [...seen].map((f) => relative(dist, f).replaceAll("\\", "/")).sort(),
    bare: [...bare].sort(),
    computed,
  };
}
const HOST_SPECIFIC = hostImportGuard().relative;
// Use leaf modules to keep the runtime closure small. Isomorphic client
// barrels (e.g. `eval/index.js`, reached via eval/server leaves) are fine transitively; direct
// imports of any barrel from src/server are banned in tests/boundaries.test.ts.
const RUNTIME_BARREL = /^(?:(?:chat|system|eval|rpc)\/server\/index|ai\/index)\.js$/;
const SERVER_BARREL_DTS = /^(?:chat|system|eval|rpc)\/server\/index\.d\.ts$/;

describe("closure walker", () => {
  it("collects no-substitution templates and import types, and flags computed dynamic imports", () => {
    const sample = [
      'import { a } from "./a.js";',
      'export { b } from "./b.js";',
      "const t = () => import(`./t.js`);",
      'type T = import("./types.js").T;',
      "const name = './x.js';",
      "const c = () => import(name);",
      "const d = () => import(`./${name}`);",
      "export { a, b, t, c, d };",
      "export type { T };",
    ].join("\n");
    expect(specifiersOfSource("sample.ts", sample)).toEqual({
      literal: ["./a.js", "./b.js", "./t.js", "./types.js"],
      computed: ["name", "`./${name}`"],
    });
  });
});

describe("@pelen/kit/server dist closure", () => {
  it("is runtime-agnostic: no node:, no host-specific modules, no server/ai barrels, no rpc/ui", () => {
    const { files, bare, computed } = closure("server/index.js");
    // Non-vacuity: the walk must actually reach every feature and its leaf dependencies.
    expect(files).toEqual(
      expect.arrayContaining([
        "server/index.js",
        "server/create-pelen-server.js",
        "server/chat-route.js",
        "server/features/chat.js",
        "server/features/settings.js",
        "server/features/system.js",
        "server/features/eval.js",
        "chat/server/handler.js",
        "chat/server/ai-settings.js",
        "chat/server/ai-settings-store.js",
        "system/server/http.js",
        "system/server/sse.js",
        "eval/server/http.js",
      ]),
    );
    expect(computed).toEqual([]);
    expect(bare.filter((s) => s.startsWith("node:"))).toEqual([]);
    expect(bare).toEqual([]); // the composer has zero bare imports (openai only via ai barrel, which must not be reached)
    expect(files.filter((f) => HOST_SPECIFIC.test(f))).toEqual([]);
    expect(files).not.toContain("eval/server/engine.js");
    expect(files.filter((f) => RUNTIME_BARREL.test(f))).toEqual([]);
    expect(files.filter((f) => f.startsWith("rpc/") || f.startsWith("ui/"))).toEqual([]);
  });

  it("declaration closure is runtime-agnostic: no bare (incl. node:) specifiers, no server barrels, no rpc/ui", () => {
    const { files, bare, computed } = closure("server/index.d.ts");
    expect(files).toEqual(
      expect.arrayContaining([
        "server/index.d.ts",
        "server/types.d.ts",
        "server/features/chat.d.ts",
        "server/features/eval.d.ts",
        "server/features/system.d.ts",
        "chat/server/ai-settings-store.d.ts",
        "eval/server/engine.d.ts",
        "system/server/types.d.ts",
      ]),
    );
    expect(computed).toEqual([]);
    expect(bare).toEqual([]);
    expect(files.filter((f) => HOST_SPECIFIC.test(f))).toEqual([]);
    expect(files.filter((f) => SERVER_BARREL_DTS.test(f))).toEqual([]);
    expect(files.filter((f) => f.startsWith("rpc/") || f.startsWith("ui/"))).toEqual([]);
  });

  it.each([
    [
      "server/create-pelen-server.js",
      /^(?:chat\/server\/(?!origin-guard\.js$)|system\/|eval\/)/,
      ["server/create-pelen-server.js", "chat/protocol.js", "server/origin-guard.js", "chat/server/origin-guard.js"],
    ],
    [
      "server/features/chat.js",
      /^(?:system|eval)\//,
      ["chat/server/handler.js", "chat/server/sessions-handler.js", "chat/server/attachments-handler.js", "chat/server/chat-engine.js"],
    ],
    [
      "server/features/settings.js",
      /^(?:system|eval)\/|^chat\/server\/(?:handler|sessions-handler|attachments-handler)\.js$/,
      ["chat/server/ai-settings.js"],
    ],
    ["server/features/system.js", /^(?:chat|eval|ai)\//, ["system/server/http.js", "system/server/sse.js"]],
    ["server/features/eval.js", /^(?:chat|system)\//, ["eval/server/http.js"]],
  ])("%s closure excludes other features (graph-level tree-shake proof)", (entry, forbidden, required) => {
    const { files, computed } = closure(entry);
    expect(files).toEqual(expect.arrayContaining(required));
    expect(computed).toEqual([]);
    expect(files.filter((f) => forbidden.test(f))).toEqual([]);
  });
});

describe("@pelen/kit/chat/fs isolation from the server runtime", () => {
  it("forbids the File Attachment Store in src/server and dist/server", () => {
    const guard = hostImportGuard();

    // The host import guard must classify every chat/fs module as host-specific so the
    // src/server leaf-module rule (tests/boundaries.test.ts) rejects a synthetic import.
    for (const resolved of [
      "chat/fs/index.js",
      "chat/fs/index.d.ts",
      "chat/fs/file-attachment-store.js",
      "chat/fs/file-attachment-store.d.ts",
    ]) {
      expect(HOST_SPECIFIC.test(resolved), resolved).toBe(true);
      expect(guard.relative.test(resolved), resolved).toBe(true);
    }

    // Resolve the specifier the way a dist/server file would, one level up from server/.
    const fromServer = relative(dist, resolve(dist, "chat/fs/file-attachment-store.js")).replaceAll("\\", "/");
    expect(fromServer).toBe("chat/fs/file-attachment-store.js");
    expect(HOST_SPECIFIC.test(fromServer), fromServer).toBe(true);

    expect(guard.specifier.test("@pelen/kit/chat/fs"), "@pelen/kit/chat/fs").toBe(true);
    expect(guard.specifier.test("@pelen/kit/chat/fs/index.js"), "@pelen/kit/chat/fs/index.js").toBe(true);
  });

  it("never reaches chat/fs from the server dist closure", () => {
    for (const entry of ["server/index.js", "server/index.d.ts"]) {
      const { files, computed } = closure(entry);
      expect(files.length, entry).toBeGreaterThan(0);
      expect(computed, entry).toEqual([]);
      expect(files.filter((file) => file.startsWith("chat/fs/")), entry).toEqual([]);
    }
  });
});
