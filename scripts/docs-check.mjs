// @ts-check
import { realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import {
  DocsConfigError,
  GATES,
  GATE_IDS,
  createReport,
  createRepoContext,
  formatGithub,
  formatText,
  pruneBaseline,
  runDocsCheck,
} from "./lib/docs-sync/index.mjs";

export const USAGE = `Usage: node scripts/docs-check.mjs [--gate <id>]... [--json] [--format text|github] [--live] [--now YYYY-MM-DD] [--prune-baseline] [--verbose]\nGates: ${GATE_IDS.join(", ")}\n`;
const scriptRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Runs docs:check and resolves to the exit code: 0 ok, 1 errors found, 2 usage or config failure.
 * @param {readonly string[]} argv
 * @param {import("./docs-check.d.mts").DocsCheckIo} [io]
 * @returns {Promise<number>}
 */
export async function main(argv, io = {}) {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const fail = (/** @type {string} */ msg) => {
    stderr.write(`docs:check: ${msg}\n${USAGE}`);
    return 2;
  };
  let values;
  try {
    ({ values } = parseArgs({
      args: [...argv],
      strict: true,
      allowPositionals: false,
      options: {
        gate: { type: "string", multiple: true },
        json: { type: "boolean" },
        format: { type: "string", default: "text" },
        live: { type: "boolean" },
        now: { type: "string" },
        "prune-baseline": { type: "boolean" },
        verbose: { type: "boolean" },
      },
    }));
  } catch (error) {
    return fail(/** @type {Error} */ (error).message);
  }
  if (values.format !== "text" && values.format !== "github") return fail("--format must be text or github");
  /** @type {Date | undefined} */ let now;
  if (values.now !== undefined) {
    now = new Date(`${values.now}T00:00:00.000Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(values.now) || Number.isNaN(now.getTime()) || now.toISOString().slice(0, 10) !== values.now) {
      return fail("--now must be a valid YYYY-MM-DD date");
    }
  }
  const registry = io.registry ?? GATES;
  const gates = [...(values.gate ?? registry.filter((g) => g.defaultOn).map((g) => g.id))];
  if (values.live && !gates.includes("site-live")) gates.push("site-live");
  for (const id of gates) {
    if (!registry.some((g) => g.id === id)) return fail(`unknown gate "${id}". Known gates: ${registry.map((g) => g.id).join(", ")}`);
  }
  try {
    const ctx = (io.createContext ?? createRepoContext)(io.cwd ?? scriptRoot, {
      ...(now === undefined ? {} : { now }),
      live: values.live === true,
    });
    let report = await runDocsCheck(ctx, { gates: /** @type {any} */ (gates), registry });
    if (values["prune-baseline"]) {
      const { baseline, removed } = pruneBaseline(ctx.baseline(), report.findings);
      ctx.fs.write(ctx.config.baselinePath, `${JSON.stringify(baseline, null, 2)}\n`);
      stderr.write(`docs:check: pruned ${removed.length} stale baseline ${removed.length === 1 ? "entry" : "entries"}\n`);
      const gone = new Set(removed);
      report = createReport(
        report.gates,
        report.findings.filter((f) => !(f.code === "BASELINE_STALE" && f.subject && gone.has(f.subject))),
        report.startedAt,
      );
    }
    if (values.json) stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    else stdout.write(`${values.format === "github" ? formatGithub(report) : ""}${formatText(report, { verbose: values.verbose })}\n`);
    return report.ok ? 0 : 1;
  } catch (error) {
    if (error instanceof DocsConfigError) {
      stderr.write(`docs:check: ${error.message}\n`);
      return 2;
    }
    stderr.write(`docs:check: internal error: ${/** @type {Error} */ (error).stack ?? error}\n`);
    return 2;
  }
}

/** Whether this module is the process entry script, also when invoked through a symlink. */
function isEntryScript() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return import.meta.url === pathToFileURL(resolve(entry)).href;
  }
}

if (isEntryScript()) {
  process.exitCode = await main(process.argv.slice(2));
}
