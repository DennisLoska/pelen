import { createApp } from "./app.ts";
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

const hostname = process.env.DEMO_HOST?.trim() || process.env.HOST?.trim() || "127.0.0.1";
const port = Number(process.env.DEMO_PORT?.trim() || process.env.PORT?.trim() || "4173");
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  throw new Error("DEMO_PORT/PORT must be an integer from 0 to 65535");
}

const redactor = createRedactor(process.env);
const { app, close } = await createApp(process.env);
const announce = (actual: number) => redactor.logInfo(`pelenloth listening on http://${hostname}:${actual}`);

let stopServer: (() => void | Promise<void>) | undefined;
let shuttingDown = false;

function registerShutdown() {
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    try {
      await stopServer?.();
    } finally {
      close();
    }
    process.exit(0);
  };
  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());
}

registerShutdown();

if (g.Bun) {
  const { serveStatic } = await import("hono/bun");
  app.use("/*", serveStatic({ root: "./dist" }));
  app.get("*", serveStatic({ path: "./dist/index.html" }));
  // Bun's 10-second default idle timeout expires before the 15-second chat SSE heartbeat.
  const server = g.Bun.serve({ hostname, port, idleTimeout: 60, fetch: app.fetch });
  stopServer = () => server.stop?.();
  announce(server.port);
} else if (g.Deno) {
  const { serveStatic } = await import("hono/deno");
  app.use("/*", serveStatic({ root: "./dist" }));
  app.get("*", serveStatic({ path: "./dist/index.html" }));
  const server = g.Deno.serve({ hostname, port, onListen: ({ port: actual }) => announce(actual) }, app.fetch);
  stopServer = () => server.shutdown?.();
} else {
  const { serve } = await import("@hono/node-server");
  const { serveStatic } = await import("@hono/node-server/serve-static");
  app.use("/*", serveStatic({ root: "./dist" }));
  app.get("*", serveStatic({ path: "./dist/index.html" }));
  const server = serve({ fetch: app.fetch, hostname, port }, (info) => announce(info.port));
  stopServer = () => new Promise<void>((resolve) => server.close(() => resolve()));
}
