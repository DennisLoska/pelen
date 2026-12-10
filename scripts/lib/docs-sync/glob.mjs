// @ts-check
import { readdirSync } from "node:fs";
import { join } from "node:path";

/**
 * Converts a repo glob (`*`, `**`, `?`, `{a,b}`) into an anchored RegExp over POSIX paths.
 * @param {string} glob
 * @returns {RegExp}
 */
export function globToRegExp(glob) {
  let re = "";
  let depth = 0;
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i] ?? "";
    if (ch === "*") {
      if (glob[i + 1] === "*") {
        const atStart = i === 0 || glob[i - 1] === "/";
        if (atStart && glob[i + 2] === "/") {
          re += "(?:[^/]+/)*";
          i += 2;
          continue;
        }
        re += ".*";
        i += 1;
        continue;
      }
      re += "[^/]*";
    } else if (ch === "?") re += "[^/]";
    else if (ch === "{") {
      depth++;
      re += "(?:";
    } else if (ch === "}" && depth > 0) {
      depth--;
      re += ")";
    } else if (ch === "," && depth > 0) re += "|";
    else re += ch.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

/**
 * True when `path` matches at least one glob.
 * @param {string} path
 * @param {readonly string[]} globs
 */
export const matchesAnyGlob = (path, globs) => globs.some((g) => globToRegExp(g).test(path));

/** True when the glob has any wildcard or brace syntax. @param {string} glob */
export const hasWildcard = (glob) => /[*?{]/.test(glob);

/**
 * Directory part before the first wildcard segment ("" for root).
 * @param {string} glob
 */
export function staticPrefix(glob) {
  const segs = glob.split("/");
  const out = [];
  for (const s of segs.slice(0, -1)) {
    if (hasWildcard(s)) break;
    out.push(s);
  }
  return out.join("/");
}

const SKIP = new Set([
  "node_modules",
  ".git",
  "dist",
  "coverage",
  ".docs-check",
  "site/dist",
  "site/generated",
  "demo/node_modules",
  "demo/dist",
]);

/**
 * Repo-relative POSIX files under `dir`.
 * @param {string} root
 * @param {string} dir
 * @returns {string[]}
 */
export function walkFiles(root, dir) {
  /** @type {string[]} */ const out = [];
  /** @param {string} rel */
  const walk = (rel) => {
    let entries;
    try {
      entries = readdirSync(join(root, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const child = rel ? `${rel}/${e.name}` : e.name;
      if (SKIP.has(child) || SKIP.has(e.name)) continue;
      if (e.isDirectory()) walk(child);
      else if (e.isFile()) out.push(child);
    }
  };
  walk(dir);
  return out;
}

/**
 * Repo-relative POSIX paths matching any glob, deduplicated and sorted.
 * Literal patterns only check `exists`; wildcard patterns walk from their static prefix.
 * @param {string} root
 * @param {readonly string[]} patterns
 * @param {(path: string) => boolean} exists
 * @returns {string[]}
 */
export function globFiles(root, patterns, exists) {
  /** @type {Set<string>} */ const out = new Set();
  for (const pattern of patterns) {
    if (!hasWildcard(pattern)) {
      if (exists(pattern)) out.add(pattern);
      continue;
    }
    const re = globToRegExp(pattern);
    for (const file of walkFiles(root, staticPrefix(pattern))) if (re.test(file)) out.add(file);
  }
  return [...out].sort();
}
