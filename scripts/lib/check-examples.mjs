// @ts-check
// Doc Example compilation (#83): every ```ts / ```tsx block of a public symbol's or member's `@example` becomes a
// virtual module that is type-checked against the package's published declarations (`package.json#exports` types).
// `compileVirtualModules` is generic: any caller can type-check in-memory modules against a package's public types.
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import ts from "typescript";
import { typesEntries } from "./api-model.mjs";
import { matchesFilter, violationId } from "./doc-rules.mjs";

/** @typedef {import("./api-model.d.mts").ApiLocation} ApiLocation */
/** @typedef {import("./api-model.d.mts").ApiModel} ApiModel */
/** @typedef {import("./api-model.d.mts").ApiDoc} ApiDoc */
/** @typedef {import("./doc-rules.d.mts").CoverageFilter} CoverageFilter */
/** @typedef {import("./doc-rules.d.mts").Violation} Violation */
/** @typedef {import("./check-examples.d.mts").ExampleUnit} ExampleUnit */
/** @typedef {import("./check-examples.d.mts").VirtualModule} VirtualModule */
/** @typedef {import("./check-examples.d.mts").ExampleDiagnostic} ExampleDiagnostic */

/** Directory (under the package root) that holds the virtual example modules; nothing is written to disk. */
const EXAMPLES_DIR = "__api_examples__";

/**
 * Doc Examples may import only the package itself (any subpath), `solid-js`, `zod`, `@trpc/*` and `node:*`.
 * @param {string} specifier
 * @param {string} packageName
 * @returns {boolean}
 */
export function isAllowedExampleImport(specifier, packageName) {
  const pkg = packageName.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  return new RegExp(`^(?:${pkg}(?:/.+)?|solid-js(?:/.+)?|zod(?:/.+)?|@trpc/.+|node:.+)$`).test(specifier);
}

/** Ambient declarations for the package's stylesheet exports; never reported, never written to disk. */
const AMBIENT_FILE = "__api_examples_ambient__.d.ts";

/**
 * Compiler options for examples: what a strict, bundler-based consumer of the package would use (the strict flags of
 * the repository `tsconfig.json`, including `verbatimModuleSyntax`, so type-only imports need `import type`).
 * @param {Record<string, string[]>} paths
 * @returns {ts.CompilerOptions}
 */
const compilerOptions = (paths) => ({
  target: ts.ScriptTarget.ES2023,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  lib: ["lib.es2023.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
  types: ["node"],
  jsx: ts.JsxEmit.Preserve,
  jsxImportSource: "solid-js",
  strict: true,
  noUncheckedIndexedAccess: true,
  verbatimModuleSyntax: true,
  forceConsistentCasingInFileNames: true,
  noEmit: true,
  skipLibCheck: true,
  paths,
});

/**
 * `declare module "<specifier>";` for every `.css` key of `package.json#exports`, so side-effect imports of the
 * package's stylesheets compile (as with a bundler's CSS handling) while misspelled specifiers still fail.
 * @param {{ name: string, exports?: unknown }} pkg
 * @returns {string}
 */
function cssModuleDeclarations(pkg) {
  const exportsMap = pkg.exports;
  if (!exportsMap || typeof exportsMap !== "object" || Array.isArray(exportsMap)) return "";
  return Object.keys(exportsMap)
    .filter((key) => key.startsWith("./") && key.endsWith(".css"))
    .map((key) => `declare module ${JSON.stringify(`${pkg.name}/${key.slice(2)}`)};\n`)
    .join("");
}

/**
 * Every ancestor directory of `fileName` (resolved, nearest first).
 * @param {string} fileName
 * @returns {string[]}
 */
function ancestors(fileName) {
  /** @type {string[]} */
  const out = [];
  for (let dir = dirname(fileName); ; dir = dirname(dir)) {
    out.push(dir);
    if (dirname(dir) === dir) return out;
  }
}

/**
 * A virtual file name that is unique ignoring case among `used` (TypeScript rejects names differing only in casing,
 * TS1149) and never a declaration file name: `.`-separated basename segments equal to `d` become `d_` (TypeScript
 * treats `x.d.<anything>.ts` as a declaration file, which `skipLibCheck` never checks). Collisions get `~2`, `~3`, …
 * before the extension. Records the result in `used`.
 * @param {string} fileName
 * @param {Set<string>} used lowercased names already taken
 * @returns {string}
 */
function uniqueVirtualName(fileName, used) {
  const ext = extname(fileName);
  const stem = basename(fileName, ext)
    .split(".")
    .map((segment) => (/^d$/i.test(segment) ? `${segment}_` : segment))
    .join(".");
  const dir = dirname(fileName);
  let name = join(dir, `${stem}${ext}`);
  for (let n = 2; used.has(name.toLowerCase()); n++) name = join(dir, `${stem}~${n}${ext}`);
  used.add(name.toLowerCase());
  return name;
}

/**
 * `{ [public specifier]: [absolute types file] }` for every `package.json#exports` entry with `types`.
 * @param {string} packageRoot
 * @returns {Record<string, string[]>}
 */
function pathsFor(packageRoot) {
  const pkg = readPackageJson(packageRoot);
  return Object.fromEntries(typesEntries(pkg, packageRoot).map((entry) => [entry.specifier, [entry.typesFile]]));
}

/**
 * @param {string} packageRoot
 * @returns {{ name: string, exports?: Record<string, unknown> }}
 */
function readPackageJson(packageRoot) {
  return JSON.parse(readFileSync(resolve(packageRoot, "package.json"), "utf8"));
}

/**
 * Type-checks in-memory modules in one program, resolving the package's own specifiers to its published types
 * (`paths`, defaulting to the `package.json#exports` types of `packageRoot`). The modules may import each other
 * with relative specifiers (`./other.js`), and the package's `.css` exports are declared as ambient modules.
 * Returns diagnostics of the virtual files (1-based line/column) plus option/global diagnostics with
 * `fileName: "<global>"`.
 * @param {readonly VirtualModule[]} files
 * @param {{ packageRoot: string, paths?: Record<string, string[]> }} options
 * @returns {ExampleDiagnostic[]}
 */
export function compileVirtualModules(files, { packageRoot, paths }) {
  const root = resolve(packageRoot);
  const options = compilerOptions(paths ?? pathsFor(root));
  /** @type {Map<string, string>} */
  const reported = new Map(files.map((f) => [resolve(f.fileName), f.source]));
  if (reported.size === 0) return [];
  /** @type {Map<string, string>} */
  const virtual = new Map(reported);
  const ambient = existsSync(resolve(root, "package.json")) ? cssModuleDeclarations(readPackageJson(root)) : "";
  if (ambient) virtual.set(resolve(root, AMBIENT_FILE), ambient);
  /** @type {Set<string>} */
  const virtualDirs = new Set([...virtual.keys()].flatMap(ancestors));

  const host = ts.createCompilerHost(options);
  // Type roots (`@types/node`) and node_modules lookups start at the package root, not at the caller's cwd.
  host.getCurrentDirectory = () => root;
  const getSourceFile = host.getSourceFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  const readFile = host.readFile.bind(host);
  const directoryExists = host.directoryExists?.bind(host);
  const getDirectories = host.getDirectories?.bind(host);
  host.getSourceFile = (name, languageVersion, onError, shouldCreate) => {
    const text = virtual.get(resolve(name));
    return text !== undefined
      ? ts.createSourceFile(name, text, languageVersion, true)
      : getSourceFile(name, languageVersion, onError, shouldCreate);
  };
  host.fileExists = (name) => virtual.has(resolve(name)) || fileExists(name);
  host.readFile = (name) => virtual.get(resolve(name)) ?? readFile(name);
  // Module resolution only probes files in directories that exist, so virtual parents must exist too.
  host.directoryExists = (dir) => virtualDirs.has(resolve(dir)) || (directoryExists?.(dir) ?? false);
  host.getDirectories = (dir) => {
    const parent = resolve(dir);
    const children = [...virtualDirs].filter((d) => dirname(d) === parent && d !== parent).map((d) => basename(d));
    const onDisk = directoryExists?.(dir) ? (getDirectories?.(dir) ?? []) : [];
    return [...new Set([...onDisk, ...children])];
  };

  const program = ts.createProgram({ rootNames: [...virtual.keys()], options, host });
  /** @type {ExampleDiagnostic[]} */
  const out = [];
  for (const d of [...program.getOptionsDiagnostics(), ...program.getGlobalDiagnostics()]) {
    out.push({ fileName: "<global>", line: 0, column: 0, code: d.code, message: messageText(d) });
  }
  for (const name of reported.keys()) {
    const sf = program.getSourceFile(name);
    if (!sf) continue;
    for (const d of [...program.getSyntacticDiagnostics(sf), ...program.getSemanticDiagnostics(sf)]) {
      if (!d.file || resolve(d.file.fileName) !== name || d.start === undefined) continue;
      const { line, character } = d.file.getLineAndCharacterOfPosition(d.start);
      out.push({ fileName: name, line: line + 1, column: character + 1, code: d.code, message: messageText(d) });
    }
  }
  return out;
}

/**
 * One fenced ```ts / ```tsx block per unit, for canonical own symbols (scoped by their declaration) and their members
 * (scoped by the member's own declaration), in model order. File names are unique ignoring case.
 * @param {ApiModel} model
 * @param {CoverageFilter} [filter]
 * @returns {ExampleUnit[]}
 */
export function collectExamples(model, filter) {
  /** @type {ExampleUnit[]} */
  const units = [];
  /** @type {Set<string>} */
  const usedNames = new Set();
  /** @type {Map<string, string[] | null>} */
  const fileLines = new Map();
  for (const symbol of Object.values(model.symbols)) {
    if (symbol.external) continue;
    const entry = model.entries.find((e) => e.slug === symbol.home);
    if (!entry?.exports.some((e) => e.symbolId === symbol.id && e.canonical)) continue;
    /**
     * @param {ApiDoc} doc
     * @param {ApiLocation} owner
     * @param {string} [member]
     */
    const add = (doc, owner, member) => {
      doc.examples.forEach((example, e) => {
        example.blocks.forEach((block, b) => {
          if (block.lang !== "ts" && block.lang !== "tsx") return;
          const base = `${symbol.name}${member === undefined ? "" : `.${member.replace(/[^\w.-]/g, "_")}`}`;
          /** @type {ApiLocation} */
          const location = { dts: owner.dts, line: block.line };
          if (owner.src !== undefined && owner.srcLine !== undefined) {
            location.src = owner.src;
            location.srcLine = sourceBlockLine(model.packageRoot, owner, block, fileLines);
          }
          /** @type {ExampleUnit} */
          const unit = {
            specifier: entry.specifier,
            symbol: symbol.name,
            exampleIndex: e + 1,
            blockIndex: b + 1,
            lang: block.lang,
            code: block.code,
            fileName: uniqueVirtualName(
              resolve(model.packageRoot, EXAMPLES_DIR, symbol.home, `${base}.${e + 1}.${b + 1}.${block.lang}`),
              usedNames,
            ),
            location,
          };
          if (member !== undefined) unit.member = member;
          units.push(unit);
        });
      });
    };
    if (matchesFilter(model, symbol.home, symbol.location, filter)) add(symbol.doc, symbol.location);
    for (const member of symbol.members) {
      if (matchesFilter(model, symbol.home, member.location, filter)) add(member.doc, member.location, member.path);
    }
  }
  return units;
}

/**
 * `src/` line of an example block's first code line. Declaration files drop `//` comments between a doc comment and
 * its declaration, so offsetting from the mapped declaration line can be wrong: instead locate the doc comment above
 * the mapped `src` declaration and find the block's first non-blank code line in it (the occurrence nearest the
 * position the `.d.ts` doc comment predicts). Falls back to the declaration offset when a file is unreadable or the
 * line is not found.
 * @param {string} packageRoot
 * @param {ApiLocation} owner location of the documented declaration, with `src`/`srcLine`
 * @param {{ code: string, line: number }} block
 * @param {Map<string, string[] | null>} fileLines cache of split files
 * @returns {number}
 */
function sourceBlockLine(packageRoot, owner, block, fileLines) {
  const srcLine = /** @type {number} */ (owner.srcLine);
  const fallback = srcLine - (owner.line - block.line);
  /** @param {string} file */
  const linesOf = (file) => {
    const path = resolve(packageRoot, file);
    if (!fileLines.has(path)) fileLines.set(path, existsSync(path) ? readFileSync(path, "utf8").split("\n") : null);
    return fileLines.get(path) ?? null;
  };
  const src = linesOf(/** @type {string} */ (owner.src));
  const srcDoc = src && docCommentAbove(src, srcLine);
  if (!src || !srcDoc) return fallback;
  const code = block.code.split("\n");
  const first = code.findIndex((line) => line.trim() !== "");
  if (first < 0) return fallback;
  const needle = /** @type {string} */ (code[first]).trim();
  const dts = linesOf(owner.dts);
  const dtsDoc = dts && docCommentAbove(dts, owner.line);
  const expected = dtsDoc ? srcDoc.start + (block.line + first - dtsDoc.start) : srcDoc.end;
  /** @type {number | undefined} */
  let best;
  for (let line = srcDoc.start; line <= srcDoc.end; line++) {
    if (docCommentText(/** @type {string} */ (src[line - 1])) !== needle) continue;
    if (best === undefined || Math.abs(line - expected) < Math.abs(best - expected)) best = line;
  }
  return best === undefined ? fallback : best - first;
}

/**
 * 1-based line range of the `/** … *\/` comment that ends right above `declLine`, skipping blank and `//` lines.
 * @param {readonly string[]} lines
 * @param {number} declLine 1-based
 * @returns {{ start: number, end: number } | undefined}
 */
function docCommentAbove(lines, declLine) {
  let i = declLine - 2;
  while (i >= 0 && (/** @type {string} */ (lines[i]).trim() === "" || /** @type {string} */ (lines[i]).trim().startsWith("//"))) i--;
  if (i < 0 || !(/** @type {string} */ (lines[i]).trimEnd().endsWith("*/"))) return undefined;
  const end = i + 1;
  while (i >= 0 && !(/** @type {string} */ (lines[i]).includes("/**"))) i--;
  return i < 0 ? undefined : { start: i + 1, end };
}

/**
 * Text of a doc comment line without its leading `*`, trimmed.
 * @param {string} line
 */
const docCommentText = (line) => line.replace(/^\s*\*/, "").trim();

/**
 * Top-level `declare global { … }` and `declare module "…" { … }` blocks with their 1-based line. Examples share one
 * program, so such augmentations would leak into every other Doc Example.
 * @param {ts.SourceFile} sf
 * @returns {{ kind: "declare global" | "declare module", line: number }[]}
 */
function augmentations(sf) {
  /** @type {{ kind: "declare global" | "declare module", line: number }[]} */
  const out = [];
  /** @param {ts.Node} node */
  const visit = (node) => {
    if (ts.isModuleDeclaration(node)) {
      const global = (node.flags & ts.NodeFlags.GlobalAugmentation) !== 0;
      if (global || ts.isStringLiteral(node.name)) {
        const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
        out.push({ kind: global ? "declare global" : "declare module", line });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/**
 * Checks Doc Examples: `example-import` for unsupported import forms or module specifiers and `example-compiles` for
 * `declare global` / `declare module` augmentations (such units are not compiled), then `example-compiles` for every
 * TypeScript diagnostic of the remaining units, mapped back to the `.d.ts` line. Sorted by `violationId`.
 * @param {readonly ExampleUnit[]} units
 * @param {{ packageRoot: string }} options
 * @returns {Violation[]}
 */
export function compileExamples(units, { packageRoot }) {
  const root = resolve(packageRoot);
  const { name: packageName } = readPackageJson(root);
  /** @type {Violation[]} */
  const out = [];
  /** @type {Map<string, ExampleUnit>} */
  const compiled = new Map();
  /** @type {Set<string>} */
  const usedNames = new Set();

  for (const unit of units) {
    const sf = ts.createSourceFile(unit.fileName, unit.code, ts.ScriptTarget.ES2023, true, scriptKind(unit));
    let rejected = false;
    for (const { message, line } of scanExampleImports(sf, packageName)) {
      rejected = true;
      out.push(unitViolation(unit, "example-import", `example ${unit.exampleIndex}:${line} ${message}`, line));
    }
    for (const { kind, line } of augmentations(sf)) {
      rejected = true;
      out.push(
        unitViolation(
          unit,
          "example-compiles",
          `example ${unit.exampleIndex}:${line} must not use ${kind}: examples share one program, so it would leak into every other Doc Example (declare host values with declare const)`,
          line,
        ),
      );
    }
    // Unit names are unique already when they come from collectExamples; this also covers hand-built units.
    if (!rejected) compiled.set(uniqueVirtualName(resolve(unit.fileName), usedNames), unit);
  }

  const diagnostics = compileVirtualModules(
    [...compiled.entries()].map(([fileName, unit]) => ({ fileName, source: `${unit.code}\nexport {};\n` })),
    { packageRoot: root },
  );
  const global = diagnostics.filter((d) => d.fileName === "<global>");
  if (global.length > 0) {
    throw new Error(`check-examples: compiler setup failed: ${global.map((d) => `TS${d.code}: ${d.message}`).join("; ")}`);
  }
  for (const d of diagnostics) {
    const unit = compiled.get(d.fileName);
    if (!unit) continue;
    out.push(unitViolation(unit, "example-compiles", `example ${unit.exampleIndex}:${d.line} TS${d.code}: ${d.message}`, d.line));
  }

  return out
    .map((v) => /** @type {const} */ ([violationId(v), v]))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, v]) => v);
}

/**
 * @param {ExampleUnit} unit
 * @returns {ts.ScriptKind}
 */
const scriptKind = (unit) => (unit.lang === "tsx" ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

/** @param {ts.Expression} expr */
function unwrapCallee(expr) {
  for (;;) {
    if (
      ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) ||
      ts.isTypeAssertionExpression(expr) || ts.isNonNullExpression(expr) || ts.isSatisfiesExpression(expr)
    ) {
      expr = expr.expression;
    } else if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.CommaToken) {
      expr = expr.right;
    } else {
      return expr;
    }
  }
}

/**
 * Import forms and module specifiers rejected by the Doc Example allowlist, with their 1-based line.
 * @param {ts.SourceFile} sf
 * @param {string} packageName
 * @returns {{ message: string, line: number }[]}
 */
function scanExampleImports(sf, packageName) {
  /** @type {{ message: string, line: number }[]} */
  const out = [];
  /** @param {ts.Node} node @param {string} message */
  const report = (node, message) => {
    out.push({ message, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1 });
  };
  /** @param {ts.Node} node @param {string} form */
  const reportCommonJs = (node, form) => {
    report(node, `must use ESM import from a public ${packageName} entry point instead of ${form}`);
  };
  /** @param {ts.Node | undefined} node */
  const checkSpecifier = (node) => {
    if (!node || !ts.isStringLiteralLike(node) || isAllowedExampleImport(node.text, packageName)) return;
    report(node, `imports "${node.text}" (allowed: ${packageName}*, solid-js*, zod, @trpc/*, node:*)`);
  };
  /** @param {ts.Node} node */
  const visit = (node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) checkSpecifier(node.moduleSpecifier);
    else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      reportCommonJs(node, "import = require()");
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) checkSpecifier(node.argument.literal);
    else if (ts.isCallExpression(node)) {
      const { expression, arguments: args } = node;
      if (expression.kind === ts.SyntaxKind.ImportKeyword) {
        const [specifier] = args;
        if (args.length === 1 && specifier && ts.isStringLiteralLike(specifier)) {
          checkSpecifier(specifier);
        } else {
          report(node, "must pass exactly one static string literal to dynamic import() so the allowlist can verify the specifier");
        }
      } else {
        const callee = unwrapCallee(expression);
        let name;
        if (ts.isIdentifier(callee)) name = callee.text;
        else if (ts.isPropertyAccessExpression(callee)) name = callee.name.text;
        else if (ts.isElementAccessExpression(callee) && ts.isStringLiteralLike(callee.argumentExpression)) {
          name = callee.argumentExpression.text;
        }
        if (name === "require" || name === "createRequire") {
          reportCommonJs(node, `${name}()`);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/**
 * @param {ExampleUnit} unit
 * @param {"example-import" | "example-compiles"} rule
 * @param {string} message
 * @param {number} line 1-based line inside the code block
 * @returns {Violation}
 */
function unitViolation(unit, rule, message, line) {
  /** @type {ApiLocation} */
  const location = { dts: unit.location.dts, line: unit.location.line + line - 1 };
  if (unit.location.src !== undefined && unit.location.srcLine !== undefined) {
    location.src = unit.location.src;
    location.srcLine = unit.location.srcLine + line - 1;
  }
  /** @type {Violation} */
  const v = { rule, specifier: unit.specifier, symbol: unit.symbol, detail: `${unit.exampleIndex}.${unit.blockIndex}`, message, location };
  if (unit.member !== undefined) v.member = unit.member;
  return v;
}

/**
 * Single-line diagnostic text (chained messages joined by a space).
 * @param {ts.Diagnostic} d
 */
function messageText(d) {
  return ts.flattenDiagnosticMessageText(d.messageText, "\n").replace(/\s*\n\s*/g, " ").trim();
}
