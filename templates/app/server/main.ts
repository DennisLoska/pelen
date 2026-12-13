import { createApp } from "./app.ts";

// Production entry (`start` script): serves /api/* plus the built app from dist/ on Node, Bun or Deno.
interface BunLike {
  serve(o: {
    hostname: string;
    port: number;
    idleTimeout?: number;
    fetch: (req: Request) => Response | Promise<Response>;
  }): { port: number };
}
interface DenoLike {
  serve(
    o: { hostname: string; port: number; onListen?: (a: { port: number }) => void },
    h: (req: Request) => Response | Promise<Response>,
  ): unknown;
}
const g = globalThis as unknown as { Bun?: BunLike; Deno?: DenoLike };

const hostname = process.env.HOST?.trim() || "127.0.0.1";
const port = Number(process.env.PORT?.trim() || "3000");
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("PORT must be an integer from 0 to 65535");
const app = createApp(process.env);
const announce = (actual: number) => console.log(`pelen app listening on http://${hostname}:${actual}`);

if (g.Bun) {
  const { serveStatic } = await import("hono/bun");
  app.use("/*", serveStatic({ root: "./dist" }));
  app.get("*", serveStatic({ path: "./dist/index.html" }));
  // Bun's 10-second default idle timeout expires before the 15-second chat SSE heartbeat.
  announce(g.Bun.serve({ hostname, port, idleTimeout: 30, fetch: app.fetch }).port);
} else if (g.Deno) {
  const { serveStatic } = await import("hono/deno");
  app.use("/*", serveStatic({ root: "./dist" }));
  app.get("*", serveStatic({ path: "./dist/index.html" }));
  g.Deno.serve({ hostname, port, onListen: ({ port: actual }) => announce(actual) }, app.fetch);
} else {
  const { serve } = await import("@hono/node-server");
  const { serveStatic } = await import("@hono/node-server/serve-static");
  app.use("/*", serveStatic({ root: "./dist" }));
  app.get("*", serveStatic({ path: "./dist/index.html" }));
  serve({ fetch: app.fetch, hostname, port }, (info) => announce(info.port));
}
