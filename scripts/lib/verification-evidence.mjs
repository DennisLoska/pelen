// Turns git changes into a Verification Plan and checks the Verification Evidence recorded for it.
// Built-in modules only: CI plans before `npm ci`.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { KEY_SHAPES } from "../guardrails.mjs";
import { ROWS, SURFACES, isRendered, planFor } from "./verification-matrix.mjs";

/** @typedef {import("./verification-evidence.d.mts").RunManifest} RunManifest */
/** @typedef {import("./verification-evidence.d.mts").EvidenceRow} EvidenceRow */
/** @typedef {import("./verification-matrix.d.mts").Plan} Plan */

const VERIFY_DIR = "demo/.verify";
const RUNS_DIR = `${VERIFY_DIR}/runs`;
const STATE_DIR = `${VERIFY_DIR}/state`;
const DEFAULT_PR_FILE = `${VERIFY_DIR}/pr.md`;
const HEADING = "## Verification Evidence";
const ROW_LINE = /^\|?\s*[*_`]*(V\d)[*_`]*\s*\|\s*([^|]*?)\s*\|\s*([^|]*?)\s*\|\s*(.*?)\s*\|?\s*$/;
const STATUSES = new Set(["PASS", "FAIL", "BLOCKED", "WAIVED", "N/A"]);
/**
 * Placeholders anywhere in a cell without its formatting: uppercase `TODO`/`TBD` (this repository has a
 * todo list) or a phrase of two or more lowercase words in angle brackets (leaving tags like `<Button>`
 * or `<main>` and comparisons like `latency < 20 ms and > 5 ms` alone).
 */
const PLACEHOLDER = /\b(?:TODO|TBD)\b|<[a-z]+\s+[a-z]+(?![a-zA-Z0-9_-]*=)[^<>]*>/;
const MIN_DETAIL_LENGTH = 10;
const SHORT_SHA_LENGTH = 12;
const MAX_CHANGED_TEXT_BYTES = 1024 * 1024;
const MAX_SCANNED_BYTES = 5 * 1024 * 1024;
/** Rows whose PASS must be backed by a run of `verify:demo`, and what the run must contain. */
const DEMO_ROWS = new Map([
  ["V2", "journeys"],
  ["V3", "before/after screenshots"],
  ["V4", "a recording with a keyframe sheet"],
]);
/**
 * Rows judged per Demo Surface. `planned` is the row whose planned surfaces count; a later commit
 * outdates evidence on those of them that it selects for a row in `later`.
 */
const SURFACE_RULES = new Map([
  ["V2", { planned: "V2", later: ["V2"] }],
  ["V3", { planned: "V3", later: ["V3"] }],
  // An edit without motion can still break the motion.
  ["V4", { planned: "V4", later: ["V3", "V4"] }],
  // Leftovers are checked directly. The statement only expires when journeys must run, and start servers, again.
  ["V9", { planned: "V2", later: ["V2"] }],
]);
/** Git quotes these paths in patch headers. */
const QUOTED_PATH = /["\\]|\p{Cc}/u;

const short = (sha) => sha.slice(0, SHORT_SHA_LENGTH);

function git(cwd, args) {
  try {
    return execFileSync("git", ["--literal-pathspecs", "-c", "core.quotePath=false", ...args], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 256 * 1024 * 1024,
      // Reading must not take the index lock from an agent working in the same checkout.
      env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
    });
  } catch (error) {
    throw new Error(`git ${args[0]} failed: ${String(error.stderr ?? "").trim() || error.code}`, { cause: error });
  }
}

function tryGit(cwd, args) {
  try {
    return git(cwd, args).trim();
  } catch {
    return null;
  }
}

const resolveCommit = (repoRoot, ref) =>
  tryGit(repoRoot, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`]);

/** Only a possibly abbreviated SHA: a ref such as HEAD would move along and never go stale. */
function resolveSha(repoRoot, sha) {
  const commit = /^[0-9a-f]{7,64}$/i.test(sha) ? resolveCommit(repoRoot, sha) : null;
  return commit?.startsWith(sha.toLowerCase()) ? commit : null;
}

/** Text of a regular file, or null for a missing file, a symlink, a binary or an oversized file. */
function readTextFile(path, maxBytes) {
  const stats = lstatSync(path, { throwIfNoEntry: false });
  if (!stats?.isFile() || stats.size > maxBytes) return null;
  const bytes = readFileSync(path);
  return bytes.subarray(0, 8000).includes(0) ? null : bytes.toString("utf8");
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

function listDir(path) {
  return existsSync(path) ? readdirSync(path, { withFileTypes: true }) : [];
}

function* walkFiles(dir) {
  for (const entry of listDir(dir)) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walkFiles(path);
    else if (entry.isFile()) yield path;
  }
}

/** Start time of a live process. Together with the PID it identifies a process even after PID reuse. */
export function processStart(pid) {
  try {
    if (process.platform === "linux") {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      // Field 22; the second field is a parenthesised name that may contain spaces.
      return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19] ?? null;
    }
    const env = { PATH: process.env.PATH, LC_ALL: "C", TZ: "UTC" };
    return execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8", env }).trim() || null;
  } catch {
    return null;
  }
}

/** File names of the records of one kind in the state directory. */
const recordNames = (repoRoot, kind) =>
  listDir(join(repoRoot, STATE_DIR, kind)).map(({ name }) => name).filter((name) => name.endsWith(".json"));

/** `process.kill(-1)` would signal every process of the user, so the PID of a group is checked strictly. */
const isGroupRecord = (value, name) =>
  isObject(value) && Number.isSafeInteger(value.pid) && value.pid > 1 && name === `${value.pid}.json` &&
  typeof value.start === "string" && value.start !== "";

/** Process groups that runs of this checkout recorded; `record` is null for a file that is not such a record. */
export function readGroupRecords(repoRoot) {
  return recordNames(repoRoot, "processes").flatMap((name) => {
    const path = join(repoRoot, STATE_DIR, "processes", name);
    const record = readJson(path);
    if (isGroupRecord(record, name)) return [{ name, record }];
    // A record may disappear at any time, because its run removes it.
    return existsSync(path) ? [{ name, record: null }] : [];
  });
}

/**
 * "running" only if the leader is the recorded process. While a group exists, its ID is not given to a new
 * process, so another process with that PID means that the group is gone. A group that lost its leader
 * cannot be told from a later one with the same ID: "unknown".
 */
export function groupState({ pid, start }) {
  const current = processStart(pid);
  if (current !== null) return current === start ? "running" : "gone";
  try {
    process.kill(-pid, 0);
    return "unknown";
  } catch {
    return "gone";
  }
}

/** @returns {string} */
export function resolveBase(repoRoot, ref) {
  let target = ref;
  if (target === undefined) {
    const branch = tryGit(repoRoot, ["symbolic-ref", "--short", "--quiet", "HEAD"]);
    target = (branch && tryGit(repoRoot, ["config", "--get", `branch.${branch}.verifyBase`])) || "origin/main";
  }
  const commit = resolveCommit(repoRoot, target);
  const base = commit && tryGit(repoRoot, ["merge-base", commit, "HEAD"]);
  if (!base) throw new Error(`cannot resolve ${target}; fetch it or pass --base <ref>`);
  return base;
}

function readChanges(repoRoot, from, to) {
  const range = to ? [from, to] : [from];
  const fields = git(repoRoot, [
    "diff", "--name-status", "-z", "-M", "--no-color", "--no-ext-diff", "--no-textconv", ...range, "--",
  ]).split("\0");
  const changes = [];
  for (let index = 0; index + 1 < fields.length; ) {
    const code = fields[index++][0];
    if (code === "R" || code === "C") {
      const oldPath = fields[index++];
      const path = fields[index++];
      changes.push(code === "R" ? { status: "renamed", oldPath, path } : { status: "added", path });
    } else {
      changes.push({ status: code === "A" ? "added" : code === "D" ? "deleted" : "modified", path: fields[index++] });
    }
  }
  if (!to) {
    for (const path of git(repoRoot, ["ls-files", "--others", "--exclude-standard", "-z"]).split("\0").filter(Boolean)) {
      changes.push({ status: "added", path, untracked: true });
    }
  }
  return changes;
}

/**
 * Added and removed lines by current path, from one `git diff`. Only lines inside a hunk count as
 * content, so content that looks like a header is neither lost nor taken for one.
 */
function readPatch(repoRoot, range, changes) {
  const linesByPath = new Map();
  // Without a path, git would print the whole range.
  if (changes.length === 0) return linesByPath;
  const patch = git(repoRoot, [
    "diff", "-U0", "-M", "--no-color", "--no-ext-diff", "--no-textconv", "--src-prefix=a/", "--dst-prefix=b/",
    ...range, "--", ...changes.flatMap(({ oldPath, path }) => (oldPath ? [oldPath, path] : [path])),
  ]);
  // Git ends a path that contains a space with a tab.
  const headerPath = (line) => (line.slice(4) === "/dev/null" ? null : line.slice(6).replace(/\t$/, ""));
  let inHunk = false;
  let oldPath = null;
  let lines = [];
  for (const line of patch.split("\n")) {
    if (line.startsWith("diff --git ")) inHunk = false;
    else if (line.startsWith("@@")) inHunk = true;
    else if (inHunk) {
      if (line[0] === "+" || line[0] === "-") lines.push(line.slice(1));
    } else if (line.startsWith("--- ")) oldPath = headerPath(line);
    else if (line.startsWith("+++ ")) {
      const path = headerPath(line) ?? oldPath;
      // A file that became a symlink has two sections.
      lines = linesByPath.get(path) ?? [];
      linesByPath.set(path, lines);
    }
  }
  return linesByPath;
}

function readChangedLines(repoRoot, range, changes) {
  const linesByPath = readPatch(
    repoRoot,
    range,
    changes.filter(({ path, untracked }) => !untracked && !QUOTED_PATH.test(path)),
  );
  const linesOf = (change) => {
    if (change.untracked) return readTextFile(join(repoRoot, change.path), MAX_CHANGED_TEXT_BYTES)?.split("\n");
    // Rare: read alone, everything in the patch belongs to it.
    if (QUOTED_PATH.test(change.path)) return [...readPatch(repoRoot, range, [change]).values()].flat();
    return linesByPath.get(change.path);
  };
  return Object.fromEntries(changes.map((change) => [change.path, linesOf(change) ?? []]));
}

function planChanges(repoRoot, from, to) {
  const changes = readChanges(repoRoot, from, to);
  // A file moved out of a rendered path changes what is rendered just as much.
  const rendered = changes.filter(({ path, oldPath }) => isRendered(path) || (oldPath && isRendered(oldPath)));
  const changedLines = readChangedLines(repoRoot, to ? [from, to] : [from], rendered);
  return { changes, plan: planFor({ changes, changedLines }) };
}

/** @returns {Plan} */
export function planRange({ repoRoot, from, to }) {
  return planChanges(repoRoot, from, to).plan;
}

/** @returns {string} */
export function renderPrSection(plan, head) {
  const rows = plan.rows.map(({ id, selected, reasons }) => {
    // File names may contain line breaks, which would end the row.
    const why = reasons.join("; ").replace(/\s+/g, " ");
    return selected ? `${id} | TODO | ${short(head)} | <fill in: ${why}>` : `${id} | N/A | - | ${why}`;
  });
  return [HEADING, "", "Row | Status | SHA | Evidence or reason", "--- | --- | --- | ---", ...rows].join("\n");
}

/** Lines of the evidence section outside code fences, or null without the heading. */
function sectionLines(text) {
  let fence = null;
  let lines = null;
  for (const line of text.split(/\r?\n/)) {
    const [, marker, info] = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line) ?? [];
    if (fence) {
      if (marker?.startsWith(fence) && info.trim() === "") fence = null;
    } else if (marker && !(marker[0] === "`" && info.includes("`"))) {
      fence = marker;
    } else if (lines && line.startsWith("## ")) {
      break;
    } else if (lines) {
      lines.push(line);
    } else if (line.trimEnd() === HEADING) {
      lines = [];
    }
  }
  return lines;
}

/** @returns {{ rows: Map<import("./verification-matrix.d.mts").RowId, EvidenceRow>, errors: string[] }} */
export function parsePrSection(text) {
  const rows = new Map();
  const lines = sectionLines(text);
  if (!lines) return { rows, errors: [`missing heading "${HEADING}"`] };
  const errors = [];
  for (const line of lines) {
    const match = ROW_LINE.exec(line);
    if (!match) continue;
    const [, id, status, sha, detail] = match;
    const plain = (cell) => cell.replace(/^[*_`\s]+|[*_`\s]+$/g, "");
    if (rows.has(id)) errors.push(`${id}: duplicate row`);
    else rows.set(id, { id, status: plain(status), sha: plain(sha), detail });
  }
  for (const { id } of ROWS) {
    if (!rows.has(id)) errors.push(`${id}: row is missing or incomplete`);
  }
  return { rows, errors };
}

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** Checks the fields the evidence rules read. */
function isRunManifest(value) {
  return (
    isObject(value) &&
    value.version === 1 &&
    typeof value.head === "string" &&
    Array.isArray(value.rows) &&
    Array.isArray(value.journeys) &&
    (value.shots === null || (isObject(value.shots) && Array.isArray(value.shots.surfaces))) &&
    Array.isArray(value.recordings) &&
    value.recordings.every((recording) => isObject(recording) && Array.isArray(recording.sheets)) &&
    Array.isArray(value.adhoc) &&
    Array.isArray(value.files) &&
    value.files.every((file) => isObject(file) && typeof file.path === "string" && typeof file.sha256 === "string")
  );
}

/** @returns {{ dir: string, manifest: RunManifest }[]} */
export function readManifests(repoRoot) {
  return listDir(join(repoRoot, RUNS_DIR))
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => join(repoRoot, RUNS_DIR, name))
    .map((dir) => ({ dir, manifest: readJson(join(dir, "manifest.json")) }))
    .filter(({ manifest }) => isRunManifest(manifest));
}

function isIntact(dir, { path, sha256 }) {
  const full = resolve(dir, path);
  if (!full.startsWith(resolve(dir) + sep) || !lstatSync(full, { throwIfNoEntry: false })?.isFile()) return false;
  return createHash("sha256").update(readFileSync(full)).digest("hex") === sha256;
}

/** The run lists at least one file, and every listed or referenced file is there, unchanged. */
function isComplete({ dir, manifest: { files, recordings } }) {
  const listed = new Set(files.map(({ path }) => path));
  return (
    files.length > 0 &&
    recordings.every(({ video, sheets }) => [video, ...sheets].every((path) => listed.has(path))) &&
    files.every((file) => isIntact(dir, file))
  );
}

/** Whether the run contains what the row asks for, see `DEMO_ROWS`. */
function supports(id, { rows, shots, recordings }) {
  if (!rows.includes(id)) return false;
  if (id === "V3") return Boolean(shots?.before);
  return id !== "V4" || recordings.some(({ sheets }) => sheets.length > 0);
}

/** The planned surfaces a supporting run shows. An ad-hoc motion spec is written for the change, so it shows them all. */
function coveredSurfaces(id, { journeys, shots, adhoc }, planned) {
  if (id === "V4" && adhoc.length > 0) return planned;
  const shown = id === "V3" ? shots.surfaces : journeys;
  return planned.filter((surface) => shown.includes(surface));
}

/** Everything the row checks share. Git and hash results are computed on demand and only once. */
function createContext(repoRoot, plan, prRows) {
  const planned = new Map(plan.rows.map((row) => [row.id, row]));
  const memo = new Map();
  const once = (key, compute) => {
    if (!memo.has(key)) memo.set(key, compute());
    return memo.get(key);
  };

  /** What HEAD needs again after `sha`: surfaces of a row judged per surface, else reasons. Empty if evidence holds. */
  const outdated = (id, sha) => {
    const { changes, plan: later } = once(`later ${sha}`, () => planChanges(repoRoot, sha, "HEAD"));
    if (changes.length === 0) return [];
    const rule = SURFACE_RULES.get(id);
    const surfaces = rule ? planned.get(rule.planned).surfaces : [];
    if (surfaces.length > 0) {
      const again = later.rows.filter((row) => rule.later.includes(row.id)).flatMap((row) => row.surfaces);
      return surfaces.filter((surface) => again.includes(surface));
    }
    const row = later.rows.find((candidate) => candidate.id === id);
    return row.selected ? row.reasons : [];
  };

  /** Runs that support the row, cheapest checks first. */
  const usableRuns = (id) =>
    once("runs", () =>
      readManifests(repoRoot).filter(
        ({ manifest }) => manifest.mode === "offline" && manifest.result === "passed" && manifest.dirty === false,
      ),
    )
      .filter(({ manifest }) => supports(id, manifest))
      .map((run) => ({
        manifest: run.manifest,
        commit: once(run, () => (isComplete(run) ? resolveSha(repoRoot, run.manifest.head) : null)),
      }))
      .filter(({ commit }) => commit);

  /** Commits whose runs count for the row, and the planned surfaces without such a run. */
  const demoEvidence = (id) =>
    once(id, () => {
      const { surfaces } = planned.get(id);
      const commits = new Set();
      const covered = new Set();
      const fresh = new Set();
      for (const { manifest, commit } of usableRuns(id)) {
        const shown = coveredSurfaces(id, manifest, surfaces);
        if (surfaces.length > 0 && shown.length === 0) continue;
        const again = outdated(id, commit);
        const holds = shown.filter((surface) => !again.includes(surface));
        for (const surface of shown) covered.add(surface);
        for (const surface of holds) fresh.add(surface);
        if (surfaces.length > 0 ? holds.length > 0 : again.length === 0) commits.add(commit);
      }
      const missing = surfaces.filter((surface) => !fresh.has(surface));
      return { commits, missing, stale: missing.filter((surface) => covered.has(surface)) };
    });

  /** One command for all demo rows that still need a run. */
  const demoCommand = () => {
    const [journeys, shots, motion] = [...DEMO_ROWS.keys()].map((id) =>
      prRows.get(id)?.status === "WAIVED" ? [] : demoEvidence(id).missing,
    );
    const run = SURFACES.map(({ id }) => id).filter((id) => journeys.includes(id) || motion.includes(id));
    // Screenshots default to the surfaces of the journeys.
    const surfaces = (run.length > 0 ? run : shots).join(",");
    const flags = [
      ...(shots.length > 0 ? [shots.join(",") === surfaces ? "--shots" : `--shots=${shots.join(",")}`, "--before"] : []),
      ...(motion.length > 0 ? ["--record"] : []),
    ];
    return ["npm run verify:demo -- --surface", surfaces, ...flags].join(" ");
  };

  return { repoRoot, planned, outdated, demoEvidence, demoCommand };
}

function checkRuns({ planned, demoEvidence, demoCommand }, id, sha) {
  const { commits, missing, stale } = demoEvidence(id);
  const needs = `needs ${DEMO_ROWS.get(id)} from a passed, offline, unmodified run of a clean tree`;
  if (missing.length > 0) {
    const never = missing.filter((surface) => !stale.includes(surface));
    const problems = [
      ...(stale.length > 0 ? [`stale run manifest for ${stale.join(", ")}, changed by later commits`] : []),
      ...(never.length > 0 ? [`no usable run manifest for ${never.join(", ")} (${needs})`] : []),
    ];
    return `${id}: ${problems.join("; ")}; run ${demoCommand()} and enter the SHA of that run`;
  }
  if (commits.has(sha)) return null;
  if (!planned.get(id).selected) return `${id}: no usable run manifest for ${short(sha)} (${needs})`;
  return `${id}: ${short(sha)} has no run manifest that counts for a planned surface; enter ${[...commits].map(short).join(" or ")}`;
}

/** The text of a cell without emphasis, code marks, brackets and a leading list, quote or heading mark. */
const plainText = (cell) => cell.replace(/[*_`~[\]]/g, "").replace(/^[\s>#+-]+/, "").trimEnd();

/** First problem of a row, or null. Cells are never quoted: they are free text and may hold a secret. */
function checkRow(context, { id, status, sha, detail }) {
  if (!STATUSES.has(status)) return `${id}: unfinished; set PASS, FAIL, BLOCKED, WAIVED or N/A`;
  if (status === "FAIL" || status === "BLOCKED") return `${id}: ${status} must be resolved before review`;
  const planned = context.planned.get(id);
  if (status === "N/A" && planned.selected) return `${id}: N/A, but the row is selected (${planned.reasons.join("; ")})`;
  if (status === "WAIVED" && id === "V0") return `${id}: cannot be waived`;
  const text = plainText(detail);
  const [match] = PLACEHOLDER.exec(text) ?? [];
  if (match) {
    const placeholder = match.startsWith("<") ? "<...>" : match;
    return `${id}: ${status} contains the placeholder "${placeholder}"; replace it with evidence or a reason`;
  }
  if (text.length < MIN_DETAIL_LENGTH) {
    return `${id}: ${status} needs evidence or a reason of at least ${MIN_DETAIL_LENGTH} characters`;
  }
  if (status === "N/A") return null;

  const commit = resolveSha(context.repoRoot, sha);
  if (!commit) return `${id}: unknown commit; give the SHA the evidence was made at`;
  if (status === "PASS" && DEMO_ROWS.has(id)) return checkRuns(context, id, commit);
  const again = context.outdated(id, commit);
  if (again.length === 0) return null;
  return `${id}: stale at ${short(commit)}; later commits need it again (${again.join("; ")})`;
}

/**
 * `demo-server.mjs` loads `node:sqlite`, which Bun lacks, so it is loaded only when there is a record.
 * `require` keeps the checker synchronous.
 */
function checkServers(repoRoot) {
  if (recordNames(repoRoot, "servers").length === 0) return [];
  let library;
  try {
    library = createRequire(import.meta.url)("./demo-server.mjs");
  } catch {
    return ["V9: cannot inspect the recorded demo servers with this runtime; run the check with Node"];
  }
  return library.liveServerRecords(repoRoot).map(({ pid }) => `V9: demo server ${pid} is still running; stop it`);
}

/** Temporary directories that a killed run leaves behind, by the name of their record directory. */
const RECORDED_DIRS = new Map([
  ["worktrees", { type: "worktree", exists: "base worktree still exists" }],
  ["live", { type: "live run", exists: "raw output of a live run still exists" }],
]);

function checkRecordedDirs(repoRoot) {
  return [...RECORDED_DIRS].flatMap(([kind, { type, exists }]) =>
    recordNames(repoRoot, kind).flatMap((name) => {
      const path = readJson(join(repoRoot, STATE_DIR, kind, name))?.path;
      if (typeof path !== "string") return [`V9: unreadable ${type} record ${STATE_DIR}/${kind}/${name}`];
      return existsSync(resolve(repoRoot, path)) ? [`V9: ${exists}: ${path}`] : [];
    }),
  );
}

function checkProcessGroups(repoRoot) {
  return readGroupRecords(repoRoot).flatMap(({ name, record }) => {
    if (!record) return [`V9: unreadable process record ${STATE_DIR}/processes/${name}`];
    const stop = `stop it with: kill -- -${record.pid}`;
    switch (groupState(record)) {
      case "running": return [`V9: process group ${record.pid} of a verify:demo run is still running; ${stop}`];
      case "unknown": return [`V9: process group ${record.pid} may belong to a verify:demo run; if it does, ${stop}`];
      default: return [];
    }
  });
}

const keyShapeOf = (text) => KEY_SHAPES.find(({ pattern }) => pattern.test(text))?.name;

function displayPath(repoRoot, path) {
  const local = relative(repoRoot, path);
  const shown = local.startsWith("..") || isAbsolute(local) ? path : local.split(sep).join("/");
  return keyShapeOf(shown) ? "[redacted path]" : shown;
}

function checkSecrets(repoRoot, prFile, prText) {
  const files = ["adhoc", "runs"].flatMap((name) => [...walkFiles(join(repoRoot, VERIFY_DIR, name))]);
  const texts = files
    .filter((path) => path !== prFile)
    .map((path) => [path, readTextFile(path, MAX_SCANNED_BYTES)]);
  return [[prFile, prText], ...texts].flatMap(([path, text]) => {
    const shape = text && keyShapeOf(text);
    return shape ? [`secrets: ${displayPath(repoRoot, path)} contains a value shaped like a key (${shape})`] : [];
  });
}

/** @returns {{ base: string, plan: Plan, errors: string[], waived: { id: string, reason: string }[] }} */
export function checkEvidence({ repoRoot, base, file = DEFAULT_PR_FILE }) {
  const errors = [];
  if (git(repoRoot, ["status", "--porcelain", "--untracked-files=normal"]) !== "") {
    errors.push("uncommitted or untracked files; evidence must name a commit");
  }
  const from = resolveBase(repoRoot, base);
  if (from === resolveCommit(repoRoot, "HEAD")) {
    errors.push(`nothing to check: base equals HEAD (${short(from)}); commit the change or pass --base <ref>`);
  }
  const plan = planRange({ repoRoot, from, to: "HEAD" });
  const waived = [];

  const prFile = resolve(repoRoot, file);
  let prText = null;
  try {
    prText = readFileSync(prFile, "utf8");
  } catch {
    errors.push(`${displayPath(repoRoot, prFile)} cannot be read; start from the output of verify:plan -- --markdown`);
  }
  if (prText !== null) {
    const section = parsePrSection(prText);
    const context = createContext(repoRoot, plan, section.rows);
    errors.push(...section.errors);
    for (const { id } of ROWS) {
      const row = section.rows.get(id);
      const error = row && checkRow(context, row);
      if (error) errors.push(error);
      if (row?.status === "WAIVED") {
        waived.push({ id, reason: keyShapeOf(row.detail) ? "[redacted reason]" : row.detail });
      }
    }
  }
  errors.push(...checkServers(repoRoot), ...checkProcessGroups(repoRoot), ...checkRecordedDirs(repoRoot));
  errors.push(...checkSecrets(repoRoot, prFile, prText));
  return { base: from, plan, errors, waived };
}
