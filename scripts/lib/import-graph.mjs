// Dependency-free import-graph walker over tsc-emitted ESM and .d.ts files.
// Web-standard only (URL, String/Array/Set/Object built-ins): no `node:*`,
// no npm imports, so this file is copied verbatim into Bun/Deno tarball
// consumers. File reading, bare-specifier resolution and the built-in module
// list are injected by the caller (see `WalkImportGraphOptions`).
//
// Static imports and re-exports are matched at line starts, following tsc's
// emit shape. Dynamic imports support quoted strings, substitution-free
// template literals, and import attributes.

/* global URL -- Web-standard global in Node, Bun and Deno */

const BEFORE_EXPRESSION = /^(?:return|case|throw|typeof|void|delete|in|instanceof|of|await|yield|new|else|do|default)$/;

/**
 * Blank comments while keeping line starts and literal specifiers intact.
 * @param {string} source
 */
function stripComments(source) {
  // Read one code token at a time. Literal contents are scanned separately.
  const token = /\s+|\/\/.*|\/\*[\s\S]*?\*\/|[$\p{ID_Continue}\u200c\u200d]+|\+\+|--|./uy;
  const interpolations = [];
  let depth = 0;
  let delimiter = "";
  let inClass = false;
  let canStartRegex = true;
  let afterDot = false;
  let code = "";
  let copied = 0;
  let i = 0;
  while (i < source.length) {
    if (delimiter) {
      const ch = source[i++];
      if (ch === "\\") {
        i++;
      } else if (delimiter === "`" && ch === "$" && source[i] === "{") {
        i++;
        interpolations.push(depth);
        delimiter = "";
        canStartRegex = true;
      } else if (delimiter === "/" && ch === "[") {
        inClass = true;
      } else if (inClass && ch === "]") {
        inClass = false;
      } else if (!inClass && ch === delimiter) {
        delimiter = "";
        canStartRegex = false;
      }
      continue;
    }

    token.lastIndex = i;
    const [text] = token.exec(source);
    i = token.lastIndex;
    if (/^\s/.test(text)) continue;
    if (text.startsWith("//") || text.startsWith("/*")) {
      code += source.slice(copied, i - text.length) + text.replace(/./g, " ");
      copied = i;
      continue;
    }

    if (text === "}" && interpolations.at(-1) === depth) {
      interpolations.pop();
      delimiter = "`";
    } else if (text === "'" || text === '"' || text === "`" || (text === "/" && canStartRegex)) {
      delimiter = text;
    } else {
      if (text === "{") depth++;
      if (text === "}") depth--;
      // A slash after an operand or postfix ++/-- is division. A keyword
      // used as a property name (e.g. obj.of) is also an operand.
      canStartRegex = "([{,;:?=!&|^~+-*/%<>".includes(text) || (!afterDot && BEFORE_EXPRESSION.test(text));
    }
    afterDot = text === ".";
  }
  return code + source.slice(copied);
}

const BRACES = String.raw`\{[^}]*\}`;
const STATIC_FROM = new RegExp(
  String.raw`^[^\S\r\n\u2028\u2029]*(?:import|export)\s+(?:type\s+)?(?:\*(?:\s+as\s+[\w$]+)?|${BRACES}|[\w$]+(?:\s*,\s*(?:${BRACES}|\*\s+as\s+[\w$]+))?)\s*from\s*["']([^"'\n]+)["']`,
  "gm",
);
const SIDE_EFFECT = /^[^\S\r\n\u2028\u2029]*import\s*["']([^"'\n]+)["']/gm;
const DYNAMIC = /\bimport\s*\(\s*(?:"([^"\\\n]+)"|'([^'\\\n]+)'|\x60((?:[^\x60\\$\n]|\$(?!\{))+)\x60)\s*[,)]/g;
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
  const code = stripComments(source);
  const found = [];
  for (const match of code.matchAll(STATIC_FROM)) found.push(match[1]);
  for (const match of code.matchAll(SIDE_EFFECT)) found.push(match[1]);
  for (const match of code.matchAll(DYNAMIC)) {
    found.push(match[1] ?? match[2] ?? match[3]);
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
 * specifiers. Reports built-in imports, unresolved (or throwing) bare
 * specifiers, unreadable files (attributed to the importing file and its
 * original specifier; entries report their own URL) and (in `dts` mode) `/// <reference types="node" />`. Never descends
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
  /** @type {{ url: string, from: string, specifier: string }[]} */
  const queue = entries.map((url) => ({ url, from: url, specifier: url }));
  for (let index = 0; index < queue.length; index += 1) {
    const { url, from, specifier: requested } = queue[index];
    if (seen.has(url)) continue;
    seen.add(url);
    let source;
    try {
      source = readText(url);
    } catch {
      violations.push({ from, specifier: requested, reason: "unreadable" });
      continue;
    }
    files.push(url);
    if (dts && hasNodeTypesReference(source)) violations.push({ from: url, specifier: "node", reason: "node-types-reference" });
    for (const specifier of extractModuleSpecifiers(source)) {
      if (specifier.startsWith("./") || specifier.startsWith("../") || specifier.startsWith("file:")) {
        const target = dts ? toDeclarationSpecifier(specifier) : specifier;
        queue.push({ url: new URL(target, url).href, from: url, specifier });
      } else if (isBuiltinSpecifier(specifier, builtins)) {
        violations.push({ from: url, specifier, reason: "builtin" });
      } else if (!isStopped(specifier, stopPackages)) {
        let resolved;
        try {
          resolved = resolveBare(specifier, url);
        } catch {
          resolved = undefined; // e.g. a wrapped `import.meta.resolve` throwing on Bun/Deno
        }
        if (resolved === undefined) violations.push({ from: url, specifier, reason: "unresolved" });
        else queue.push({ url: resolved, from: url, specifier });
      }
    }
  }
  return { files, violations };
}
