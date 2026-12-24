#!/usr/bin/env node
// Runs the demo checks of the Verification Matrix (V2, V3, V4, V7): builds the candidate once, runs
// the Playwright specs in tests/e2e/ against isolated offline servers, optionally captures the merge
// base for comparison, and writes Verification Evidence to demo/.verify/runs/<id>/.
//
// Everything a run starts or creates is undone by `session.end()`, on success, failure and signals.
// What a killed run leaves behind is recorded under demo/.verify/state/ and removed by the next run.
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync,
  rmSync, writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
  LIVE_PROVIDERS, SCENARIOS, buildToolEnv, commandLineOf, reapServers, startDemoServer, stateDir,
} from "./lib/demo-server.mjs";
import {
  PLACEHOLDER_PHRASES, RECORD_PROJECTS, groupState, journeySpec, missingRecordings, processStart, readGroupRecords,
  resolveBase,
} from "./lib/verification-evidence.mjs";
import { SURFACES } from "./lib/verification-matrix.mjs";

/** @typedef {import("./verify-demo.d.mts").DemoOptions} DemoOptions */
/** @typedef {import("./lib/verification-evidence.d.mts").RunManifest} RunManifest */

const REPO_ROOT = realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
const VERIFY_DIR = "demo/.verify";
const ADHOC_DIR = `${VERIFY_DIR}/adhoc`;
const PLAYWRIGHT_CONFIG = "tests/e2e/playwright.config.ts";
const INSTALL_STAMP = "node_modules/.pelen-verify-install";
const THEMES = ["light", "dark"];
const WIDTHS = [1280, 390];
const STOP_TIMEOUT_MS = 8_000;
const POLL_MS = 50;
const ABANDONED_LOCK_MS = 60_000;
const SIGNAL_EXIT_CODES = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 };
/** Everything that decides what a base capture looks like, besides the base itself. */
const CAPTURE_SOURCES = [
  "tests/e2e/fixture.ts",
  "tests/e2e/shots.capture.ts",
  PLAYWRIGHT_CONFIG,
  "scripts/lib/demo-server.mjs",
  "scripts/lib/verification-matrix.mjs",
];

const USAGE = `Usage: npm run verify:demo -- <options>
  --surface <csv>       journeys to run, light and dark (${SURFACES.map(({ id }) => id).join(", ")})
  --shots[=<csv>]       screenshots, light/dark at 1280 and 390 px; default: the --surface list
  --before              also capture the merge base; needs --shots
  --base <ref>          compare with this ref instead of the default base
  --record              video and keyframe sheets of the selected journeys and ad-hoc specs
  --adhoc <file>        a *.e2e.ts file below ${ADHOC_DIR}/; repeatable
  --scenario <name>     Seed Scenario for --serve, --adhoc and --shots (${SCENARIOS.join(", ")})
  --serve               start one isolated server and wait; only combines with --scenario
  --live <provider>     one real request (${Object.keys(LIVE_PROVIDERS).join(", ")}); combines with nothing
  --help, -h            print this text`;

/** Invalid command line usage: exit code 2. */
export class UsageError extends Error {}

/** The run cannot take place on this machine right now: exit code 3. */
export class BlockedError extends Error {
  constructor(problem, fix) {
    super(`${problem} - ${fix}`);
  }
}

/** Something under test does not work: exit code 1. */
class CheckFailure extends Error {}

const log = (message) => console.log(`verify-demo: ${message}`);
const warn = (message) => console.warn(`verify-demo: ${message}`);
const short = (sha) => sha.slice(0, 12);
const toPosix = (path) => path.split(sep).join("/");
const messageOf = (error) => (error instanceof Error ? error.message : String(error));

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

const writeJson = (path, value) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
const listNames = (dir) => (existsSync(dir) ? readdirSync(dir) : []);
const removeDir = (dir) => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });

// ---------------------------------------------------------------------------------------------
// Command line

const VALUE_FLAGS = new Set(["--surface", "--base", "--adhoc", "--scenario", "--live"]);
const SWITCHES = new Set(["--before", "--record", "--serve"]);

function parseSurfaces(flag, csv) {
  const ids = csv.split(",");
  const unknown = ids.find((id) => !SURFACES.some((surface) => surface.id === id));
  if (unknown !== undefined) {
    const known = SURFACES.map(({ id }) => id).join(", ");
    throw new UsageError(`${flag}: unknown Demo Surface ${JSON.stringify(unknown)}; expected ${known}`);
  }
  return [...new Set(ids)];
}

/** Repository-relative path of an ad-hoc spec. Links are followed, so no file elsewhere can run. */
function parseAdhoc(repoRoot, file) {
  const dir = join(repoRoot, ADHOC_DIR);
  const local = toPosix(relative(dir, resolve(repoRoot, file)));
  // Playwright gets the path in a comma-separated list of globs.
  if (!/^[\w-][\w.-]*(?:\/[\w-][\w.-]*)*$/.test(local) || !local.endsWith(".e2e.ts")) {
    throw new UsageError(`--adhoc needs a *.e2e.ts file below ${ADHOC_DIR}/, with plain characters in its path`);
  }
  let isOwnFile = false;
  try {
    const path = join(dir, local);
    isOwnFile = realpathSync(path) === join(realpathSync(dir), local) && lstatSync(path).isFile();
  } catch {
    // Missing.
  }
  if (!isOwnFile) throw new UsageError(`--adhoc: ${ADHOC_DIR}/${local} is not a regular file`);
  return `${ADHOC_DIR}/${local}`;
}

function readFlags(argv) {
  const values = new Map();
  for (let index = 0; index < argv.length; index += 1) {
    const [, flag, inline] = /^(--[a-z]+)(?:=(.*))?$/s.exec(argv[index]) ?? [];
    let value = inline;
    if (VALUE_FLAGS.has(flag)) {
      value ??= argv[(index += 1)];
      if (!value || (inline === undefined && value.startsWith("--"))) throw new UsageError(`${flag} needs a value`);
    } else if (flag === "--shots") {
      if (value === "") throw new UsageError("--shots= needs a value");
    } else if (!SWITCHES.has(flag) || value !== undefined) {
      throw new UsageError(`unknown argument ${JSON.stringify(argv[index])}`);
    }
    if (values.has(flag) && flag !== "--adhoc") throw new UsageError(`${flag} is given twice`);
    values.set(flag, [...(values.get(flag) ?? []), value]);
  }
  return values;
}

/** @returns {DemoOptions} */
export function parseDemoArgs(argv, { repoRoot = REPO_ROOT } = {}) {
  const values = readFlags(argv);
  const has = (flag) => values.has(flag);
  const first = (flag) => values.get(flag)?.[0];

  const allowedWith = { "--serve": ["--scenario"], "--live": [] };
  for (const [mode, allowed] of Object.entries(allowedWith)) {
    const other = has(mode) && [...values.keys()].find((flag) => flag !== mode && !allowed.includes(flag));
    if (other) throw new UsageError(`${mode} cannot be combined with ${other}`);
  }
  const live = first("--live");
  if (live !== undefined && !Object.hasOwn(LIVE_PROVIDERS, live)) {
    throw new UsageError(`--live: expected one of ${Object.keys(LIVE_PROVIDERS).join(", ")}`);
  }
  const scenario = first("--scenario") ?? "default";
  if (!SCENARIOS.includes(scenario)) throw new UsageError(`--scenario: expected one of ${SCENARIOS.join(", ")}`);

  const surfaces = has("--surface") ? parseSurfaces("--surface", first("--surface")) : [];
  const adhoc = [...new Set((values.get("--adhoc") ?? []).map((file) => parseAdhoc(repoRoot, file)))];
  let shots = [];
  if (has("--shots")) {
    shots = first("--shots") === undefined ? surfaces : parseSurfaces("--shots", first("--shots"));
    if (shots.length === 0) throw new UsageError("--shots needs --surface, or its own list: --shots=<csv>");
  }
  if (has("--before") && shots.length === 0) throw new UsageError("--before needs --shots");
  if (has("--record") && surfaces.length + adhoc.length === 0) {
    throw new UsageError("--record needs --surface or --adhoc");
  }
  if (has("--scenario") && !has("--serve") && adhoc.length + shots.length === 0) {
    throw new UsageError("--scenario needs --serve, --adhoc or --shots; the permanent journeys always use default");
  }
  if (!has("--serve") && live === undefined && surfaces.length + shots.length + adhoc.length === 0) {
    throw new UsageError("nothing to do; pass --surface, --shots=<csv>, --adhoc, --serve or --live");
  }
  return {
    surfaces, shots, adhoc, scenario, live,
    before: has("--before"), base: first("--base"), record: has("--record"), serve: has("--serve"),
  };
}

/** Rows a passed run with these options can back. */
export function rowsSupported({ surfaces = [], shots = [], before = false, record = false, adhoc = [], live }) {
  if (live) return ["V7"];
  const rows = [];
  if (surfaces.length + adhoc.length > 0) rows.push("V2");
  if (shots.length > 0 && before) rows.push("V3");
  if (record) rows.push("V4");
  return rows;
}

// ---------------------------------------------------------------------------------------------
// Results and evidence files

/** Tests of a Playwright JSON report with their file and describe titles. */
function* walkTests(suites, parents = []) {
  for (const suite of suites ?? []) {
    const path = [...parents, suite.title];
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        const result = test.results?.at(-1);
        yield {
          file: path[0],
          titles: [...path.slice(1), spec.title],
          project: test.projectName,
          status: result?.status ?? "skipped",
          ok: test.status === "expected" || test.status === "skipped",
          durationMs: Math.round(result?.duration ?? 0),
          attachments: result?.attachments ?? [],
        };
      }
    }
    yield* walkTests(suite.suites, path);
  }
}

/** @returns {RunManifest["tests"]} */
export function flattenResults(report) {
  return Array.from(walkTests(report?.suites), ({ file, titles, project, status, durationMs }) => ({
    title: [file, ...titles].join(" › "), project, status, durationMs,
  }));
}

/** The spec really ran in these projects, and nothing in it failed in any project. */
function specPassed(tests, file, projects) {
  const own = tests.filter((test) => test.file === file);
  return (
    own.every(({ ok }) => ok) &&
    projects.every((project) => own.some((test) => test.project === project && test.status === "passed"))
  );
}

export function passedJourneys(report, surfaces) {
  const tests = [...walkTests(report?.suites)];
  return surfaces.filter((surface) => specPassed(tests, `${surface}.e2e.ts`, THEMES));
}

/** The selected specs by repository-relative path, with their names in messages. */
const selectedSpecs = ({ surfaces = [], adhoc = [] }) => [
  ...surfaces.map((surface) => ({ name: `the ${surface} journey`, path: journeySpec(surface), suffix: "" })),
  ...adhoc.map((path) => ({ name: path, path, suffix: "-adhoc" })),
];

/** What is missing for the selected specs: a pass in both themes and, with `record`, in both recordings. */
export function specProblems(report, options, repoRoot = REPO_ROOT) {
  const tests = [...walkTests(report.suites)];
  return selectedSpecs(options).flatMap(({ name, path, suffix }) => {
    const file = toPosix(relative(report.config.rootDir, join(repoRoot, path)));
    const passed = (projects) => specPassed(tests, file, projects.map((project) => `${project}${suffix}`));
    if (!passed(THEMES)) return [`${name} did not pass in light and dark`];
    if (options.record && !passed(RECORD_PROJECTS)) return [`${name} did not pass in both ${RECORD_PROJECTS.join(" and ")}`];
    return [];
  });
}

/** Only a test that passed shows the behaviour it was recorded for. */
export function passedVideos(report) {
  return Array.from(walkTests(report.suites)).flatMap(({ file, titles, project, status, attachments }) =>
    status === "passed"
      ? attachments.filter(({ name, path }) => name === "video" && path).map(({ path }) => ({ file, titles, project, path }))
      : [],
  );
}

export const keyframeArgs = (video, outDir) => [
  "-nostdin", "-v", "error", "-y", "-i", video,
  // Drop unchanged frames, then lay the rest out in reading order.
  "-vf", "mpdecimate,scale=640:-2,tile=4x4:padding=6",
  "-fps_mode", "vfr", "-frames:v", "12", join(outDir, "sheet-%02d.png"),
];

const sha256 = (data) => createHash("sha256").update(data).digest("hex");

/** Every file of a run except the two that are derived from this list. */
export function hashFiles(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => toPosix(relative(dir, join(entry.parentPath, entry.name))))
    .filter((path) => path !== "manifest.json" && path !== "report.html")
    .sort()
    .map((path) => {
      const bytes = readFileSync(join(dir, path));
      return { path, sha256: sha256(bytes), bytes: bytes.length };
    });
}

const shotNames = (surface) => THEMES.flatMap((theme) => WIDTHS.map((width) => `${surface}-${theme}-${width}.png`));
const hasShots = (dir, surface) => shotNames(surface).every((name) => existsSync(join(dir, name)));

const HTML_ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => HTML_ENTITIES[char]);

/** One static page with relative links. */
export function renderReport(manifest) {
  const { shots, live } = manifest;
  const link = (path, content) => `<a href="${escapeHtml(encodeURI(path))}">${content}</a>`;
  const image = (path, alt) => link(path, `<img src="${escapeHtml(encodeURI(path))}" alt="${escapeHtml(alt)}" loading="lazy">`);
  const table = (head, rows) => [
    "<table>",
    `<tr>${head.map((cell) => `<th>${escapeHtml(cell)}</th>`).join("")}</tr>`,
    ...rows.map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`),
    "</table>",
  ];
  const figure = (when, surface, name) => {
    const alt = `${surface}, ${name.split("-").slice(-2).join(" ").replace(".png", " px")}, ${when}`;
    return `<figure>${image(`shots/${when}/${name}`, alt)}<figcaption>${when}</figcaption></figure>`;
  };

  const lines = [
    `<h1>Verification run ${escapeHtml(manifest.id)}: ${escapeHtml(manifest.result)}</h1>`,
    ...(manifest.dirty
      ? ["<p class=\"warning\">Made from uncommitted changes, or the checkout changed during the run: it cannot back a PASS.</p>"]
      : []),
    ...table(["Field", "Value"], [
      ["Head", manifest.head], ["Base", manifest.base], ["Uncommitted changes", manifest.dirty ? "yes" : "no"],
      ["Mode", manifest.mode], ["Rows", manifest.rows.join(", ") || "none"],
      ["Journeys passed", manifest.journeys.join(", ") || "none"],
      ...(manifest.adhoc.length > 0 ? [["Ad-hoc specs", manifest.adhoc.join(", ")]] : []),
      ...(live ? [["Live provider", `${live.provider}, ${live.model}, ${live.requests} request(s)`]] : []),
      ["Started", manifest.startedAt], ["Finished", manifest.finishedAt],
    ]),
    "<h2>Tests</h2>",
    ...table(["Test", "Project", "Status", "Duration"],
      manifest.tests.map((test) => [test.title, test.project, test.status, `${(test.durationMs / 1000).toFixed(1)} s`])),
  ];
  if (shots) {
    lines.push("<h2>Screenshots</h2>");
    if (shots.before) lines.push(`<p>Before is ${escapeHtml(shots.before)}.</p>`);
    for (const surface of shots.surfaces) {
      for (const name of shotNames(surface)) {
        lines.push(
          `<h3>${escapeHtml(name.replace(".png", ""))}</h3>`,
          `<div class="pair">${shots.before ? figure("before", surface, name) : ""}${figure("after", surface, name)}</div>`,
        );
      }
    }
  }
  if (manifest.recordings.length > 0) {
    lines.push("<h2>Recordings</h2>");
    for (const { name, video, sheets } of manifest.recordings) {
      lines.push(`<h3>${escapeHtml(name)}</h3>`, `<p>${link(video, "video")}</p>`);
      lines.push(...sheets.map((sheet) => image(sheet, `Keyframes of ${name}`)));
    }
  }
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>Verification run ${escapeHtml(manifest.id)}</title>
<style>
  :root { color-scheme: light dark; font: 15px/1.5 system-ui, sans-serif; }
  body { margin: 2rem; }
  table { border-collapse: collapse; }
  th, td { border: 1px solid #8888; padding: .25rem .6rem; text-align: left; }
  img { max-width: 100%; border: 1px solid #8888; }
  figure { margin: 0; }
  .pair { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; align-items: start; }
  .warning { border-left: 4px solid #d80; padding-left: .8rem; font-weight: 600; }
</style>
${lines.join("\n")}
</html>
`;
}

/**
 * Lines for the PR section. Rows that need eyes stay TODO, because nobody has looked yet, and so does
 * V2 without a journey. A failed run or one of uncommitted changes gets none, as it cannot back any row.
 */
export function suggestedRows(manifest) {
  if (manifest.result !== "passed" || manifest.dirty) return [];
  const { id, shots, recordings, live } = manifest;
  const specs = [`journeys ${manifest.journeys.join(", ")}`, ...manifest.adhoc].join(", ");
  const describe = {
    V2: () => manifest.journeys.length > 0
      ? ["PASS", `${specs} in light and dark; run ${id}`]
      : ["TODO", `<${PLACEHOLDER_PHRASES.runJourneys}>; ${manifest.adhoc.join(", ")} in light and dark; run ${id}`],
    V3: () => ["TODO", `${shots.surfaces.join(", ")} before and after, light and dark, 1280 and 390 px; run ${id}; <${PLACEHOLDER_PHRASES.whatYouSaw}>`],
    V4: () => ["TODO", `${recordings.length} recordings with keyframes, normal and reduced motion; run ${id}; <${PLACEHOLDER_PHRASES.whatYouSaw}>`],
    V7: () => ["PASS", `live ${live.provider}, ${live.model}, ${live.requests} request(s); run ${id}`],
  };
  return manifest.rows.map((row) => {
    const [status, detail] = describe[row]();
    return `${row} | ${status} | ${short(manifest.head)} | ${detail}`;
  });
}

/** What follows for a run that can back V3 or V4, or null. Publishing refuses rows that nobody has filled in. */
export function publishHint(manifest) {
  return suggestedRows(manifest).some((row) => /^V[34] /.test(row))
    ? "look at every image, fill in V3 and V4, then run npm run verify:publish-media"
    : null;
}

// ---------------------------------------------------------------------------------------------
// State shared between runs of this checkout: the lock and records of temporary directories

const currentOwner = () => ({ ownerPid: process.pid, ownerStart: processStart(process.pid) });

/** In doubt a live process counts as the owner, so nothing of a running command is ever taken away. */
function ownerAlive({ ownerPid, ownerStart }) {
  if (commandLineOf(ownerPid) === null) return false;
  const start = processStart(ownerPid);
  return !ownerStart || start === null || start === ownerStart;
}

/**
 * `dist/`, `demo/dist/` and the state directory are shared, so only one run may use a checkout.
 * The lock appears by renaming a complete directory: it never exists without its owner. A stale lock
 * is renamed to a name derived from its owner, so a slower contender that still sees the old owner
 * cannot move away the new lock: that name is already taken.
 */
export function acquireLock(repoRoot) {
  const lock = join(stateDir(repoRoot), "lock");
  const token = randomBytes(8).toString("hex");
  const own = `${lock}-${token}`;
  mkdirSync(own, { recursive: true });
  writeJson(join(own, "owner.json"), { ...currentOwner(), token });
  const tryRename = (from, to) => {
    try {
      renameSync(from, to);
      return true;
    } catch (error) {
      if (["ENOENT", "ENOTEMPTY", "EEXIST", "EPERM"].includes(error.code)) return false;
      throw error;
    }
  };
  try {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      if (tryRename(own, lock)) {
        discardAbandonedLocks(repoRoot);
        return () => {
          if (readJson(join(lock, "owner.json"))?.token === token && tryRename(lock, own)) removeDir(own);
        };
      }
      const owner = readJson(join(lock, "owner.json"));
      if (owner && ownerAlive(owner)) {
        throw new BlockedError(
          `another verify:demo run (PID ${owner.ownerPid}) uses this checkout`,
          `wait for it, or stop it with: kill ${owner.ownerPid}`,
        );
      }
      if (owner) tryRename(lock, `${lock}-stale-${owner.token}`);
    }
    throw new BlockedError(`cannot take the lock ${lock}`, "delete that directory if no verify:demo run is active");
  } catch (error) {
    removeDir(own);
    throw error;
  }
}

/** Names of replaced locks must stay taken for a moment, so only old ones are deleted. */
function discardAbandonedLocks(repoRoot) {
  for (const name of listNames(stateDir(repoRoot)).filter((entry) => entry.startsWith("lock-"))) {
    const path = join(stateDir(repoRoot), name);
    const stats = lstatSync(path, { throwIfNoEntry: false });
    if (stats && Date.now() - stats.ctimeMs > ABANDONED_LOCK_MS) removeDir(path);
  }
}

const recordPath = (repoRoot, kind, name) => join(stateDir(repoRoot), kind, `${name}.json`);

/** Appears by renaming, so a run that is killed here leaves no half-written record. */
function writeRecord(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeJson(`${path}.tmp`, value);
  renameSync(`${path}.tmp`, path);
}

/** Temporary directories outside the checkout, by the name of their record directory. */
const TEMP_DIRS = {
  worktrees: { prefix: "pelen-verify-base-", remove: removeBaseWorktree },
  // Holds what Playwright writes during a live run, which may quote the reply.
  live: { prefix: "pelen-verify-live-", remove: (_repoRoot, dir) => removeDir(dir) },
  // The bare repository in which `verify:publish-media` builds its commit.
  media: { prefix: "pelen-verify-media-", remove: (_repoRoot, dir) => removeDir(dir) },
};

/** Only directories made by `ownTempDir`: directly below the temp directory, with our prefix. */
function isOwnTempDir(path, prefix) {
  return (
    typeof path === "string" &&
    basename(path).startsWith(prefix) &&
    path === join(realpathSync(tmpdir()), basename(path)) &&
    !lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()
  );
}

function git(cwd, ...args) {
  try {
    return execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 64 * 1024 * 1024,
      env: { ...buildToolEnv(process.env), GIT_OPTIONAL_LOCKS: "0" },
    });
  } catch (error) {
    throw new Error(`git ${args[0]} failed: ${String(error.stderr ?? "").trim() || error.code}`, { cause: error });
  }
}

function removeBaseWorktree(repoRoot, dir) {
  const repo = join(dir, "repo");
  // Unregisters exactly this worktree. `git worktree prune` would also drop other people's
  // worktrees whose disk is not mounted. The second --force covers an interrupted `worktree add`.
  const unregister = () => {
    if (git(repoRoot, "worktree", "list", "--porcelain").split("\n").includes(`worktree ${repo}`)) {
      git(repoRoot, "worktree", "remove", "--force", "--force", repo);
    }
  };
  try {
    unregister();
    removeDir(dir);
  } catch {
    // Git refuses a worktree whose removal was cut short, but it accepts one whose directory is missing.
    removeDir(dir);
    unregister();
  }
}

function removeTempDir(repoRoot, kind, dir) {
  TEMP_DIRS[kind].remove(repoRoot, dir);
  rmSync(recordPath(repoRoot, kind, basename(dir)), { force: true });
}

/** Creates a recorded temporary directory that lives as long as the session, or until `remove()`. */
export function ownTempDir({ repoRoot, defer }, kind) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), TEMP_DIRS[kind].prefix));
  const remove = defer(() => removeTempDir(repoRoot, kind, dir));
  writeRecord(recordPath(repoRoot, kind, basename(dir)), { path: dir, ...currentOwner() });
  return { dir, remove };
}

/**
 * Removes temporary directories of runs that were killed; returns their paths. What cannot be removed
 * keeps its record for the next run and never stops this one.
 */
export function reapTempDirs(repoRoot) {
  const removed = [];
  for (const [kind, { prefix }] of Object.entries(TEMP_DIRS)) {
    for (const file of listNames(join(stateDir(repoRoot), kind)).filter((entry) => entry.endsWith(".json"))) {
      const name = basename(file, ".json");
      const record = readJson(recordPath(repoRoot, kind, name));
      if (record && ownerAlive(record)) continue;
      if (!isOwnTempDir(record?.path, prefix) || name !== basename(record.path)) {
        warn(`ignoring the record ${JSON.stringify(`${kind}/${file}`)}: it does not name a directory this tool created`);
        continue;
      }
      try {
        removeTempDir(repoRoot, kind, record.path);
        removed.push(record.path);
      } catch (error) {
        warn(`cannot remove ${record.path} of an earlier run: ${messageOf(error)}`);
      }
    }
  }
  return removed;
}

// ---------------------------------------------------------------------------------------------
// Session: child processes and cleanup

function signalGroup(pid, signal) {
  try {
    process.kill(-pid, signal);
    return true;
  } catch {
    return false;
  }
}

async function stopGroup(pid, stopSignal, timeoutMs = STOP_TIMEOUT_MS) {
  for (const signal of [stopSignal, "SIGKILL"]) {
    if (!signalGroup(pid, signal)) return;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (!signalGroup(pid, 0)) return;
      await delay(POLL_MS);
    }
  }
  throw new Error(`process group ${pid} is still alive`);
}

const removeGroupRecord = (repoRoot, pid) => rmSync(recordPath(repoRoot, "processes", pid), { force: true });

/**
 * Stops process groups of runs that were killed; returns their IDs. They outlive their run, because each
 * child leads its own group, and would go on writing to `dist/` or to a base worktree.
 */
export async function reapProcessGroups(repoRoot, { stopTimeoutMs } = {}) {
  const reap = async ({ name, record }) => {
    if (!record) {
      warn(`ignoring the record ${JSON.stringify(`processes/${name}`)}: it does not name a process group`);
      return [];
    }
    if (ownerAlive(record)) return [];
    const { pid } = record;
    const state = groupState(record);
    if (state === "unknown") {
      warn(`process group ${pid} may belong to an earlier run, but its leader is gone; if it does, stop it with: kill -- -${pid}`);
      return [];
    }
    try {
      if (state === "running") await stopGroup(pid, record.stopSignal === "SIGINT" ? "SIGINT" : "SIGTERM", stopTimeoutMs);
      removeGroupRecord(repoRoot, pid);
    } catch (error) {
      warn(`cannot clean up after an earlier run: ${messageOf(error)}`);
      return [];
    }
    return state === "running" ? [pid] : [];
  };
  return (await Promise.all(readGroupRecords(repoRoot).map(reap))).flat();
}

export function createSession({ repoRoot = REPO_ROOT } = {}) {
  const env = Object.fromEntries(
    Object.entries(buildToolEnv(process.env)).filter(([name]) => !name.startsWith("PELEN_VERIFY_")),
  );
  const children = new Set();
  const cleanups = [];
  let ending;

  const stopChild = (record) =>
    (record.stopping ??= (async () => {
      const { pid } = record.child;
      if (pid === undefined) return;
      await stopGroup(pid, record.stopSignal);
      removeGroupRecord(repoRoot, pid);
    })());

  const assertActive = () => {
    if (ending) throw new Error("interrupted");
  };

  /** Runs a command in its own process group; resolves with its exit code and captured output. */
  function run(command, args, { cwd = repoRoot, extraEnv = {}, output = "pipe", stopSignal = "SIGTERM" } = {}) {
    assertActive();
    return new Promise((done, reject) => {
      const child = spawn(command, args, {
        cwd, env: { ...env, ...extraEnv }, detached: true, stdio: ["ignore", output, output],
      });
      const record = { child, stopSignal };
      children.add(record);
      if (child.pid !== undefined) {
        writeRecord(recordPath(repoRoot, "processes", child.pid), {
          pid: child.pid, start: processStart(child.pid), stopSignal, ...currentOwner(),
        });
      }
      let text = "";
      for (const stream of [child.stdout, child.stderr]) {
        stream?.setEncoding("utf8").on("data", (chunk) => {
          text += chunk;
        });
      }
      child.once("error", (error) => {
        children.delete(record);
        reject(error);
      });
      // A leftover descendant would hold the pipes open, so stop the group before waiting for "close".
      child.once("exit", () => void stopChild(record).catch(reject));
      child.once("close", (code, signal) => {
        // With inherited output, "close" does not wait for descendants.
        void stopChild(record).then(() => {
          children.delete(record);
          if (ending) reject(new Error("interrupted"));
          else done({ code: code ?? signal, output: text });
        }, reject);
      });
    });
  }

  /** Runs a command that has to succeed. Its output is shown only when it fails. */
  async function step(command, args, options) {
    const label = [command, ...args].join(" ");
    const startedAt = Date.now();
    log(`${label} ...`);
    const { code, output } = await run(command, args, options);
    if (code !== 0) {
      if (output) console.error(output.trimEnd());
      throw new CheckFailure(`\`${label}\` failed (${code})`);
    }
    log(`${label} done in ${((Date.now() - startedAt) / 1000).toFixed(1)} s`);
  }

  /** Registers a cleanup; returns a function that runs it early. */
  function defer(cleanup) {
    cleanups.push(cleanup);
    return async () => {
      const index = cleanups.indexOf(cleanup);
      if (index === -1) return;
      // Taken out first: `end()` may be running already and must not repeat it.
      cleanups.splice(index, 1);
      await cleanup();
    };
  }

  /** Stops the children, then undoes everything in reverse order. Resolves to false if anything failed. */
  function end() {
    return (ending ??= (async () => {
      let clean = true;
      const attempt = async (action) => {
        try {
          await action();
        } catch (error) {
          clean = false;
          console.error(`verify-demo: cleanup failed: ${messageOf(error)}`);
        }
      };
      await Promise.all(Array.from(children, (record) => attempt(() => stopChild(record))));
      while (cleanups.length > 0) await attempt(cleanups.pop());
      return clean;
    })());
  }

  return { repoRoot, run, step, defer, end, assertActive };
}

// ---------------------------------------------------------------------------------------------
// Steps of a run

const localRequire = createRequire(import.meta.url);

async function checkPrerequisites(options, session, liveEnv) {
  let playwright;
  try {
    localRequire.resolve("@playwright/test/cli");
    playwright = await import("@playwright/test");
  } catch {
    throw new BlockedError("@playwright/test is not installed", "run npm ci");
  }
  if (options.live && Object.keys(liveEnv).length === 0) {
    throw new BlockedError(`no key for ${options.live}`, `set ${LIVE_PROVIDERS[options.live].join(" or ")} in the shell`);
  }
  if (options.record) {
    const { code } = await session.run("ffmpeg", ["-version"]).catch(() => ({ code: -1 }));
    if (code !== 0) throw new BlockedError("ffmpeg is missing", "install ffmpeg, or run without --record");
  }
  if (options.serve) return;
  try {
    const browser = await playwright.chromium.launch({
      env: buildToolEnv(process.env), handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
    });
    await browser.close();
  } catch (error) {
    const [reason] = messageOf(error).split("\n");
    throw new BlockedError(`Chromium does not start (${reason})`, "run npx playwright install chromium");
  }
}

function readCheckout() {
  return {
    head: git(REPO_ROOT, "rev-parse", "HEAD").trim(),
    dirty: git(REPO_ROOT, "status", "--porcelain", "--untracked-files=normal") !== "",
  };
}

export function installKey(demoRoot) {
  return sha256(["package.json", "package-lock.json"].map((name) => sha256(readFileSync(join(demoRoot, name)))).join());
}

/** True if the demo in `root` uses the kit built in `root`, not a packed or another checkout's copy. */
function usesOwnKit(root) {
  try {
    return realpathSync(join(root, "demo/node_modules/@pelen/kit")) === realpathSync(root);
  } catch {
    return false;
  }
}

async function buildCandidate({ step }) {
  await step("npm", ["run", "build"]);
  const stamp = join(REPO_ROOT, "demo", INSTALL_STAMP);
  const key = installKey(join(REPO_ROOT, "demo"));
  if (!usesOwnKit(REPO_ROOT) || !existsSync(stamp) || readFileSync(stamp, "utf8") !== key) {
    await step("npm", ["--prefix", "demo", "ci", "--no-audit", "--no-fund"]);
    if (!usesOwnKit(REPO_ROOT)) {
      throw new BlockedError("demo/node_modules/@pelen/kit is not a link to this checkout", "unset the npm option install-links");
    }
    writeFileSync(stamp, key);
  }
  await step("npm", ["--prefix", "demo", "run", "typecheck"]);
  await step("npm", ["--prefix", "demo", "run", "build"]);
}

/** Runs the candidate's Playwright project with the environment contract of tests/e2e/. */
function runPlaywright(session, { runId, outDir, demoRoot = join(REPO_ROOT, "demo"), ...run }) {
  return session.run(process.execPath, [localRequire.resolve("@playwright/test/cli"), "test", "-c", PLAYWRIGHT_CONFIG], {
    // A live reply must not reach the terminal through an error message.
    output: run.live ? "ignore" : "inherit",
    // Playwright stops its servers and browsers on SIGINT.
    stopSignal: "SIGINT",
    extraEnv: {
      PELEN_VERIFY_RUN_DIR: outDir,
      PELEN_VERIFY_RUN_ID: runId,
      PELEN_VERIFY_OWNER_PID: String(process.pid),
      PELEN_VERIFY_DEMO_ROOT: demoRoot,
      PELEN_VERIFY_JOURNEYS: (run.surfaces ?? []).join(","),
      PELEN_VERIFY_SHOTS: (run.shots ?? []).join(","),
      PELEN_VERIFY_SHOTS_DIR: run.shotsDir ?? "",
      PELEN_VERIFY_ADHOC: (run.adhoc ?? []).map((path) => join(REPO_ROOT, path)).join(","),
      PELEN_VERIFY_RECORD: run.record ? "1" : "",
      PELEN_VERIFY_SCENARIO: run.scenario ?? "default",
      PELEN_VERIFY_LIVE: run.live ?? "",
      ...run.liveEnv,
    },
  });
}

/** The demo seeds dates relative to today, so a capture is only comparable on the same day. */
function captureKey(scenario) {
  const sources = CAPTURE_SOURCES.map((path) => sha256(readFileSync(join(REPO_ROOT, path))));
  const { version } = localRequire("@playwright/test/package.json");
  return sha256([...sources, version, scenario, new Date().toISOString().slice(0, 10)].join());
}

async function captureInWorktree(session, { sha, shots, scenario, runId }, store) {
  const { dir, remove } = ownTempDir(session, "worktrees");
  const repo = join(dir, "repo");
  try {
    // Hooks of this repository are not part of the comparison.
    await session.step("git", ["-c", "core.hooksPath=/dev/null", "worktree", "add", "--detach", repo, sha]);
    const install = ["ci", "--no-audit", "--no-fund", "--prefer-offline"];
    await session.step("npm", install, { cwd: repo });
    await session.step("npm", ["run", "build"], { cwd: repo });
    await session.step("npm", ["--prefix", "demo", ...install], { cwd: repo });
    if (!usesOwnKit(repo)) throw new CheckFailure("the demo of the base does not use the kit of the base");
    log(`the base demo uses @pelen/kit from ${realpathSync(join(repo, "demo/node_modules/@pelen/kit"))}`);
    await session.step("npm", ["--prefix", "demo", "run", "build"], { cwd: repo });

    const outDir = join(dir, "out");
    const shotsDir = join(outDir, "shots");
    const { code } = await runPlaywright(session, { runId, outDir, demoRoot: join(repo, "demo"), shots, shotsDir, scenario });
    if (code !== 0 || !shots.every((surface) => hasShots(shotsDir, surface))) {
      throw new CheckFailure(`the screenshots failed (${code})`);
    }
    store(shotsDir);
  } catch (error) {
    if (!(error instanceof CheckFailure)) throw error;
    throw new BlockedError(`cannot capture the base ${short(sha)}: ${error.message}`, "repair it, or pass another --base <ref>");
  } finally {
    await remove();
  }
}

/** Screenshots of the base, from the cache if possible; returns their directory. */
async function captureBase(session, request) {
  const { sha, shots, scenario } = request;
  const cacheDir = join(REPO_ROOT, VERIFY_DIR, "base", sha);
  const stamp = join(cacheDir, "capture.json");
  const key = captureKey(scenario);
  const isCurrent = readJson(stamp)?.key === key;
  if (isCurrent && shots.every((surface) => hasShots(cacheDir, surface))) {
    log(`base ${short(sha)}: using the cached screenshots`);
    return cacheDir;
  }
  log(`base ${short(sha)}: building it in a temporary worktree`);
  await captureInWorktree(session, request, (shotsDir) => {
    if (!isCurrent) removeDir(cacheDir);
    mkdirSync(cacheDir, { recursive: true });
    // Without the stamp, a copy that is cut short is not taken for a complete one.
    rmSync(stamp, { force: true });
    for (const name of shots.flatMap(shotNames)) copyFileSync(join(shotsDir, name), join(cacheDir, name));
    writeJson(stamp, { key, scenario, capturedAt: new Date().toISOString() });
  });
  return cacheDir;
}

const slugify = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80);

/** Copies the videos of a run and extracts their keyframes. Every selected spec needs some in both record projects. */
export async function collectRecordings(session, report, options, runDir) {
  const problems = [];
  const recordings = [];
  for (const { file, titles, project, path } of passedVideos(report).filter((video) => existsSync(video.path))) {
    const slug = `${project}-${slugify([basename(file, ".e2e.ts"), ...titles].join(" "))}`;
    let name = slug;
    for (let copy = 2; recordings.some((recording) => recording.name === name); copy += 1) name = `${slug}-${copy}`;
    const video = `recordings/${name}.webm`;
    const sheetsDir = join(runDir, "recordings", name);
    mkdirSync(sheetsDir, { recursive: true });
    copyFileSync(path, join(runDir, video));
    const { code, output } = await session.run("ffmpeg", keyframeArgs(join(runDir, video), sheetsDir));
    const sheets = readdirSync(sheetsDir).sort().map((sheet) => `recordings/${name}/${sheet}`);
    if (code !== 0) problems.push(`ffmpeg failed for ${video} (${code}): ${output.trim()}`);
    else if (sheets.length === 0) problems.push(`${video} has no keyframes`);
    const spec = toPosix(relative(session.repoRoot, resolve(report.config.rootDir, file)));
    recordings.push({ name, spec, project: project.replace(/-adhoc$/, ""), video, sheets });
  }
  for (const { name, path } of selectedSpecs(options)) {
    const missing = missingRecordings(recordings, path);
    if (missing.length > 0) problems.push(`${name} has no video with keyframes in ${missing.join(" and ")}`);
  }
  return { recordings, problems };
}

/** Runs the selected specs and collects what the manifest says about them. */
async function runOffline(session, options, { runId, runDir, base }) {
  const problems = [];
  const afterDir = join(runDir, "shots/after");
  const beforeDir = join(runDir, "shots/before");
  if (options.before) {
    const cached = await captureBase(session, { sha: base, shots: options.shots, scenario: options.scenario, runId });
    mkdirSync(beforeDir, { recursive: true });
    for (const name of options.shots.flatMap(shotNames)) copyFileSync(join(cached, name), join(beforeDir, name));
  }
  const { code } = await runPlaywright(session, { ...options, runId, outDir: runDir, shotsDir: afterDir });
  if (code !== 0) problems.push(`Playwright failed (${code})`);
  const report = readJson(join(runDir, "results.json"));
  if (!report) throw new CheckFailure("Playwright wrote no results");

  problems.push(...specProblems(report, options));
  const complete = options.shots.filter((surface) => hasShots(afterDir, surface));
  for (const surface of options.shots) {
    if (!complete.includes(surface)) problems.push(`screenshots of ${surface} are missing`);
  }
  const recorded = options.record ? await collectRecordings(session, report, options, runDir) : { recordings: [], problems: [] };
  problems.push(...recorded.problems);
  const hasBefore = options.before && options.shots.every((surface) => hasShots(beforeDir, surface));
  return {
    problems,
    journeys: passedJourneys(report, options.surfaces),
    shots: options.shots.length > 0 ? { surfaces: complete, before: hasBefore ? base : null } : null,
    recordings: recorded.recordings,
    tests: flattenResults(report),
    live: null,
  };
}

/** Keeps only names, numbers and statuses: everything else Playwright writes may quote the reply. */
async function runLive(session, { live }, { runId, runDir }, liveEnv) {
  const { dir: outDir, remove } = ownTempDir(session, "live");
  const { code } = await runPlaywright(session, { runId, outDir, live, liveEnv });
  const problems = code === 0 ? [] : [`the live request failed (${code}); its details are withheld, because they may quote the reply`];
  const tests = flattenResults(readJson(join(outDir, "results.json")));
  const raw = readJson(join(outDir, "live.json"));
  const proof = raw && { provider: String(raw.provider), model: String(raw.model), requests: Number(raw.requests) };
  if (!proof || tests.length === 0) problems.push("there is no proof of a live reply");
  await remove();
  writeJson(join(runDir, "results.json"), { tests });
  if (proof) writeJson(join(runDir, "live.json"), proof);
  return { problems, journeys: [], shots: null, recordings: [], tests, live: proof };
}

function createRunId(now) {
  const [date, time] = now.toISOString().replace(/[-:]|\.\d+Z/g, "").split("T");
  return `${date}-${time}-${randomBytes(2).toString("hex")}`;
}

async function serve(session, { scenario }, runId) {
  const starting = startDemoServer({
    demoRoot: join(REPO_ROOT, "demo"), repoRoot: REPO_ROOT, runId, ownerPid: process.pid, scenario,
  });
  session.defer(async () => {
    // Reaping first ends a start that is still in progress.
    await reapServers(REPO_ROOT, { runId });
    await starting.then((server) => server.stop(), () => {});
  });
  const server = await starting;
  console.log(`URL:      ${server.baseURL}\nDatabase: ${server.dbPath}\nStop:     kill ${process.pid}`);
  while (commandLineOf(server.pid()) !== null) await delay(1_000);
  throw new CheckFailure("the demo server stopped by itself");
}

function writeEvidence(runDir, manifest) {
  if (manifest.files.length === 0) throw new CheckFailure("the run recorded no files");
  writeFileSync(join(runDir, "report.html"), renderReport(manifest));
  // Last, because a run without a manifest is no evidence.
  writeJson(join(runDir, "manifest.json"), manifest);
}

function printSummary(manifest, runDir, problems) {
  for (const problem of problems) console.error(`FAILED: ${problem}`);
  log(`run ${manifest.id} ${manifest.result}`);
  log(`report: ${join(runDir, "report.html")}`);
  if (manifest.dirty) {
    log("no PR lines: this run saw uncommitted changes or a moving HEAD. Commit and run it again.");
  }
  const rows = suggestedRows(manifest);
  if (rows.length > 0) console.log(`For demo/.verify/pr.md:\n${rows.join("\n")}`);
  const hint = publishHint(manifest);
  if (hint) log(hint);
}

async function execute(session, options, liveEnv) {
  const startedAt = new Date();
  let base;
  if (!options.serve) {
    try {
      base = resolveBase(REPO_ROOT, options.base);
    } catch (error) {
      throw new UsageError(messageOf(error), { cause: error });
    }
    if (options.before && base === readCheckout().head) {
      throw new UsageError("nothing to compare: HEAD is its own base; commit first or pass --base <ref>");
    }
  }
  await checkPrerequisites(options, session, liveEnv);
  session.assertActive();
  session.defer(acquireLock(REPO_ROOT));

  const runId = createRunId(startedAt);
  session.defer(() => reapServers(REPO_ROOT, { runId }));
  // First, because these processes may start servers and write to the directories that go next.
  const groups = await reapProcessGroups(REPO_ROOT);
  if (groups.length > 0) log(`stopped process groups of an earlier run: ${groups.join(", ")}`);
  const reaped = await reapServers(REPO_ROOT);
  if (reaped.length > 0) log(`stopped servers of an earlier run: ${reaped.join(", ")}`);
  const dirs = reapTempDirs(REPO_ROOT);
  if (dirs.length > 0) log(`removed temporary directories of an earlier run: ${dirs.join(", ")}`);

  const before = readCheckout();
  if (before.dirty && !options.serve) warn("uncommitted changes: this run cannot back a PASS");
  await buildCandidate(session);
  if (options.serve) return serve(session, options, runId);

  const runDir = join(REPO_ROOT, VERIFY_DIR, "runs", runId);
  mkdirSync(dirname(runDir), { recursive: true });
  mkdirSync(runDir);
  // Without a manifest the files prove nothing.
  session.defer(() => {
    if (!existsSync(join(runDir, "manifest.json"))) removeDir(runDir);
  });
  const context = { runId, runDir, base };
  const { problems, ...outcome } = options.live
    ? await runLive(session, options, context, liveEnv)
    : await runOffline(session, options, context);

  session.assertActive();
  const after = readCheckout();
  /** @type {RunManifest} */
  const manifest = {
    version: 1,
    id: runId,
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    mode: options.live ? "live" : "offline",
    base,
    head: before.head,
    dirty: before.dirty || after.dirty || after.head !== before.head,
    result: problems.length === 0 ? "passed" : "failed",
    rows: rowsSupported(options),
    adhoc: options.adhoc,
    ...outcome,
    files: hashFiles(runDir),
  };
  writeEvidence(runDir, manifest);
  printSummary(manifest, runDir, problems);
  return problems.length === 0 ? 0 : 1;
}

function reportError(error) {
  if (error instanceof UsageError) {
    console.error(`${error.message}\n${USAGE}`);
    return 2;
  }
  if (error instanceof BlockedError) {
    console.error(`BLOCKED: ${error.message}`);
    return 3;
  }
  console.error(error instanceof CheckFailure ? `FAILED: ${error.message}` : error);
  return 1;
}

/** The one key a live run may use. */
function pickLiveKey(live) {
  const name = live && LIVE_PROVIDERS[live].find((candidate) => process.env[candidate]?.trim());
  return name ? { [name]: process.env[name] } : {};
}

async function main(argv) {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return 0;
  }
  let options;
  try {
    options = parseDemoArgs(argv);
  } catch (error) {
    return reportError(error);
  }
  const liveEnv = pickLiveKey(options.live);
  // From here on no child can inherit a credential by accident, whoever starts it.
  const safeEnv = buildToolEnv(process.env);
  for (const name of Object.keys(process.env)) if (!Object.hasOwn(safeEnv, name)) delete process.env[name];
  // A closed pipe, as in `| head`, must not end the run before it has cleaned up.
  for (const stream of [process.stdout, process.stderr]) stream.on("error", () => {});

  const session = createSession();
  let interrupted;
  for (const [signal, code] of Object.entries(SIGNAL_EXIT_CODES)) {
    process.on(signal, () => {
      if (interrupted === undefined) console.error(`verify-demo: ${signal}, cleaning up`);
      interrupted ??= code;
      void session.end().then(() => process.exit(interrupted));
    });
  }
  let code;
  try {
    code = await execute(session, options, liveEnv);
  } catch (error) {
    if (interrupted === undefined) code = reportError(error);
  }
  const clean = await session.end();
  return interrupted ?? (code === 0 && !clean ? 1 : code);
}

function isDirectInvocation() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isDirectInvocation()) process.exit(await main(process.argv.slice(2)));
