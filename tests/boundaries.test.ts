import { readFileSync, readdirSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import {
  ENTRY_POINTS,
  entryPointForSourcePath,
  hostImportGuard,
  type EntryPointSpec,
} from "../scripts/lib/entry-points.mjs";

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
// The scaffold bin is a host-only area outside the public Entry Point Manifest.
const areaOf = (path: string): string =>
  toPosix(relative(srcRoot, path)).startsWith("cli/") ? "cli" : entryOf(path).srcDir;
const runtimeOfArea = (area: string) => area === "cli" ? "host" : ENTRY_POINTS.find((entry) => entry.srcDir === area)!.runtime;
const isWebFile = (path: string): boolean => runtimeOfArea(areaOf(path)) === "web";

/** Prefix-only built-ins (`node:sqlite`, `node:test`) stay prefix-only: bare `sqlite`/`test` are npm packages. Mirrors scripts/lib/import-graph.mjs. */
const BUILTIN_SPECIFIERS = new Set(
  builtinModules.flatMap((name) => (name.startsWith("node:") ? [name] : [name, `node:${name}`])),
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

const resolveInternal = (from: string, specifier: string): string | undefined => {
  if (!specifier.startsWith(".")) return undefined;
  const target = resolve(dirname(from), specifier.replace(/\.js$/, ".ts").replace(/\.jsx$/, ".tsx"));
  return areaOf(target);
};

const NONE = (): boolean => false;
const PEERS_ALLOWED: Record<string, (name: string, typeOnly: boolean) => boolean> = {
  "index.ts": NONE,
  ai: (name) => name === "openai" || name.startsWith("openai/"),
  "ai/fs": NONE,
  themes: NONE,
  chat: NONE,
  "chat/server": NONE,
  "chat/fs": NONE,
  system: NONE,
  "system/server": NONE,
  "system/native": NONE,
  eval: NONE,
  "eval/server": NONE,
  "eval/fs": NONE,
  rpc: (name, typeOnly) =>
    name === "zod" || name.startsWith("zod/") || name === "@trpc/client" || name.startsWith("@trpc/client/") ||
    (typeOnly && name === "@trpc/server"),
  "rpc/server": (name) =>
    name === "zod" || name.startsWith("zod/") || name === "@trpc/server" || name.startsWith("@trpc/server/"),
  ui: (name) =>
    ["solid-js", "solid-js/web", "solid-js/store", "@kobalte/core", "clsx", "tailwind-merge", "class-variance-authority", "onnxruntime-web"].some(
      (allowed) => name === allowed || (allowed === "@kobalte/core" && name.startsWith(`${allowed}/`)),
    ),
  media: (name) => name === "zod",
  skills: NONE,
  testing: NONE,
  server: NONE,
  cli: NONE,
};
const INTERNAL_ALLOWED: Record<string, readonly string[]> = {
  "index.ts": ["ai"],
  ai: ["ai"],
  "ai/fs": ["ai", "ai/fs"],
  themes: ["themes"],
  chat: ["chat"],
  "chat/server": ["chat", "chat/server", "ai"],
  "chat/fs": ["chat", "chat/server", "chat/fs"],
  system: ["system"],
  "system/server": ["system", "system/server"],
  "system/native": ["system", "system/server", "system/native"],
  eval: ["eval"],
  "eval/server": ["eval", "eval/server", "ai"],
  "eval/fs": ["eval", "eval/server", "eval/fs"],
  rpc: ["rpc", "chat", "system", "eval", "themes"],
  "rpc/server": ["rpc", "rpc/server", "chat", "chat/server", "ai", "system", "system/server", "eval", "eval/server"],
  ui: ["ui", "themes", "chat", "system", "eval"],
  media: ["media"],
  skills: ["skills"],
  testing: ["testing", "ai", "chat", "chat/server", "system", "system/server", "eval", "eval/server"],
  server: ["server", "chat", "chat/server", "ai", "system", "system/server", "eval", "eval/server"],
  cli: ["cli"],
};

const HOST_IMPORT_GUARD = hostImportGuard();

// src/server imports only leaf modules: never another area's `index.ts` barrel (client or server),
// never host-specific probe/file-store modules.
const isServerForbiddenTarget = (from: string, specifier: string): boolean => {
  if (!specifier.startsWith(".")) return false;
  const target = resolve(dirname(from), specifier.replace(/\.js$/, ".ts"));
  const rel = relative(resolve(root, "src"), target).replaceAll("\\", "/");
  if (areaOf(target) === "server") return false;
  return rel === "index.ts" || rel.endsWith("/index.ts") || HOST_IMPORT_GUARD.relative.test(rel);
};

const unionPattern = (...patterns: RegExp[]): RegExp =>
  new RegExp(patterns.map((pattern) => `(?:${pattern.source})`).join("|"));
const FORBIDDEN_RPC_CLIENT_SPECIFIER = unionPattern(
  /^(?:node:|(?:@trpc\/server|openai|@pelen\/kit\/ai|@pelen\/kit\/server|@pelen\/kit\/(?:chat|system|eval|rpc)\/server)(?:\/|$))/,
  HOST_IMPORT_GUARD.specifier,
);
const FORBIDDEN_RPC_CLIENT_REL = unionPattern(
  /^(?:ai|server|rpc\/server|chat\/server|system\/server|eval\/server)(?:\/|$)/,
  HOST_IMPORT_GUARD.relative,
);

type ViolationKind = "builtin" | "global" | "reference";
interface Violation { readonly file: string; readonly kind: ViolationKind; readonly name: string }
const violationKey = (violation: Violation): string => `${violation.file} ${violation.kind} ${violation.name}`;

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

/**
 * The `globalThis` identifier a receiver expression reaches through parentheses, `as`, `satisfies`,
 * `<T>x` type assertions and non-null `!` (in any nesting), e.g. `(globalThis as any)` or `globalThis!`.
 * A shadowed `globalThis` still matches, but its members resolve against the local declaration's type.
 */
const globalThisReceiver = (node: ts.Node): ts.Identifier | undefined => {
  let receiver = node;
  while (
    ts.isParenthesizedExpression(receiver) || ts.isAsExpression(receiver) || ts.isSatisfiesExpression(receiver) ||
    ts.isTypeAssertionExpression(receiver) || ts.isNonNullExpression(receiver)
  ) receiver = receiver.expression;
  return ts.isIdentifier(receiver) && receiver.text === "globalThis" ? receiver : undefined;
};
/**
 * Match typed aliases (including window and self) by symbol identity. Only the global itself counts:
 * `host.process.env` also has an @types/node declaration for `env`. Unwrap direct `globalThis` casts
 * first because the cast can hide the original member.
 */
const globalMember = (checker: ts.TypeChecker, receiver: ts.Expression | ts.EntityName, name: string): ts.Symbol | undefined => {
  const global = checker.resolveName(name, undefined, ts.SymbolFlags.Value, false);
  if (global === undefined) return undefined;
  const type = checker.getTypeAtLocation(globalThisReceiver(receiver) ?? receiver);
  return checker.getPropertyOfType(type, name) === global ? global : undefined;
};
const destructuringSource = (element: ts.BindingElement): ts.Expression | undefined => {
  const pattern = element.parent;
  if (!ts.isObjectBindingPattern(pattern)) return undefined;
  const owner = pattern.parent;
  return ts.isVariableDeclaration(owner) || ts.isParameter(owner) ? owner.initializer : undefined;
};

const symbolForIdentifier = (checker: ts.TypeChecker, node: ts.Identifier): ts.Symbol | undefined => {
  const parent = node.parent;
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) {
    return globalMember(checker, parent.expression, node.text);
  }
  // Keep type-only globals like `globalThis.NodeJS` that don't exist on the receiver's value type.
  // For `typeof host.Buffer`, check the typed alias as for an ordinary property access.
  if (ts.isQualifiedName(parent) && parent.right === node) {
    if (ts.isIdentifier(parent.left) && parent.left.text === "globalThis") return checker.getSymbolAtLocation(node);
    return globalMember(checker, parent.left, node.text);
  }
  // `const { process } = globalThis` / `const { process: p } = globalThis as any`: the shorthand binding resolves
  // to the local and a cast hides the member, so resolve the destructured member by name.
  if (
    ts.isBindingElement(parent) &&
    (parent.propertyName === node || (parent.propertyName === undefined && parent.name === node))
  ) {
    const source = destructuringSource(parent);
    if (source !== undefined) return globalMember(checker, source, node.text);
  }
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

interface NodeUsage { readonly globals: string[]; readonly references: string[] }

/**
 * Identifiers (including `globalThis.<name>` members) whose declarations all live in @types/node
 * (none in lib.*.d.ts), plus `/// <reference types="node" />` directives. Import aliases are not
 * resolved: imports are governed by the import rules.
 */
const scanNodeGlobals = (program: ts.Program, fileNames: readonly string[]): Map<string, NodeUsage> => {
  const checker = program.getTypeChecker();
  const result = new Map<string, NodeUsage>();
  for (const fileName of fileNames) {
    const sourceFile = program.getSourceFile(fileName);
    if (sourceFile === undefined) throw new Error(`Missing source file ${fileName}`);
    const found = new Set<string>();
    const visit = (node: ts.Node): void => {
      if (ts.isIdentifier(node) && isNodeOnlySymbol(symbolForIdentifier(checker, node))) found.add(node.text);
      // `globalThis["process"]` / `(globalThis as any)["process"]`: a string-literal member is not an identifier.
      if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
        const member = node.argumentExpression.text;
        if (isNodeOnlySymbol(globalMember(checker, node.expression, member))) found.add(member);
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
    const references = sourceFile.typeReferenceDirectives
      .map((directive) => directive.fileName)
      .filter((name) => name === "node" || name.startsWith("node/"));
    result.set(fileName, { globals: [...found].sort(), references: [...new Set(references)].sort() });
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
  return Object.fromEntries(
    names.map((name, index) => {
      const usage = scanned.get(fileNames[index]!);
      return [name, usage === undefined ? [] : [...usage.globals, ...usage.references].sort()];
    }),
  );
};

/** One web file's Node-usage violations: the env.ts exemption covers runtime globals only, never a Node types reference. */
const nodeUsageViolations = (file: string, { globals, references }: NodeUsage): Violation[] => [
  ...references.map((name): Violation => ({ file, kind: "reference", name })),
  ...(NODE_GLOBAL_EXEMPT.has(file) ? [] : globals.map((name): Violation => ({ file, kind: "global", name }))),
];

const collectViolations = (): Violation[] => {
  const webFiles = files.filter(isWebFile);
  const violations = new Map<string, Violation>();
  const add = (violation: Violation): void => void violations.set(violationKey(violation), violation);
  for (const file of webFiles) {
    for (const { specifier } of importDetailsOf(file)) {
      if (isBuiltinSpecifier(specifier)) add({ file: toPosix(relative(root, file)), kind: "builtin", name: specifier });
    }
  }
  for (const [file, usage] of scanNodeGlobals(ts.createProgram(webFiles, SCANNER_OPTIONS), webFiles)) {
    for (const violation of nodeUsageViolations(toPosix(relative(root, file)), usage)) add(violation);
  }
  return [...violations.values()].sort((a, b) => violationKey(a).localeCompare(violationKey(b)));
};

// Each case builds a TypeScript program; CI runners under coverage need more than the 5 s default.
describe("module boundaries", { timeout: 60_000 }, () => {
  it("covers every manifest area in the dependency matrix", () => {
    const areas = [...ENTRY_POINTS.map((entry) => entry.srcDir), "cli"].sort();
    expect(Object.keys(PEERS_ALLOWED).sort()).toEqual(areas);
    expect(Object.keys(INTERNAL_ALLOWED).sort()).toEqual(areas);
  });

  it("classifies ./chat/fs as a filesystem Host Entry Point outside every web area", () => {
    const entry = ENTRY_POINTS.find((candidate) => candidate.srcDir === "chat/fs");
    if (entry === undefined) throw new Error("./chat/fs is missing from the Entry Point Manifest");

    expect(entry.specifier).toBe("./chat/fs");
    expect(entry.runtime).toBe("host");
    expect(entry.capabilities).toEqual(["fs"]);
    expect(INTERNAL_ALLOWED["chat/fs"]).toEqual(["chat", "chat/server", "chat/fs"]);

    // Zero peers: the filesystem store may only use host built-ins and kit internals.
    for (const peer of ["openai", "zod", "@trpc/server", "solid-js", "@kobalte/core"]) {
      expect(PEERS_ALLOWED["chat/fs"]!(peer, false), peer).toBe(false);
    }

    const storeFile = resolve(srcRoot, "chat/fs/file-attachment-store.ts");
    expect(areaOf(storeFile)).toBe("chat/fs");
    expect(runtimeOfArea(areaOf(storeFile))).toBe("host");
    expect(isWebFile(storeFile)).toBe(false);

    // No web area may import the host filesystem module, directly or transitively.
    for (const webEntry of ENTRY_POINTS.filter((candidate) => candidate.runtime === "web")) {
      expect(INTERNAL_ALLOWED[webEntry.srcDir], webEntry.srcDir).not.toContain("chat/fs");
    }
    for (const [area, allowed] of Object.entries(INTERNAL_ALLOWED)) {
      if (runtimeOfArea(area) === "web") expect(allowed, area).not.toContain("chat/fs");
    }

    expect(HOST_IMPORT_GUARD.relative.test("chat/fs/index.ts")).toBe(true);
    expect(HOST_IMPORT_GUARD.relative.test("chat/fs/file-attachment-store.ts")).toBe(true);
    expect(HOST_IMPORT_GUARD.specifier.test("@pelen/kit/chat/fs")).toBe(true);
    expect(HOST_IMPORT_GUARD.specifier.test("@pelen/kit/chat/fs/index.js")).toBe(true);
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
          if (area === "cli") expect(specifier, label).toMatch(/^node:/);
          continue; // host areas may; web areas are checked by the strict Node-usage test below
        } else {
          expect(PEERS_ALLOWED[area]!(specifier, typeOnly), label).toBe(true);
        }
      }
    }
  });

  it("classifies node: and bare built-in specifiers", () => {
    for (const builtin of [
      "node:fs",
      "fs",
      "fs/promises",
      "node:test",
      "crypto",
      "perf_hooks",
      // Prefix-only built-ins: `builtinModules` lists these as `node:<name>`;
      // the bare name can never be imported, so it must not classify as a built-in.
      "node:sqlite",
      "node:sea",
    ]) {
      expect(isBuiltinSpecifier(builtin), builtin).toBe(true);
    }
    for (const notBuiltin of [
      "openai",
      "zod",
      "@trpc/server",
      "./fs.js",
      "fsx",
      "sqlite",
      "test",
      "sea",
    ]) {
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

  it("flags Node-only globals reached through globalThis and ignores Web globals", () => {
    // `globalThis.<node global>` is a property access, not an identifier, so the
    // identifier scan must resolve the member symbol. Web globals shared with DOM
    // (setTimeout, crypto) must stay allowed.
    expect(
      scanVirtual({
        "members.ts": [
          "export const a = globalThis.process.env.X;",
          'export const b = globalThis.Buffer.from("x");',
          "export const c = globalThis.setTimeout(() => {}, 1);",
          "export const d = globalThis.crypto.randomUUID();",
        ].join("\n"),
        // Type position: `typeof globalThis.Buffer` is a qualified name, not a property access.
        "typeMembers.ts": [
          "export type E = typeof globalThis.Buffer;",
          "export type W = typeof globalThis.setTimeout;",
        ].join("\n"),
      }),
    ).toEqual({ "members.ts": ["Buffer", "process"], "typeMembers.ts": ["Buffer"] });
  });

  it("flags equivalent globalThis member forms and still ignores Web globals and a local globalThis", () => {
    // Each form lives in its own file so dropping any single detection branch turns this red.
    expect(
      scanVirtual({
        "element.ts": [
          'export const a = globalThis["process"].env.X;',
          "export const b = globalThis[`process`];",
          'export const c = globalThis["setTimeout"](() => {}, 1);',
          'export const d = globalThis["crypto"].randomUUID();',
        ].join("\n"),
        "parens.ts": [
          "export const a = (globalThis).process.env.X;",
          "export const b = ((globalThis)).setTimeout(() => {}, 1);",
          "export const c = (globalThis).crypto.randomUUID();",
        ].join("\n"),
        "destructured.ts": [
          "const { process, setTimeout, crypto } = globalThis;",
          "export const a = [process.env.X, setTimeout, crypto];",
        ].join("\n"),
        "localGlobalThis.ts": [
          "const globalThis = { process: { env: {} as Record<string, string> }, Buffer: 1 };",
          'export const a = globalThis["process"].env.X;',
          "export const b = (globalThis).Buffer;",
          "const { process } = globalThis;",
          "export const c = [process.env.X, globalThis.process];",
          "export function f(globalThis: { Buffer: string }): string {",
          "  const { Buffer } = globalThis;",
          '  return Buffer + globalThis["Buffer"];',
          "}",
        ].join("\n"),
      }),
    ).toEqual({ "element.ts": ["process"], "parens.ts": ["process"], "destructured.ts": ["process"], "localGlobalThis.ts": [] });
  });

  it("flags Node globals on typed global aliases and ignores ordinary object members", () => {
    expect(
      scanVirtual({
        "alias.ts": "const host = globalThis; export const x = () => host.process.env;",
        "window.tsx": "export const x = window.process;",
        "self.ts": "export const x = self.process;",
        "type.ts": "const host = globalThis; export type T = typeof host.Buffer;",
        "namespace.ts": "export type T = globalThis.NodeJS.Timeout;",
        "element.ts": 'const host = globalThis; export const x = host["Buffer"].from("x");',
        "binding.ts": "const host = globalThis; export const { process, Buffer: B, crypto } = host;",
        "local.ts": [
          "const obj = { process: 1, Buffer: 2 };",
          'export const x = [obj.process, obj["Buffer"]];',
          "export type T = typeof obj.Buffer;",
          "export const { process, Buffer: B } = obj;",
        ].join("\n"),
      }),
    ).toEqual({
      "alias.ts": ["process"],
      "window.tsx": ["process"],
      "self.ts": ["process"],
      "type.ts": ["Buffer"],
      "namespace.ts": ["NodeJS"],
      "element.ts": ["Buffer"],
      "binding.ts": ["Buffer", "process"],
      "local.ts": [],
    });
  });

  it("sees through casts and non-null assertions on globalThis", () => {
    // `getSymbolAtLocation` on `(globalThis as X).process` resolves against the cast type, so each
    // form must be resolved by name against the unwrapped `globalThis`. One form per file.
    expect(
      scanVirtual({
        "asAny.ts": "export const a = (globalThis as any).process.env.X;",
        "asStructural.ts": "export const a = (globalThis as { process?: unknown }).process;",
        "angle.ts": "export const a = (<any>globalThis).process;",
        "satisfies.ts": "export const a = (globalThis satisfies object).process;",
        "nonNull.ts": "export const a = globalThis!.process;",
        "nested.ts": "export const a = ((globalThis as unknown as any)!).process;",
        "elementCast.ts": 'export const a = (globalThis as any)["process"];',
        "destructuredCast.ts": "export const { process: p } = globalThis as any;\nconst { Buffer } = globalThis as any;\nexport const b = Buffer;",
        "webCasts.ts": [
          "export const a = (globalThis as any).crypto;",
          "export const b = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;",
          "export const c = (<any>globalThis).setTimeout;",
          'export const d = (globalThis as any)["fetch"];',
          "export const e = globalThis!.crypto;",
        ].join("\n"),
        "localCast.ts": [
          "const globalThis = { process: { env: {} as Record<string, string> } };",
          "export const a = (globalThis as any).process;",
          'export const b = (globalThis as { process: unknown })["process"];',
          "export const c = globalThis!.process;",
        ].join("\n"),
      }),
    ).toEqual({
      "asAny.ts": ["process"],
      "asStructural.ts": ["process"],
      "angle.ts": ["process"],
      "satisfies.ts": ["process"],
      "nonNull.ts": ["process"],
      "nested.ts": ["process"],
      "elementCast.ts": ["process"],
      "destructuredCast.ts": ["Buffer", "process"],
      "webCasts.ts": [],
      "localCast.ts": [],
    });
  });

  it("flags a triple-slash types=node reference in a web file", () => {
    // A `/// <reference types="node" />` directive pulls Node types into a web
    // file without any identifier or import, so the fixture scan must surface it
    // as a violation named `node`; a `lib` reference must not.
    expect(
      scanVirtual({
        "refs.ts": ['/// <reference types="node" />', "export const a = 1;"].join("\n"),
        "safe.ts": ['/// <reference lib="dom" />', "export const a = 1;"].join("\n"),
      }),
    ).toEqual({ "refs.ts": ["node"], "safe.ts": [] });
  });

  it("reports a Node types reference in any web file, including the env.ts global exemption", () => {
    const usage = { globals: [], references: ["node"] };
    expect(nodeUsageViolations("src/chat/index.ts", usage)).toEqual([
      { file: "src/chat/index.ts", kind: "reference", name: "node" },
    ]);
    expect(nodeUsageViolations("src/ai/env.ts", usage)).toEqual([
      { file: "src/ai/env.ts", kind: "reference", name: "node" },
    ]);
  });

  it("exempts only src/ai/env.ts from Node global violations", () => {
    const usage = { globals: ["process"], references: [] };
    expect(nodeUsageViolations("src/ai/env.ts", usage)).toEqual([]);
    expect(nodeUsageViolations("src/ai/router.ts", usage)).toEqual([
      { file: "src/ai/router.ts", kind: "global", name: "process" },
    ]);
  });

  it("forbids Node built-ins and Node globals in web Entry Points", () => {
    expect(collectViolations().map(violationKey), "web-area Node usage: use Web APIs or a Host Entry Point").toEqual([]);
  }, 120_000);

  it("keeps src/server on leaf modules: no area barrels, no host-specific modules", () => {
    const serverFiles = files.filter((f) => areaOf(f) === "server");
    let checkedCrossArea = 0;
    expect(serverFiles.length).toBeGreaterThan(0);
    for (const file of serverFiles) {
      for (const { specifier } of importDetailsOf(file)) {
        const label = `${relative(root, file)} -> ${specifier}`;
        expect(isServerForbiddenTarget(file, specifier), label).toBe(false);
        const target = resolveInternal(file, specifier);
        if (target !== undefined && target !== "server") checkedCrossArea += 1;
      }
    }
    expect(checkedCrossArea).toBeGreaterThan(0);
  });

  it("flags barrels and host-specific targets in the src/server rule", () => {
    const from = resolve(root, "src/server/features/sample.ts");
    for (const bad of [
      "../../chat/index.js",
      "../../chat/server/index.js",
      "../../ai/index.js",
      "../../system/index.js",
      "../../system/server/index.js",
      "../../eval/index.js",
      "../../eval/server/index.js",
      "../../rpc/index.js",
      "../../themes/index.js",
      "../../system/native/probe.js",
      "../../system/native/linux.js",
      "../../system/native/macos.js",
      "../../system/native/gpu.js",
      "../../system/native/os-utils.js",
      "../../eval/fs/file-store.js",
      "../../ai/fs/cooldowns/file.js",
      "../../chat/fs/index.js",
      "../../chat/fs/file-attachment-store.js",
    ]) {
      expect(isServerForbiddenTarget(from, bad), bad).toBe(true);
    }
    for (const ok of [
      "../types.js",
      "../index.js",
      "../../chat/protocol.js",
      "../../chat/server/handler.js",
      "../../system/server/http.js",
      "../../eval/server/http.js",
      "../../eval/server/engine.js",
      "../../ai/types.js",
    ]) {
      expect(isServerForbiddenTarget(from, ok), ok).toBe(false);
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
    let checkedCliJsFiles = 0;

    for (const file of distFiles) {
      const rel = relative(distRoot, file).replaceAll("\\", "/");
      const isJs = file.endsWith(".js");
      const isDts = file.endsWith(".d.ts");
      if (isJs) checkedJsFiles += 1;
      if (isDts) checkedDtsFiles += 1;

      // skills/ and cli/ embed docs and Starter App sources that mention UI peers as text, so
      // they are checked by import specifier instead of by content.
      if (rel.startsWith("skills/") || rel.startsWith("cli/")) {
        if (rel.startsWith("skills/") && isJs) checkedSkillsJsFiles += 1;
        if (rel.startsWith("skills/") && isDts) checkedSkillsDtsFiles += 1;
        if (rel.startsWith("cli/") && isJs) checkedCliJsFiles += 1;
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
    expect(checkedCliJsFiles).toBeGreaterThan(0);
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

  it("unions the RPC-client guards with Host Entry Points without dropping */server, ai or node:", () => {
    for (const specifier of [
      "@pelen/kit/chat/server",
      "@pelen/kit/rpc/server/x",
      "@pelen/kit/ai",
      "node:fs",
      "@pelen/kit/system/native",
      "@pelen/kit/eval/fs/x",
    ]) {
      expect(specifier).toMatch(FORBIDDEN_RPC_CLIENT_SPECIFIER);
    }
    for (const rel of ["server/index.js", "chat/server/index.js", "rpc/server/x.js", "ai/index.js", "system/native/index.js", "eval/fs/index.js"]) {
      expect(rel).toMatch(FORBIDDEN_RPC_CLIENT_REL);
    }
    for (const allowed of ["@pelen/kit/chat", "@pelen/kit/system", "@pelen/kit/eval", "@pelen/kit/themes"]) {
      expect(allowed).not.toMatch(FORBIDDEN_RPC_CLIENT_SPECIFIER);
    }
    expect("system/index.js").not.toMatch(FORBIDDEN_RPC_CLIENT_REL);
  });

  it("keeps dist/rpc client free of server/ai/node/openai imports and keeps @trpc confined to dist/rpc and zod to dist/rpc and dist/media", () => {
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
            expect(targetRel, `${rel} -> ${specifier}`).not.toMatch(FORBIDDEN_RPC_CLIENT_REL);
          }
        }
      }

      if (!isRpc) {
        checkedNonRpcFiles += 1;
        for (const specifier of importsOf(file)) {
          expect(specifier, `${rel} -> ${specifier}`).not.toMatch(
            rel.startsWith("media/") ? /^(?!\.\.?\/|zod$)/ : /^(?:@trpc|zod)(?:\/|$)/,
          );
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
      "@pelen/kit/server",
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

  it("keeps the @pelen/kit/testing runtime closure free of Node built-ins", () => {
    const seen = new Set<string>();
    const edges = new Set<string>();
    const walk = (file: string): void => {
      if (seen.has(file)) return;
      seen.add(file);
      for (const { specifier, typeOnly } of importDetailsOf(file)) {
        if (typeOnly) continue;
        if (specifier.startsWith(".")) {
          walk(resolve(dirname(file), specifier.replace(/\.js$/, ".ts")));
        } else if (isBuiltinSpecifier(specifier)) {
          edges.add(`${relative(root, file).replaceAll("\\", "/")} -> ${specifier}`);
        }
      }
    };
    walk(resolve(root, "src/testing/index.ts"));
    expect(seen.size).toBeGreaterThan(10);
    expect([...edges]).toEqual([]);
  });
});
