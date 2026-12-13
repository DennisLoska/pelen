#!/usr/bin/env node
// @ts-check
// Doc Coverage Gate CLI (#83): checks the TSDoc of every public export of the package's built `.d.ts` files
// (`npm run build` first) and optionally compiles Doc Examples. Every run is strict by construction.
// `--strict` is accepted for compatibility.
//
//   node scripts/doc-coverage.mjs [--entry <slug|key>]... [--decl-path <prefix>]... [--examples] [--json]
//                                 [--strict] [--root <dir>] [--help]
//
// Exit codes: 0 no violations (or --help), 1 violations or a load failure, 2 usage error.
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { loadApiModel } from "./lib/api-model.mjs";
import { collectExamples, compileExamples } from "./lib/check-examples.mjs";
import {
  checkDocCoverage,
  coverageRows,
  formatViolation,
  scopeIsEmpty,
  unmatchedDeclPaths,
  violationId,
} from "./lib/doc-rules.mjs";

/** @typedef {import("./lib/api-model.d.mts").ApiModel} ApiModel */
/** @typedef {import("./lib/doc-rules.d.mts").CoverageFilter} CoverageFilter */
/** @typedef {import("./lib/doc-rules.d.mts").CoverageRow} CoverageRow */
/** @typedef {import("./lib/doc-rules.d.mts").Violation} Violation */

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const USAGE =
  "usage: node scripts/doc-coverage.mjs [--entry <slug|key>]... [--decl-path <prefix>]... [--examples] [--json] " +
  "[--strict] [--root <dir>] [--help]";

const HELP = `${USAGE}

Checks the TSDoc of every public export in the built .d.ts files (run npm run build first).
Every run is strict by construction and reports all violations in the selected scope.

Options:
  --entry <slug|key>      Check only this Entry Point (slug "chat" or key "./chat"); repeatable.
  --decl-path <prefix>    Check only declarations in .d.ts files under this package-relative prefix
                          (e.g. dist/ui/eval/); repeatable, OR-ed, combined with --entry by AND.
  --examples              Also compile Doc Examples (example-import, example-compiles).
  --json                  Print { violations, coverage } as JSON instead of the table.
  --strict                Accepted for compatibility.
  --root <dir>            Package root to check (default: this repository).
  -h, --help              Print this help and exit.

Exit codes: 0 no violations, 1 violations or a load failure, 2 usage error.`;

/**
 * @param {string} message
 * @returns {never}
 */
function usageError(message) {
  console.error(`doc-coverage: ${message}`);
  console.error(USAGE);
  process.exit(2);
}

/** @type {ReturnType<typeof parseOptions>} */
let values;
try {
  values = parseOptions();
} catch (error) {
  usageError(error instanceof Error ? error.message : String(error));
}

if (values.help) {
  console.log(HELP);
  process.exit(0);
}

function parseOptions() {
  return parseArgs({
    options: {
      entry: { type: "string", multiple: true },
      "decl-path": { type: "string", multiple: true },
      examples: { type: "boolean" },
      json: { type: "boolean" },
      strict: { type: "boolean" },
      root: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  }).values;
}

const packageRoot = resolve(values.root ?? repoRoot);
/** @type {string[]} */
let entries = values.entry ?? [];
const declPath = values["decl-path"] ?? [];

/** @type {ApiModel} */
let model;
try {
  model = loadApiModel({ packageRoot });
} catch (error) {
  console.error(`doc-coverage: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}

const slugs = model.entries.map((e) => e.slug);
entries = entries.map((wanted) => {
  const entry = model.entries.find((e) => e.slug === wanted || e.key === wanted);
  if (!entry) usageError(`unknown entry ${wanted} (expected one of: ${slugs.join(", ")})`);
  if (entry.aliasOf === undefined) return wanted;
  console.error(`doc-coverage: entry ${wanted} is an alias of ${entry.aliasOf}; checking ${entry.aliasOf}`);
  return entry.aliasOf;
});
for (const prefix of unmatchedDeclPaths(model, declPath)) usageError(`--decl-path ${prefix} matches no declaration`);

/** @type {CoverageFilter | undefined} */
const filter =
  entries.length > 0 || declPath.length > 0
    ? { ...(entries.length > 0 ? { entries } : {}), ...(declPath.length > 0 ? { declPath } : {}) }
    : undefined;
if (filter && scopeIsEmpty(model, filter)) usageError("the filter matches no declaration");

/** @type {Violation[]} */
let violations;
try {
  violations = checkDocCoverage(model, filter);
  if (values.examples) violations.push(...compileExamples(collectExamples(model, filter), { packageRoot }));
} catch (error) {
  console.error(`doc-coverage: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
violations = violations
  .map((v) => /** @type {const} */ ([violationId(v), v]))
  .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  .map(([, v]) => v);

report(violations);

/**
 * Prints coverage and all violations in scope. Sets the exit code so piped output can finish flushing.
 * @param {Violation[]} violations
 */
function report(violations) {
  const coverage = coverageRows(model, violations, filter);
  if (values.json) {
    console.log(JSON.stringify({ violations, coverage }, null, 2));
  } else {
    printTable(coverage);
    for (const v of violations) console.log(formatViolation(v));
    console.log(`doc-coverage: ${violations.length} violation(s)`);
  }
  process.exitCode = violations.length > 0 ? 1 : 0;
}

/** @param {readonly CoverageRow[]} rows */
function printTable(rows) {
  const width = Math.max("Entry Point".length, ...rows.map((r) => r.specifier.length)) + 2;
  console.log(
    `${"Entry Point".padEnd(width)}${"Exports".padStart(7)}  ${"Documented".padStart(10)}  ${"Coverage".padStart(8)}  ${"Violations".padStart(10)}`,
  );
  for (const row of rows) {
    const pct = row.exports === 0 ? "100.0%" : `${((row.documented / row.exports) * 100).toFixed(1)}%`;
    const stats = `${String(row.exports).padStart(7)}  ${String(row.documented).padStart(10)}  ${pct.padStart(8)}  ${String(row.violations).padStart(10)}`;
    console.log(`${row.specifier.padEnd(width)}${stats}`);
    // Show alias coverage in the full report without counting the same exports twice in JSON.
    if (!filter) {
      for (const alias of model.entries.filter((entry) => entry.aliasOf === row.slug)) {
        console.log(`${alias.specifier.padEnd(width)}${stats}  (alias of ${row.specifier})`);
      }
    }
  }
  console.log("");
}
