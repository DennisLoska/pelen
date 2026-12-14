// @ts-check
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { createApiModel } from "./api-model.mjs";
import { DOCS_SYNC_CONFIG } from "./config.mjs";
import { DocsConfigError } from "./errors.mjs";
import { claimsGate } from "./gates/claims.mjs";
import { coverageGate } from "./gates/coverage.mjs";
import { entryPointsGate } from "./gates/entry-points.mjs";
import { exportsDocumentedGate } from "./gates/exports-documented.mjs";
import { generatedGate } from "./gates/generated.mjs";
import { modelIdsGate } from "./gates/model-ids.mjs";
import { siteLiveGate } from "./gates/site-live.mjs";
import { snippetsGate } from "./gates/snippets.mjs";
import { globFiles, globToRegExp } from "./glob.mjs";
import { entryPointsFromExports } from "./values.mjs";

export { createApiModel, getDocsProgram } from "./api-model.mjs";
export { DOCS_SYNC_CONFIG } from "./config.mjs";
export { componentsJson, findSection, generatedApiReference, markdown, source } from "./corpus.mjs";
export { DocsConfigError } from "./errors.mjs";
export { buildSnippetChains, parseFenceInfo, scanFences } from "./fences.mjs";
export { globToRegExp, matchesAnyGlob } from "./glob.mjs";
export { collectIgnores } from "./ignores.mjs";
export { countArrayLiteral, entryPointsFromExports } from "./values.mjs";

/** @typedef {import("./index.d.mts").DocsFinding} DocsFinding */
/** @typedef {import("./index.d.mts").DocsBaseline} DocsBaseline */
/** @typedef {import("./index.d.mts").DocsCheckReport} DocsCheckReport */
/** @typedef {import("./index.d.mts").DocsSyncContext} DocsSyncContext */
/** @typedef {import("./index.d.mts").GateStats} GateStats */
/** @typedef {import("./index.d.mts").GateId} GateId */
/** @typedef {import("./index.d.mts").Gate} Gate */
/** @typedef {import("./index.d.mts").Severity} Severity */

/** @type {readonly GateId[]} */
export const GATE_IDS = Object.freeze(
  /** @type {const} */ (["snippets", "model-ids", "entry-points", "claims", "exports-documented", "coverage", "generated", "site-live"]),
);
/** @type {readonly Gate[]} */
export const GATES = Object.freeze([
  snippetsGate,
  modelIdsGate,
  entryPointsGate,
  claimsGate,
  exportsDocumentedGate,
  coverageGate,
  generatedGate,
  siteLiveGate,
]);

/** @param {readonly DocsFinding[]} findings @param {Severity} severity */
const count = (findings, severity) => findings.filter((f) => f.severity === severity).length;

/**
 * Runs the selected gates (default: every `defaultOn` gate) in registry order.
 * @param {DocsSyncContext} ctx
 * @param {{ gates?: readonly GateId[]; registry?: readonly Gate[] }} [opts]
 * @returns {Promise<DocsCheckReport>}
 */
export async function runDocsCheck(ctx, opts = {}) {
  const registry = opts.registry ?? GATES;
  const wanted = opts.gates ?? registry.filter((g) => g.defaultOn).map((g) => g.id);
  for (const id of wanted) {
    if (!registry.some((g) => g.id === id)) {
      throw new DocsConfigError(`unknown gate "${id}". Known gates: ${registry.map((g) => g.id).join(", ")}`);
    }
  }
  const startedAt = new Date().toISOString();
  /** @type {GateStats[]} */ const stats = [];
  /** @type {DocsFinding[]} */ const findings = [];
  for (const gate of registry) {
    if (!wanted.includes(gate.id)) continue;
    const t0 = performance.now();
    const out = await gate.run(ctx);
    findings.push(...out);
    stats.push({
      id: gate.id,
      ms: Math.round(performance.now() - t0),
      errors: count(out, "error"),
      warnings: count(out, "warning"),
      notices: count(out, "notice"),
    });
  }
  return createReport(stats, findings, startedAt);
}

/**
 * @param {readonly GateStats[]} gates
 * @param {readonly DocsFinding[]} findings
 * @param {string} startedAt
 * @returns {DocsCheckReport}
 */
export function createReport(gates, findings, startedAt) {
  const sorted = sortFindings(findings);
  const summary = { errors: count(sorted, "error"), warnings: count(sorted, "warning"), notices: count(sorted, "notice") };
  return {
    version: 1,
    ok: summary.errors === 0,
    startedAt,
    summary,
    gates: [...gates],
    findings: sorted,
    fingerprint: computeFingerprint(sorted),
  };
}

/** @param {string} a @param {string} b */
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Sorted copy: file, line, column, gate order, code, message.
 * @param {readonly DocsFinding[]} findings
 * @returns {DocsFinding[]}
 */
export function sortFindings(findings) {
  return [...findings].sort(
    (a, b) =>
      cmp(a.file, b.file) ||
      (a.line ?? 0) - (b.line ?? 0) ||
      (a.column ?? 0) - (b.column ?? 0) ||
      GATE_IDS.indexOf(a.gate) - GATE_IDS.indexOf(b.gate) ||
      cmp(a.code, b.code) ||
      cmp(a.message, b.message),
  );
}

/**
 * sha256 of the sorted unique `gate|code|file|message` lines over errors and warnings.
 * @param {readonly DocsFinding[]} findings
 */
export function computeFingerprint(findings) {
  const lines = new Set(findings.filter((f) => f.severity !== "notice").map((f) => `${f.gate}|${f.code}|${f.file}|${f.message}`));
  return createHash("sha256")
    .update([...lines].sort().join("\n"))
    .digest("hex");
}

/** @param {number} n @param {string} noun */
const plural = (n, noun) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/**
 * Human-readable report. Without `verbose`, EXPORT_TYPE_UNDOCUMENTED notices collapse to one line per Entry Point.
 * @param {DocsCheckReport} report
 * @param {{ verbose?: boolean }} [opts]
 */
export function formatText(report, opts = {}) {
  const { errors, warnings, notices } = report.summary;
  const totalMs = report.gates.reduce((sum, g) => sum + g.ms, 0);
  const head = `docs:check — ${plural(errors, "error")}, ${plural(warnings, "warning")}, ${plural(notices, "notice")} (${plural(report.gates.length, "gate")}, ${(totalMs / 1000).toFixed(1)}s)`;
  if (report.findings.length === 0) return `${head}\n\nAll docs are in sync.`;
  /** @type {Map<string, { gate: GateId; n: number }>} */ const groups = new Map();
  /** @type {(DocsFinding | string)[]} */ const items = [];
  for (const f of report.findings) {
    if (!opts.verbose && f.severity === "notice" && f.code === "EXPORT_TYPE_UNDOCUMENTED") {
      const key = f.subject ?? f.file;
      const group = groups.get(key);
      if (group) group.n++;
      else {
        groups.set(key, { gate: f.gate, n: 1 });
        items.push(key);
      }
      continue;
    }
    items.push(f);
  }
  const blocks = items.map((item) => {
    if (typeof item === "string") {
      const g = /** @type {{ gate: GateId; n: number }} */ (groups.get(item));
      return `notice [${g.gate}] ${g.n} type-only export${g.n === 1 ? "" : "s"} undocumented in ${item}; run with --verbose to list`;
    }
    const loc = `${item.file}${item.line ? `:${item.line}` : ""}${item.column ? `:${item.column}` : ""}`;
    return `${item.severity.padEnd(6)} [${item.gate}] ${loc} ${item.code}\n  ${item.message}\n  Fix: ${item.fix}`;
  });
  return `${head}\n\n${blocks.join("\n\n")}`;
}

/** @param {string} s */
const escapeData = (s) => s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
/** @param {string} s */
const escapeProperty = (s) => escapeData(s).replace(/:/g, "%3A").replace(/,/g, "%2C");

/**
 * GitHub Actions workflow-command annotations, one line per error or warning.
 * @param {DocsCheckReport} report
 */
export function formatGithub(report) {
  return report.findings
    .filter((f) => f.severity !== "notice")
    .map(
      (f) =>
        `::${f.severity} file=${escapeProperty(f.file)}${f.line ? `,line=${f.line}` : ""}${f.column ? `,col=${f.column}` : ""},title=${escapeProperty(f.code)}::${escapeData(`${f.message} Fix: ${f.fix}`)}\n`,
    )
    .join("");
}

/**
 * Removes baseline entries named by BASELINE_STALE findings (`exports-documented:<specifier>:<name>`, `ui-components::<Name>`).
 * @param {DocsBaseline} baseline
 * @param {readonly DocsFinding[]} findings
 * @returns {{ baseline: DocsBaseline; removed: string[] }}
 */
export function pruneBaseline(baseline, findings) {
  const stale = new Set(findings.filter((f) => f.code === "BASELINE_STALE" && f.subject).map((f) => /** @type {string} */ (f.subject)));
  /** @type {string[]} */ const removed = [];
  /** @type {Record<string, string[]>} */ const exportsDocumented = {};
  for (const spec of Object.keys(baseline["exports-documented"]).sort()) {
    const kept = [];
    for (const name of [...(baseline["exports-documented"][spec] ?? [])].sort()) {
      const subject = `exports-documented:${spec}:${name}`;
      if (stale.has(subject)) removed.push(subject);
      else kept.push(name);
    }
    if (kept.length) exportsDocumented[spec] = kept;
  }
  /** @type {string[]} */ const uiComponents = [];
  for (const name of [...baseline["ui-components"]].sort()) {
    const subject = `ui-components::${name}`;
    if (stale.has(subject)) removed.push(subject);
    else uiComponents.push(name);
  }
  return { baseline: { version: 1, "exports-documented": exportsDocumented, "ui-components": uiComponents }, removed };
}

/** @returns {DocsBaseline} */
const emptyBaseline = () => ({ version: 1, "exports-documented": {}, "ui-components": [] });

/** @param {unknown} v */
const isStringArray = (v) => Array.isArray(v) && v.every((x) => typeof x === "string");

/**
 * @param {string} path
 * @param {string} text
 * @returns {DocsBaseline}
 */
function parseBaseline(path, text) {
  /** @type {any} */ let raw;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new DocsConfigError(`${path}: invalid baseline (${/** @type {Error} */ (error).message})`);
  }
  const ed = raw?.["exports-documented"];
  const ok =
    raw &&
    typeof raw === "object" &&
    raw.version === 1 &&
    ed &&
    typeof ed === "object" &&
    !Array.isArray(ed) &&
    Object.values(ed).every(isStringArray) &&
    isStringArray(raw["ui-components"]);
  if (!ok) {
    throw new DocsConfigError(
      `${path}: invalid baseline (expected { "version": 1, "exports-documented": { "<specifier>": string[] }, "ui-components": string[] })`,
    );
  }
  return raw;
}

/**
 * @param {{
 *   repoRoot: string; now: Date; live: boolean; fs: import("./index.d.mts").FsView;
 *   packageJson: DocsSyncContext["packageJson"]; config: import("./index.d.mts").DocsSyncConfig;
 *   api?: import("./index.d.mts").ApiModel; importDist: DocsSyncContext["importDist"];
 *   fetch?: DocsSyncContext["fetch"]; exec?: DocsSyncContext["exec"]; sleep: DocsSyncContext["sleep"];
 * }} parts
 * @returns {DocsSyncContext}
 */
function buildContext({ repoRoot, now, live, fs, packageJson, config, api, importDist, fetch, exec, sleep }) {
  /** @type {Map<string, unknown>} */ const memo = new Map();
  /** @type {DocsSyncContext} */
  const ctx = {
    repoRoot,
    now,
    live,
    fs,
    packageJson,
    config,
    cache(key, factory) {
      if (!memo.has(key)) memo.set(key, factory());
      return /** @type {any} */ (memo.get(key));
    },
    corpus() {
      return ctx.cache("corpus", async () => (await Promise.all(config.corpus.map((p) => p.load(ctx)))).flat());
    },
    api() {
      return ctx.cache("api", async () => api ?? createApiModel(ctx));
    },
    baseline() {
      return ctx.cache("baseline", () =>
        fs.exists(config.baselinePath) ? parseBaseline(config.baselinePath, fs.read(config.baselinePath)) : emptyBaseline(),
      );
    },
    importDist,
    sleep,
  };
  if (fetch) ctx.fetch = fetch;
  if (exec) ctx.exec = exec;
  return ctx;
}

/**
 * In-memory context for fixtures: files, package.json, config overrides and module imports are injected.
 * @param {import("./index.d.mts").MemoryContextOptions} opts
 * @returns {DocsSyncContext}
 */
export function createMemoryContext(opts) {
  const files = new Map(Object.entries(opts.files));
  /** @type {import("./index.d.mts").FsView} */
  const fs = {
    read(path) {
      const text = files.get(path);
      if (text === undefined) throw new DocsConfigError(`${path}: file not found`);
      return text;
    },
    exists: (path) => files.has(path),
    glob(patterns) {
      const res = patterns.map((g) => globToRegExp(g));
      return [...files.keys()].filter((p) => res.some((re) => re.test(p))).sort();
    },
    write(path, text) {
      files.set(path, text);
    },
  };
  return buildContext({
    repoRoot: opts.repoRoot ?? process.cwd(),
    now: opts.now ?? new Date(),
    live: opts.live === true,
    fs,
    packageJson: opts.packageJson ?? { exports: {} },
    config: { ...DOCS_SYNC_CONFIG, ...opts.config },
    api: opts.api,
    async importDist(sub) {
      const mod = opts.imports?.[sub];
      if (!mod) throw new DocsConfigError(`no fixture import for "${sub}"`);
      return mod;
    },
    fetch: opts.fetch,
    exec: opts.exec,
    sleep: opts.sleep ?? (async () => {}),
  });
}

/**
 * Context over the real repository. Requires a built dist/ (every TypeScript Entry Point's types file).
 * @param {string} repoRoot
 * @param {import("./index.d.mts").RepoContextOptions} [opts]
 * @returns {DocsSyncContext}
 */
export function createRepoContext(repoRoot, opts = {}) {
  const abs = (/** @type {string} */ path) => resolve(repoRoot, path);
  /** @type {DocsSyncContext["packageJson"]} */ let packageJson;
  try {
    packageJson = JSON.parse(readFileSync(abs("package.json"), "utf8"));
  } catch (error) {
    throw new DocsConfigError(`package.json: cannot read ${abs("package.json")} (${/** @type {Error} */ (error).message})`);
  }
  if (!packageJson || typeof packageJson.exports !== "object" || packageJson.exports === null) {
    throw new DocsConfigError("package.json: missing an `exports` map");
  }
  const entryPoints = entryPointsFromExports(packageJson.exports, packageJson.name);
  for (const ep of entryPoints.ts) {
    if (ep.types && !existsSync(abs(ep.types))) {
      throw new DocsConfigError(`dist/ is missing (${ep.types} not found). Run \`npm run build\` first.`);
    }
  }
  /** @type {import("./index.d.mts").FsView} */
  const fs = {
    read(path) {
      try {
        return readFileSync(abs(path), "utf8");
      } catch (error) {
        if (/** @type {{ code?: unknown }} */ (error).code === "ENOENT") throw new DocsConfigError(`${path}: file not found`);
        throw error;
      }
    },
    exists: (path) => existsSync(abs(path)),
    glob: (patterns) => globFiles(repoRoot, patterns, (path) => existsSync(abs(path))),
    write(path, text) {
      writeFileSync(abs(path), text);
    },
  };
  return buildContext({
    repoRoot,
    now: opts.now ?? new Date(),
    live: opts.live === true,
    fs,
    packageJson,
    config: opts.config ?? DOCS_SYNC_CONFIG,
    async importDist(sub) {
      const key = sub === "." ? "." : `./${sub}`;
      const ep = entryPoints.ts.find((e) => e.key === key);
      if (!ep?.import) throw new DocsConfigError(`no TypeScript Entry Point "${key}" with an import condition in package.json#exports`);
      return import(pathToFileURL(abs(ep.import)).href);
    },
    fetch: opts.fetch ?? globalThis.fetch,
    exec: opts.exec ?? (async (cmd) => {
      const [bin = "", ...args] = cmd;
      return new Promise((done) => {
        execFile(
          bin === "node" ? process.execPath : bin,
          args,
          { cwd: repoRoot, maxBuffer: 16 * 1024 * 1024 },
          (err, stdout, stderr) => {
            const code = err ? (typeof err.code === "number" ? err.code : 1) : 0;
            done({ code, stdout: String(stdout), stderr: String(stderr) });
          },
        );
      });
    }),
    sleep: opts.sleep ?? ((ms) => delay(ms).then(() => {})),
  });
}
