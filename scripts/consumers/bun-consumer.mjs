// Bun-only Runtime consumer: run by `bun` (never Node — `verify-package.mjs`
// puts a failing `node` stub first on PATH) inside a consumer that installed
// the packed tarball. Walks every web Entry Point's import graph (no built-ins
// may be reachable), proves the walk catches the Node-leak canary, serves the
// smoke chat handler through `Bun.serve` on an ephemeral 127.0.0.1 port, then
// runs the shared Web-standard smoke checks.
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { builtinModules } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { fileAttachmentStore } from "@pelen/kit/chat/fs";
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
const attDir = await mkdtemp(join(tmpdir(), "pelen-bun-chat-fs-"));
try {
  const fileAttStore = fileAttachmentStore({ directory: attDir });
  const pngBytes = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
    0x89,
  ]);
  const stored = await fileAttStore.put("bun-user", {
    name: "pixel.png",
    mimeType: "image/png",
    bytes: pngBytes,
  });
  const meta = await fileAttStore.stat("bun-user", stored.id);
  const foreign = await fileAttStore.stat("other-user", stored.id);
  if (
    !meta ||
    meta.name !== "pixel.png" ||
    meta.mimeType !== "image/png" ||
    meta.size !== pngBytes.byteLength ||
    foreign !== null
  ) {
    throw new Error("Bun consumer: @pelen/kit/chat/fs stat check failed");
  }
  const stream = await fileAttStore.read("bun-user", stored.id);
  if (!stream) {
    throw new Error("Bun consumer: @pelen/kit/chat/fs read stream missing");
  }
  const readBytes = new Uint8Array(await new Response(stream).arrayBuffer());
  if (
    readBytes.byteLength !== pngBytes.byteLength ||
    readBytes.some((byte, index) => byte !== pngBytes[index])
  ) {
    throw new Error("Bun consumer: @pelen/kit/chat/fs read bytes mismatch");
  }
  const deleted = await fileAttStore.delete("bun-user", stored.id);
  if (!deleted || (await fileAttStore.stat("bun-user", stored.id)) !== null) {
    throw new Error("Bun consumer: @pelen/kit/chat/fs delete check failed");
  }
} finally {
  await rm(attDir, { recursive: true, force: true });
}
console.log(
  `Bun-only consumer: ${entries.length} web Entry Points, ${graph.files.length} modules leak-free; Bun.serve round-trip; ${[...checks, "chat/fs"].join(", ")}.`,
);
