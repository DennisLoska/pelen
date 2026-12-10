// Deno Runtime consumer: run by `deno run` inside a consumer that installed
// the packed tarball with npm (`deno.json` sets `nodeModulesDir: "manual"`, so
// `@pelen/kit/*` resolves from `node_modules`). `verify-package.mjs` runs it
// twice with write/run/ffi/sys denied and network limited to 127.0.0.1:
//
// - `--mode=explicit-env` under `--deny-env`: walks every web Entry Point's
//   import graph (no built-ins may be reachable), proves the walk catches the
//   Node-leak canary, proves `readEnv` sees no environment, then serves the
//   smoke chat handler with an explicit Env Source through `Deno.serve` and
//   runs the shared Web-standard smoke checks.
// - `--mode=detected-env` under `--allow-env=OPENAI_API_KEY`: proves `readEnv`
//   detects the key from `Deno.env`, then serves the chat handler with no
//   explicit Env Source (the router reads the key itself).
import { readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { fileURLToPath } from "node:url";
import { readEnv } from "@pelen/kit/ai";
import { CANARY_KEY } from "./canary.mjs";
import { resolveExportTarget, walkImportGraph } from "./import-graph.mjs";
import { assertChatResponse, chatRequestInit, createSmokeChatHandler, runRuntimeSmoke } from "./runtime-smoke.mjs";
import { CONSUMER_STOP_PACKAGES } from "./smoke-protocol.mjs";

if (typeof Deno === "undefined") throw new Error("Deno consumer: must run under deno");

const MODES = ["explicit-env", "detected-env"] as const;
type Mode = (typeof MODES)[number];
const modeArg = Deno.args.find((arg) => arg.startsWith("--mode="))?.slice("--mode=".length);
if (!MODES.includes(modeArg as Mode)) throw new Error(`Deno consumer: expected --mode=${MODES.join("|")}, got ${modeArg}`);
const mode = modeArg as Mode;
const label = `deno ${mode}`;

const pkgUrl = new URL("./node_modules/@pelen/kit/package.json", import.meta.url);
const pkg = JSON.parse(readFileSync(pkgUrl, "utf8"));

/** Resolves a public `@pelen/kit` specifier to a file: URL (Deno first, then the package `exports`). */
function resolveEntry(specifier: string): string | undefined {
  try {
    const viaRuntime = import.meta.resolve(specifier);
    if (viaRuntime.startsWith("file:")) return viaRuntime;
  } catch {
    // fall back to the package exports below
  }
  const subpath = specifier === "@pelen/kit" ? "." : `./${specifier.slice("@pelen/kit/".length)}`;
  const target = resolveExportTarget(pkg.exports, subpath, ["deno", "import", "default"]);
  return target === undefined ? undefined : new URL(target, pkgUrl).href;
}

const walk = (entries: string[]) =>
  walkImportGraph({
    entries,
    readText: (url: string) => readFileSync(fileURLToPath(url), "utf8"),
    resolveBare: (specifier: string) => (specifier.startsWith("@pelen/kit") ? resolveEntry(specifier) : undefined),
    builtins: builtinModules,
    stopPackages: CONSUMER_STOP_PACKAGES,
  });

let summary = "";
if (mode === "explicit-env") {
  /** Public web Entry Point specifiers, written by `verify-package.mjs` from the Entry Point Manifest. */
  const specifiers: unknown = JSON.parse(readFileSync(new URL("./entries.json", import.meta.url), "utf8"));
  if (!Array.isArray(specifiers) || specifiers.length === 0) {
    throw new Error("Deno consumer: entries.json lists no Entry Points");
  }
  const graph = walk(
    specifiers.map((specifier: string) => {
      const url = resolveEntry(specifier);
      if (url === undefined) throw new Error(`Deno consumer: cannot resolve ${specifier}`);
      return url;
    }),
  );
  if (graph.violations.length > 0) {
    throw new Error(
      `Deno consumer: web Entry Points reach built-ins:\n${graph.violations
        .map((violation: { from: string; specifier: string; reason: string }) =>
          `${violation.from} -> ${violation.specifier} [${violation.reason}]`,
        )
        .join("\n")}`,
    );
  }
  const canary = walk([new URL("./canary/index.js", import.meta.url).href]);
  if (!canary.violations.some((violation: { specifier: string }) => violation.specifier === "node:fs")) {
    throw new Error("Deno consumer: canary leak not detected");
  }
  if (readEnv("OPENAI_API_KEY") !== undefined) {
    throw new Error(`${label}: --deny-env should hide OPENAI_API_KEY from readEnv`);
  }
  summary = `${specifiers.length} web Entry Points, ${graph.files.length} modules leak-free; `;
} else if (readEnv("OPENAI_API_KEY") !== CANARY_KEY) {
  throw new Error(`${label}: readEnv did not see OPENAI_API_KEY`);
}

const env = mode === "explicit-env" ? { OPENAI_API_KEY: CANARY_KEY } : undefined;
const handler = createSmokeChatHandler({ env });
const server = Deno.serve({ hostname: "127.0.0.1", port: 0, onListen() {} }, (request: Request) => handler(request));
try {
  const { port } = server.addr as Deno.NetAddr;
  await assertChatResponse(await fetch(`http://127.0.0.1:${port}/api/chat`, chatRequestInit()), label);
} finally {
  await server.shutdown();
}
let checks: string[] = [];
if (mode === "explicit-env") ({ checks } = await runRuntimeSmoke({ label }));
console.log(`Deno consumer (${mode}): ${summary}Deno.serve round-trip${checks.length > 0 ? `; ${checks.join(", ")}` : ""}.`);
