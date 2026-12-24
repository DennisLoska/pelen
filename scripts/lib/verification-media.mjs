// Verification Media: which files of a run may be published, the scan they must pass, the local Media
// Receipt that proves the publication, and the Markdown that shows them. Built-in modules only.
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { crc32 } from "node:zlib";
import { KEY_SHAPES } from "../guardrails.mjs";
import { SURFACES } from "./verification-matrix.mjs";

/** @typedef {import("./verification-media.d.mts").MediaReceipt} MediaReceipt */
/** @typedef {import("./verification-media.d.mts").MediaSelection} MediaSelection */

export const MEDIA_BRANCH = "feat/screenshots";
/** Beginning of the first line of the media block; the rest of that line names its runs. */
export const MEDIA_START = "<!-- verification-media:start";
export const MEDIA_END = "<!-- verification-media:end -->";
/** GitHub refuses a longer PR description at 65,536 characters. */
export const MAX_PR_LENGTH = 65_000;
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 50 * 1024 * 1024;

const RECEIPTS_DIR = "demo/.verify/media";
const EVIDENCE_HEADING = "## Verification Evidence";
const TELEMETRY_SURFACE = "system";
const TELEMETRY_SPEC = "tests/e2e/system.e2e.ts";
const MAX_OPEN_SURFACES = 2;

const RUN_ID = /^[0-9A-Za-z][0-9A-Za-z-]*$/;
const SHA = /^[0-9a-f]{40}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const REPOSITORY = /^[A-Za-z0-9][A-Za-z0-9-]*\/[\w.-]+$/;
const SHOT = new RegExp(`^shots/(before|after)/(${SURFACES.map(({ id }) => id).join("|")})-(light|dark)-(\\d+)\\.png$`);
const RECORDING = /^recordings\/([a-z0-9-]+)(?:\.webm|\/sheet-\d{2}\.png)$/;

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const toLf = (text) => text.replaceAll("\r\n", "\n");
export const keyShapeOf = (text) => KEY_SHAPES.find(({ pattern }) => pattern.test(text))?.name;

// ---------------------------------------------------------------------------------------------
// Selection

/** The GitHub repository a remote URL names, or null for any other remote. Never quote the URL: it may hold a token. */
export function parseGitHubRemote(url) {
  const match =
    /^(?:https:\/\/(?:[^/@\s]+@)?github\.com\/|ssh:\/\/(?:[^/@\s]+@)?github\.com(?::\d+)?\/|(?:[^/@\s:]+@)?github\.com:)([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(url);
  if (!match) return null;
  const [, owner, repo] = match;
  return REPOSITORY.test(`${owner}/${repo}`) && !/^\.+$/.test(repo) ? { owner, repo } : null;
}

const recordingOf = ({ recordings }, path) =>
  recordings.find(({ video, sheets }) => video === path || sheets.includes(path));

function isTelemetryRecording(manifest, recording) {
  if (typeof recording.spec !== "string" || recording.spec === "") return true;
  if (recording.spec === TELEMETRY_SPEC) return true;
  if (recording.spec.startsWith("tests/e2e/")) return false;
  return (
    (manifest.journeys.length === 0 && (manifest.shots?.surfaces.length ?? 0) === 0) ||
    manifest.journeys.includes(TELEMETRY_SURFACE) ||
    manifest.shots?.surfaces.includes(TELEMETRY_SURFACE) === true ||
    /system/i.test(recording.spec)
  );
}

/** @returns {MediaSelection} Verification Media of a run. Everything else in its directory stays local. */
export function selectFiles(manifest, { allowHostTelemetry = false } = {}) {
  const selection = { published: [], withheld: [] };
  for (const { path, sha256: hash } of manifest.files) {
    const shot = SHOT.exec(path);
    const recording = RECORDING.test(path) ? recordingOf(manifest, path) : undefined;
    if (!shot && !recording) continue;
    const isTelemetry = shot ? shot[2] === TELEMETRY_SURFACE : isTelemetryRecording(manifest, recording);
    if (isTelemetry && !allowHostTelemetry) selection.withheld.push({ path, sha256: hash, reason: "host-telemetry" });
    else selection.published.push({ path, sha256: hash });
  }
  return selection;
}

/** Path of a file on the Media Branch. */
export function mediaPath({ id, head }, path) {
  if (!RUN_ID.test(id) || !SHA.test(head)) throw new Error("the run manifest has an invalid ID or head");
  return `pr-media/${head.slice(0, 12)}/${id}/${path}`;
}

// ---------------------------------------------------------------------------------------------
// Scan

const CREDENTIAL_NAME = /KEY|TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|AUTH(?!OR(?!IZATION))|CREDENTIAL|COOKIE/i;
const MIN_CREDENTIAL_LENGTH = 8;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const EBML_HEADER = Buffer.from([0x1a, 0x45, 0xdf, 0xa3]);
/** Chunks that hold pixels, or how to show them. Text, EXIF and unknown chunks can carry anything. */
const PNG_CHUNKS = new Set(["IHDR", "PLTE", "tRNS", "pHYs", "sRGB", "gAMA", "cHRM", "IDAT", "IEND"]);
const PNG_FIXED_LENGTHS = new Map([
  ["IHDR", 13],
  ["pHYs", 9],
  ["gAMA", 4],
  ["cHRM", 32],
  ["sRGB", 1],
]);

function hasValidPngChunkLength(type, length) {
  const fixed = PNG_FIXED_LENGTHS.get(type);
  if (fixed !== undefined) return length === fixed;
  if (type === "PLTE") return length <= 768 && length % 3 === 0;
  if (type === "tRNS") return length <= 256;
  return true;
}

function pngProblem(data) {
  if (!data.subarray(0, 8).equals(PNG_SIGNATURE)) return "is not a PNG file";
  let offset = 8;
  let hasIdat = false;
  for (let index = 0; offset + 12 <= data.length; index += 1) {
    const length = data.readUInt32BE(offset);
    const end = offset + 12 + length;
    if (end > data.length) return "has a truncated PNG chunk";
    const type = data.toString("latin1", offset + 4, offset + 8);
    if (!PNG_CHUNKS.has(type)) return "has a PNG chunk that is not on the list of safe ones";
    if ((index === 0) !== (type === "IHDR")) return "does not start with its one PNG header";
    if (crc32(data.subarray(offset + 4, end - 4)) !== data.readUInt32BE(end - 4)) return "has a damaged PNG chunk";
    if (!hasValidPngChunkLength(type, length)) return `has an invalid ${type} PNG chunk length`;
    if (type === "IDAT") hasIdat = true;
    if (type === "IEND") {
      if (length > 0) return "has data in its last PNG chunk";
      if (!hasIdat) return "has no PNG image data";
      return end === data.length ? null : "has data after the end of the PNG";
    }
    offset = end;
  }
  return "has no PNG end chunk";
}

const formatProblem = (path, data) => {
  if (path.endsWith(".png")) return pngProblem(data);
  return data.subarray(0, 4).equals(EBML_HEADER) ? null : "is not a WebM file";
};

/** The content of a regular file, reached without links from inside `runDir`, or the reason there is none. */
function readMediaFile(runDir, path) {
  try {
    const root = realpathSync(runDir);
    const full = join(root, path);
    if (!full.startsWith(root + sep) || realpathSync(full) !== full || !lstatSync(full).isFile()) {
      return { problem: "is not a regular file inside its run" };
    }
    if (lstatSync(full).size > MAX_FILE_BYTES) return { problem: `is larger than ${MAX_FILE_BYTES / 1024 / 1024} MiB` };
    return { data: readFileSync(full) };
  } catch {
    return { problem: "cannot be read" };
  }
}

/**
 * Reads the files once and checks these very bytes, which are then published. One error blocks everything.
 * Errors name the rule and the file, never a value.
 */
export function scanMedia(items, { env = process.env, texts = [] } = {}) {
  const credentials = Object.entries(env)
    .filter(([name, value]) => CREDENTIAL_NAME.test(name) && value !== undefined && value.length >= MIN_CREDENTIAL_LENGTH)
    .map(([, value]) => Buffer.from(value));
  const errors = [];
  const files = [];
  let total = 0;
  for (const { runDir, path, target, sha256: expected } of items) {
    const name = keyShapeOf(path) ? "[redacted path]" : path;
    const { data, problem } = readMediaFile(runDir, path);
    if (!data) {
      errors.push(`${name} ${problem}`);
      continue;
    }
    total += data.length;
    const shape = keyShapeOf(data.toString("latin1")) ?? keyShapeOf(`${path}\n${target}`);
    const problems = [
      sha256(data) === expected ? null : "has changed since its run",
      formatProblem(path, data),
      shape ? `contains a value shaped like a key (${shape})` : null,
      credentials.some((value) => data.includes(value)) ? "contains the value of a credential in the environment" : null,
    ];
    errors.push(...problems.filter(Boolean).map((text) => `${name} ${text}`));
    files.push({ path: target, data });
  }
  if (total > MAX_TOTAL_BYTES) errors.push(`the files are larger than ${MAX_TOTAL_BYTES / 1024 / 1024} MiB in total`);
  const shape = texts.map(keyShapeOf).find(Boolean);
  if (shape) errors.push(`the generated text contains a value shaped like a key (${shape})`);
  return { files, errors };
}

// ---------------------------------------------------------------------------------------------
// Media Receipts

const receiptPath = (repoRoot, runId) => join(repoRoot, RECEIPTS_DIR, `${runId}.json`);
const isFileEntry = (value) => isObject(value) && typeof value.path === "string" && SHA256.test(value.sha256);

function isReceipt(value) {
  return (
    isObject(value) && value.version === 1 && value.branch === MEDIA_BRANCH &&
    typeof value.runId === "string" && SHA.test(value.head) &&
    Array.isArray(value.published) && value.published.every(isFileEntry) &&
    Array.isArray(value.withheld) &&
    value.withheld.every((entry) => isFileEntry(entry) && entry.reason === "host-telemetry") &&
    (value.published.length === 0
      ? value.repository === null && value.commit === null
      : REPOSITORY.test(value.repository) && SHA.test(value.commit))
  );
}

export function createReceipt({ id, head }, { published, withheld }, { repository, commit }) {
  const isPublished = published.length > 0;
  return {
    version: 1, runId: id, head, branch: MEDIA_BRANCH,
    repository: isPublished ? repository : null, commit: isPublished ? commit : null,
    published, withheld,
  };
}

/** @returns {MediaReceipt | null} */
export function readReceipt(repoRoot, runId) {
  if (!RUN_ID.test(runId)) return null;
  try {
    const value = JSON.parse(readFileSync(receiptPath(repoRoot, runId), "utf8"));
    return isReceipt(value) ? value : null;
  } catch {
    return null;
  }
}

/** Appears by renaming, so an interrupted publish leaves no half-written receipt. */
export function writeReceipt(repoRoot, receipt) {
  if (typeof receipt.runId !== "string" || !RUN_ID.test(receipt.runId)) {
    throw new Error("the receipt has an invalid run ID");
  }
  const path = receiptPath(repoRoot, receipt.runId);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, `${JSON.stringify(receipt, null, 2)}\n`);
  renameSync(`${path}.tmp`, path);
}

/** Why a receipt does not account for the Verification Media of its run, or null. */
export function receiptProblem(manifest, receipt) {
  if (receipt.runId !== manifest.id || receipt.head !== manifest.head) return "belongs to another run";
  const key = ({ path, sha256: hash }) => `${path} ${hash}`;
  const media = selectFiles(manifest, { allowHostTelemetry: true }).published.map(key);
  if (media.length === 0) return "belongs to a run without media files";
  const telemetry = selectFiles(manifest).withheld.map(key);
  const published = receipt.published.map(key);
  const withheld = receipt.withheld.map(key);
  if (withheld.some((entry) => !telemetry.includes(entry))) return "withholds files that show no host telemetry";
  const listed = [...published, ...withheld];
  const isExact = listed.length === media.length && new Set(listed).size === media.length;
  return isExact && media.every((entry) => listed.includes(entry)) ? null : "does not list exactly the media files of the run";
}

// ---------------------------------------------------------------------------------------------
// Markdown

const shotLabel = ([, when, surface, theme, width]) => `${surface}, ${theme}, ${width} px, ${when}`;

function renderShots({ manifest, receipt }, urls) {
  const shots = receipt.published.map(({ path }) => SHOT.exec(path)).filter(Boolean);
  const image = (shot) => (shot ? `[![${shotLabel(shot)}](${urls.raw(shot[0])})](${urls.raw(shot[0])})` : "-");
  return SURFACES.flatMap(({ id }) => {
    const after = shots.filter(([, when, surface]) => surface === id && when === "after");
    if (after.length === 0) return [];
    const rows = after.map((shot) => {
      const before = shots.find((other) => other[1] === "before" && other.slice(2).join() === shot.slice(2).join());
      return `| ${shot[3]}, ${shot[4]} px | ${image(before)} | ${image(shot)} |`;
    });
    return [[`<summary>${id} (run ${manifest.id})</summary>`, "", "| View | Before | After |", "| --- | --- | --- |", ...rows]];
  });
}

function renderRecordings({ manifest, receipt }, urls) {
  const paths = new Set(receipt.published.map(({ path }) => path));
  return manifest.recordings.flatMap(({ video, sheets }) => {
    if (!paths.has(video)) return [];
    const match = RECORDING.exec(video);
    if (!match) return [];
    const slug = match[1];
    const publishedSheets = sheets.filter((sheet) => paths.has(sheet) && RECORDING.test(sheet));
    return [
      `#### ${slug}`,
      "",
      ...(publishedSheets.length > 0 ? [`[![Keyframes of ${slug}](${urls.raw(publishedSheets[0])})](${urls.page("blob", video)})`, ""] : []),
      [
        `[WebM recording](${urls.page("blob", video)})`,
        ...(publishedSheets.length > 0 ? [`[all keyframe sheets](${urls.page("tree", `recordings/${slug}`)})`] : []),
      ].join(" · "),
      "",
    ];
  });
}

/** The media block of the PR description. The same runs and receipts always give the same text. */
export function renderMediaBlock(runs) {
  const parts = runs.map((run) => {
    const { repository, commit } = run.receipt;
    const urls = {
      raw: (path) => `https://raw.githubusercontent.com/${repository}/${commit}/${mediaPath(run.manifest, path)}`,
      page: (kind, path) => `https://github.com/${repository}/${kind}/${commit}/${mediaPath(run.manifest, path)}`,
    };
    return { shots: renderShots(run, urls), recordings: renderRecordings(run, urls), withheld: run.receipt.withheld.length };
  });
  const shots = parts.flatMap((part) => part.shots);
  const recordings = parts.flatMap((part) => part.recordings);
  const withheld = parts.reduce((sum, part) => sum + part.withheld, 0);
  const details = shots.length > MAX_OPEN_SURFACES ? "<details>" : "<details open>";
  return [
    `${MEDIA_START} runs=${runs.map(({ manifest }) => manifest.id).join(",")} -->`,
    "",
    ...(shots.length > 0 ? ["### Screenshots", "", ...shots.flatMap((lines) => [details, ...lines, "", "</details>", ""])] : []),
    ...(recordings.length > 0 ? ["### Recordings", "", ...recordings] : []),
    ...(withheld > 0 ? [`Withheld: ${withheld} files of the \`${TELEMETRY_SURFACE}\` surface show host telemetry and stay local.`, ""] : []),
    MEDIA_END,
  ].join("\n");
}

const countOf = (text, part) => text.split(part).length - 1;

/** The only media block of `text` with the runs it names, or null. */
export function findMediaBlock(text) {
  const normalized = toLf(text);
  const match = /^<!-- verification-media:start runs=([\w,-]+) -->\n[\s\S]*?^<!-- verification-media:end -->$/m.exec(normalized);
  if (!match || countOf(normalized, MEDIA_START) !== 1 || countOf(normalized, MEDIA_END) !== 1) return null;
  return { text: match[0], runIds: match[1].split(",") };
}

/** Lines of `text` that open, are inside of, or close a code fence are marked. */
export function markFences(lines) {
  let fence = null;
  return lines.map((line) => {
    const [, marker, info] = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line) ?? [];
    if (fence) {
      if (marker?.startsWith(fence) && info.trim() === "") fence = null;
      return true;
    }
    if (marker && !(marker[0] === "`" && info.includes("`"))) {
      fence = marker;
      return true;
    }
    return false;
  });
}

/** Puts the block at the end of the evidence section and removes an earlier one. Line endings are kept. */
export function upsertMediaBlock(text, block) {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  let source = toLf(text);
  if (source.includes(MEDIA_START) || source.includes(MEDIA_END)) {
    const previous = findMediaBlock(source);
    if (!previous) throw new Error("the PR text has a damaged media block; delete it and publish again");
    source = source.replace(previous.text, () => "");
  }
  const lines = source.split("\n");
  const fenced = markFences(lines);
  const start = lines.findIndex((line, index) => !fenced[index] && line.trimEnd() === EVIDENCE_HEADING);
  if (start === -1) throw new Error(`the PR text has no heading "${EVIDENCE_HEADING}"`);
  const next = lines.findIndex((line, index) => index > start && !fenced[index] && line.startsWith("## "));
  const end = next === -1 ? lines.length : next;
  const section = lines.slice(0, end).join("\n").trimEnd();
  const rest = lines.slice(end).join("\n").trimEnd();
  return `${section}\n\n${block}\n${rest === "" ? "" : `\n${rest}\n`}`.replaceAll("\n", eol);
}

const localImage = (alt, path) =>
  `![${alt}](${/[\s()<>\\]/.test(path) ? `<${path.replace(/[<>\\]/g, "\\$&")}>` : path})`;

/** Markdown with absolute local paths for the final T3 Code reply. Never put it into a PR description. */
export function renderSummary(runs) {
  return runs.flatMap(({ dir, manifest }) => {
    const files = new Map(manifest.files.map(({ path, sha256: hash }) => [path, hash]));
    const shots = [...files.keys()].map((path) => SHOT.exec(path)).filter(Boolean);
    const isShown = ([path, when]) => when === "after" || files.get(path) !== files.get(path.replace("/before/", "/after/"));
    return [
      ...shots.filter(isShown).map((shot) => localImage(shotLabel(shot), join(dir, shot[0]))),
      ...manifest.recordings.flatMap(({ video }) => {
        const match = RECORDING.exec(video);
        return match ? [localImage(`Recording ${match[1]}`, join(dir, video))] : [];
      }),
    ];
  }).join("\n\n");
}

// ---------------------------------------------------------------------------------------------
// Publishing

const MEDIA_REF = `refs/heads/${MEDIA_BRANCH}`;
const TIP_REF = "refs/pelen/tip";
const MAX_PUSH_ATTEMPTS = 3;
const GIT_TIMEOUT_MS = 120_000;
/** They would point git at the repository of the caller, for example inside a hook. */
const GIT_LOCATION = [
  "GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_COMMON_DIR", "GIT_NAMESPACE",
];
const BRANCH_README = `# Verification Media

Screenshots and recordings that pull requests of this repository embed by commit SHA. The script
\`npm run verify:publish-media\` appends them. Never merge, rewrite or delete this branch.
`;

/** The remote cannot be used right now. Every other publishing error is a problem with the files. */
export class MediaBlockedError extends Error {
  name = "MediaBlockedError";
}

const redact = (text) =>
  KEY_SHAPES.reduce(
    (result, { pattern }) =>
      result.replace(new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`), "[redacted]"),
    text.replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, "$1"),
  );

function createGit(gitDir, env, identity) {
  const childEnv = Object.fromEntries(Object.entries(env).filter(([name]) => !GIT_LOCATION.includes(name)));
  Object.assign(childEnv, {
    // Only the tip of the branch is fetched. Nothing here needs the content of older media.
    GIT_TERMINAL_PROMPT: "0", GIT_NO_LAZY_FETCH: "1",
    GIT_AUTHOR_NAME: identity.name, GIT_AUTHOR_EMAIL: identity.email,
    GIT_COMMITTER_NAME: identity.name, GIT_COMMITTER_EMAIL: identity.email,
  });
  return (args, input = "") => {
    try {
      return execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...args], {
        cwd: gitDir, env: childEnv, input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"],
        timeout: GIT_TIMEOUT_MS, maxBuffer: 256 * 1024 * 1024,
      }).trimEnd();
    } catch (error) {
      const reason = redact(String(error.stderr ?? "").trim() || String(error.code ?? "unknown error"));
      throw new MediaBlockedError(`git ${args[0]} failed: ${reason}`);
    }
  };
}

/** Blob IDs by path. */
function readEntries(output) {
  return new Map(output.split("\0").filter(Boolean).map((line) => {
    const [meta, path] = line.split("\t");
    return [path, meta.split(" ").find((part) => SHA.test(part))];
  }));
}

/**
 * Appends the files to the Media Branch of `remoteUrl` and returns the commit that contains them. Works
 * in the empty directory `gitDir` only: no checkout, index or hook of the caller is read or changed.
 */
export function publishFiles({ gitDir, remoteUrl, files, message, identity, env = process.env }) {
  const git = createGit(gitDir, env, identity);
  const remoteTip = () => {
    const line = git(["ls-remote", "media", MEDIA_REF])
      .split("\n")
      .find((entry) => entry.endsWith(`\t${MEDIA_REF}`));
    return line ? line.split("\t")[0] : null;
  };
  const fetchTip = () =>
    git(["fetch", "--quiet", "--no-tags", "--depth=1", "--filter=blob:none", "media", `+${MEDIA_REF}:${TIP_REF}`]);

  git(["init", "--quiet", "--bare", "--template=", "--object-format=sha1"]);
  // A named remote keeps a token in the URL out of the arguments.
  git(["config", "--", "remote.media.url", remoteUrl]);
  const blobs = new Map();
  for (const { path, data } of files) {
    const blob = git(["hash-object", "-w", "--stdin"], data);
    const previous = blobs.get(path);
    if (previous !== undefined && previous !== blob) {
      throw new Error(`${redact(path)} is listed twice with different content`);
    }
    blobs.set(path, blob);
  }

  for (let attempt = 1; attempt <= MAX_PUSH_ATTEMPTS; attempt += 1) {
    const hasBranch = remoteTip() !== null;
    if (hasBranch) fetchTip();
    const parent = hasBranch ? git(["rev-parse", TIP_REF]) : null;
    git(parent ? ["read-tree", parent] : ["read-tree", "--empty"]);
    const existing = readEntries(git(["ls-files", "--stage", "-z"]));
    const conflict = [...blobs].find(([path, blob]) => (existing.get(path) ?? blob) !== blob);
    if (conflict) throw new Error(`${redact(conflict[0])} is already published with other content; make a new run`);

    const added = [...blobs].filter(([path]) => !existing.has(path));
    if (parent && added.length === 0) return { commit: parent, pushed: false };
    if (!existing.has("README.md") && !blobs.has("README.md")) {
      added.push(["README.md", git(["hash-object", "-w", "--stdin"], BRANCH_README)]);
    }
    git(["update-index", "--add", ...added.flatMap(([path, blob]) => ["--cacheinfo", `100644,${blob},${path}`])]);
    const tree = git(["write-tree", "--missing-ok"]);
    const commit = git(["commit-tree", tree, ...(parent ? ["-p", parent] : []), "-m", message]);
    try {
      git(["push", "--quiet", "media", `${commit}:${MEDIA_REF}`]);
    } catch (error) {
      // Only a branch that moved in the meantime is worth another attempt.
      if (remoteTip() === parent) throw error;
      continue;
    }
    if (remoteTip() !== commit) {
      // Another publish may have followed at once. The branch is append-only, so it must contain these files.
      fetchTip();
      const landed = readEntries(git(["ls-tree", "-r", "-z", TIP_REF]));
      if ([...blobs].some(([path, blob]) => landed.get(path) !== blob)) {
        throw new MediaBlockedError(`the pushed files are not on ${MEDIA_BRANCH}`);
      }
    }
    return { commit, pushed: true };
  }
  throw new MediaBlockedError(`${MEDIA_BRANCH} moved during ${MAX_PUSH_ATTEMPTS} attempts; try again`);
}
