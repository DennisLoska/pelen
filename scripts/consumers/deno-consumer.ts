// Deno Runtime consumer: imports `@pelen/kit` the way Deno users do, through
// `npm:` specifiers, inside a consumer that installed the packed tarball with
// npm (`deno.json` sets `nodeModulesDir: "manual"`, so `npm:@pelen/kit/*`
// resolves offline from `node_modules` to the same modules as the bare
// specifiers the shared harness files use). It uses Deno's own APIs and types
// only (no static `node:*` import), so `deno check` needs no `@types/node`.
// `verify-package.mjs` type-checks it, then runs it twice with write/run/ffi/sys
// denied and network limited to 127.0.0.1:
//
// - `--mode=explicit-env` under `--deny-env` (with `OPENAI_API_KEY` set in the
//   parent environment): walks every web Entry Point's import graph from its
//   `npm:` specifier (no built-ins may be reachable), proves the walk catches
//   the Node-leak canary, proves `readEnv` sees no environment, then serves
//   the chat handler with an explicit Env Source through `Deno.serve` and runs
//   the shared Web-standard smoke checks.
// - `--mode=detected-env` under `--allow-env=OPENAI_API_KEY`: proves `readEnv`
//   detects the key from `Deno.env`, then serves the chat handler with no
//   explicit Env Source (the router reads the key itself).
import { readEnv } from "npm:@pelen/kit/ai";
import { fileAttachmentStore } from "npm:@pelen/kit/chat/fs";
import { createChatHandler, memorySessionStore } from "npm:@pelen/kit/chat/server";
import { CANARY_KEY } from "./canary.mjs";
import { resolveExportTarget, walkImportGraph } from "./import-graph.mjs";
import { assertChatResponse, chatRequestInit, createSmokeRouter, runRuntimeSmoke } from "./runtime-smoke.mjs";
import { CONSUMER_STOP_PACKAGES } from "./smoke-protocol.mjs";

if (typeof Deno === "undefined") throw new Error("Deno consumer: must run under deno");

const MODES = ["explicit-env", "detected-env"] as const;
type Mode = (typeof MODES)[number];
const modeArg = Deno.args.find((arg) => arg.startsWith("--mode="))?.slice("--mode=".length);
if (!MODES.includes(modeArg as Mode)) throw new Error(`Deno consumer: expected --mode=${MODES.join("|")}, got ${modeArg}`);
const mode = modeArg as Mode;
const label = `deno ${mode}`;
const attachmentDir = Deno.args.find((arg) => arg.startsWith("--attachment-dir="))?.slice("--attachment-dir=".length);
const attachmentId = Deno.args.find((arg) => arg.startsWith("--attachment-id="))?.slice("--attachment-id=".length);
const attachmentPrincipal = Deno.args.find((arg) => arg.startsWith("--attachment-principal="))?.slice("--attachment-principal=".length);

const NPM_PREFIX = "npm:";
const readText = (url: string) => Deno.readTextFileSync(new URL(url));
const pkgUrl = new URL("./node_modules/@pelen/kit/package.json", import.meta.url);
const pkg = JSON.parse(readText(pkgUrl.href));

/**
 * Bare built-in names for the walker, from `node:module` at runtime. The
 * specifier is a variable so `deno check` does not pull in `@types/node`.
 */
const nodeModuleSpecifier: string = "node:module";
const { builtinModules } = (await import(nodeModuleSpecifier)) as { builtinModules: readonly string[] };

/**
 * Resolves a public `@pelen/kit` specifier, bare or `npm:`, to a file: URL
 * (Deno first, then the package `exports`).
 */
function resolveEntry(specifier: string): string | undefined {
  try {
    const viaRuntime = import.meta.resolve(specifier);
    if (viaRuntime.startsWith("file:")) return viaRuntime;
  } catch {
    // fall back to the package exports below
  }
  const bare = specifier.startsWith(NPM_PREFIX) ? specifier.slice(NPM_PREFIX.length) : specifier;
  const subpath = bare === "@pelen/kit" ? "." : `./${bare.slice("@pelen/kit/".length)}`;
  const target = resolveExportTarget(pkg.exports, subpath, ["deno", "import", "default"]);
  return target === undefined ? undefined : new URL(target, pkgUrl).href;
}

const isKitSpecifier = (specifier: string) =>
  specifier === "@pelen/kit" ||
  specifier.startsWith("@pelen/kit/") ||
  specifier === `${NPM_PREFIX}@pelen/kit` ||
  specifier.startsWith(`${NPM_PREFIX}@pelen/kit/`);

const walk = (entries: string[]) =>
  walkImportGraph({
    entries,
    readText,
    resolveBare: (specifier: string) => (isKitSpecifier(specifier) ? resolveEntry(specifier) : undefined),
    builtins: builtinModules,
    stopPackages: CONSUMER_STOP_PACKAGES,
  });

let summary = "";
if (mode === "explicit-env") {
  /** Public web Entry Point specifiers, written by `verify-package.mjs` from the Entry Point Manifest. */
  const specifiers: unknown = JSON.parse(readText(new URL("./entries.json", import.meta.url).href));
  if (!Array.isArray(specifiers) || specifiers.length === 0) {
    throw new Error("Deno consumer: entries.json lists no Entry Points");
  }
  const graph = walk(
    specifiers.map((specifier: string) => {
      const viaNpm = resolveEntry(`${NPM_PREFIX}${specifier}`);
      if (viaNpm === undefined) throw new Error(`Deno consumer: cannot resolve ${NPM_PREFIX}${specifier}`);
      const viaBare = resolveEntry(specifier);
      if (viaBare !== viaNpm) {
        throw new Error(`Deno consumer: ${NPM_PREFIX}${specifier} resolved to ${viaNpm}, but ${specifier} to ${viaBare}`);
      }
      return viaNpm;
    }),
  );
  if (graph.violations.length > 0) {
    throw new Error(
      `Deno consumer: web Entry Points reach built-ins:\n${graph.violations
        .map((violation) => `${violation.from} -> ${violation.specifier} [${violation.reason}]`)
        .join("\n")}`,
    );
  }
  const canary = walk([new URL("./canary/index.js", import.meta.url).href]);
  if (!canary.violations.some((violation) => violation.specifier === "node:fs")) {
    throw new Error("Deno consumer: canary leak not detected");
  }
  if (readEnv("OPENAI_API_KEY") !== undefined) {
    throw new Error(`${label}: --deny-env should hide OPENAI_API_KEY from readEnv`);
  }
  summary = `${specifiers.length} web Entry Points (npm: specifiers), ${graph.files.length} modules leak-free; `;
} else if (readEnv("OPENAI_API_KEY") !== CANARY_KEY) {
  throw new Error(`${label}: readEnv did not see OPENAI_API_KEY`);
}

const env = mode === "explicit-env" ? { OPENAI_API_KEY: CANARY_KEY } : undefined;
const handler = createChatHandler({ router: createSmokeRouter({ env }), store: memorySessionStore(), heartbeatMs: 0 });
const server = Deno.serve({ hostname: "127.0.0.1", port: 0, onListen() {} }, (request: Request) => handler(request));
try {
  const { port } = server.addr as Deno.NetAddr;
  await assertChatResponse(await fetch(`http://127.0.0.1:${port}/api/chat`, chatRequestInit()), label);
} finally {
  await server.shutdown();
}
let checks: string[] = [];
if (mode === "explicit-env") {
  ({ checks } = await runRuntimeSmoke({ label }));
  if (!attachmentDir || !attachmentId || !attachmentPrincipal) {
    throw new Error(`${label}: expected --attachment-dir, --attachment-id and --attachment-principal args`);
  }
  const expectedBytes = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
    0x89,
  ]);
  const fileStore = fileAttachmentStore({ directory: attachmentDir });
  const meta = await fileStore.stat(attachmentPrincipal, attachmentId);
  const foreign = await fileStore.stat("foreign-principal", attachmentId);
  if (
    !meta ||
    meta.name !== "pixel.png" ||
    meta.mimeType !== "image/png" ||
    meta.size !== expectedBytes.byteLength ||
    foreign !== null
  ) {
    throw new Error(`${label}: @pelen/kit/chat/fs read-only stat check failed`);
  }
  const stream = await fileStore.read(attachmentPrincipal, attachmentId);
  if (stream === null) {
    throw new Error(`${label}: @pelen/kit/chat/fs read-only stream missing`);
  }
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  if (
    bytes.byteLength !== expectedBytes.byteLength ||
    bytes.some((byte, index) => byte !== expectedBytes[index])
  ) {
    throw new Error(`${label}: @pelen/kit/chat/fs read-only payload mismatch`);
  }
  checks.push("chat/fs (read-only)");
}
console.log(`Deno consumer (${mode}): ${summary}Deno.serve round-trip${checks.length > 0 ? `; ${checks.join(", ")}` : ""}.`);
