// Starts the demo (`demo/server/main.ts`) as an isolated process: its own temporary
// database, attachments and home directory, an ephemeral loopback port, and an
// allowlisted environment, so host credentials can never switch it out of Offline Mode.
// Every server is recorded on disk, so a later run can stop what a crashed one left behind.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { clearTimeout, setTimeout } from "node:timers";
import { setTimeout as delay } from "node:timers/promises";

/** @typedef {import("./demo-server.d.mts").ServerRecord} ServerRecord */
/** @typedef {import("./demo-server.d.mts").StartOptions} StartOptions */

export const SCENARIOS = Object.freeze(["default", "empty", "stress"]);

export const LIVE_PROVIDERS = Object.freeze({
  openai: Object.freeze(["OPENAI_API_KEY"]),
  anthropic: Object.freeze(["ANTHROPIC_API_KEY"]),
  gemini: Object.freeze(["GEMINI_API_KEY", "GOOGLE_API_KEY"]),
  "opencode-go": Object.freeze(["OPENCODE_API_KEY", "OPENCODE_GO_API_KEY"]),
});

export const STARTUP_LINE = /pelenloth listening on (http:\/\/127\.0\.0\.1:(\d+))\s*$/;

const TEMP_PREFIX = "pelen-demo-";
const BASE_WORKTREE_PREFIX = "pelen-verify-base-";
const LOCAL_PROVIDER = "pelenloth-local";
const NODE_FLAG = "--experimental-strip-types";
const START_TIMEOUT_MS = 30_000;
const STOP_TIMEOUT_MS = 5_000;
const REAP_TIMEOUT_MS = 3_000;
const REQUEST_TIMEOUT_MS = 10_000;
const POLL_MS = 50;
const EXEC_GRACE_MS = 250;
const CREDENTIAL_NAME_RE = /(?:KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH(?!OR))/i;
const TOOL_ENV_DENYLIST = new Set(["NODE_OPTIONS", "LMSTUDIO_BASE_URL"]);

export function buildServerEnv({ hostEnv, tempDir, port = 0, live }) {
  const home = join(tempDir, "home");
  const env = {
    HOME: home,
    // Points at a file that never exists; HOME alone would already hide the real login.
    OPENCODE_AUTH_FILE: join(home, "opencode-auth.json"),
    DEMO_HOST: "127.0.0.1",
    DEMO_PORT: String(port),
    // Verification servers stay loopback-only, and no Tailscale name can reach the evidence.
    DEMO_TAILSCALE: "off",
    PELENLOTH_DB_PATH: join(tempDir, "pelenloth.db"),
    PELENLOTH_ATTACHMENTS_DIR: join(tempDir, "attachments"),
    TZ: "UTC",
    LANG: "C.UTF-8",
  };
  for (const name of ["PATH", "TMPDIR"]) {
    if (hostEnv[name] !== undefined) env[name] = hostEnv[name];
  }
  if (live !== undefined) {
    const names = Object.hasOwn(LIVE_PROVIDERS, live) ? LIVE_PROVIDERS[live] : undefined;
    if (!names) throw new Error(`Unknown live provider; expected one of ${Object.keys(LIVE_PROVIDERS).join(", ")}`);
    const name = names.find((candidate) => hostEnv[candidate]?.trim());
    if (!name) throw new Error(`Live mode for ${live} needs ${names.join(" or ")} in the shell environment`);
    env[name] = hostEnv[name];
  }
  return env;
}

export function buildToolEnv(hostEnv) {
  return Object.fromEntries(
    Object.entries(hostEnv).filter(
      ([name, value]) => value !== undefined && !CREDENTIAL_NAME_RE.test(name) && !TOOL_ENV_DENYLIST.has(name),
    ),
  );
}

/** The `dbId` that the demo reports in `/api/health` for a database path; see `demo/server/app.ts`. */
export function databaseId(dbPath) {
  return createHash("sha256").update(resolve(dbPath)).digest("hex").slice(0, 12);
}

export function assertHealth(body, { dbPath, live }) {
  const mode = live ? "live" : "offline";
  // Never quote the body: only these two words may reach a message.
  const actual = body?.mode === "live" || body?.mode === "offline" ? body.mode : "unknown";
  const fail = (problem) => {
    throw new Error(`Demo health check failed: ${problem} (expected mode ${mode}, actual mode ${actual})`);
  };
  if (body?.status !== "ok") fail("status is not ok");
  if (body.mode !== mode) fail("wrong mode");
  // `verify:demo --before` also starts base commits that still report `dbPath` instead of `dbId`.
  const isolated = body.dbId === undefined ? body.dbPath === dbPath : body.dbId === databaseId(dbPath);
  if (!isolated) fail("the server does not use the isolated database");
  const providers = live ? [live, LOCAL_PROVIDER] : [LOCAL_PROVIDER];
  const active = body.activeProviders;
  if (!Array.isArray(active) || active.length !== providers.length || providers.some((id, i) => active[i] !== id)) {
    fail(`active providers are not exactly ${providers.join(", ")}`);
  }
}

export function stateDir(repoRoot) {
  return join(repoRoot, "demo/.verify/state");
}

const recordPath = (repoRoot, pid) => join(stateDir(repoRoot), "servers", `${pid}.json`);

function writeRecord(repoRoot, record) {
  const path = recordPath(repoRoot, record.pid);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`);
}

function removeRecord(repoRoot, pid) {
  rmSync(recordPath(repoRoot, pid), { force: true });
}

// `process.kill` gives 0 and negative numbers a process-group meaning, so they are never valid here.
const isPid = (value) => Number.isSafeInteger(value) && value > 1;

function isServerRecord(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    isPid(value.pid) &&
    Number.isSafeInteger(value.ownerPid) &&
    ["runId", "entry", "tempDir", "startedAt"].every((key) => typeof value[key] === "string")
  );
}

/** @returns {ServerRecord[]} */
export function readServerRecords(repoRoot) {
  const dir = join(stateDir(repoRoot), "servers");
  let names;
  try {
    names = readdirSync(dir);
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  return names
    .filter((name) => name.endsWith(".json"))
    .flatMap((name) => {
      try {
        const record = JSON.parse(readFileSync(join(dir, name), "utf8"));
        return isServerRecord(record) && name === `${record.pid}.json` ? [record] : [];
      } catch {
        return []; // Removed by its owner meanwhile, or not a record.
      }
    });
}

/**
 * An empty `/proc/<pid>/cmdline` means a zombie, or a process still inside `exec`: on a busy
 * machine a fresh child shows that for a few milliseconds. Taking it for dead would let the
 * reaper drop the record of a running server, so only the process state decides.
 */
function linuxCommandLine(pid) {
  const deadline = Date.now() + EXEC_GRACE_MS;
  for (;;) {
    const raw = readFileSync(`/proc/${pid}/cmdline`, "utf8");
    if (raw !== "" || Date.now() >= deadline) return raw.replaceAll("\0", " ");
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    // The state follows the parenthesised name, which may itself contain parentheses.
    if (/^[ZXx]/.test(stat.slice(stat.lastIndexOf(")") + 2))) return "";
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1);
  }
}

export function commandLineOf(pid) {
  if (!isPid(pid)) return null;
  try {
    const raw =
      process.platform === "linux"
        ? linuxCommandLine(pid)
        : execFileSync("ps", ["-o", "command=", "-p", String(pid)], {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
          });
    return raw.trim() || null;
  } catch {
    return null;
  }
}

/**
 * True only for the exact command `launch()` uses. Merely mentioning the entry is not enough:
 * an editor that has `server/main.ts` open could have reused the recorded PID.
 */
function runsRecordedEntry(record) {
  return commandLineOf(record.pid)?.endsWith(` ${NODE_FLAG} ${record.entry}`) ?? false;
}

export function liveServerRecords(repoRoot) {
  return readServerRecords(repoRoot).filter(runsRecordedEntry);
}

/** Path segments of `path` below `parent`, or null when it lies elsewhere. */
function segmentsBelow(parent, path) {
  const rel = relative(resolve(parent), resolve(path));
  if (rel === "" || isAbsolute(rel)) return null;
  const segments = rel.split(sep);
  return segments[0] === ".." ? null : segments;
}

function isOwnEntry(repoRoot, entry) {
  if (!isAbsolute(entry)) return false;
  if (segmentsBelow(realpathSync(repoRoot), entry)) return true;
  return segmentsBelow(realpathSync(tmpdir()), entry)?.[0].startsWith(BASE_WORKTREE_PREFIX) ?? false;
}

function removeTempDir(tempDir) {
  const name = basename(tempDir);
  if (!name.startsWith(TEMP_PREFIX) || tempDir !== join(realpathSync(tmpdir()), name)) return;
  let stats;
  try {
    stats = lstatSync(tempDir);
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  if (stats.isSymbolicLink()) return;
  // Retries cover files a dying server still writes while the directory is being removed.
  rmSync(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
}

/**
 * Never throws: an undeletable directory only wastes space, whereas an error here would keep the
 * record, hide why a start failed, or end the caller before it stopped the other servers.
 */
function discardTempDir(tempDir) {
  try {
    removeTempDir(tempDir);
  } catch (error) {
    // Quoted, because the path may come from a damaged record and contain control characters.
    console.warn(`Could not delete the temporary directory ${JSON.stringify(tempDir)} (${error.code ?? error.name})`);
  }
}

/** Signals the recorded process unless it is gone or its PID now belongs to something else. */
function signalRecorded(record, signal) {
  if (!runsRecordedEntry(record)) return false;
  try {
    process.kill(record.pid, signal);
    return true;
  } catch (error) {
    // Gone since the check, or owned by another user and therefore not ours.
    if (error.code === "ESRCH" || error.code === "EPERM") return false;
    throw error;
  }
}

async function waitUntilGone(record, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (runsRecordedEntry(record)) {
    if (Date.now() >= deadline) return false;
    await delay(POLL_MS);
  }
  return true;
}

async function reapRecord(repoRoot, record) {
  let signalled = false;
  if (isOwnEntry(repoRoot, record.entry)) {
    signalled = signalRecorded(record, "SIGTERM");
    if (signalled && !(await waitUntilGone(record, REAP_TIMEOUT_MS))) {
      signalRecorded(record, "SIGKILL");
      await waitUntilGone(record, REAP_TIMEOUT_MS);
    }
  }
  discardTempDir(record.tempDir);
  removeRecord(repoRoot, record.pid);
  return signalled ? [record.pid] : [];
}

export async function reapServers(repoRoot, { runId } = {}) {
  const ownerAlive = ({ ownerPid }) => ownerPid === process.pid || commandLineOf(ownerPid) !== null;
  const leftovers = readServerRecords(repoRoot).filter((record) => record.runId === runId || !ownerAlive(record));
  // Every record is finished before a failure is reported: the caller may exit on it, and a
  // server that ignores SIGTERM would then survive.
  const results = await Promise.allSettled(leftovers.map((record) => reapRecord(repoRoot, record)));
  const failed = results.find(({ status }) => status === "rejected");
  if (failed) throw failed.reason;
  return results.flatMap(({ value }) => value);
}

/** Servers of this process that are not cleaned up yet: `{ repoRoot, tempDir, child }`. */
const running = new Set();
let exitHookInstalled = false;

/** Covers a process that exits without `stop()`, such as a crashing Playwright worker. */
function installExitHook() {
  if (exitHookInstalled) return;
  exitHookInstalled = true;
  process.on("exit", () => {
    for (const { repoRoot, tempDir, child } of running) {
      try {
        child?.kill("SIGKILL");
        discardTempDir(tempDir);
        if (child?.pid !== undefined) removeRecord(repoRoot, child.pid);
      } catch {
        // The record could not be removed: the next `reapServers()` finishes this one.
      }
    }
  });
}

/** Resolves to true when `promise` settles in time, to false otherwise. */
function settlesWithin(promise, timeoutMs) {
  return new Promise((done) => {
    const timer = setTimeout(() => done(false), timeoutMs);
    const settled = () => {
      clearTimeout(timer);
      done(true);
    };
    promise.then(settled, settled);
  });
}

/** Waits for the startup line on stdout; rejects when the server dies or stays silent. */
function waitForPort(child, timeoutMs) {
  return new Promise((done, reject) => {
    let partial = "";
    const finish = (settle, value) => {
      clearTimeout(timer);
      child.stdout.off("data", onStdout);
      child.off("error", onError);
      child.off("close", onClose);
      settle(value);
    };
    const onError = (error) => finish(reject, error);
    const onClose = (code, signal) => onError(new Error(`Demo server exited early (${code ?? signal})`));
    const onStdout = (chunk) => {
      const lines = (partial + chunk).split("\n");
      partial = lines.pop();
      for (const line of lines) {
        const match = STARTUP_LINE.exec(line);
        if (match) return finish(done, Number(match[2]));
      }
    };
    const timer = setTimeout(() => {
      onError(new Error(`Demo server did not announce its URL within ${timeoutMs} ms`));
    }, timeoutMs);
    child.stdout.on("data", onStdout);
    child.once("error", onError);
    child.once("close", onClose);
  });
}

/** Stops our own child. `child.kill` cannot hit a reused PID: it is a no-op once the exit was observed. */
async function terminate(child, timeoutMs) {
  const hasExited = () => child.pid === undefined || child.exitCode !== null || child.signalCode !== null;
  if (!hasExited()) {
    const exited = new Promise((done) => child.once("exit", done));
    child.kill("SIGTERM");
    if (!(await settlesWithin(exited, timeoutMs))) {
      child.kill("SIGKILL");
      await exited;
    }
  }
  // A surviving grandchild may hold the pipes open; do not let it keep this process alive.
  child.stdout?.destroy();
  child.stderr?.destroy();
}

async function checkHealth(baseURL, expected) {
  const response = await globalThis.fetch(`${baseURL}/api/health`, {
    signal: globalThis.AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  // A parse error would quote the body, so a non-JSON answer counts as an empty one.
  assertHealth(await response.json().catch(() => null), expected);
}

const STRESS_TASKS = 240;
const STRESS_CONCURRENCY = 8;
const STATUSES = ["inbox", "todo", "in_progress", "review", "done"];
const PRIORITIES = ["p0", "p1", "p2", "p3"];
// 240 characters ending in one unbroken 80-character word.
const LONG_TITLE = `${"Very long title ".repeat(10)}${"x".repeat(80)}`;
const LONG_DESCRIPTION = "Long description. ".repeat(34).slice(0, 599).padEnd(600, ".");

function stressTask(index) {
  return {
    title: index % 10 === 0 ? LONG_TITLE : `Stress task ${index}`,
    status: STATUSES[index % STATUSES.length],
    priority: PRIORITIES[index % PRIORITIES.length],
    ...(index % 3 === 0
      ? { description: LONG_DESCRIPTION, tags: ["stress", "alpha", "beta", "gamma", "delta", "epsilon"] }
      : {}),
  };
}

/** Uses the public API rather than SQL, so the scenario survives schema changes. */
async function createStressTasks(baseURL) {
  for (let start = 1; start <= STRESS_TASKS; start += STRESS_CONCURRENCY) {
    const batch = Array.from({ length: Math.min(STRESS_CONCURRENCY, STRESS_TASKS - start + 1) }, (_, i) => start + i);
    await Promise.all(
      batch.map(async (index) => {
        const response = await globalThis.fetch(`${baseURL}/api/trpc/todos.create`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(stressTask(index)),
          signal: globalThis.AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        await response.arrayBuffer();
        if (!response.ok) throw new Error(`Creating stress task ${index} failed with HTTP ${response.status}`);
      }),
    );
  }
}

/** Marks the database as already seeded, so the server leaves it without projects and tasks. */
function presetEmptyDatabase(dbPath) {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec("PRAGMA user_version = 1");
  } finally {
    db.close();
  }
}

/** @param {StartOptions} options */
export async function startDemoServer({
  demoRoot,
  repoRoot,
  runId,
  ownerPid,
  scenario = "default",
  live,
  hostEnv = process.env,
  startTimeoutMs = START_TIMEOUT_MS,
  stopTimeoutMs = STOP_TIMEOUT_MS,
}) {
  if (!SCENARIOS.includes(scenario)) {
    throw new Error(`Unknown Seed Scenario "${scenario}"; expected one of ${SCENARIOS.join(", ")}`);
  }
  const cwd = realpathSync(demoRoot);
  const entry = join(cwd, "server/main.ts");
  const tempDir = mkdtempSync(join(realpathSync(tmpdir()), TEMP_PREFIX));
  const state = { repoRoot, tempDir, child: undefined };
  running.add(state);
  installExitHook();

  let port = 0;
  let output = "";
  let disposing;
  let stopping;
  let pendingRestart = Promise.resolve();

  async function launch() {
    const env = buildServerEnv({ hostEnv, tempDir, port, live });
    const child = spawn(process.execPath, [NODE_FLAG, entry], { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    state.child = child;
    // Without a listener, a failed spawn or kill would crash the process; `waitForPort` reports the former.
    child.on("error", () => {});
    if (child.pid !== undefined) {
      writeRecord(repoRoot, { pid: child.pid, runId, ownerPid, entry, tempDir, startedAt: new Date().toISOString() });
    }
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding("utf8");
      stream.on("data", (chunk) => {
        output += chunk;
      });
    }
    port = await waitForPort(child, startTimeoutMs);
    await checkHealth(`http://127.0.0.1:${port}`, { dbPath: env.PELENLOTH_DB_PATH, live });
  }

  async function terminateChild() {
    const { child } = state;
    if (!child) return;
    await terminate(child, stopTimeoutMs);
    if (child.pid !== undefined) removeRecord(repoRoot, child.pid);
  }

  function dispose() {
    return (disposing ??= (async () => {
      await terminateChild();
      discardTempDir(tempDir);
      running.delete(state);
    })());
  }

  /** Runs a startup step; on failure nothing stays behind and the error carries the server output. */
  async function orDispose(step) {
    try {
      await step();
    } catch (error) {
      await dispose();
      const details = live === undefined && output ? `\nServer output:\n${output}` : "";
      throw new Error(`${error.message}${details}`, { cause: error });
    }
  }

  await orDispose(async () => {
    mkdirSync(join(tempDir, "home"));
    mkdirSync(join(tempDir, "attachments"));
    if (scenario === "empty") presetEmptyDatabase(join(tempDir, "pelenloth.db"));
    await launch();
    if (scenario === "stress") await createStressTasks(`http://127.0.0.1:${port}`);
  });

  return {
    baseURL: `http://127.0.0.1:${port}`,
    port,
    tempDir,
    dbPath: join(tempDir, "pelenloth.db"),
    attachmentsDir: join(tempDir, "attachments"),
    pid: () => state.child.pid,
    output: () => output,
    restart() {
      const restarted = pendingRestart.then(async () => {
        if (stopping || disposing) throw new Error("The demo server is already stopped");
        await orDispose(async () => {
          await terminateChild();
          await launch();
        });
      });
      pendingRestart = restarted.catch(() => {});
      return restarted;
    },
    stop() {
      // A restart in progress finishes first; otherwise its new process would escape.
      return (stopping ??= pendingRestart.then(dispose));
    },
  };
}
