// @ts-check
// Shared build state and small helpers of the API Model (private helper of ../api-model.mjs): the per-run
// context, package-root checks, node printing and declaration locations.
import { existsSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import ts from "typescript";
import { readSourceMapLines } from "./source-map.mjs";

/** @typedef {import("../api-model.d.mts").ApiDoc} ApiDoc */
/** @typedef {import("../api-model.d.mts").ApiLocation} ApiLocation */
/** @typedef {import("../api-model.d.mts").ApiSymbol} ApiSymbol */
/** @typedef {import("../api-model.d.mts").EntryDescriptor} EntryDescriptor */
/** @typedef {import("./source-map.mjs").SourceMapLines} SourceMapLines */

/**
 * One public name of a symbol in one Entry Point.
 * @typedef {object} Exporter
 * @property {EntryDescriptor} entry
 * @property {string} name
 * @property {ts.Symbol} exp The export symbol as seen from the entry (possibly an alias).
 */

/**
 * Everything known about one exported identity while the model is built.
 * @typedef {object} Rec
 * @property {ts.Symbol | undefined} target Resolved symbol; `undefined` for unresolvable external re-exports.
 * @property {{ pkg: string, name: string } | undefined} external
 * @property {ts.Declaration[]} ownDecls Declarations inside the package root, outside `node_modules`.
 * @property {Exporter[]} exporters In exports order.
 * @property {string} home
 * @property {string} name
 * @property {string} id
 * @property {ApiSymbol} [symbol]
 */

/**
 * Shared state of one loadApiModel run.
 * @typedef {object} Ctx
 * @property {string} root
 * @property {ts.TypeChecker} checker
 * @property {ts.Printer} printer
 * @property {Map<ts.Symbol | string, Rec>} recs
 * @property {Map<string, Rec[]>} byName Every public export name → records, in exports order.
 * @property {Map<string, SourceMapLines | null>} sourceMaps
 * @property {Map<ts.SourceFile, Map<string, ts.Symbol>>} scopes
 * @property {WeakMap<ApiDoc, ts.SourceFile>} docSources Every parsed doc → its declaration file (absent = undocumented).
 * @property {WeakMap<ApiDoc, Map<string, string>>} typeParamDocs
 * @property {WeakMap<ApiDoc, { doc: ApiDoc, overload: boolean }[]>} secondaryDocs Resolve in declaration scope before pooling text.
 */

/**
 * Match each parameter to at most one tag. Named parameters reserve their tags even when a binding
 * pattern at an earlier position is missing its own tag.
 * @param {readonly import("../api-model.d.mts").ApiParam[]} params
 * @param {Record<string, string>} paramDocs
 */
export function paramTagNames(params, paramDocs) {
  const tags = Object.keys(paramDocs);
  const named = new Set(params.filter((p) => !p.binding).map((p) => p.name));
  return params.map((param, i) => {
    if (!param.binding) return Object.hasOwn(paramDocs, param.name) ? param.name : undefined;
    const tag = tags[i];
    return tag !== undefined && !named.has(tag) ? tag : undefined;
  });
}

/**
 * True for files inside the package root and outside `node_modules`.
 * @param {string} root
 * @param {string} fileName
 */
export function isOwnFile(root, fileName) {
  const file = resolve(fileName);
  return file.startsWith(root + sep) && !file.includes(`${sep}node_modules${sep}`);
}

/**
 * @param {string} root
 * @param {string} file
 */
export function posixRelative(root, file) {
  return relative(root, resolve(file)).split(sep).join("/");
}

/**
 * @param {Ctx} ctx
 * @param {ts.Node} node
 */
export function print(ctx, node) {
  return ctx.printer.printNode(ts.EmitHint.Unspecified, node, node.getSourceFile());
}

/**
 * Printed node on one line (for table cells).
 * @param {Ctx} ctx
 * @param {ts.Node} node
 */
export function printFlat(ctx, node) {
  return print(ctx, node).replace(/\s*\n\s*/g, " ");
}

/**
 * @param {Ctx} ctx
 * @param {ts.Node} node
 * @returns {ApiLocation}
 */
export function locationOf(ctx, node) {
  const sf = node.getSourceFile();
  const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  /** @type {ApiLocation} */
  const location = { dts: posixRelative(ctx.root, sf.fileName), line };
  const mapped = sourceMapLines(ctx, sf.fileName)?.rows[line - 1];
  if (mapped) {
    location.src = mapped.file;
    location.srcLine = mapped.line;
  }
  return location;
}

/**
 * Decoded `${file}.map`, cached per declaration file (`null` when the file has no map).
 * @param {Ctx} ctx
 * @param {string} file
 * @returns {SourceMapLines | null}
 */
function sourceMapLines(ctx, file) {
  const cached = ctx.sourceMaps.get(file);
  if (cached !== undefined) return cached;
  const mapFile = `${resolve(file)}.map`;
  const result = existsSync(mapFile) ? readSourceMapLines(mapFile, ctx.root) : null;
  ctx.sourceMaps.set(file, result);
  return result;
}
