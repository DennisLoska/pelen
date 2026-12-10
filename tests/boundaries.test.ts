import { readFileSync, readdirSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const collect = (dir: string, extensions: readonly string[] = [".ts", ".tsx"]): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(dir, entry.name);
    return entry.isDirectory()
      ? collect(path, extensions)
      : extensions.some((ext) => entry.name.endsWith(ext))
        ? [path]
        : [];
  });
const files = collect(resolve(root, "src"));
type Area =
  | "ai"
  | "themes"
  | "chat"
  | "chat/server"
  | "system"
  | "system/server"
  | "eval"
  | "eval/server"
  | "rpc"
  | "rpc/server"
  | "ui"
  | "skills"
  | "testing"
  | "root";
const areaOf = (path: string): Area => {
  const rel = relative(resolve(root, "src"), path).replaceAll("\\", "/");
  if (rel === "index.ts") return "root";
  if (rel.startsWith("chat/server/")) return "chat/server";
  if (rel.startsWith("system/server/")) return "system/server";
  if (rel.startsWith("eval/server/")) return "eval/server";
  if (rel.startsWith("rpc/server/")) return "rpc/server";
  return rel.split("/")[0] as Area;
};
interface ImportDetail {
  specifier: string;
  typeOnly: boolean;
}
const importDetailsOfSource = (fileName: string, content: string): ImportDetail[] => {
  const source = ts.createSourceFile(fileName, content, ts.ScriptTarget.Latest, true);
  const imports: ImportDetail[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      // Only a whole-declaration `import type` is erased; inline `{ type X }` still emits `import {} from` under verbatimModuleSyntax.
      imports.push({
        specifier: node.moduleSpecifier.text,
        typeOnly: Boolean(node.importClause?.isTypeOnly),
      });
    }
    if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      // Only a whole-declaration `export type` is erased; inline `{ type X }` re-exports stay value edges.
      imports.push({
        specifier: node.moduleSpecifier.text,
        typeOnly: node.isTypeOnly,
      });
    }
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] &&
      (ts.isStringLiteral(node.arguments[0]) || ts.isNoSubstitutionTemplateLiteral(node.arguments[0]))
    ) {
      imports.push({ specifier: node.arguments[0].text, typeOnly: false });
    }
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
      imports.push({ specifier: node.argument.literal.text, typeOnly: true });
    }
    if (ts.isExternalModuleReference(node) && ts.isStringLiteral(node.expression)) {
      imports.push({ specifier: node.expression.text, typeOnly: false });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return imports;
};
const importsOfSource = (fileName: string, content: string): string[] =>
  importDetailsOfSource(fileName, content).map((entry) => entry.specifier);
const importsOf = (path: string): string[] => importsOfSource(path, readFileSync(path, "utf8"));
const importDetailsOf = (path: string): ImportDetail[] =>
  importDetailsOfSource(path, readFileSync(path, "utf8"));
const resolveInternal = (from: string, specifier: string): Area | undefined => {
  if (!specifier.startsWith(".")) return undefined;
  const target = resolve(dirname(from), specifier.replace(/\.js$/, ".ts").replace(/\.jsx$/, ".tsx"));
  return areaOf(target);
};
const bareAllowed: Record<Area, (name: string, typeOnly: boolean) => boolean> = {
  ai: (name) => name === "openai" || name.startsWith("openai/") || name.startsWith("node:"),
  themes: () => false,
  chat: () => false,
  "chat/server": (name) => name.startsWith("node:"),
  system: () => false,
  "system/server": (name) => name.startsWith("node:"),
  eval: () => false,
  "eval/server": (name) => name.startsWith("node:"),
  rpc: (name, typeOnly) =>
    name === "zod" ||
    name.startsWith("zod/") ||
    name === "@trpc/client" ||
    name.startsWith("@trpc/client/") ||
    (typeOnly && name === "@trpc/server"),
  "rpc/server": (name) =>
    name === "zod" ||
    name.startsWith("zod/") ||
    name === "@trpc/server" ||
    name.startsWith("@trpc/server/") ||
    name.startsWith("node:"),
  ui: (name) => ["solid-js", "solid-js/web", "solid-js/store", "@kobalte/core", "clsx", "tailwind-merge", "class-variance-authority"].some((allowed) => name === allowed || (allowed === "@kobalte/core" && name.startsWith(`${allowed}/`))),
  skills: (name) => name.startsWith("node:"),
  testing: () => false,
  root: () => false,
};
const internalAllowed: Record<Area, Area[]> = {
  ai: ["ai"],
  themes: ["themes"],
  chat: ["chat"],
  "chat/server": ["chat", "chat/server", "ai"],
  system: ["system"],
  "system/server": ["system", "system/server"],
  eval: ["eval"],
  "eval/server": ["eval", "eval/server", "ai"],
  rpc: ["rpc", "chat", "system", "eval", "themes"],
  "rpc/server": [
    "rpc",
    "rpc/server",
    "chat",
    "chat/server",
    "ai",
    "system",
    "system/server",
    "eval",
    "eval/server",
  ],
  ui: ["ui", "themes", "chat", "system", "eval"],
  skills: ["skills"],
  testing: ["testing", "ai", "chat", "chat/server", "system", "system/server", "eval", "eval/server"],
  root: ["ai"],
};

const FORBIDDEN_RPC_CLIENT_SPECIFIER =
  /^(?:node:|(?:@trpc\/server|openai|@pelen\/kit\/ai|@pelen\/kit\/(?:chat|system|eval|rpc)\/server)(?:\/|$))/;

describe("module boundaries", () => {
  it("keeps source imports within the allowed dependency matrix", () => {
    for (const file of files) {
      const area = areaOf(file);
      for (const { specifier, typeOnly } of importDetailsOf(file)) {
        const target = resolveInternal(file, specifier);
        if (target) {
          expect(internalAllowed[area], `${relative(root, file)} -> ${specifier}`).toContain(target);
          if (area === "ui" && (target === "themes" || target === "chat" || target === "system" || target === "eval")) expect(specifier).toMatch(/\/(?:themes|chat|system|eval)\/index\.js$/);
          if (area === "root") expect(specifier).toBe("./ai/index.js");
        } else {
          expect(bareAllowed[area](specifier, typeOnly), `${relative(root, file)} -> ${specifier}`).toBe(true);
        }
      }
    }
  });

  it("keeps server and skills bundles free of UI peer imports", () => {
    const distRoot = resolve(root, "dist");
    const distFiles = collect(distRoot, [".js", ".d.ts"]).filter(
      (file) => !relative(distRoot, file).replaceAll("\\", "/").startsWith("ui/"),
    );
    let checkedJsFiles = 0;
    let checkedDtsFiles = 0;
    let checkedSkillsJsFiles = 0;
    let checkedSkillsDtsFiles = 0;

    for (const file of distFiles) {
      const rel = relative(distRoot, file).replaceAll("\\", "/");
      const isJs = file.endsWith(".js");
      const isDts = file.endsWith(".d.ts");
      if (isJs) checkedJsFiles += 1;
      if (isDts) checkedDtsFiles += 1;

      if (rel.startsWith("skills/")) {
        if (isJs) checkedSkillsJsFiles += 1;
        if (isDts) checkedSkillsDtsFiles += 1;
        for (const specifier of importsOf(file)) {
          expect(specifier, `${rel} -> ${specifier}`).not.toMatch(/^(?:solid-js|@kobalte)(?:\/|$)/);
        }
      } else {
        const contents = readFileSync(file, "utf8");
        expect(contents, rel).not.toMatch(/solid-js|@kobalte/);
      }
    }

    expect(checkedJsFiles).toBeGreaterThan(0);
    expect(checkedDtsFiles).toBeGreaterThan(0);
    expect(checkedSkillsJsFiles).toBeGreaterThan(0);
    expect(checkedSkillsDtsFiles).toBeGreaterThan(0);
  });

  it("extracts import type nodes and external module references", () => {
    const sample = [
      'import { a } from "solid-js";',
      'export { b } from "@kobalte/core/dialog";',
      'type Foo = import("./themes/index.js").ThemeId;',
      'import legacy = require("solid-js/web");',
      'const lazy = () => import("./chat/index.js");',
      "export type { Foo };",
      "export { a, legacy, lazy };",
    ].join("\n");
    expect(importsOfSource("sample.ts", sample)).toEqual([
      "solid-js",
      "@kobalte/core/dialog",
      "./themes/index.js",
      "solid-js/web",
      "./chat/index.js",
    ]);
  });

  it("extracts dynamic string/template, type-only, import-type, and side-effect imports while ignoring string literals", () => {
    const sample = [
      'import "solid-js/web";',
      'import type { JSX } from "solid-js";',
      'type Foo = import("@kobalte/core/dialog").DialogRootProps;',
      'const lazyStr = () => import("./chat/index.js");',
      "const lazyTpl = () => import(`solid-js`);",
      'const docs = "import { x } from \\"solid-js\\"; import(\\"@kobalte/core\\")";',
      "export type { Foo, JSX };",
      "export { lazyStr, lazyTpl, docs };",
    ].join("\n");
    expect(importsOfSource("sample.ts", sample)).toEqual([
      "solid-js/web",
      "solid-js",
      "@kobalte/core/dialog",
      "./chat/index.js",
      "solid-js",
    ]);
  });

  it("counts only whole-declaration import/export type as type-only edges", () => {
    // verbatimModuleSyntax keeps `import { type X } from "m"` as `import {} from "m"`, so inline type modifiers stay value edges.
    const sample = [
      'import type { A } from "./whole-import-type.js";',
      'import type Default from "./whole-import-type-default.js";',
      'import { type B } from "./inline-type-only.js";',
      'import { type C, d } from "./mixed-import.js";',
      'import { e } from "./value-import.js";',
      'import "./side-effect.js";',
      'export type { F } from "./whole-export-type.js";',
      'export { type G } from "./inline-export-type-only.js";',
      'export { type H, i } from "./mixed-export.js";',
      'export * from "./star-export.js";',
      'type J = import("./import-type-node.js").J;',
      'const lazy = () => import("./dynamic.js");',
    ].join("\n");
    expect(importDetailsOfSource("sample.ts", sample)).toEqual([
      { specifier: "./whole-import-type.js", typeOnly: true },
      { specifier: "./whole-import-type-default.js", typeOnly: true },
      { specifier: "./inline-type-only.js", typeOnly: false },
      { specifier: "./mixed-import.js", typeOnly: false },
      { specifier: "./value-import.js", typeOnly: false },
      { specifier: "./side-effect.js", typeOnly: false },
      { specifier: "./whole-export-type.js", typeOnly: true },
      { specifier: "./inline-export-type-only.js", typeOnly: false },
      { specifier: "./mixed-export.js", typeOnly: false },
      { specifier: "./star-export.js", typeOnly: false },
      { specifier: "./import-type-node.js", typeOnly: true },
      { specifier: "./dynamic.js", typeOnly: false },
    ]);
  });

  it("keeps UI entrypoint imports externalized", () => {
    const ui = readFileSync(resolve(root, "dist/ui/index.js"), "utf8");
    expect(ui).toMatch(/from\s*["']@pelen\/kit\/themes["']/);
    expect(ui).toMatch(/from\s*["']@pelen\/kit\/chat["']/);
    expect(ui).toMatch(/from\s*["']@pelen\/kit\/system["']/);
    expect(ui).toMatch(/from\s*["']@pelen\/kit\/eval["']/);
    expect(ui).not.toContain('localStorage.getItem("pelen-theme")');
  });

  it("keeps dist/rpc client free of server/ai/node/openai imports and keeps @trpc/zod confined to dist/rpc", () => {
    const distRoot = resolve(root, "dist");
    const allDistFiles = collect(distRoot, [".js", ".d.ts"]);
    let checkedRpcClientJs = 0;
    let checkedNonRpcFiles = 0;

    for (const file of allDistFiles) {
      const rel = relative(distRoot, file).replaceAll("\\", "/");
      const isRpcClient = rel.startsWith("rpc/") && !rel.startsWith("rpc/server/");
      const isRpc = rel.startsWith("rpc/");

      if (isRpcClient && file.endsWith(".js")) {
        checkedRpcClientJs += 1;
        for (const specifier of importsOf(file)) {
          expect(specifier, `${rel} -> ${specifier}`).not.toMatch(FORBIDDEN_RPC_CLIENT_SPECIFIER);
          if (specifier.startsWith(".")) {
            const targetRel = relative(distRoot, resolve(dirname(file), specifier)).replaceAll(
              "\\",
              "/",
            );
            expect(targetRel, `${rel} -> ${specifier}`).not.toMatch(
              /^(?:ai|rpc\/server|chat\/server|system\/server|eval\/server)(?:\/|$)/,
            );
          }
        }
      }

      if (!isRpc) {
        checkedNonRpcFiles += 1;
        for (const specifier of importsOf(file)) {
          expect(specifier, `${rel} -> ${specifier}`).not.toMatch(/^(?:@trpc|zod)(?:\/|$)/);
        }
      }
    }

    expect(checkedRpcClientJs).toBeGreaterThan(0);
    expect(checkedNonRpcFiles).toBeGreaterThan(0);
  });

  it("matches node built-ins and server/ai specifiers in the forbidden RPC client pattern", () => {
    for (const forbidden of [
      "node:fs",
      "node:crypto",
      "@trpc/server",
      "@trpc/server/adapters/fetch",
      "openai",
      "openai/resources",
      "@pelen/kit/ai",
      "@pelen/kit/chat/server",
      "@pelen/kit/system/server",
      "@pelen/kit/eval/server",
      "@pelen/kit/rpc/server",
    ]) {
      expect(forbidden, `${forbidden} should be forbidden`).toMatch(FORBIDDEN_RPC_CLIENT_SPECIFIER);
    }

    for (const allowed of [
      "zod",
      "zod/v4",
      "@trpc/client",
      "@trpc/client/links/httpBatchLink",
      "@pelen/kit/chat",
      "@pelen/kit/system",
      "@pelen/kit/eval",
      "@pelen/kit/themes",
    ]) {
      expect(allowed, `${allowed} should be allowed`).not.toMatch(FORBIDDEN_RPC_CLIENT_SPECIFIER);
    }
  });

  it("keeps @pelen/kit/testing on leaf modules only", () => {
    const testingFiles = files.filter((file) => areaOf(file) === "testing");
    expect(testingFiles.length).toBeGreaterThan(0);
    for (const file of testingFiles) {
      const rel = relative(root, file).replaceAll("\\", "/");
      for (const { specifier, typeOnly } of importDetailsOf(file)) {
        expect(specifier, `${rel} -> ${specifier}`).toMatch(/^\./);
        const target = relative(resolve(root, "src"), resolve(dirname(file), specifier)).replaceAll("\\", "/");
        expect(target, `${rel} -> ${specifier}`).not.toMatch(/^(?:ai\/)?index\.js$/);
        if (!typeOnly) {
          expect(target, `${rel} -> ${specifier}`).not.toMatch(/^(?:system|eval)\/server\//);
        }
      }
    }
  });

  it("pins the @pelen/kit/testing runtime closure to the #87 node:* allowlist", () => {
    // TODO(#87): these edges disappear once router ids and provider credentials stop importing node:*; then shrink this list to [].
    const allowlist = [
      "src/ai/providers/credentials.ts -> node:fs/promises",
      "src/ai/providers/credentials.ts -> node:os",
      "src/ai/providers/credentials.ts -> node:path",
      "src/ai/router/router.ts -> node:crypto",
    ];
    const seen = new Set<string>();
    const edges = new Set<string>();
    const walk = (file: string): void => {
      if (seen.has(file)) return;
      seen.add(file);
      for (const { specifier, typeOnly } of importDetailsOf(file)) {
        if (typeOnly) continue;
        if (specifier.startsWith(".")) {
          walk(resolve(dirname(file), specifier.replace(/\.js$/, ".ts")));
        } else if (specifier.startsWith("node:")) {
          edges.add(`${relative(root, file).replaceAll("\\", "/")} -> ${specifier}`);
        }
      }
    };
    walk(resolve(root, "src/testing/index.ts"));
    expect(seen.size).toBeGreaterThan(10);
    // Subset, not equality: #87 may remove edges without touching this test; new node:* edges always fail.
    expect([...edges].filter((edge) => !allowlist.includes(edge)).sort()).toEqual([]);
  });
});
