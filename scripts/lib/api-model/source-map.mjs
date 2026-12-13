// @ts-check
// Source-map helpers for the API Model (private helper of ../api-model.mjs): a tiny Base64 VLQ decoder and a
// per-line lookup that maps generated `.d.ts` lines back to `src/` files and lines.
import { readFileSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";

/**
 * Source position of each generated line (0-based index): the first mapping on the line, or the last one before it.
 * @typedef {object} SourceMapLines
 * @property {(({ file: string, line: number }) | undefined)[]} rows
 */

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/**
 * Decodes one source-map segment of Base64 VLQ digits into signed integers.
 * @param {string} segment
 * @returns {number[]}
 */
export function decodeVlq(segment) {
  /** @type {number[]} */
  const out = [];
  let value = 0;
  let shift = 0;
  for (const ch of segment) {
    const digit = B64.indexOf(ch);
    if (digit < 0) throw new Error(`api-model: invalid VLQ digit "${ch}"`);
    value += (digit & 31) * 2 ** shift;
    if (digit & 32) {
      shift += 5;
    } else {
      const magnitude = Math.floor(value / 2);
      out.push(value % 2 === 1 ? -magnitude : magnitude);
      value = 0;
      shift = 0;
    }
  }
  return out;
}

/**
 * Decodes a `.d.ts.map` file; source paths are POSIX paths relative to `root`.
 * @param {string} mapFile
 * @param {string} root
 * @returns {SourceMapLines}
 */
export function readSourceMapLines(mapFile, root) {
  const map = /** @type {{ sources: string[], sourceRoot?: string, mappings: string }} */ (
    JSON.parse(readFileSync(mapFile, "utf8"))
  );
  const sources = map.sources.map((s) => relative(root, resolve(dirname(mapFile), map.sourceRoot ?? "", s)).split(sep).join("/"));
  /** @type {SourceMapLines["rows"]} */
  const rows = [];
  let source = 0;
  let srcLine = 0;
  /** @type {{ file: string, line: number } | undefined} */
  let last;
  for (const row of map.mappings.split(";")) {
    /** @type {{ file: string, line: number } | undefined} */
    let first;
    for (const segment of row.split(",")) {
      if (!segment) continue;
      const fields = decodeVlq(segment);
      if (fields.length < 4) continue;
      source += /** @type {number} */ (fields[1]);
      srcLine += /** @type {number} */ (fields[2]);
      last = { file: /** @type {string} */ (sources[source]), line: srcLine + 1 };
      first ??= last;
    }
    rows.push(first ?? (last && { ...last }));
  }
  return { rows };
}
