import { readFileSync, readdirSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { ENTRY_POINTS, entryPointForSourcePath, type EntryPointSpec } from "../scripts/lib/entry-points.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const srcRoot = resolve(root, "src");
const toPosix = (path: string): string => path.replaceAll("\\", "/");
const collect = (dir: string, extensions: readonly string[] = [".ts", ".tsx"]): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(dir, entry.name);
    return entry.isDirectory()
      ? collect(path, extensions)
      : extensions.some((ext) => entry.name.endsWith(ext))
        ? [path]
        : [];
  });
const files = collect(srcRoot);

const entryOf = (path: string): EntryPointSpec => {
  const entry = entryPointForSourcePath(toPosix(relative(srcRoot, path)));
  if (entry === undefined) throw new Error(`No Entry Point owns ${toPosix(relative(root, path))}`);
  return entry;
};
const areaOf = (path: string): string => entryOf(path).srcDir;
const runtimeOfArea = (area: string) => ENTRY_POINTS.find((entry) => entry.srcDir === area)!.runtime;
const isWebFile = (path: string): boolean => entryOf(path).runtime === "web";

const BUILTIN_SPECIFIERS = new Set(
  builtinModules.flatMap((name) => {
    const bare = name.replace(/^node:/, "");
    return [bare, `node:${bare}`];
  }),
);
const isBuiltinSpecifier = (specifier: string): boolean =>
  specifier.startsWith("node:") || BUILTIN_SPECIFIERS.has(specifier);

interface ImportDetail {
  specifier: string;
  typeOnly: boolean;
}
const importDetailsOfSource = (fileName: string, content: string): ImportDetail[] => {
  const source = ts.createSourceFile(fileName, content, ts.ScriptTarget.Latest, true);
  const imports: ImportDetail[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      const allNamedTypeOnly =
        clause !== undefined &&
        clause.name === undefined &&
        clause.namedBindings !== undefined &&
        ts.isNamedImports(clause.namedBindings) &&
        clause.namedBindings.elements.length > 0 &&
        clause.namedBindings.elements.every((el) => el.isTypeOnly);
      imports.push({
        specifier: node.moduleSpecifier.text,
        typeOnly: Boolean(clause?.isTypeOnly) || allNamedTypeOnly,
      });
    }
    if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const allNamedTypeOnly =
        node.exportClause !== undefined &&
        ts.isNamedExports(node.exportClause) &&
        node.exportClause.elements.length > 0 &&
        node.exportClause.elements.every((el) => el.isTypeOnly);
      imports.push({
        specifier: node.moduleSpecifier.text,
        typeOnly: Boolean(node.isTypeOnly) || allNamedTypeOnly,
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

const resolveInternal = (from: string, specifier: string): string | undefined => {
  if (!specifier.startsWith(".")) return undefined;
  const target = resolve(dirname(from), specifier.replace(/\.js$/, ".ts").replace(/\.jsx$/, ".tsx"));
  return areaOf(target);
};

const NONE = (): boolean => false;
const PEERS_ALLOWED: Record<string, (name: string, typeOnly: boolean) => boolean> = {
  "index.ts": NONE,
  ai: (name) => name === "openai" || name.startsWith("openai/"),
  themes: NONE,
  chat: NONE,
  "chat/server": NONE,
  system: NONE,
  "system/server": NONE,
  eval: NONE,
  "eval/server": NONE,
  rpc: (name, typeOnly) =>
    name === "zod" || name.startsWith("zod/") || name === "@trpc/client" || name.startsWith("@trpc/client/") ||
    (typeOnly && name === "@trpc/server"),
  "rpc/server": (name) =>
    name === "zod" || name.startsWith("zod/") || name === "@trpc/server" || name.startsWith("@trpc/server/"),
  ui: (name) =>
    ["solid-js", "solid-js/web", "solid-js/store", "@kobalte/core", "clsx", "tailwind-merge", "class-variance-authority"].some(
      (allowed) => name === allowed || (allowed === "@kobalte/core" && name.startsWith(`${allowed}/`)),
    ),
  skills: NONE,
};
const INTERNAL_ALLOWED: Record<string, readonly string[]> = {
  "index.ts": ["ai"],
  ai: ["ai"],
  themes: ["themes"],
  chat: ["chat"],
  "chat/server": ["chat", "chat/server", "ai"],
  system: ["system"],
  "system/server": ["system", "system/server"],
  eval: ["eval"],
  "eval/server": ["eval", "eval/server", "ai"],
  rpc: ["rpc", "chat", "system", "eval", "themes"],
  "rpc/server": ["rpc", "rpc/server", "chat", "chat/server", "ai", "system", "system/server", "eval", "eval/server"],
  ui: ["ui", "themes", "chat", "system", "eval"],
  skills: ["skills"],
};

const FORBIDDEN_RPC_CLIENT_SPECIFIER =
  /^(?:node:|(?:@trpc\/server|openai|@pelen\/kit\/ai|@pelen\/kit\/(?:chat|system|eval|rpc)\/server)(?:\/|$))/;

type ViolationKind = "builtin" | "global";
interface Violation { readonly file: string; readonly kind: ViolationKind; readonly name: string }
const violationKey = (violation: Violation): string => `${violation.file} ${violation.kind} ${violation.name}`;

/**
 * Shrinking ledger of known web-area Node usage. Every entry must still be
 * detected (stale entries fail) and every detection must be listed. Tasks
 * T3–T8 delete their lines; T9 deletes the ledger.
 */
const KNOWN_VIOLATIONS: readonly string[] = [
  "src/ai/cooldowns/file.ts builtin node:crypto", // T5
  "src/ai/cooldowns/file.ts builtin node:fs/promises", // T5
  "src/ai/cooldowns/file.ts builtin node:os", // T5
  "src/ai/cooldowns/file.ts builtin node:path", // T5
  "src/ai/cooldowns/file.ts global process", // T5
  "src/ai/cooldowns/lock.ts builtin node:crypto", // T5
  "src/ai/cooldowns/lock.ts builtin node:fs", // T5
  "src/ai/cooldowns/lock.ts builtin node:fs/promises", // T5
  "src/ai/cooldowns/lock.ts builtin node:path", // T5
  "src/ai/cooldowns/lock.ts builtin node:perf_hooks", // T5
  "src/ai/cooldowns/lock.ts global process", // T5
  "src/ai/prompts/loaders.ts builtin node:fs/promises", // T5
  "src/ai/prompts/loaders.ts builtin node:path", // T5
  "src/ai/providers/credentials.ts builtin node:fs/promises", // T5
  "src/ai/providers/credentials.ts builtin node:os", // T5
  "src/ai/providers/credentials.ts builtin node:path", // T5
  "src/ai/providers/credentials.ts global process", // T5
  "src/ai/router/router.ts builtin node:crypto", // T4
  "src/ai/transports/openai-chat.ts global process", // T3
  "src/eval/server/engine.ts builtin node:crypto", // T6
  "src/eval/server/http.ts global Buffer", // T6
  "src/eval/server/stores/file.ts builtin node:crypto", // T7
  "src/eval/server/stores/file.ts builtin node:fs/promises", // T7
  "src/eval/server/stores/file.ts builtin node:path", // T7
  "src/eval/server/stores/file.ts global Buffer", // T7
  "src/eval/server/stores/file.ts global process", // T7
  "src/eval/server/stores/helpers.ts builtin node:crypto", // T6
  "src/eval/server/targets.ts global Buffer", // T6
  "src/system/server/gpu.ts builtin node:child_process", // T8
  "src/system/server/linux.ts builtin node:fs/promises", // T8
  "src/system/server/linux.ts builtin node:os", // T8
  "src/system/server/macos.ts builtin node:os", // T8
  "src/system/server/os-utils.ts builtin node:os", // T8
  "src/system/server/probe.ts builtin node:os", // T8
  "src/system/server/probe.ts global process", // T8
];

/** Only file allowed to touch runtime env globals (it uses structural `globalThis` types). */
const NODE_GLOBAL_EXEMPT = new Set(["src/ai/env.ts"]);
const NODE_TYPES_DIR = "/node_modules/@types/node/";
const SCANNER_OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.NodeNext,
  moduleResolution: ts.ModuleResolutionKind.NodeNext,
  lib: ["lib.es2022.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
  types: ["node"],
  strict: true,
  noEmit: true,
  skipLibCheck: true,
  jsx: ts.JsxEmit.Preserve,
  jsxImportSource: "solid-js",
};

const isNodeOnlySymbol = (symbol: ts.Symbol | undefined): boolean => {
  const declarations = symbol?.declarations ?? [];
  return declarations.length > 0 &&
    declarations.every((declaration) => toPosix(declaration.getSourceFile().fileName).includes(NODE_TYPES_DIR));
};

const symbolForIdentifier = (checker: ts.TypeChecker, node: ts.Identifier): ts.Symbol | undefined => {
  const parent = node.parent;
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) return undefined;
  if (ts.isQualifiedName(parent) && parent.right === node) return undefined;
  if (ts.isJsxAttribute(parent)) return undefined;
  // Import/export specifiers (including the aliased `propertyName`) are imports, governed by the import rules.
  if (ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent)) return undefined;
  if (
    (ts.isPropertyAssignment(parent) || ts.isPropertyDeclaration(parent) || ts.isPropertySignature(parent) ||
      ts.isMethodDeclaration(parent) || ts.isMethodSignature(parent) || ts.isGetAccessorDeclaration(parent) ||
      ts.isSetAccessorDeclaration(parent) || ts.isEnumMember(parent)) &&
    parent.name === node
  ) return undefined;
  if (ts.isShorthandPropertyAssignment(parent) && parent.name === node) {
    return checker.getShorthandAssignmentValueSymbol(parent);
  }
  return checker.getSymbolAtLocation(node);
};

/** Identifiers whose declarations all live in @types/node (none in lib.*.d.ts). Aliases are not resolved: imports are governed by the import rules. */
const scanNodeGlobals = (program: ts.Program, fileNames: readonly string[]): Map<string, string[]> => {
  const checker = program.getTypeChecker();
  const result = new Map<string, string[]>();
  for (const fileName of fileNames) {
    const sourceFile = program.getSourceFile(fileName);
    if (sourceFile === undefined) throw new Error(`Missing source file ${fileName}`);
    const found = new Set<string>();
    const visit = (node: ts.Node): void => {
      if (ts.isIdentifier(node) && isNodeOnlySymbol(symbolForIdentifier(checker, node))) found.add(node.text);
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
    result.set(fileName, [...found].sort());
  }
  return result;
};

const scanVirtual = (sources: Record<string, string>): Record<string, string[]> => {
  const names = Object.keys(sources);
  const fileNames = names.map((name) => resolve(root, "__boundary_fixture__", name));
  const virtual = new Map(fileNames.map((fileName, index) => [fileName, sources[names[index]!]!]));
  const host = ts.createCompilerHost(SCANNER_OPTIONS);
  const getSourceFile = host.getSourceFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  const readFile = host.readFile.bind(host);
  host.getSourceFile = (fileName, languageVersion, onError) => {
    const content = virtual.get(resolve(fileName));
    return content !== undefined
      ? ts.createSourceFile(fileName, content, languageVersion, true)
      : getSourceFile(fileName, languageVersion, onError);
  };
  host.fileExists = (fileName) => virtual.has(resolve(fileName)) || fileExists(fileName);
  host.readFile = (fileName) => virtual.get(resolve(fileName)) ?? readFile(fileName);
  const scanned = scanNodeGlobals(ts.createProgram(fileNames, SCANNER_OPTIONS, host), fileNames);
  return Object.fromEntries(names.map((name, index) => [name, scanned.get(fileNames[index]!) ?? []]));
};

const collectViolations = (): Violation[] => {
  const webFiles = files.filter(isWebFile);
  const violations = new Map<string, Violation>();
  const add = (violation: Violation): void => void violations.set(violationKey(violation), violation);
  for (const file of webFiles) {
    for (const { specifier } of importDetailsOf(file)) {
      if (isBuiltinSpecifier(specifier)) add({ file: toPosix(relative(root, file)), kind: "builtin", name: specifier });
    }
  }
  for (const [file, names] of scanNodeGlobals(ts.createProgram(webFiles, SCANNER_OPTIONS), webFiles)) {
    const rel = toPosix(relative(root, file));
    if (NODE_GLOBAL_EXEMPT.has(rel)) continue;
    for (const name of names) add({ file: rel, kind: "global", name });
  }
  return [...violations.values()].sort((a, b) => violationKey(a).localeCompare(violationKey(b)));
};

describe("module boundaries", () => {
  it("covers every manifest area in the dependency matrix", () => {
    const areas = ENTRY_POINTS.map((entry) => entry.srcDir).sort();
    expect(Object.keys(PEERS_ALLOWED).sort()).toEqual(areas);
    expect(Object.keys(INTERNAL_ALLOWED).sort()).toEqual(areas);
  });

  it("keeps source imports within the allowed dependency matrix", () => {
    for (const file of files) {
      const area = areaOf(file);
      for (const { specifier, typeOnly } of importDetailsOf(file)) {
        const label = `${toPosix(relative(root, file))} -> ${specifier}`;
        const target = resolveInternal(file, specifier);
        if (target !== undefined) {
          expect(INTERNAL_ALLOWED[area], label).toContain(target);
          if (runtimeOfArea(area) === "web") expect(runtimeOfArea(target), `${label} (web must not import host)`).toBe("web");
          if (area === "ui" && ["themes", "chat", "system", "eval"].includes(target)) {
            expect(specifier).toMatch(/\/(?:themes|chat|system|eval)\/index\.js$/);
          }
          if (area === "index.ts") expect(specifier).toBe("./ai/index.js");
        } else if (isBuiltinSpecifier(specifier)) {
          continue; // host areas may; web areas are checked by the ledger test below
        } else {
          expect(PEERS_ALLOWED[area]!(specifier, typeOnly), label).toBe(true);
        }
      }
    }
  });

  it("classifies node: and bare built-in specifiers", () => {
    for (const builtin of ["node:fs", "fs", "fs/promises", "node:test", "crypto", "perf_hooks"]) {
      expect(isBuiltinSpecifier(builtin), builtin).toBe(true);
    }
    for (const notBuiltin of ["openai", "zod", "@trpc/server", "./fs.js", "fsx"]) {
      expect(isBuiltinSpecifier(notBuiltin), notBuiltin).toBe(false);
    }
  });

  it("detects Node-only globals, ignores Web/shared globals and respects shadowing", () => {
    expect(
      scanVirtual({
        "uses.ts": [
          "export const a = process.env.X;",
          "export const b = Buffer.byteLength('x');",
          "export const c = typeof setImmediate;",
          "export type T = NodeJS.Timeout;",
          "export const d = typeof __dirname;",
        ].join("\n"),
        "web.ts": [
          "export const a = globalThis.crypto.randomUUID();",
          "export const b = setTimeout(() => {}, 1);",
          "export const c = new TextEncoder().encode('x');",
          "export const d = performance.now();",
          "export const e = structuredClone({ a: 1 });",
          "export const f = { process: 1 }.process;",
        ].join("\n"),
        "shadow.ts": [
          "const process = { env: {} as Record<string, string> };",
          "export const a = process.env.X;",
          "export function f(Buffer: string): string { return Buffer; }",
        ].join("\n"),
        "aliased.ts": [
          "import { readFile as fsReadFile } from 'node:fs/promises';",
          "import { execFile } from 'node:child_process';",
          "export { setImmediate as later } from 'node:timers';",
          "export const a = [fsReadFile, execFile];",
          "export const b = Buffer.from('x');",
          "export const c = process.env.X;",
        ].join("\n"),
      }),
    ).toEqual({
      "uses.ts": ["Buffer", "NodeJS", "__dirname", "process", "setImmediate"],
      "web.ts": [],
      "shadow.ts": [],
      "aliased.ts": ["Buffer", "process"],
    });
  });

  it("forbids Node built-ins and Node globals in web Entry Points except the shrinking ledger", () => {
    const detected = collectViolations().map(violationKey);
    const known = [...KNOWN_VIOLATIONS].sort();
    expect(detected.filter((key) => !known.includes(key)), "new web-area Node usage: use Web APIs or a Host Entry Point").toEqual([]);
    expect(known.filter((key) => !detected.includes(key)), "stale KNOWN_VIOLATIONS entries: delete them").toEqual([]);
  }, 120_000);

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
});
