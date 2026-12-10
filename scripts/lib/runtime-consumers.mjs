// Runtime consumers for `verify-package.mjs`: dedicated tarball consumers per
// Runtime (edge, Bun; Deno next). `verify-package.mjs` owns orchestration and
// registers these in `RUNTIME_CONSUMERS`; host integration (`runNpm`,
// `runCommand`, `repoRoot`, the TypeScript specifier extractor) is passed in
// explicitly so this module stays free of verify-package state.
/* global Request -- Web-standard global (Node >= 18) used by the edge consumer */
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";
import vm from "node:vm";
import { CANARY_KEY } from "../consumers/canary.mjs";
import { ENTRY_POINTS, publicSpecifier } from "./entry-points.mjs";

/**
 * esbuild condition sets for the edge consumer: Cloudflare Workers (`workerd`)
 * and Vercel Edge (`edge-light`). Each bundle must resolve with no built-ins.
 */
export const EDGE_CONDITION_SETS = [
  ["workerd", ["workerd", "worker", "browser", "import", "default"]],
  ["edge-light", ["edge-light", "browser", "import", "default"]],
];
/** The only globals the edge vm context exposes (Web-standard, Workers-like). */
export const WEB_GLOBAL_NAMES = [
  "Request", "Response", "Headers", "ReadableStream", "WritableStream", "TransformStream", "TextEncoder", "TextDecoder",
  "TextEncoderStream", "TextDecoderStream", "URL", "URLSearchParams", "AbortController", "AbortSignal", "Blob", "FormData",
  "File", "Event", "EventTarget", "DOMException", "crypto", "console", "setTimeout", "clearTimeout", "setInterval",
  "clearInterval", "queueMicrotask", "structuredClone", "atob", "btoa", "performance",
  // Same-realm typed arrays so Web streams/encoders and bundled code agree on instanceof checks.
  "ArrayBuffer", "Uint8Array", "DataView",
];
/** Node-only globals that must be absent from the edge vm context. */
export const NODE_ONLY_GLOBALS = ["process", "Buffer", "require", "global", "setImmediate", "module", "__dirname"];
/** Packages a Runtime consumer installs besides the tarball (optional RPC peers + `openai`). */
export const CONSUMER_STOP_PACKAGES = ["openai", "zod", "@trpc/server", "@trpc/client"];

/**
 * Creates a `node:vm` context exposing only `WEB_GLOBAL_NAMES` plus a `fetch`
 * that throws (the smoke must never touch the network).
 *
 * @throws {Error} When any `NODE_ONLY_GLOBALS` name is reachable in the context.
 */
export function createWebGlobalsContext() {
  const sandbox = Object.fromEntries(WEB_GLOBAL_NAMES.map((name) => [name, globalThis[name]]));
  sandbox.fetch = async () => {
    throw new Error("edge smoke: unexpected network fetch");
  };
  const context = vm.createContext(sandbox);
  for (const name of NODE_ONLY_GLOBALS) {
    if (vm.runInContext(`typeof ${name}`, context) !== "undefined") {
      throw new Error(`Edge vm context leaks ${name}`);
    }
  }
  return context;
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

/** Copies consumer harness files, the import-graph walker and the Node-leak canary package. */
export async function copyConsumerFiles(repoRoot, consumerDir, names) {
  for (const name of names) await cp(join(repoRoot, "scripts/consumers", name), join(consumerDir, name));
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
  runNpm(["install", "--no-audit", "--no-fund"], { cwd: consumerDir });
  await copyConsumerFiles(repoRoot, consumerDir, ["canary.mjs", "runtime-smoke.mjs", "edge-worker.mjs"]);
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
    throw new Error("Edge canary: esbuild bundled a node:fs import under platform neutral");
  }

  const leakContext = createWebGlobalsContext();
  let leakThrew = false;
  try {
    vm.runInContext("process.env", leakContext);
  } catch {
    leakThrew = true;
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
    const context = createWebGlobalsContext();
    new vm.Script(result.outputFiles[0].text, { filename: `edge-worker.${label}.js` }).runInContext(context);
    const worker = context.__pelenWorker?.default;
    if (typeof worker?.fetch !== "function") throw new Error(`Edge ${label}: bundle has no default fetch export`);
    const env = { OPENAI_API_KEY: CANARY_KEY };
    const smoke = await worker.fetch(new Request("https://edge.test/smoke"), env);
    const smokeText = await smoke.text();
    if (smoke.status !== 200 || !smokeText.includes('"ok":true') || smokeText.includes(CANARY_KEY)) {
      throw new Error(`Edge ${label}: smoke failed (${smoke.status}) ${smokeText.slice(0, 200)}`);
    }
    const { modules } = JSON.parse(smokeText);
    if (modules !== expectedSpecifiers.length) {
      throw new Error(
        `Edge ${label}: worker loaded ${modules} non-empty Entry Points, expected ${expectedSpecifiers.length} (${expectedSpecifiers.join(", ")})`,
      );
    }
    const chatResponse = await worker.fetch(
      new Request("https://edge.test/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: { content: "hi" } }),
      }),
      env,
    );
    const chatText = await chatResponse.text();
    if (chatResponse.status !== 200 || !chatText.includes('"text":"smoke-ok"') || chatText.includes(CANARY_KEY)) {
      throw new Error(`Edge ${label}: chat round-trip failed (${chatResponse.status})`);
    }
    console.log(
      `Edge consumer (${label}): neutral bundle resolved with no built-ins and ran in a Web-globals-only vm context (${smokeText}).`,
    );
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
  runCommand(bunPath, ["install", "--no-progress"], { cwd: consumerDir, env });
  await copyConsumerFiles(repoRoot, consumerDir, ["canary.mjs", "runtime-smoke.mjs", "bun-consumer.mjs"]);
  await writeFile(join(consumerDir, "entries.json"), JSON.stringify(webConsumerSpecifiers()), "utf8");
  runCommand(bunPath, ["bun-consumer.mjs"], { cwd: consumerDir, env });
}
