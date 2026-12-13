// @ts-check
import ts from "typescript";
import { DocsConfigError } from "./errors.mjs";

/**
 * Entry Points derived only from `package.json#exports`, in package.json order.
 * A TypeScript Entry Point is an object value with a string `types` condition; a CSS subpath is a key ending in `.css`.
 * @param {Record<string, unknown>} exports
 * @param {string} [packageName]
 * @returns {import("./index.d.mts").EntryPoints}
 */
export function entryPointsFromExports(exports, packageName = "@pelen/kit") {
  /** @type {import("./index.d.mts").EntryPointInfo[]} */ const tsEps = [];
  /** @type {import("./index.d.mts").EntryPointInfo[]} */ const css = [];
  for (const [key, value] of Object.entries(exports ?? {})) {
    if (key === "./package.json") continue;
    const specifier = key === "." ? packageName : `${packageName}/${key.slice(2)}`;
    if (key.endsWith(".css")) {
      /** @type {import("./index.d.mts").EntryPointInfo} */ const ep = { key, specifier };
      if (typeof value === "string") ep.import = value;
      css.push(ep);
      continue;
    }
    if (value && typeof value === "object") {
      const cond = /** @type {Record<string, unknown>} */ (value);
      if (typeof cond.types !== "string") continue;
      /** @type {import("./index.d.mts").EntryPointInfo} */ const ep = { key, specifier, types: cond.types };
      if (typeof cond.import === "string") ep.import = cond.import;
      tsEps.push(ep);
    }
  }
  return { ts: tsEps, css };
}

/**
 * Number of elements in the array literal assigned to `name` (unwrapping `as`, `satisfies`, parentheses).
 * @param {string} text
 * @param {string} fileName
 * @param {string} name
 * @returns {number}
 */
export function countArrayLiteral(text, fileName, name) {
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.ES2023, true, fileName.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  /** @type {ts.ArrayLiteralExpression | undefined} */ let found;
  /** @param {ts.Node} node */
  const visit = (node) => {
    if (found) return;
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name && node.initializer) {
      let init = node.initializer;
      while (ts.isAsExpression(init) || ts.isSatisfiesExpression(init) || ts.isParenthesizedExpression(init)) init = init.expression;
      if (ts.isArrayLiteralExpression(init)) {
        found = init;
        return;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  if (!found) throw new DocsConfigError(`${fileName}: no array literal ${name}`);
  if (found.elements.some((e) => ts.isSpreadElement(e))) throw new DocsConfigError(`${fileName}: ${name} uses a spread; count it explicitly`);
  return found.elements.length;
}
