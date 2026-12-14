// Runtime consumers for `verify-package.mjs`: dedicated tarball consumers per
// Runtime (edge, Bun, Deno). `verify-package.mjs` owns orchestration and
// registers these in `RUNTIME_CONSUMERS`; host integration (`runNpm`,
// `runCommand`, `repoRoot`, the TypeScript specifier extractor) is passed in
// explicitly so this module stays free of verify-package state.
/* global Request, URL, setTimeout, clearTimeout, setInterval, clearInterval -- Web-standard globals (Node >= 18) */
import { access, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { pathToFileURL } from "node:url";
import vm from "node:vm";
import { CANARY_KEY } from "../consumers/canary.mjs";
import { CONSUMER_STOP_PACKAGES, assertChatResponse, chatRequestInit } from "../consumers/smoke-protocol.mjs";
import { ENTRY_POINTS, publicSpecifier } from "./entry-points.mjs";

/**
 * esbuild condition sets for the edge consumer: Cloudflare Workers (`workerd`)
 * and Vercel Edge (`edge-light`). Each bundle must resolve with no built-ins.
 */
export const EDGE_CONDITION_SETS = [
  ["workerd", ["workerd", "worker", "browser"]],
  ["edge-light", ["edge-light", "browser"]],
];
/** Deadline for one edge condition set's run (script evaluation, smoke and chat round-trips). */
export const EDGE_RUN_DEADLINE_MS = 60_000;
/** Deadline for the Bun consumer child process; `spawnSync` kills it (SIGKILL) when exceeded. */
export const BUN_CONSUMER_TIMEOUT_MS = 120_000;
/** Deadline for each Deno consumer child process (one per Env Source mode); killed (SIGKILL) when exceeded. */
export const DENO_CONSUMER_TIMEOUT_MS = 120_000;
/** Deadline for the `deno check` of the Deno consumer; killed (SIGKILL) when exceeded. */
export const DENO_CHECK_TIMEOUT_MS = 120_000;
/** Deadline for a Runtime consumer's dependency install (`npm install` / `bun install`); killed (SIGKILL) when exceeded. */
export const CONSUMER_INSTALL_TIMEOUT_MS = 300_000;
/** The only globals the edge vm context exposes (Web-standard, Workers-like). */
export const WEB_GLOBAL_NAMES = [
  "Request", "Response", "Headers", "ReadableStream", "WritableStream", "TransformStream", "TextEncoder", "TextDecoder",
  "TextEncoderStream", "TextDecoderStream", "URL", "URLSearchParams", "AbortController", "AbortSignal", "Blob", "FormData",
  "File", "Event", "EventTarget", "DOMException", "crypto", "console", "queueMicrotask", "structuredClone", "atob",
  "btoa", "performance",
  // Host-realm binary types so Web streams/encoders and bundled code agree on instanceof checks
  // (`new Uint32Array(1).buffer instanceof ArrayBuffer` must hold for every view).
  "ArrayBuffer", "DataView", "Int8Array", "Uint8Array", "Uint8ClampedArray", "Int16Array", "Uint16Array", "Int32Array",
  "Uint32Array", "Float32Array", "Float64Array", "BigInt64Array", "BigUint64Array",
];
/**
 * Context intrinsics whose `instanceof` also accepts host-realm instances: host
 * Web APIs (`Response.json()`, `DOMException`, a thrown `new Request("nope")`)
 * build their results from the host realm's intrinsics. Typed arrays need no
 * bridge because they are host globals (`WEB_GLOBAL_NAMES`).
 */
const REALM_BRIDGED_INTRINSICS = [
  "Object", "Array", "Function", "Promise", "Error", "TypeError", "RangeError", "SyntaxError", "ReferenceError",
  "EvalError", "URIError", "AggregateError",
];
/** Node-only globals that must be absent from the edge vm context. */
export const NODE_ONLY_GLOBALS = ["process", "Buffer", "require", "global", "setImmediate", "module", "__dirname"];
export { CONSUMER_STOP_PACKAGES };

/**
 * Runs `work` against a ref'd timer (it keeps the event loop alive, so a
 * never-settling promise still fails instead of exiting the process early).
 * The timer is cleared however `work` settles.
 */
export async function withDeadline(work, ms, message) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  try {
    return await Promise.race([Promise.resolve().then(work), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Wraps `error` as `${prefix}: ${message}` with the original as `cause`; an
 * error whose message already carries the prefix is returned unchanged.
 */
export function prefixError(prefix, error) {
  const message = String(error?.message ?? error);
  if (message.startsWith(`${prefix}: `)) return typeof error?.message === "string" ? error : new Error(message);
  return new Error(`${prefix}: ${message}`, { cause: error });
}

/**
 * Turns host-level failures raised while sandbox code runs (an
 * `unhandledRejection` or `uncaughtException` on `target`, or an error passed
 * to `fail`) into the rejection of `failed`, so a caller racing `failed`
 * reports them and still runs its cleanup instead of the host crashing. The
 * first failure wins; `dispose()` removes the listeners.
 */
export function trapHostFailures({ target = process } = {}) {
  let rejectFailed;
  const failed = new Promise((_, reject) => {
    rejectFailed = reject;
  });
  failed.catch(() => {}); // only meaningful while raced; never an unhandled rejection itself
  let settled = false;
  const fail = (error) => {
    if (settled) return;
    settled = true;
    // Duck-typed: sandbox errors come from the vm realm, so `instanceof Error` is false for them.
    rejectFailed(typeof error?.message === "string" ? error : new Error(`non-Error failure: ${String(error)}`));
  };
  const onUnhandledRejection = (reason) => fail(reason);
  const onUncaughtException = (error) => fail(error);
  target.on("unhandledRejection", onUnhandledRejection);
  target.on("uncaughtException", onUncaughtException);
  return {
    failed,
    fail,
    dispose() {
      target.off("unhandledRejection", onUnhandledRejection);
      target.off("uncaughtException", onUncaughtException);
    },
  };
}

/**
 * Edge-style timers over the host's: `setTimeout`/`setInterval` return numeric
 * ids (so Node-only `.unref()` throws, as on Workers), `clearTimeout` and
 * `clearInterval` accept any id, and `dispose()` clears every pending timer.
 * A callback that throws is reported to `onError` when given (otherwise the
 * error propagates to the host as an uncaught exception).
 */
export function createSandboxTimers({ onError } = {}) {
  const host = { setTimeout, setInterval, clearTimeout, clearInterval };
  const handles = new Map();
  let nextId = 0;
  const schedule = (repeat) => (callback, delay, ...args) => {
    if (typeof callback !== "function") throw new TypeError("edge sandbox timers take a function callback");
    const id = ++nextId;
    const run = () => {
      if (!repeat) handles.delete(id);
      if (onError === undefined) return callback(...args);
      try {
        callback(...args);
      } catch (error) {
        onError(error);
      }
    };
    handles.set(id, repeat ? host.setInterval(run, delay) : host.setTimeout(run, delay));
    return id;
  };
  const clear = (id) => {
    const handle = handles.get(Number(id));
    if (handle === undefined) return;
    handles.delete(Number(id));
    host.clearTimeout(handle);
  };
  return {
    setTimeout: schedule(false),
    setInterval: schedule(true),
    clearTimeout: clear,
    clearInterval: clear,
    dispose() {
      for (const handle of handles.values()) host.clearTimeout(handle);
      handles.clear();
    },
  };
}

/**
 * Creates a `node:vm` context exposing only `WEB_GLOBAL_NAMES`, edge-style
 * numeric timers and a `fetch` that throws (the smoke must never touch the
 * network); `eval`/`new Function` and WebAssembly compilation are disabled.
 * `instanceof` on `REALM_BRIDGED_INTRINSICS` also accepts host-realm
 * instances; the bridge applies only to the intrinsic itself (`this ===
 * ctor`), so subclasses keep ordinary semantics. Prototype-identity checks
 * (`Object.getPrototypeOf(x) === Object.prototype`, `x.constructor ===
 * Array`) on host-made values are not bridged, so the sandbox validates the
 * happy paths of code relying on them.
 *
 * @returns The context and a `dispose()` clearing timers the sandbox left pending.
 * @throws {Error} When any `NODE_ONLY_GLOBALS` name is reachable in the context.
 */
export function createWebGlobalsContext({ onTimerError } = {}) {
  const timers = createSandboxTimers({ onError: onTimerError });
  const sandbox = Object.fromEntries(WEB_GLOBAL_NAMES.map((name) => [name, globalThis[name]]));
  Object.assign(sandbox, {
    setTimeout: timers.setTimeout,
    setInterval: timers.setInterval,
    clearTimeout: timers.clearTimeout,
    clearInterval: timers.clearInterval,
    fetch: async () => {
      throw new Error("edge smoke: unexpected network fetch");
    },
  });
  const context = vm.createContext(sandbox, { codeGeneration: { strings: false, wasm: false } });
  const bridge = vm.runInContext(
    `(function bridgeRealms(pairs) {
      const ordinary = Function.prototype[Symbol.hasInstance];
      for (const [name, host] of pairs) {
        const ctor = globalThis[name];
        Object.defineProperty(ctor, Symbol.hasInstance, {
          configurable: true,
          value: function hasInstance(value) {
            return ordinary.call(this, value) || (this === ctor && ordinary.call(host, value));
          },
        });
      }
    })`,
    context,
  );
  bridge(REALM_BRIDGED_INTRINSICS.map((name) => [name, globalThis[name]]));
  for (const name of NODE_ONLY_GLOBALS) {
    if (vm.runInContext(`typeof ${name}`, context) !== "undefined") {
      timers.dispose();
      throw new Error(`Edge vm context leaks ${name}`);
    }
  }
  return { context, dispose: timers.dispose };
}

/**
 * Public specifiers of every web Entry Point a Runtime consumer imports, from
 * the Entry Point Manifest: all `web` rows except `./ui` (SolidJS/Kobalte
 * peers, verified by the Solid consumer).
 */
export function webConsumerSpecifiers() {
  return ENTRY_POINTS.filter((entry) => entry.runtime === "web" && entry.srcDir !== "ui").map(publicSpecifier);
}

/** Writes a Runtime consumer `package.json` depending on the tarball and the optional RPC peers. */
export async function writeRuntimeConsumerPackage(consumerDir, tarballPath, pkg, name) {
  const dependencies = { "@pelen/kit": `file:${tarballPath}` };
  for (const peer of CONSUMER_STOP_PACKAGES) {
    if (peer === "openai") continue; // hard dependency of @pelen/kit, installed transitively
    const range = pkg.devDependencies?.[peer];
    if (range === undefined) throw new Error(`Runtime consumer: package.json devDependencies has no ${peer}`);
    dependencies[peer] = range;
  }
  await writeFile(
    join(consumerDir, "package.json"),
    `${JSON.stringify({ name, private: true, type: "module", dependencies }, null, 2)}\n`,
    "utf8",
  );
}

/** Harness files every Runtime consumer gets from `scripts/consumers` (canary key, smoke protocol, shared smoke). */
export const SHARED_CONSUMER_FILES = ["canary.mjs", "smoke-protocol.mjs", "runtime-smoke.mjs"];

/**
 * Copies `SHARED_CONSUMER_FILES` plus the Runtime's own harness `names` from
 * `scripts/consumers`, the import-graph walker and the Node-leak canary package.
 */
export async function copyConsumerFiles(repoRoot, consumerDir, names) {
  for (const name of [...SHARED_CONSUMER_FILES, ...names]) await cp(join(repoRoot, "scripts/consumers", name), join(consumerDir, name));
  await cp(join(repoRoot, "scripts/lib/import-graph.mjs"), join(consumerDir, "import-graph.mjs"));
  await cp(join(repoRoot, "tests/fixtures/node-leak"), join(consumerDir, "canary"), { recursive: true });
}

/**
 * Edge Runtime consumer: installs the packed tarball, proves esbuild
 * `platform: "neutral"` rejects a Node-leaking canary, then bundles
 * `edge-worker.mjs` per `EDGE_CONDITION_SETS` and runs it in a
 * Web-globals-only vm context (smoke + chat SSE round-trip).
 */
export async function verifyEdgeConsumer(consumerDir, tarballPath, pkg, { repoRoot, runNpm, extractModuleSpecifiers }) {
  await writeRuntimeConsumerPackage(consumerDir, tarballPath, pkg, "pelen-edge-consumer");
  runNpm(["install", "--no-audit", "--no-fund"], { cwd: consumerDir, timeoutMs: CONSUMER_INSTALL_TIMEOUT_MS });
  await copyConsumerFiles(repoRoot, consumerDir, ["edge-worker.mjs"]);
  const expectedSpecifiers = webConsumerSpecifiers();
  const workerSpecifiers = new Set(
    extractModuleSpecifiers("edge-worker.mjs", await readFile(join(consumerDir, "edge-worker.mjs"), "utf8")).filter(
      (specifier) => specifier === "@pelen/kit" || specifier.startsWith("@pelen/kit/"),
    ),
  );
  const missingSpecifiers = expectedSpecifiers.filter((specifier) => !workerSpecifiers.has(specifier));
  const extraSpecifiers = [...workerSpecifiers].filter((specifier) => !expectedSpecifiers.includes(specifier));
  if (missingSpecifiers.length > 0 || extraSpecifiers.length > 0) {
    throw new Error(
      `Edge worker must import exactly the manifest's web Entry Points except ./ui (missing: ${
        missingSpecifiers.join(", ") || "none"
      }; unexpected: ${extraSpecifiers.join(", ") || "none"})`,
    );
  }
  const esbuild = await import("esbuild");
  const bundle = (entry, conditions) =>
    esbuild.build({
      entryPoints: [join(consumerDir, entry)],
      absWorkingDir: consumerDir,
      bundle: true,
      platform: "neutral",
      format: "iife",
      globalName: "__pelenWorker",
      mainFields: ["module", "main"],
      conditions,
      target: "es2022",
      write: false,
      logLevel: "silent",
    });

  let canaryError = "";
  try {
    await bundle("canary/index.js", EDGE_CONDITION_SETS[0][1]);
  } catch (error) {
    canaryError = String(error?.message ?? error);
  }
  if (!canaryError.includes('Could not resolve "node:fs"')) {
    throw new Error(
      `Edge canary: expected Could not resolve "node:fs" under platform neutral, got: ${canaryError || "build succeeded"}`,
    );
  }

  const leak = createWebGlobalsContext();
  let leakThrew = false;
  try {
    vm.runInContext("process.env", leak.context);
  } catch {
    leakThrew = true;
  } finally {
    leak.dispose();
  }
  if (!leakThrew) throw new Error("Edge canary: vm context exposed process");

  for (const [label, conditions] of EDGE_CONDITION_SETS) {
    let result;
    try {
      result = await bundle("edge-worker.mjs", conditions);
    } catch (error) {
      throw new Error(`Edge ${label}: neutral bundle failed: ${String(error?.message ?? error)}`, {
        cause: error,
      });
    }
    const smokeText = await runEdgeWorker(result.outputFiles[0].text, label, expectedSpecifiers);
    console.log(
      `Edge consumer (${label}): neutral bundle resolved with no built-ins and ran in a Web-globals-only vm context (${smokeText}).`,
    );
  }
}

/**
 * Evaluates one edge bundle in a fresh Web-globals-only context and runs the
 * smoke and chat round-trips under `deadlineMs`. Bundle evaluation is bounded
 * by the same deadline (`vm` timeout), so a synchronous infinite loop fails
 * too; a throw in a sandbox timer callback or an unhandled rejection/uncaught
 * exception while the run is in flight fails the run instead of crashing the
 * host. Every failure (including one creating the sandbox) is reported as
 * `Edge <label>: …`; sandbox timers and the temporary host listeners are
 * removed afterwards. `createContext` is injectable for tests.
 *
 * @returns The smoke response body.
 */
export async function runEdgeWorker(
  source,
  label,
  expectedSpecifiers,
  { deadlineMs = EDGE_RUN_DEADLINE_MS, processEvents = process, createContext = createWebGlobalsContext } = {},
) {
  const prefix = `Edge ${label}`;
  const timedOut = `${prefix}: timed out`;
  const trap = trapHostFailures({ target: processEvents });
  let sandbox;
  const run = async () => {
    try {
      new vm.Script(source, { filename: `edge-worker.${label}.js` }).runInContext(sandbox.context, { timeout: deadlineMs });
    } catch (error) {
      if (error?.code === "ERR_SCRIPT_EXECUTION_TIMEOUT") throw new Error(timedOut, { cause: error });
      throw error;
    }
    const worker = sandbox.context.__pelenWorker?.default;
    if (typeof worker?.fetch !== "function") throw new Error(`${prefix}: bundle has no default fetch export`);
    const env = { OPENAI_API_KEY: CANARY_KEY };
    const smokeUrl = new URL("https://edge.test/smoke");
    smokeUrl.searchParams.set("label", prefix);
    const smokeResponse = await worker.fetch(new Request(smokeUrl), env);
    const smoke = { status: smokeResponse.status, text: await smokeResponse.text() };
    if (smoke.status !== 200 || !smoke.text.includes('"ok":true') || smoke.text.includes(CANARY_KEY)) {
      throw new Error(`${prefix}: smoke failed (${smoke.status}) ${smoke.text.slice(0, 200)}`);
    }
    const { modules } = JSON.parse(smoke.text);
    if (modules !== expectedSpecifiers.length) {
      throw new Error(
        `${prefix}: worker loaded ${modules} non-empty Entry Points, expected ${expectedSpecifiers.length} (${expectedSpecifiers.join(", ")})`,
      );
    }
    await assertChatResponse(await worker.fetch(new Request("https://edge.test/api/chat", chatRequestInit()), env), prefix);
    return smoke.text;
  };
  try {
    sandbox = createContext({ onTimerError: trap.fail });
    return await withDeadline(() => Promise.race([run(), trap.failed]), deadlineMs, timedOut);
  } catch (error) {
    throw prefixError(prefix, error);
  } finally {
    sandbox?.dispose();
    trap.dispose();
  }
}

/** Absolute path of the `bun` binary (resolved by Bun itself, so PATH stubs cannot shadow it). */
export function resolveBunPath({ runCommand }) {
  const result = runCommand("bun", ["-e", "console.log(process.execPath)"], { capture: true });
  const bunPath = result.stdout.trim();
  if (bunPath === "") throw new Error("Bun consumer: could not resolve the bun executable path");
  return bunPath;
}

/**
 * Bun-only Runtime consumer: installs the packed tarball with `bun install`
 * and runs `bun-consumer.mjs` under Bun with a `node` stub first on PATH that
 * exits 97, so any accidental Node use fails the run. The consumer walks every
 * web Entry Point's import graph (canary must be caught), round-trips the
 * smoke chat handler through `Bun.serve` on an ephemeral 127.0.0.1 port and
 * runs the shared Web-standard smoke checks.
 */
export async function verifyBunConsumer(consumerDir, tarballPath, pkg, { repoRoot, runCommand }) {
  await writeRuntimeConsumerPackage(consumerDir, tarballPath, pkg, "pelen-bun-consumer");
  const bunPath = resolveBunPath({ runCommand });
  let env = process.env;
  if (process.platform === "win32") {
    console.log("Bun consumer: skipping the failing node stub on win32 (CI runs Linux).");
  } else {
    const stubDir = join(consumerDir, ".node-stub");
    await mkdir(stubDir, { recursive: true });
    await writeFile(
      join(stubDir, "node"),
      "#!/bin/sh\necho 'node must not run in the Bun-only consumer' >&2\nexit 97\n",
      { mode: 0o755 },
    );
    env = { ...process.env, PATH: `${stubDir}${delimiter}${process.env.PATH ?? ""}` };
  }
  try {
    runCommand(bunPath, ["install", "--no-progress"], { cwd: consumerDir, env, timeoutMs: CONSUMER_INSTALL_TIMEOUT_MS });
    await copyConsumerFiles(repoRoot, consumerDir, ["bun-consumer.mjs"]);
    await writeFile(join(consumerDir, "entries.json"), JSON.stringify(webConsumerSpecifiers()), "utf8");
    runCommand(bunPath, ["bun-consumer.mjs"], { cwd: consumerDir, env, timeoutMs: BUN_CONSUMER_TIMEOUT_MS });
  } catch (error) {
    throw prefixError("Bun consumer", error);
  }
}

/**
 * Permission flags shared by both Deno consumer runs: network limited to
 * 127.0.0.1 (the `Deno.serve` round-trip), reads allowed (`node_modules`,
 * harness files), writes, subprocesses, FFI and system info denied.
 */
export const DENO_BASE_FLAGS = [
  "run",
  "--no-prompt",
  "--allow-net=127.0.0.1",
  "--allow-read",
  "--deny-write",
  "--deny-run",
  "--deny-ffi",
  "--deny-sys",
];

/**
 * Deno Runtime consumer: installs the packed tarball with npm, resolves it
 * from `node_modules` (`deno.json` `nodeModulesDir: "manual"`), type-checks
 * `deno-consumer.ts` with `deno check` (Deno's own types; the consumer imports
 * `npm:@pelen/kit/*` and no `node:*`, so no `@types/node` is installed), then
 * runs it twice under `DENO_BASE_FLAGS` with `OPENAI_API_KEY` set to the
 * canary key in the child environment: `--mode=explicit-env` with `--deny-env`
 * (import-graph walk of every web Entry Point from its `npm:` specifier,
 * canary must be caught, `readEnv` sees nothing although the key is set,
 * explicit Env Source round-trip through `Deno.serve`, shared smoke checks),
 * then `--mode=detected-env` with only `--allow-env=OPENAI_API_KEY` (`readEnv`
 * detects the canary key from `Deno.env`). Every failure is reported as
 * `Deno consumer: …`.
 */
const DENO_ATTACHMENT_FIXTURE_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89,
]);
const DENO_ATTACHMENT_PRINCIPAL = "deno-smoke-user";

export async function verifyDenoConsumer(consumerDir, tarballPath, pkg, { repoRoot, runNpm, runCommand }) {
  let attachmentFixtureDir;
  try {
    await writeRuntimeConsumerPackage(consumerDir, tarballPath, pkg, "pelen-deno-consumer");
    runNpm(["install", "--no-audit", "--no-fund"], { cwd: consumerDir, timeoutMs: CONSUMER_INSTALL_TIMEOUT_MS });
    await writeFile(join(consumerDir, "deno.json"), `${JSON.stringify({ nodeModulesDir: "manual" }, null, 2)}\n`, "utf8");
    await copyConsumerFiles(repoRoot, consumerDir, ["deno-consumer.ts"]);
    // Types `walkImportGraph` (its JSDoc imports `./import-graph.d.mts`) for `deno check`.
    await cp(join(repoRoot, "scripts/lib/import-graph.d.mts"), join(consumerDir, "import-graph.d.mts"));
    await writeFile(join(consumerDir, "entries.json"), JSON.stringify(webConsumerSpecifiers()), "utf8");
    // Pre-create a read-only File Attachment Store fixture from the host so Deno stays under `--deny-write`.
    attachmentFixtureDir = await mkdtemp(join(tmpdir(), "pelen-deno-att-"));
    const installedChatFsPath = join(consumerDir, "node_modules/@pelen/kit/dist/chat/fs/index.js");
    const chatFsModulePath = await access(installedChatFsPath)
      .then(() => installedChatFsPath)
      .catch(() => join(repoRoot, "dist/chat/fs/index.js"));
    const { fileAttachmentStore } = await import(pathToFileURL(chatFsModulePath).href);
    const fixtureStore = fileAttachmentStore({ directory: attachmentFixtureDir });
    const storedFixture = await fixtureStore.put(DENO_ATTACHMENT_PRINCIPAL, {
      name: "pixel.png",
      mimeType: "image/png",
      bytes: DENO_ATTACHMENT_FIXTURE_BYTES,
    });
    const attachmentArgs = [
      `--attachment-dir=${attachmentFixtureDir}`,
      `--attachment-id=${storedFixture.id}`,
      `--attachment-principal=${DENO_ATTACHMENT_PRINCIPAL}`,
    ];
    // The key is present in both runs, so only `--deny-env` hides it in explicit-env mode.
    const env = { ...process.env, DENO_NO_UPDATE_CHECK: "1", OPENAI_API_KEY: CANARY_KEY };
    runCommand("deno", ["check", "--no-remote", "deno-consumer.ts"], {
      cwd: consumerDir,
      env,
      timeoutMs: DENO_CHECK_TIMEOUT_MS,
    });
    runCommand(
      "deno",
      [...DENO_BASE_FLAGS, "--deny-env", "deno-consumer.ts", "--mode=explicit-env", ...attachmentArgs],
      {
        cwd: consumerDir,
        env,
        timeoutMs: DENO_CONSUMER_TIMEOUT_MS,
      },
    );
    runCommand("deno", [...DENO_BASE_FLAGS, "--allow-env=OPENAI_API_KEY", "deno-consumer.ts", "--mode=detected-env"], {
      cwd: consumerDir,
      env,
      timeoutMs: DENO_CONSUMER_TIMEOUT_MS,
    });
  } catch (error) {
    throw prefixError("Deno consumer", error);
  } finally {
    if (attachmentFixtureDir !== undefined) {
      await rm(attachmentFixtureDir, { recursive: true, force: true });
    }
  }
}
