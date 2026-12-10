// Dependency-free import-graph walker over tsc-emitted ESM and .d.ts files.
// Web-standard only (URL, String/Array/Set/Object built-ins): no `node:*`,
// no npm imports, so this file is copied verbatim into Bun/Deno tarball
// consumers. File reading, bare-specifier resolution and the built-in module
// list are injected by the caller (see `WalkImportGraphOptions`).
//
// Extraction relies on tsc's emit shape: every top-level `import` /
// `export … from` starts at column 0, so JSDoc `@example` imports (` * import`)
// and escaped string contents (e.g. `dist/skills/data.js`) never match.
// Literal dynamic `import("x")` is matched on lines that do not start with a
// comment marker (`*`, `//`, `/*`).

/* global URL -- Web-standard global in Node, Bun and Deno */

const STATIC_FROM =
  /^(?:import|export)\s+(?:type\s+)?(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\}|[\w$]+(?:\s*,\s*(?:\{[^}]*\}|\*\s+as\s+[\w$]+))?)\s*from\s*["']([^"'\n]+)["']/gm;
const SIDE_EFFECT = /^import\s*["']([^"'\n]+)["']/gm;
const DYNAMIC = /\bimport\s*\(\s*["']([^"'\\\n]+)["']\s*\)/g;
const COMMENT_LINE = /^\s*(?:\*|\/\/|\/\*)/;
const NODE_TYPES_REFERENCE = /^\/\/\/\s*<reference\s+types\s*=\s*["']node["']/m;
const RUNTIME_PREFIXES = ["node:", "bun:"];
/** @type {ReadonlyArray<readonly [RegExp, string]>} */
const DTS_EXTENSIONS = [
  [/\.jsx?$/, ".d.ts"],
  [/\.mjs$/, ".d.mts"],
  [/\.cjs$/, ".d.cts"],
];

/**
 * Lists module specifiers imported by an ES module or declaration file: static
 * `import`/`export … from` first, then side-effect `import "x"`, then literal
 * dynamic `import("x")`, each in source order.
 * @param {string} source
 * @returns {string[]}
 */
export function extractModuleSpecifiers(source) {
  const found = [];
  for (const match of source.matchAll(STATIC_FROM)) found.push(match[1]);
  for (const match of source.matchAll(SIDE_EFFECT)) found.push(match[1]);
  for (const line of source.split("\n")) {
    if (COMMENT_LINE.test(line)) continue;
    for (const match of line.matchAll(DYNAMIC)) found.push(match[1]);
  }
  return found;
}

/**
 * Whether a declaration file pulls in `@types/node` via
 * `/// <reference types="node" />`.
 * @param {string} source
 * @returns {boolean}
 */
export function hasNodeTypesReference(source) {
  return NODE_TYPES_REFERENCE.test(source);
}

/**
 * Whether `specifier` names a runtime built-in: any `node:`/`bun:` specifier,
 * or a bare name listed verbatim in `builtins`.
 *
 * `builtins` is injected so this file stays free of `node:module`; pass
 * `builtinModules` from `node:module` (available in Node, Bun and Deno) or a
 * static list. Entries are matched exactly, never with `node:` stripped: since
 * Node 22+ `builtinModules` lists prefix-only modules as `node:sqlite`,
 * `node:test`, `node:sea`, … and the bare names `sqlite`/`test`/`sea` are
 * ordinary npm packages. Prefixed specifiers are already covered by the
 * `node:` rule.
 * @param {string} specifier
 * @param {readonly string[]} builtins
 * @returns {boolean}
 */
export function isBuiltinSpecifier(specifier, builtins) {
  if (RUNTIME_PREFIXES.some((prefix) => specifier.startsWith(prefix))) return true;
  return builtins.includes(specifier);
}

/**
 * @param {unknown} target
 * @param {readonly string[]} conditions
 * @returns {string | undefined}
 */
function pickTarget(target, conditions) {
  if (typeof target === "string") return target;
  if (target === null || typeof target !== "object" || Array.isArray(target)) return undefined;
  for (const [condition, value] of Object.entries(target)) {
    if (conditions.includes(condition)) {
      const picked = pickTarget(value, conditions);
      if (picked !== undefined) return picked;
    }
  }
  return undefined;
}

/**
 * Resolves an exact `package.json#exports` subpath for a condition list,
 * honouring the object's key order (first matching condition wins, nested
 * condition objects recurse). Patterns and array fallbacks are unsupported.
 * @param {Record<string, unknown>} exportsField
 * @param {string} subpath e.g. `"."` or `"./ai"`
 * @param {readonly string[]} conditions e.g. `["import", "default"]` or `["types"]`
 * @returns {string | undefined} the package-relative target, or `undefined`
 */
export function resolveExportTarget(exportsField, subpath, conditions) {
  if (!Object.hasOwn(exportsField, subpath)) return undefined;
  return pickTarget(exportsField[subpath], conditions);
}

/**
 * @param {string} specifier
 * @param {readonly string[]} stopPackages
 */
function isStopped(specifier, stopPackages) {
  return stopPackages.some((name) => specifier === name || specifier.startsWith(`${name}/`));
}

/** @param {string} specifier */
function toDeclarationSpecifier(specifier) {
  for (const [pattern, replacement] of DTS_EXTENSIONS) {
    if (pattern.test(specifier)) return specifier.replace(pattern, replacement);
  }
  return specifier;
}

/**
 * Breadth-first walk from `entries` over relative imports and resolved bare
 * specifiers. Reports built-in imports, unresolved bare specifiers, unreadable
 * files and (in `dts` mode) `/// <reference types="node" />`. Never descends
 * into `stopPackages` (e.g. `openai` and optional peers).
 * @param {import("./import-graph.d.mts").WalkImportGraphOptions} options
 * @returns {import("./import-graph.d.mts").ImportGraphResult}
 */
export function walkImportGraph({ entries, readText, resolveBare, builtins, stopPackages, dts = false }) {
  /** @type {string[]} */
  const files = [];
  /** @type {import("./import-graph.d.mts").ImportViolation[]} */
  const violations = [];
  const seen = new Set();
  const queue = [...entries];
  for (let index = 0; index < queue.length; index += 1) {
    const url = queue[index];
    if (seen.has(url)) continue;
    seen.add(url);
    let source;
    try {
      source = readText(url);
    } catch {
      violations.push({ from: url, specifier: url, reason: "unreadable" });
      continue;
    }
    files.push(url);
    if (dts && hasNodeTypesReference(source)) violations.push({ from: url, specifier: "node", reason: "node-types-reference" });
    for (const specifier of extractModuleSpecifiers(source)) {
      if (specifier.startsWith("./") || specifier.startsWith("../") || specifier.startsWith("file:")) {
        const target = dts ? toDeclarationSpecifier(specifier) : specifier;
        queue.push(new URL(target, url).href);
      } else if (isBuiltinSpecifier(specifier, builtins)) {
        violations.push({ from: url, specifier, reason: "builtin" });
      } else if (!isStopped(specifier, stopPackages)) {
        const resolved = resolveBare(specifier, url);
        if (resolved === undefined) violations.push({ from: url, specifier, reason: "unresolved" });
        else queue.push(resolved);
      }
    }
  }
  return { files, violations };
}
