#!/usr/bin/env node
// Plans the checks a change needs, checks the recorded Verification Evidence and generates the
// Verification Matrix in AGENTS.md. Built-in modules only: CI runs `plan` before `npm ci`.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { checkEvidence, planRange, renderPrSection, resolveBase, shellQuote } from "./lib/verification-evidence.mjs";
import { MATRIX_END, MATRIX_START, renderMatrixSection } from "./lib/verification-matrix.mjs";

const USAGE = `Usage: node scripts/verify-matrix.mjs <command>
  plan [--base <ref>] [--json | --markdown | --surfaces]
  check [--base <ref>] [--file <path>]
  write [--check]
  --help, -h`;

const PR_FILE = "demo/.verify/pr.md";
const CREATE_PR_FILE = `mkdir -p demo/.verify && npm --silent run verify:plan -- --markdown > ${PR_FILE}`;
/** The command would overwrite evidence that is already filled in. */
const prHint = (repoRoot) =>
  existsSync(join(repoRoot, PR_FILE)) ? `${PR_FILE} exists; update its rows, then run npm run verify:check` : CREATE_PR_FILE;

class UsageError extends Error {}

function gitLine(cwd, ...args) {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trimEnd();
  } catch (error) {
    throw new Error(`git ${args[0]} failed: ${String(error.stderr ?? "").trim() || error.code}`, { cause: error });
  }
}

const shortSha = (sha) => sha.slice(0, 12);

function describePlan(plan, notes, hint) {
  const lines = plan.rows.map(({ id, selected, surfaces, reasons }) => {
    // File names may contain line breaks; the output stays one line per row.
    const why = reasons.join("; ").replace(/\s+/g, " ");
    if (!selected) return `${id} skip ${why}`;
    return `${id} run  ${surfaces.length > 0 ? `${surfaces.join(",")}  ` : ""}${why}`;
  });
  lines.push("", ...notes.map((note) => `Note: ${note}`));
  if (plan.unclassified.length > 0) {
    lines.push("Unclassified paths; add them to scripts/lib/verification-matrix.mjs:");
    lines.push(...plan.unclassified.map((path) => `  ${path.replace(/\s+/g, " ")}`));
  }
  if (plan.demoCommand) lines.push(`Demo checks: ${plan.demoCommand}`);
  lines.push(`PR section: ${hint}`);
  return lines.join("\n");
}

function runPlan({ repoRoot, out, err }, { base: ref, json, markdown, surfaces }) {
  if ([json, markdown, surfaces].filter(Boolean).length > 1) {
    throw new UsageError("--json, --markdown and --surfaces exclude each other");
  }
  const base = resolveBase(repoRoot, ref);
  const rawPlan = planRange({ repoRoot, from: base });
  const plan =
    ref !== undefined && rawPlan.demoCommand
      ? { ...rawPlan, demoCommand: `${rawPlan.demoCommand} --base ${shellQuote(ref)}` }
      : rawPlan;
  // Two lines for `$GITHUB_OUTPUT`.
  if (surfaces) {
    out(`journeys=${plan.journeys.join(",")}\nshots=${plan.shots.join(",")}`);
    return 0;
  }
  const head = gitLine(repoRoot, "rev-parse", "HEAD");
  const notes =
    base === head
      ? [`base equals HEAD (${shortSha(base)}): only uncommitted changes are planned, and verify:check will fail`]
      : [];
  if (json || markdown) {
    for (const note of notes) err(`Note: ${note}`);
    out(json ? JSON.stringify({ base, head, ...plan }, null, 2) : renderPrSection(plan, head));
  } else out(describePlan(plan, [...notes, ...plan.notes], prHint(repoRoot)));
  return 0;
}

function runCheck({ cwd, repoRoot, out, err }, { base, file }) {
  const result = checkEvidence({ repoRoot, base, file: file === undefined ? undefined : resolve(cwd, file) });
  const against = `(base ${shortSha(result.base)})`;
  if (result.errors.length > 0) {
    for (const error of result.errors) err(error.replace(/\s+/g, " "));
    err(`verify:check failed ${against}`);
    return 1;
  }
  for (const { id, reason } of result.waived) out(`${id} waived: ${reason}`);
  out(`verify:check passed ${against}`);
  return 0;
}

function runWrite({ repoRoot, out, err }, { check }) {
  const path = join(repoRoot, "AGENTS.md");
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    err("AGENTS.md is missing");
    return 1;
  }
  const start = text.indexOf(MATRIX_START);
  const end = text.indexOf(MATRIX_END);
  if (start === -1 || end < start || start !== text.lastIndexOf(MATRIX_START) || end !== text.lastIndexOf(MATRIX_END)) {
    err(`AGENTS.md needs exactly one marker pair, in this order:\n${MATRIX_START}\n${MATRIX_END}`);
    return 1;
  }
  const next = text.slice(0, start) + renderMatrixSection() + text.slice(end + MATRIX_END.length);
  if (next === text) {
    out("AGENTS.md is up to date");
    return 0;
  }
  if (check) {
    err("The Verification Matrix in AGENTS.md is out of date. Run npm run matrix:write");
    return 1;
  }
  writeFileSync(path, next);
  out("AGENTS.md updated");
  return 0;
}

const COMMANDS = new Map([
  ["plan", {
    run: runPlan,
    options: {
      base: { type: "string" },
      json: { type: "boolean" },
      markdown: { type: "boolean" },
      surfaces: { type: "boolean" },
    },
  }],
  ["check", { run: runCheck, options: { base: { type: "string" }, file: { type: "string" } } }],
  ["write", { run: runWrite, options: { check: { type: "boolean" } } }],
]);

function parseCommand([name, ...args]) {
  const command = COMMANDS.get(name);
  if (!command) throw new UsageError(name === undefined ? "missing command" : "unknown command");
  try {
    return { run: command.run, values: parseArgs({ args, options: command.options, strict: true }).values };
  } catch (error) {
    throw new UsageError(error.message, { cause: error });
  }
}

export function main(argv, { cwd = process.cwd(), stdout = process.stdout, stderr = process.stderr } = {}) {
  const out = (text) => stdout.write(`${text}\n`);
  const err = (text) => stderr.write(`${text}\n`);
  if (argv.includes("--help") || argv.includes("-h")) {
    out(USAGE);
    return 0;
  }
  try {
    const { run, values } = parseCommand(argv);
    const repoRoot = gitLine(cwd, "rev-parse", "--show-toplevel");
    return run({ cwd, repoRoot, out, err }, values);
  } catch (error) {
    err(error.message);
    if (error instanceof UsageError) err(USAGE);
    return 2;
  }
}

function isDirectInvocation() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isDirectInvocation()) process.exitCode = main(process.argv.slice(2));
