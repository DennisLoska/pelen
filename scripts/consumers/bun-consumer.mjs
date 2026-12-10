// Bun-only Runtime consumer: run by `bun` (never Node — `verify-package.mjs`
// puts a failing `node` stub first on PATH) inside a consumer that installed
// the packed tarball. Walks every web Entry Point's import graph (no built-ins
// may be reachable), proves the walk catches the Node-leak canary, serves the
// smoke chat handler through `Bun.serve` on an ephemeral 127.0.0.1 port, then
// runs the shared Web-standard smoke checks.
import { readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CANARY_KEY } from "./canary.mjs";
import { walkImportGraph } from "./import-graph.mjs";
import { assertChatResponse, chatRequestInit, createSmokeChatHandler, runRuntimeSmoke } from "./runtime-smoke.mjs";
import { CONSUMER_STOP_PACKAGES } from "./smoke-protocol.mjs";

if (typeof Bun === "undefined") throw new Error("Bun consumer: must run under bun");

/** Public web Entry Point specifiers, written by `verify-package.mjs` from the Entry Point Manifest. */
const entries = JSON.parse(readFileSync(new URL("./entries.json", import.meta.url), "utf8"));
if (!Array.isArray(entries) || entries.length === 0) throw new Error("Bun consumer: entries.json lists no Entry Points");

// Bun may return a path or a file: URL from import.meta.resolve; normalize to URLs.
const resolveUrl = (specifier) => {
  const resolved = import.meta.resolve(specifier);
  return resolved.startsWith("file:") ? resolved : pathToFileURL(resolved).href;
};
const walk = (entryUrls) =>
  walkImportGraph({
    entries: entryUrls,
    readText: (url) => readFileSync(fileURLToPath(url), "utf8"),
    resolveBare: (specifier) => (specifier.startsWith("@pelen/kit") ? resolveUrl(specifier) : undefined),
    builtins: builtinModules,
    stopPackages: CONSUMER_STOP_PACKAGES,
  });

const graph = walk(entries.map(resolveUrl));
if (graph.violations.length > 0) {
  throw new Error(
    `Bun consumer: web Entry Points reach built-ins:\n${graph.violations
      .map((violation) => `${violation.from} -> ${violation.specifier} [${violation.reason}]`)
      .join("\n")}`,
  );
}
const canary = walk([new URL("./canary/index.js", import.meta.url).href]);
if (!canary.violations.some((violation) => violation.specifier === "node:fs")) {
  throw new Error("Bun consumer: canary leak not detected");
}

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: createSmokeChatHandler({ env: { OPENAI_API_KEY: CANARY_KEY } }),
});
try {
  await assertChatResponse(await fetch(`http://127.0.0.1:${server.port}/api/chat`, chatRequestInit()), "bun");
} finally {
  await server.stop(true);
}
const { checks } = await runRuntimeSmoke({ label: "bun" });
console.log(
  `Bun-only consumer: ${entries.length} web Entry Points, ${graph.files.length} modules leak-free; Bun.serve round-trip; ${checks.join(", ")}.`,
);
