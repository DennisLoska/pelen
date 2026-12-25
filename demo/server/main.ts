import { readFile, realpath, stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import type { Context } from "hono";
import { createApp } from "./app.ts";
import { untrustedHostResponse } from "./security/origin-guard.ts";
import { createRedactor } from "./security/redact.ts";

// Production entry (`start` script): serves /api/* plus the built app from dist/ on Bun, Deno or Node.
interface BunServerLike {
  port: number;
  stop?: (closeActiveConnections?: boolean) => void;
}
interface BunLike {
  serve(o: {
    hostname: string;
    port: number;
    idleTimeout?: number;
    fetch: (req: Request) => Response | Promise<Response>;
  }): BunServerLike;
}
interface DenoServerLike {
  shutdown?: () => Promise<void>;
}
interface DenoLike {
  serve(
    o: { hostname: string; port: number; onListen?: (a: { port: number }) => void },
    h: (req: Request) => Response | Promise<Response>,
  ): DenoServerLike;
}
const g = globalThis as unknown as { Bun?: BunLike; Deno?: DenoLike };

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

const distDir = resolve(import.meta.dirname, "../dist");
const distPrefix = distDir.endsWith(sep) ? distDir : `${distDir}${sep}`;
const assetsPrefix = `${resolve(distDir, "assets")}${sep}`;

async function readConfinedFile(candidate: string): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  const resolved = resolve(candidate);
  if (resolved !== distDir && !resolved.startsWith(distPrefix)) return null;
  let realDist: string;
  let realTarget: string;
  try {
    realDist = await realpath(distDir);
    realTarget = await realpath(resolved);
  } catch {
    return null;
  }
  const realPrefix = realDist.endsWith(sep) ? realDist : `${realDist}${sep}`;
  if (realTarget !== realDist && !realTarget.startsWith(realPrefix)) return null;
  let info;
  try {
    info = await stat(realTarget);
  } catch {
    return null;
  }
  if (!info.isFile()) return null;
  const bytes = await readFile(realTarget);
  const contentType = CONTENT_TYPES[extname(realTarget).toLowerCase()] ?? "application/octet-stream";
  return { bytes, contentType };
}

function parseSingleByteRange(
  rangeHeader: string,
  totalLength: number,
): { start: number; end: number } | "unsatisfiable" | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) return null;
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return null;
  if (totalLength <= 0) return "unsatisfiable";
  if (!rawStart) {
    const suffix = Number.parseInt(rawEnd!, 10);
    if (!Number.isFinite(suffix) || suffix <= 0) return "unsatisfiable";
    return { start: Math.max(0, totalLength - suffix), end: totalLength - 1 };
  }
  const start = Number.parseInt(rawStart, 10);
  if (!Number.isFinite(start) || start < 0 || start >= totalLength) return "unsatisfiable";
  const parsedEnd = rawEnd ? Number.parseInt(rawEnd, 10) : totalLength - 1;
  if (!Number.isFinite(parsedEnd) || parsedEnd < start) return "unsatisfiable";
  return { start, end: Math.min(totalLength - 1, parsedEnd) };
}

function buildStaticResponse(
  file: { bytes: Uint8Array; contentType: string },
  method: string,
  cacheControl: string,
  rangeHeader?: string | null,
): Response {
  const total = file.bytes.byteLength;
  const headers = new Headers({
    "Content-Type": file.contentType,
    "Accept-Ranges": "bytes",
    "Cache-Control": cacheControl,
    "X-Content-Type-Options": "nosniff",
  });

  if (method === "GET" && rangeHeader) {
    const parsed = parseSingleByteRange(rangeHeader, total);
    if (parsed === "unsatisfiable") {
      headers.set("Content-Range", `bytes */${total}`);
      return new Response(null, { status: 416, headers });
    }
    if (parsed !== null) {
      const slice = file.bytes.subarray(parsed.start, parsed.end + 1);
      headers.set("Content-Range", `bytes ${parsed.start}-${parsed.end}/${total}`);
      headers.set("Content-Length", String(slice.byteLength));
      if (method === "HEAD") {
        return new Response(null, { status: 206, headers });
      }
      const body = new Uint8Array(slice.byteLength);
      body.set(slice);
      return new Response(body, { status: 206, headers });
    }
  }

  headers.set("Content-Length", String(total));
  if (method === "HEAD") {
    return new Response(null, { status: 200, headers });
  }
  const body = new Uint8Array(total);
  body.set(file.bytes);
  return new Response(body, { status: 200, headers });
}

async function handleStatic(c: Context): Promise<Response> {
  const reqPath = c.req.path;
  if (reqPath === "/api" || reqPath.startsWith("/api/")) {
    return c.notFound();
  }
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(reqPath);
  } catch {
    return c.text("Bad Request", 400);
  }
  if (decodedPath.includes("\0")) {
    return c.text("Bad Request", 400);
  }
  const relPath = decodedPath.replace(/^\/+/, "");
  const candidate = resolve(distDir, relPath || "index.html");
  if (candidate !== distDir && !candidate.startsWith(distPrefix)) {
    return c.text("Forbidden", 403);
  }

  const direct = await readConfinedFile(candidate);
  if (direct) {
    const cacheControl = candidate.startsWith(assetsPrefix) ? "public, max-age=31536000, immutable" : "no-cache";
    return buildStaticResponse(direct, c.req.method, cacheControl, c.req.header("range"));
  }

  const indexFile = await readConfinedFile(resolve(distDir, "index.html"));
  if (indexFile) {
    return buildStaticResponse(indexFile, c.req.method, "no-cache");
  }
  return c.notFound();
}

// A listen address has no brackets, unlike the same address in a URL.
const hostname = (process.env.DEMO_HOST?.trim() || process.env.HOST?.trim() || "127.0.0.1").replace(/^\[|\]$/g, "");
const urlHostname = hostname.includes(":") ? `[${hostname}]` : hostname;
const port = Number(process.env.DEMO_PORT?.trim() || process.env.PORT?.trim() || "4173");
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  throw new Error("DEMO_PORT/PORT must be an integer from 0 to 65535");
}

const redactor = createRedactor(process.env);
const { app, allowsHost, close } = await createApp(process.env);
const announce = (actual: number) => redactor.logInfo(`pelenloth listening on http://${urlHostname}:${actual}`);

app.on(["GET", "HEAD"], "*", (c) => (allowsHost(c.req.raw) ? handleStatic(c) : untrustedHostResponse()));

const SHUTDOWN_TIMEOUT_MS = 2_000;
let stopServer: (() => void | Promise<void>) | undefined;
let shuttingDown = false;

function registerShutdown() {
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.resolve().then(() => stopServer?.()),
        new Promise<void>((resolveTimeout) => {
          timer = setTimeout(resolveTimeout, SHUTDOWN_TIMEOUT_MS);
          timer.unref?.();
        }),
      ]);
    } catch (err) {
      redactor.logError("pelen:shutdown", err);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      close();
    }
    process.exit(0);
  };
  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());
}

registerShutdown();

try {
  if (g.Bun) {
    // Bun's 10-second default idle timeout expires before the 15-second chat SSE heartbeat.
    const server = g.Bun.serve({ hostname, port, idleTimeout: 60, fetch: app.fetch });
    stopServer = () => server.stop?.(true);
    announce(server.port);
  } else if (g.Deno) {
    const server = g.Deno.serve({ hostname, port, onListen: ({ port: actual }) => announce(actual) }, app.fetch);
    stopServer = () => server.shutdown?.();
  } else {
    const { serve } = await import("@hono/node-server");
    const server = serve({ fetch: app.fetch, hostname, port }, (info) => announce(info.port));
    server.on("error", (err) => {
      redactor.logError("pelen:server", err);
      close();
      if (!shuttingDown) {
        process.exit(1);
      }
    });
    const nodeServer = server as typeof server & {
      closeIdleConnections?: () => void;
      closeAllConnections?: () => void;
    };
    stopServer = () =>
      new Promise<void>((resolveClose) => {
        nodeServer.close(() => resolveClose());
        nodeServer.closeIdleConnections?.();
        nodeServer.closeAllConnections?.();
      });
  }
} catch (err) {
  close();
  throw err;
}
