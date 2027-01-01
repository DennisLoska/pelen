/** @typedef {import("./entry-points.d.mts").EntryPointSpec} EntryPointSpec */

/**
 * Entry Point Manifest: the single source of truth classifying every public
 * Entry Point as `web` (Web-standard APIs only) or `host`
 * (needs host built-ins; Node, Bun and Deno). One row per Entry Point.
 * @type {readonly EntryPointSpec[]}
 */
export const ENTRY_POINTS = Object.freeze([
  { specifier: ".", srcDir: "index.ts", runtime: "web" },
  { specifier: "./ai", srcDir: "ai", runtime: "web" },
  { specifier: "./ai/fs", srcDir: "ai/fs", runtime: "host", capabilities: ["fs"] },
  { specifier: "./themes", srcDir: "themes", runtime: "web" },
  { specifier: "./chat", srcDir: "chat", runtime: "web" },
  { specifier: "./chat/server", srcDir: "chat/server", runtime: "web" },
  { specifier: "./chat/fs", srcDir: "chat/fs", runtime: "host", capabilities: ["fs"] },
  { specifier: "./system", srcDir: "system", runtime: "web" },
  { specifier: "./system/server", srcDir: "system/server", runtime: "web" },
  { specifier: "./system/native", srcDir: "system/native", runtime: "host", capabilities: ["os", "fs", "child_process"] },
  { specifier: "./eval", srcDir: "eval", runtime: "web" },
  { specifier: "./eval/server", srcDir: "eval/server", runtime: "web" },
  { specifier: "./eval/fs", srcDir: "eval/fs", runtime: "host", capabilities: ["fs"] },
  { specifier: "./media", srcDir: "media", runtime: "web" },
  { specifier: "./server", srcDir: "server", runtime: "web" },
  { specifier: "./rpc", srcDir: "rpc", runtime: "web" },
  { specifier: "./rpc/server", srcDir: "rpc/server", runtime: "web" },
  { specifier: "./ui", srcDir: "ui", runtime: "web" },
  { specifier: "./skills", srcDir: "skills", runtime: "web" },
  { specifier: "./testing", srcDir: "testing", runtime: "web" },
]);

/** @param {EntryPointSpec} entry */
export function publicSpecifier(entry) {
  return entry.specifier === "." ? "@pelen/kit" : `@pelen/kit/${entry.specifier.slice(2)}`;
}

/** @param {string} relPath path relative to `src/` */
export function entryPointForSourcePath(relPath) {
  const normalized = relPath.replaceAll("\\", "/");
  /** @type {EntryPointSpec | undefined} */
  let best;
  for (const entry of ENTRY_POINTS) {
    const owns = normalized === entry.srcDir || normalized.startsWith(`${entry.srcDir}/`);
    if (owns && (best === undefined || entry.srcDir.length > best.srcDir.length)) best = entry;
  }
  return best;
}

/** @param {EntryPointSpec} entry @param {"js" | "dts"} [kind] */
export function distEntryFile(entry, kind = "js") {
  const stem = entry.srcDir === "index.ts" ? "dist/index" : `dist/${entry.srcDir}/index`;
  return kind === "dts" ? `${stem}.d.ts` : `${stem}.js`;
}

/** @param {string} text */
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/** @returns {import("./entry-points.d.mts").HostImportGuard} */
export function hostImportGuard() {
  const hosts = ENTRY_POINTS.filter((entry) => entry.runtime === "host");
  const specifiers = hosts.map((entry) => escapeRegExp(publicSpecifier(entry))).join("|");
  const relatives = hosts.map((entry) => escapeRegExp(entry.srcDir)).join("|");
  return {
    specifier: new RegExp(`^(?:${specifiers})(?:\\/|$)`),
    relative: new RegExp(`^(?:${relatives})(?:\\/|$)`),
  };
}
