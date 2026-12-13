// @ts-check
// Docs Drift Report: turns a `docs:check --json` report into one deduplicated
// `docs-drift` GitHub issue (create, comment on fingerprint change, skip when
// unchanged, close when green unless pelen.dev was unreachable). Shell-free:
// every gh call is an execFile argv.
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

/** @typedef {import("./lib/docs-sync/index.d.mts").DocsCheckReport} DocsCheckReport */
/** @typedef {import("./docs-drift-report.d.mts").DriftIssue} DriftIssue */
/** @typedef {import("./docs-drift-report.d.mts").DriftPlan} DriftPlan */
/** @typedef {{ code: number; stdout: string; stderr: string }} GhResult */

export const DRIFT_LABEL = "docs-drift";
export const DRIFT_TITLE = "Docs drift detected";
const CRASHED_FINGERPRINT = "docs-check-crashed";
const MARKER = /<!-- docs-drift:fingerprint=([\w-]+) -->/g;
const MAX_ROWS = 100;
const MAX_BODY = 60_000;

/**
 * Markdown-escapes plain (non-code) text for an issue comment: `<` cannot open HTML, and `@name`
 * cannot mention anyone (a zero-width space follows the `@`).
 * @param {string} s
 */
const plain = (s) => s.replace(/</g, "&lt;").replace(/@(?=[\w-])/g, "@\u200B");

/**
 * One table cell: pipes escaped, newlines as `<br>`, and outside code spans HTML and mentions neutralized
 * (code spans stay verbatim, since GitHub renders them literally). Backticks pair across newlines, as
 * they do in the rendered cell once newlines become `<br>`.
 * @param {string} s
 */
const cell = (s) =>
  s
    .split(/(`[^`]*`)/)
    .map((part, i) => (i % 2 === 1 ? part : plain(part)))
    .join("")
    .replace(/\|/g, "\\|")
    .replace(/\r?\n/g, "<br>");

/**
 * Last fingerprint marker across the issue body and its comments, in order.
 * @param {DriftIssue} issue
 * @returns {string | undefined}
 */
export function lastFingerprint(issue) {
  /** @type {string | undefined} */
  let fp;
  for (const text of [issue.body ?? "", ...(issue.comments ?? []).map((c) => c.body ?? "")]) {
    for (const m of text.matchAll(MARKER)) fp = m[1];
  }
  return fp;
}

/**
 * @param {DocsCheckReport | null} report
 * @param {string} runUrl
 * @returns {string}
 */
export function renderDriftBody(report, runUrl) {
  if (!report) {
    return [
      "## Docs drift on `main`",
      "",
      `\`docs:check\` did not produce a report (it exited with a usage or configuration failure). See the [run log](${runUrl}).`,
      "",
      `<!-- docs-drift:fingerprint=${CRASHED_FINGERPRINT} -->`,
      "",
    ].join("\n");
  }
  const rows = report.findings
    .filter((f) => f.severity !== "notice")
    .sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "error" ? -1 : 1));
  const head = [
    "## Docs drift on `main`",
    "",
    `\`npm run docs:check\` found ${report.summary.errors} error(s) and ${report.summary.warnings} warning(s) in the [scheduled run](${runUrl}).`,
    "",
    "| Severity | Gate | Location | Problem | Fix |",
    "| --- | --- | --- | --- | --- |",
  ];
  const tail = [
    "",
    "Reproduce locally: `npm run build && npm run docs:check` (add `--live` to compare pelen.dev).",
    "",
    `<!-- docs-drift:fingerprint=${report.fingerprint} -->`,
    "",
  ];
  // Drop whole rows (never trim the final string) so the fingerprint marker survives and the body fits;
  // an oversized row is skipped, not a stop, so one huge finding cannot empty the table.
  const NOTE_RESERVE = 200;
  let size = [...head, ...tail].join("\n").length + NOTE_RESERVE;
  /** @type {string[]} */ const shown = [];
  for (const f of rows.slice(0, MAX_ROWS)) {
    const row = `| ${f.severity} | ${f.gate} | \`${f.file}${f.line ? `:${f.line}` : ""}\` | ${cell(f.message)} | ${cell(f.fix)} |`;
    if (size + row.length + 1 > MAX_BODY) continue;
    shown.push(row);
    size += row.length + 1;
  }
  const rest = rows.length - shown.length;
  /** @type {string[]} */ const note = [];
  if (shown.length < Math.min(rows.length, MAX_ROWS)) {
    note.push("", `_…${rest} more findings omitted to fit the issue size limit; see the run log._`);
  } else if (rest > 0) {
    note.push("", `_…and ${rest} more findings; see the run log._`);
  }
  return [...head, ...shown, ...note, ...tail].join("\n");
}

/**
 * Pure decision: what to do with the oldest open `docs-drift` issue.
 * @param {{ report: DocsCheckReport | null; openIssues: readonly DriftIssue[]; runUrl: string }} input
 * @returns {DriftPlan}
 */
export function planDriftIssueAction({ report, openIssues, runUrl }) {
  const oldest = [...openIssues].sort((a, b) => a.number - b.number);
  /** @param {DriftIssue} i */
  const hasMarker = (i) => new RegExp(MARKER.source).test(i.body ?? "");
  if (report && report.ok) {
    // Prefer the issue this reporter created; fall back to the oldest open docs-drift issue.
    const issue = oldest.find(hasMarker) ?? oldest[0];
    if (!issue) return { action: "none" };
    // A green run that could not reach pelen.dev has not shown the live site is in sync.
    if (report.findings.some((f) => f.code === "SITE_UNREACHABLE")) {
      return { action: "skip", issue: issue.number, reason: "pelen.dev was unreachable; not closing until a live check passes" };
    }
    return { action: "close", issue: issue.number, body: `Docs drift resolved by ${runUrl}.` };
  }
  // Only adopt an issue this reporter created (its body carries a fingerprint marker).
  const issue = oldest.find(hasMarker);
  const fingerprint = report ? report.fingerprint : CRASHED_FINGERPRINT;
  const body = renderDriftBody(report, runUrl);
  if (!issue) return { action: "create", title: DRIFT_TITLE, body };
  if (lastFingerprint(issue) === fingerprint) {
    return { action: "skip", issue: issue.number, reason: "same fingerprint as the last report" };
  }
  return { action: "comment", issue: issue.number, body };
}

/**
 * @param {readonly string[]} args
 * @returns {Promise<GhResult>}
 */
const execGh = (args) =>
  new Promise((done) => {
    execFile("gh", [...args], { maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) =>
      done({
        code: error ? (typeof error.code === "number" ? error.code : 1) : 0,
        stdout: String(stdout),
        stderr: String(stderr),
      }),
    );
  });

/**
 * @param {string} reportPath
 * @param {(path: string) => string} readFile
 * @returns {DocsCheckReport | null}
 */
function loadReport(reportPath, readFile) {
  try {
    const raw = readFile(reportPath);
    const parsed = raw.trim() ? JSON.parse(raw) : null;
    return parsed && parsed.version === 1 ? /** @type {DocsCheckReport} */ (parsed) : null;
  } catch {
    return null;
  }
}

/**
 * @param {{
 *   reportPath: string;
 *   env?: Record<string, string | undefined>;
 *   gh?: (args: readonly string[]) => Promise<GhResult>;
 *   readFile?: (path: string) => string;
 *   log?: (line: string) => void;
 * }} options
 * @returns {Promise<{ plan: DriftPlan; exitCode: number }>}
 */
export async function runDriftReport({
  reportPath,
  env = process.env,
  gh = execGh,
  readFile = (p) => readFileSync(p, "utf8"),
  log = (line) => console.log(line),
}) {
  const report = loadReport(reportPath, readFile);
  const runUrl = `${env.GITHUB_SERVER_URL ?? "https://github.com"}/${env.GITHUB_REPOSITORY ?? "DennisLoska/pelen"}/actions/runs/${env.GITHUB_RUN_ID ?? "local"}`;
  /** @param {string[]} args */
  const must = async (args) => {
    const r = await gh(args);
    if (r.code !== 0) throw new Error(`gh ${args.slice(0, 2).join(" ")} failed (${r.code}): ${r.stderr.trim()}`);
    return r;
  };
  await must([
    "label", "create", DRIFT_LABEL,
    "--color", "D93F0B",
    "--description", "Docs drift found by the weekly docs:check run",
    "--force",
  ]);
  const list = await must([
    "issue", "list", "--label", DRIFT_LABEL, "--state", "open", "--json", "number,body,comments", "--limit", "20",
  ]);
  const openIssues = /** @type {DriftIssue[]} */ (JSON.parse(list.stdout || "[]"));
  const plan = planDriftIssueAction({ report, openIssues, runUrl });
  // A skip names its issue and reason so a stuck-open issue is visible in the run log.
  log(`docs-drift-report: ${plan.action}${plan.action === "skip" ? ` #${plan.issue} (${plan.reason})` : ""}`);
  if (plan.action === "create") await must(["issue", "create", "--title", plan.title, "--label", DRIFT_LABEL, "--body", plan.body]);
  if (plan.action === "comment") await must(["issue", "comment", String(plan.issue), "--body", plan.body]);
  if (plan.action === "close") {
    await must(["issue", "comment", String(plan.issue), "--body", plan.body]);
    await must(["issue", "close", String(plan.issue), "--reason", "completed"]);
  }
  return { plan, exitCode: report && report.ok ? 0 : 1 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { exitCode } = await runDriftReport({ reportPath: process.argv[2] ?? "docs-check.json" });
  process.exitCode = exitCode;
}
