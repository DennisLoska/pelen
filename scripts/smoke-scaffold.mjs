#!/usr/bin/env node
// Scaffolds the Starter App from a packed @pelen/kit tarball with the `pelen create` Scaffold CLI,
// running the CLI under the requested runtime (node, bun or deno), then installs, typechecks, builds
// (proving no env secret leaks into dist/), smoke-tests and starts the app on an ephemeral port.
//
// Usage: node scripts/smoke-scaffold.mjs --runtime <node|bun|deno> --tarball <path|glob> [--keep]
//
// Shell-free by design: every child process is spawned with an argument array.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { clearTimeout, setTimeout } from "node:timers";

const RUNTIMES = ["node", "bun", "deno"];
const PACKAGE_MANAGER = { node: "npm", bun: "bun", deno: "deno" };
const SECRET_ENV_KEYS = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "OPENCODE_API_KEY", "OPENCODE_GO_API_KEY"];
const COMMAND_TIMEOUT_MS = 300_000;
const START_TIMEOUT_MS = 30_000;
const STOP_TIMEOUT_MS = 5_000;
const LISTENING = /http:\/\/127\.0\.0\.1:(\d+)(?:\s|$)/;

function log(message) {
  console.log(`smoke-scaffold: ${message}`);
}

function parseCliArgs(argv) {
  const options = { keep: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const [flag, inline] = arg.includes("=") ? [arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)] : [arg];
    if (flag === "--keep") {
      options.keep = true;
    } else if (flag === "--runtime" || flag === "--tarball") {
      const value = inline ?? argv[(index += 1)];
      if (!value) throw new Error(`${flag} requires a value`);
      options[flag.slice(2)] = value;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!RUNTIMES.includes(options.runtime ?? "")) {
    throw new Error(`--runtime must be one of ${RUNTIMES.join(", ")}`);
  }
  if (!options.tarball) throw new Error("--tarball is required");
  return options;
}

async function resolveTarball(spec) {
  const absolute = resolve(spec);
  if (!absolute.includes("*")) {
    if (!existsSync(absolute)) throw new Error(`Tarball not found: ${absolute}`);
    return absolute;
  }
  const dir = dirname(absolute);
  const pattern = new RegExp(
    `^${basename(absolute)
      .split("*")
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
      .join(".*")}$`,
  );
  const matches = (await readdir(dir)).filter((name) => pattern.test(name));
  if (matches.length !== 1) {
    throw new Error(`Expected exactly one tarball matching ${absolute}, found ${matches.length}: ${matches.join(", ")}`);
  }
  return join(dir, matches[0]);
}

/** Track commands and servers together so cancellation also reaches their descendants. */
const started = new Set();
let shuttingDown = false;

function startChild(command, args, { cwd, env, stdio }) {
  if (shuttingDown) throw new Error("Smoke test cancelled");
  const detached = process.platform !== "win32";
  const child = spawn(command, args, { cwd, env, stdio, detached });
  const record = { child, detached, exited: false };
  started.add(record);
  child.once("exit", () => {
    record.exited = true;
  });
  child.once("close", () => {
    record.exited = true;
    // A package manager can exit while descendants in its process group are still alive.
    if (!groupAlive(record)) started.delete(record);
  });
  return record;
}

async function runCommand(command, args, options = {}) {
  const timeoutMs = options.timeout ?? COMMAND_TIMEOUT_MS;
  const label = [command, ...args].join(" ");
  const record = startChild(command, args, { cwd: options.cwd, env: options.env ?? process.env, stdio: "inherit" });
  const { child } = record;
  return new Promise((resolveCommand, reject) => {
    const timer = setTimeout(() => {
      // The leader can close before the rest of the group has been terminated.
      child.off("close", onClose);
      stopRecord(record).then(() => reject(new Error(`Command timed out after ${timeoutMs} ms: ${label}`)), reject);
    }, timeoutMs);
    function onClose(code, signal) {
      clearTimeout(timer);
      if (signal) reject(new Error(`Command terminated by ${signal}: ${label}`));
      else if (code !== 0) reject(new Error(`Command failed (exit ${code}): ${label}`));
      else resolveCommand();
    }
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(new Error(`Failed to execute ${label}: ${error.message}`, { cause: error }));
    });
    child.once("close", onClose);
  });
}

// Copied from scripts/verify-package.mjs: run npm through node + npm-cli.js, never through a shell shim.
function resolveNpmCommand() {
  const npmExecPath = process.env.npm_execpath;
  if (
    npmExecPath &&
    /(?:^|[\\/])npm(?:-cli)?\.[cm]?js$/i.test(npmExecPath) &&
    existsSync(npmExecPath)
  ) {
    return { command: process.execPath, prefixArgs: [npmExecPath] };
  }
  const bundledNpmCli = join(dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js");
  if (existsSync(bundledNpmCli)) {
    return { command: process.execPath, prefixArgs: [bundledNpmCli] };
  }
  if (process.platform === "win32") {
    throw new Error(
      "Could not locate npm-cli.js for shell-free execution on Windows; run via `node scripts/smoke-scaffold.mjs`.",
    );
  }
  return { command: "npm", prefixArgs: [] };
}

async function runNpm(args, options = {}) {
  const { command, prefixArgs } = resolveNpmCommand();
  return runCommand(command, [...prefixArgs, ...args], options);
}

/** `[command, args]` that runs a package.json script with the runtime's package manager. */
function scriptCommand(runtime, script) {
  if (runtime === "node") {
    const { command, prefixArgs } = resolveNpmCommand();
    return [command, [...prefixArgs, "run", script]];
  }
  if (runtime === "bun") return ["bun", ["run", script]];
  return ["deno", ["task", script]];
}

async function runScript(runtime, script, options) {
  const [command, args] = scriptCommand(runtime, script);
  return runCommand(command, args, options);
}

function scrubbedEnv(canary) {
  const env = { ...process.env };
  for (const key of SECRET_ENV_KEYS) delete env[key];
  env.PELEN_CANARY_SECRET = canary;
  return env;
}

async function listFiles(dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await listFiles(path)));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

async function assertNoCanary(distDir, canary) {
  if (!existsSync(distDir)) throw new Error(`Build produced no ${distDir}`);
  const files = await listFiles(distDir);
  if (files.length === 0) throw new Error(`Build produced an empty ${distDir}`);
  for (const file of files) {
    const content = await readFile(file, "latin1");
    if (content.includes(canary) || content.includes("PELEN_CANARY")) {
      throw new Error(`Secret canary leaked into build output: ${file}`);
    }
  }
  log(`canary absent from ${files.length} build files`);
}

function startServer(runtime, cwd, env) {
  const [command, args] = scriptCommand(runtime, "start");
  const record = startChild(command, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  const { child, detached } = record;
  record.output = "";
  // Keep collecting diagnostics after startup, through the HTTP checks.
  const capture = (chunk) => {
    record.output += chunk.toString();
  };
  child.stdout.on("data", capture);
  child.stderr.on("data", capture);
  log(`started \`${[command, ...args].join(" ")}\` (pid ${child.pid}${detached ? ", own process group" : ""})`);
  return new Promise((resolvePort, reject) => {
    let stdoutBuffer = "";
    function cleanup() {
      clearTimeout(timer);
      child.stdout.off("data", onStdout);
      child.off("error", onError);
      child.off("close", onClose);
    }
    function onError(error) {
      cleanup();
      reject(error);
    }
    function onClose(code, signal) {
      onError(new Error(`Server exited early (${code ?? signal}). Output:\n${record.output}`));
    }
    function onStdout(chunk) {
      const lines = (stdoutBuffer + chunk.toString()).split("\n");
      stdoutBuffer = lines.pop();
      for (const line of lines) {
        const match = LISTENING.exec(line);
        if (match) {
          cleanup();
          resolvePort({ port: Number(match[1]), record });
          return;
        }
      }
    }
    const timer = setTimeout(() => {
      onError(new Error(`Server did not announce its URL within ${START_TIMEOUT_MS} ms. Output:\n${record.output}`));
    }, START_TIMEOUT_MS);
    child.stdout.on("data", onStdout);
    child.once("error", onError);
    child.once("close", onClose);
  });
}

async function signal(record, name) {
  const { child, detached } = record;
  if (process.platform === "win32" && child.pid !== undefined && !record.exited) {
    const taskkill = spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" });
    await once(taskkill, "close");
    return;
  }
  if (detached && child.pid !== undefined) {
    try {
      process.kill(-child.pid, name);
      return;
    } catch (error) {
      if (error?.code === "ESRCH") return;
    }
  }
  if (!record.exited) child.kill(name);
}

function groupAlive(record) {
  if (!record.detached || record.child.pid === undefined) return !record.exited;
  try {
    process.kill(-record.child.pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitUntil(predicate, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((done) => setTimeout(done, 100));
  }
  return predicate();
}

async function stopGroup(record) {
  if (groupAlive(record)) {
    await signal(record, "SIGTERM");
    if (!(await waitUntil(() => !groupAlive(record), STOP_TIMEOUT_MS))) {
      await signal(record, "SIGKILL");
      await waitUntil(() => !groupAlive(record), STOP_TIMEOUT_MS);
    }
    log(`stopped pid ${record.child.pid}${groupAlive(record) ? " (STILL ALIVE)" : ""}`);
  }
  if (!groupAlive(record)) started.delete(record);
}

function stopRecord(record) {
  // A timeout and a cancellation can request teardown of the same group.
  return (record.stopping ??= stopGroup(record));
}

async function stopStarted() {
  await Promise.all(Array.from(started, stopRecord));
}

async function fetchOk(url) {
  const response = await globalThis.fetch(url, { signal: globalThis.AbortSignal.timeout(10_000) });
  if (response.status !== 200) throw new Error(`GET ${url} returned ${response.status}`);
  return response;
}

async function main() {
  const options = parseCliArgs(process.argv.slice(2));
  const { runtime } = options;
  const tarball = await resolveTarball(options.tarball);
  const pm = PACKAGE_MANAGER[runtime];
  const canary = `sk-canary-${randomUUID()}`;
  const env = scrubbedEnv(canary);
  const work = await mkdtemp(join(tmpdir(), "pelen-scaffold-"));
  log(`runtime ${runtime}, tarball ${tarball}, work dir ${work}`);
  let teardown;
  async function cleanup() {
    await stopStarted();
    if (options.keep) {
      log(`kept ${work}`);
    } else {
      await rm(work, { recursive: true, force: true });
      log(`removed ${work}`);
    }
  }
  async function onSignal(name) {
    shuttingDown = true;
    try {
      await (teardown ??= cleanup());
    } catch (error) {
      console.error("smoke-scaffold: cleanup failed", error);
    }
    process.exit(name === "SIGINT" ? 130 : 143);
  }
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  try {
    log("installing the packed tarball into a CLI host");
    const cliHost = join(work, "cli-host");
    await mkdir(cliHost);
    await writeFile(
      join(cliHost, "package.json"),
      `${JSON.stringify({ private: true, type: "module", dependencies: { "@pelen/kit": `file:${tarball}` } }, null, 2)}\n`,
    );
    await runNpm(["install", "--no-audit", "--no-fund"], { cwd: cliHost, env });
    const installedKit = join(cliHost, "node_modules", "@pelen", "kit");
    const cli = join(installedKit, "dist", "cli", "index.js");
    // Deno links file: directories. Keep the unpacked kit outside the CLI host's dependency tree.
    let kitSpec = `file:${tarball}`;
    if (runtime === "deno") {
      const kitCopy = join(work, "kit-pkg");
      await cp(installedKit, kitCopy, { recursive: true });
      // Deno skips dependencies of linked directories during the app install.
      await runCommand("deno", ["install", "--prod"], { cwd: kitCopy, env });
      kitSpec = `file:${kitCopy}`;
    }

    log(`running pelen create under ${runtime} (--kit ${kitSpec})`);
    const createArgs = ["create", "app", "--kit", kitSpec, "--runtime", runtime, "--pm", pm, "--no-install"];
    if (runtime === "node") await runCommand(process.execPath, [cli, ...createArgs], { cwd: work, env });
    else if (runtime === "bun") await runCommand("bun", [cli, ...createArgs], { cwd: work, env });
    else await runCommand("deno", ["run", "-A", cli, ...createArgs], { cwd: work, env });
    const app = join(work, "app");
    if (!existsSync(join(app, "package.json"))) throw new Error("pelen create did not write app/package.json");

    log(`installing app dependencies with ${pm}`);
    if (runtime === "node") await runNpm(["install", "--no-audit", "--no-fund"], { cwd: app, env });
    else await runCommand(pm, ["install"], { cwd: app, env });

    if (runtime !== "deno") {
      log("typecheck");
      await runScript(runtime, "typecheck", { cwd: app, env });
      log("build (PELEN_CANARY_SECRET set, provider keys unset)");
      await runScript(runtime, "build", { cwd: app, env });
      await assertNoCanary(join(app, "dist"), canary);
    } else {
      log("skipping typecheck and vite build under deno (spec §13.3)");
    }

    log("test (in-process smoke)");
    await runScript(runtime, "test", { cwd: app, env });

    if (teardown) return;
    log("start on an ephemeral port");
    const { port, record } = await startServer(runtime, app, { ...env, PORT: "0", HOST: "127.0.0.1" });
    const origin = `http://127.0.0.1:${port}`;
    log(`server listening on ${origin}`);
    try {
      const health = await (await fetchOk(`${origin}/api/health`)).json();
      if (health?.status !== "ok" || health?.mode !== "offline") {
        throw new Error(`Unexpected /api/health body: ${JSON.stringify(health)}`);
      }
      log(`GET /api/health -> ${JSON.stringify(health)}`);
      if (runtime !== "deno") {
        const page = await (await fetchOk(`${origin}/`)).text();
        if (!page.includes('<div id="root">')) throw new Error("GET / did not serve the built index.html");
        log("GET / -> built index.html");
      }
    } catch (error) {
      throw new Error(`${error.message}\nServer output:\n${record.output}`, { cause: error });
    }
    log("ok");
  } finally {
    await (teardown ??= cleanup());
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
  }
}

try {
  await main();
} catch (error) {
  console.error(`smoke-scaffold: FAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
