// Turns git changes into a Verification Plan and checks the Verification Evidence recorded for it.
// Built-in modules only: CI plans before `npm ci`.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { KEY_SHAPES } from "../guardrails.mjs";
import { ROWS, isRendered, planFor } from "./verification-matrix.mjs";

/** @typedef {import("./verification-evidence.d.mts").RunManifest} RunManifest */
/** @typedef {import("./verification-evidence.d.mts").EvidenceRow} EvidenceRow */
/** @typedef {import("./verification-matrix.d.mts").Plan} Plan */

const VERIFY_DIR = "demo/.verify";
const RUNS_DIR = `${VERIFY_DIR}/runs`;
const STATE_DIR = `${VERIFY_DIR}/state`;
const DEFAULT_PR_FILE = `${VERIFY_DIR}/pr.md`;
const HEADING = "## Verification Evidence";
const ROW_LINE = /^\|?\s*(V\d)\s*\|\s*([^|]*?)\s*\|\s*([^|]*?)\s*\|\s*(.*?)\s*\|?\s*$/;
const STATUSES = new Set(["PASS", "FAIL", "BLOCKED", "WAIVED", "N/A"]);
const PLACEHOLDER = /^(?:<|TODO|TBD)/i;
const MIN_DETAIL_LENGTH = 10;
const SHORT_SHA_LENGTH = 12;
const MAX_CHANGED_TEXT_BYTES = 1024 * 1024;
const MAX_SCANNED_BYTES = 5 * 1024 * 1024;
/** Rows whose PASS must be backed by a run of `verify:demo`. */
const DEMO_ROWS = new Set(["V2", "V3", "V4"]);

const short = (sha) => sha.slice(0, SHORT_SHA_LENGTH);

function git(cwd, args) {
  try {
    return execFileSync("git", ["--literal-pathspecs", ...args], {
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

/** Added and removed lines. Only lines inside a hunk count, so content that looks like a diff header is kept. */
function readChangedLines(repoRoot, range, change) {
  if (change.untracked) return readTextFile(join(repoRoot, change.path), MAX_CHANGED_TEXT_BYTES)?.split("\n") ?? [];
  const paths = change.oldPath ? [change.oldPath, change.path] : [change.path];
  const diff = git(repoRoot, [
    "diff", "-U0", "-M", "--no-color", "--no-ext-diff", "--no-textconv", ...range, "--", ...paths,
  ]);
  const lines = [];
  let inHunk = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) inHunk = false;
    else if (line.startsWith("@@")) inHunk = true;
    else if (inHunk && (line[0] === "+" || line[0] === "-")) lines.push(line.slice(1));
  }
  return lines;
}

function planChanges(repoRoot, from, to) {
  const changes = readChanges(repoRoot, from, to);
  const range = to ? [from, to] : [from];
  // A file moved out of a rendered path changes what is rendered just as much.
  const rendered = changes.filter(({ path, oldPath }) => isRendered(path) || (oldPath && isRendered(oldPath)));
  const changedLines = Object.fromEntries(
    rendered.map((change) => [change.path, readChangedLines(repoRoot, range, change)]),
  );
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
    if (rows.has(id)) errors.push(`${id}: duplicate row`);
    else rows.set(id, { id, status, sha, detail });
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

/** Everything the row checks share; git and hash results are computed once. */
function createContext(repoRoot, plan) {
  const changesSince = new Map();
  /** Reasons why HEAD needs the row again after `sha`; empty when the evidence still holds. */
  const staleReasons = (id, sha) => {
    if (!changesSince.has(sha)) changesSince.set(sha, planChanges(repoRoot, sha, "HEAD"));
    const later = changesSince.get(sha);
    const row = later.plan.rows.find((planned) => planned.id === id);
    return later.changes.length > 0 && row.selected ? row.reasons : [];
  };

  let candidates;
  const manifests = () =>
    (candidates ??= readManifests(repoRoot)
      .filter(({ manifest }) => manifest.mode === "offline" && manifest.result === "passed" && manifest.dirty === false)
      .map(({ dir, manifest }) => ({ dir, manifest, commit: resolveSha(repoRoot, manifest.head) }))
      .filter(({ dir, manifest, commit }) => commit && manifest.files.every((file) => isIntact(dir, file))));

  return {
    repoRoot,
    planned: new Map(plan.rows.map((row) => [row.id, row])),
    staleReasons,
    usableManifests: (id) =>
      manifests().filter(({ manifest, commit }) => manifest.rows.includes(id) && staleReasons(id, commit).length === 0),
  };
}

function checkManifests({ planned, usableManifests }, id, sha) {
  const usable = usableManifests(id);
  if (!usable.some(({ commit }) => commit === sha)) {
    return `${id}: no usable run manifest for ${short(sha)}; it needs a passed, offline, unmodified run of a clean tree`;
  }
  if (id === "V4") {
    const recorded = usable.some(({ manifest }) => manifest.recordings.some(({ sheets }) => sheets.length > 0));
    return recorded ? null : `${id}: no usable manifest has a recording with a keyframe sheet`;
  }
  const covered = new Set(
    usable.flatMap(({ manifest }) =>
      id === "V2" ? manifest.journeys : manifest.shots?.before ? manifest.shots.surfaces : [],
    ),
  );
  const uncovered = planned.get(id).surfaces.filter((surface) => !covered.has(surface));
  if (uncovered.length === 0) return null;
  return `${id}: usable manifests lack ${id === "V2" ? "journeys" : "before/after screenshots"} for ${uncovered.join(", ")}`;
}

/** First problem of a row, or null. Cells are never quoted: they are free text and may hold a secret. */
function checkRow(context, { id, status, sha, detail }) {
  if (!STATUSES.has(status)) return `${id}: unfinished; set PASS, FAIL, BLOCKED, WAIVED or N/A`;
  if (status === "FAIL" || status === "BLOCKED") return `${id}: ${status} must be resolved before review`;
  const planned = context.planned.get(id);
  if (status === "N/A" && planned.selected) return `${id}: N/A, but the row is selected (${planned.reasons.join("; ")})`;
  if (status === "WAIVED" && id === "V0") return `${id}: cannot be waived`;
  if (detail.length < MIN_DETAIL_LENGTH || PLACEHOLDER.test(detail)) {
    return `${id}: ${status} needs evidence or a reason of at least ${MIN_DETAIL_LENGTH} characters`;
  }
  if (status === "N/A") return null;

  const commit = resolveSha(context.repoRoot, sha);
  if (!commit) return `${id}: unknown commit; give the SHA the evidence was made at`;
  const stale = context.staleReasons(id, commit);
  if (stale.length > 0) return `${id}: stale at ${short(commit)}; later commits need it again (${stale.join("; ")})`;
  return status === "PASS" && DEMO_ROWS.has(id) ? checkManifests(context, id, commit) : null;
}

/**
 * `demo-server.mjs` loads `node:sqlite`, which Bun lacks, so it is loaded only when there is a record.
 * `require` keeps the checker synchronous.
 */
function checkServers(repoRoot) {
  if (!listDir(join(repoRoot, STATE_DIR, "servers")).some(({ name }) => name.endsWith(".json"))) return [];
  let library;
  try {
    library = createRequire(import.meta.url)("./demo-server.mjs");
  } catch {
    return ["V9: cannot inspect the recorded demo servers with this runtime; run the check with Node"];
  }
  return library.liveServerRecords(repoRoot).map(({ pid }) => `V9: demo server ${pid} is still running; stop it`);
}

function checkWorktrees(repoRoot) {
  const dir = join(repoRoot, STATE_DIR, "worktrees");
  return listDir(dir)
    .filter(({ name }) => name.endsWith(".json"))
    .flatMap(({ name }) => {
      const path = readJson(join(dir, name))?.path;
      if (typeof path !== "string") return [`V9: unreadable worktree record ${STATE_DIR}/worktrees/${name}`];
      return existsSync(resolve(repoRoot, path)) ? [`V9: base worktree still exists: ${path}`] : [];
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

/** @returns {{ errors: string[], plan: Plan }} */
export function checkEvidence({ repoRoot, base, file = DEFAULT_PR_FILE }) {
  const errors = [];
  if (git(repoRoot, ["status", "--porcelain", "--untracked-files=normal"]) !== "") {
    errors.push("uncommitted or untracked files; evidence must name a commit");
  }
  const plan = planRange({ repoRoot, from: resolveBase(repoRoot, base), to: "HEAD" });

  const prFile = resolve(repoRoot, file);
  let prText = null;
  try {
    prText = readFileSync(prFile, "utf8");
  } catch {
    errors.push(`${displayPath(repoRoot, prFile)} cannot be read; start from the output of verify:plan -- --markdown`);
  }
  if (prText !== null) {
    const section = parsePrSection(prText);
    const context = createContext(repoRoot, plan);
    errors.push(...section.errors);
    for (const { id } of ROWS) {
      const row = section.rows.get(id);
      const error = row && checkRow(context, row);
      if (error) errors.push(error);
    }
  }
  errors.push(...checkServers(repoRoot), ...checkWorktrees(repoRoot), ...checkSecrets(repoRoot, prFile, prText));
  return { errors, plan };
}
