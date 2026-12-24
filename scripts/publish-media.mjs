#!/usr/bin/env node
// Publishes the inspected Verification Media of V3 and V4 to the append-only Media Branch, writes a Media
// Receipt for every run and embeds the media in the PR text. `npm run verify:check` checks all of it offline.
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { planMedia } from "./lib/verification-evidence.mjs";
import {
  MAX_PR_LENGTH, MEDIA_BRANCH, MediaBlockedError, createReceipt, mediaPath, parseGitHubRemote, publishFiles,
  renderMediaBlock, renderSummary, scanMedia, selectFiles, upsertMediaBlock, writeReceipt,
} from "./lib/verification-media.mjs";
import { UsageError, createSession, ownTempDir, reapTempDirs } from "./verify-demo.mjs";

const USAGE = `Usage: npm run verify:publish-media -- [options]
  --base <ref>             compare against this ref (same as verify:check)
  --file <path>            path to PR evidence markdown (default: demo/.verify/pr.md)
  --remote <name>          GitHub remote to push to (default: origin)
  --allow-host-telemetry   also publish media from the system surface
  --dry-run                select and scan only; no network writes, no file writes
  --summary                print T3 Code Markdown with absolute local paths; no network, no writes
  --help, -h               print this text`;

const OPTIONS = {
  base: { type: "string" },
  file: { type: "string" },
  remote: { type: "string", default: "origin" },
  "allow-host-telemetry": { type: "boolean", default: false },
  "dry-run": { type: "boolean", default: false },
  summary: { type: "boolean", default: false },
  help: { type: "boolean", short: "h", default: false },
};
const SIGNAL_EXIT_CODES = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 };
/** As long as a real one, so the length and the content of the PR text are known before the push. */
const DRAFT_COMMIT = "0".repeat(40);

/** The media cannot be published as it is: exit code 1. */
class PublishError extends Error {}

function parseOptions(argv) {
  let values;
  try {
    ({ values } = parseArgs({ args: [...argv], options: OPTIONS, strict: true }));
  } catch (error) {
    throw new UsageError(error.message, { cause: error });
  }
  if (values["dry-run"] && values.summary) throw new UsageError("--dry-run and --summary exclude each other");
  return values;
}

function gitLine(cwd, env, ...args) {
  try {
    return execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch {
    return "";
  }
}

/** The configured URL, before git applies `insteadOf`: only that one says which GitHub repository it is. */
function readRemote(repoRoot, name, env) {
  const read = (key) => gitLine(repoRoot, env, "config", "--get", `remote.${name}.${key}`);
  const url = read("pushurl") || read("url");
  if (url === "") throw new MediaBlockedError(`there is no remote ${JSON.stringify(name)}; pass --remote <name>`);
  const parsed = parseGitHubRemote(url);
  if (!parsed) throw new MediaBlockedError(`the remote ${JSON.stringify(name)} is not on github.com; pass --remote <name>`);
  return { url, repository: `${parsed.owner}/${parsed.repo}` };
}

function readIdentity(repoRoot, env) {
  const [name, email] = ["user.name", "user.email"].map((key) => gitLine(repoRoot, env, "config", "--get", key));
  if (!name || !email) throw new MediaBlockedError("git has no user.name or user.email; configure them");
  return { name, email };
}

/** Receipts and PR text as they will be with this commit. */
function draft(runs, prText, target) {
  const receipts = runs.map(({ manifest, selection }) => createReceipt(manifest, selection, target));
  const block = renderMediaBlock(runs.map(({ manifest }, index) => ({ manifest, receipt: receipts[index] })));
  return { receipts, text: upsertMediaBlock(prText, block) };
}

function assertLength(text) {
  if (text.length > MAX_PR_LENGTH) {
    throw new PublishError(`the PR text would have ${text.length} characters, more than ${MAX_PR_LENGTH}; plan fewer surfaces per run or shorten it`);
  }
}

function publish({ repoRoot, session, env, out }, { runs, prFile, remoteName, dryRun }) {
  const items = runs.flatMap(({ dir, manifest, selection }) =>
    selection.published.map((file) => ({ ...file, runDir: dir, target: mediaPath(manifest, file.path) })));
  const withheld = runs.reduce((sum, { selection }) => sum + selection.withheld.length, 0);
  const remote = items.length > 0 ? readRemote(repoRoot, remoteName, env) : null;
  const message = `media: ${runs.map(({ manifest }) => manifest.id).join(", ")}`;

  const planned = draft(runs, readFileSync(prFile, "utf8"), { repository: remote?.repository ?? null, commit: DRAFT_COMMIT });
  assertLength(planned.text);
  const { files, errors } = scanMedia(items, { env, texts: [message, planned.text] });
  if (errors.length > 0) throw new PublishError(errors.join("\n"));

  const megabytes = (files.reduce((sum, { data }) => sum + data.length, 0) / 1024 / 1024).toFixed(1);
  if (withheld > 0) out(`withheld: ${withheld} files show host telemetry (--allow-host-telemetry publishes them)`);
  if (dryRun) {
    for (const { path } of files) out(path);
    out(`dry run: ${files.length} files, ${megabytes} MiB, passed the scan; nothing was published`);
    return;
  }

  let commit = null;
  if (remote) {
    const identity = readIdentity(repoRoot, env);
    const { dir } = ownTempDir(session, "media");
    const result = publishFiles({ gitDir: dir, remoteUrl: remote.url, files, message, identity, env });
    commit = result.commit;
    out(result.pushed
      ? `published ${files.length} files, ${megabytes} MiB, to ${MEDIA_BRANCH} of ${remote.repository} at ${commit}`
      : `already published to ${MEDIA_BRANCH} of ${remote.repository} at ${commit}`);
  }
  // Read again: somebody may have edited the file during the push.
  const final = draft(runs, readFileSync(prFile, "utf8"), { repository: remote?.repository ?? null, commit });
  assertLength(final.text);
  for (const receipt of final.receipts) writeReceipt(repoRoot, receipt);
  writeFileSync(prFile, final.text);
  out(`updated ${prFile}; run npm run verify:check`);
}

function execute(context, options) {
  const { cwd, repoRoot, out } = context;
  let plan;
  try {
    plan = planMedia({ repoRoot, base: options.base, file: options.file === undefined ? undefined : resolve(cwd, options.file) });
  } catch (error) {
    throw new UsageError(error.message, { cause: error });
  }
  if (plan.errors.length > 0) throw new PublishError(plan.errors.join("\n"));
  if (plan.runs.length === 0) return out("nothing to publish: neither V3 nor V4 is PASS");
  if (options.summary) return out(renderSummary(plan.runs));

  const runs = plan.runs.map((run) => ({
    ...run, selection: selectFiles(run.manifest, { allowHostTelemetry: options["allow-host-telemetry"] }),
  }));
  const empty = runs.find(({ selection }) => selection.published.length + selection.withheld.length === 0);
  if (empty) throw new PublishError(`run ${empty.manifest.id} has no Verification Media`);
  publish(context, { runs, prFile: plan.prFile, remoteName: options.remote, dryRun: options["dry-run"] });
}

/** Exit codes: 0 done, 1 not publishable, 2 usage, 3 blocked by the remote. */
export async function main(argv, { cwd = process.cwd(), env = process.env, stdout = process.stdout, stderr = process.stderr } = {}) {
  const out = (text) => void stdout.write(`${text}\n`);
  const err = (text) => void stderr.write(`${text}\n`);
  let session;
  const handlers = Object.entries(SIGNAL_EXIT_CODES).map(([signal, code]) => [
    signal, () => void Promise.resolve(session?.end()).then(() => process.exit(code)),
  ]);
  for (const [signal, handler] of handlers) process.on(signal, handler);
  let code = 0;
  try {
    const options = parseOptions(argv);
    if (options.help) {
      out(USAGE);
      return 0;
    }
    const repoRoot = gitLine(cwd, env, "rev-parse", "--show-toplevel");
    if (repoRoot === "") throw new UsageError("not inside a git repository");
    session = createSession({ repoRoot });
    if (!options.summary && !options["dry-run"]) reapTempDirs(repoRoot);
    execute({ cwd, repoRoot, session, env, out }, options);
  } catch (error) {
    if (error instanceof UsageError) {
      err(`${error.message}\n${USAGE}`);
      code = 2;
    } else if (error instanceof MediaBlockedError) {
      err(`BLOCKED: ${error.message}`);
      code = 3;
    } else {
      err(error.message);
      code = 1;
    }
  } finally {
    for (const [signal, handler] of handlers) process.off(signal, handler);
  }
  const clean = session === undefined || (await session.end());
  return code === 0 && !clean ? 1 : code;
}

function isDirectInvocation() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isDirectInvocation()) process.exitCode = await main(process.argv.slice(2));
