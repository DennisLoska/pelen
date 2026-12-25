import type { IncomingMessage } from "node:http";
import devServer from "@hono/vite-dev-server";
import tailwindcss from "@tailwindcss/vite";
import { THEME_INLINE_SCRIPT } from "@pelen/kit/themes";
import { defineConfig, loadEnv, type Plugin } from "vite";
import solid from "vite-plugin-solid";
import { readPreloadedDotenv, syncDotenv } from "./server/dev-env.ts";
import {
  buildOriginGuardConfig,
  createDemoOriginGuard,
  FUNNEL_HEADER,
  type OriginGuardConfig,
  UNTRUSTED_HOST_HEADERS,
  UNTRUSTED_HOST_MESSAGE,
} from "./server/security/origin-guard.ts";
import { detectTailscaleHosts } from "./server/security/tailscale.ts";

const prepaint: Plugin = {
  name: "pelen-prepaint",
  transformIndexHtml: (html) => html.replace("<!--pelen-prepaint-->", `<script>${THEME_INLINE_SCRIPT}</script>`),
};

const UNTRUSTED_UPGRADE_RESPONSE = [
  "HTTP/1.1 403 Forbidden",
  `Content-Type: ${UNTRUSTED_HOST_HEADERS["Content-Type"]}`,
  `X-Content-Type-Options: ${UNTRUSTED_HOST_HEADERS["X-Content-Type-Options"]}`,
  `Cache-Control: ${UNTRUSTED_HOST_HEADERS["Cache-Control"]}`,
  `Content-Length: ${Buffer.byteLength(UNTRUSTED_HOST_MESSAGE)}`,
  "Connection: close",
  "",
  UNTRUSTED_HOST_MESSAGE,
].join("\r\n");

/** Enforce the same Host and Funnel rules as the production server on Vite dev HTTP and WebSocket upgrades. */
function createOriginGuardPlugin(config: OriginGuardConfig): Plugin {
  const guard = createDemoOriginGuard(config);
  const allowsNodeRequest = (req: IncomingMessage): boolean => {
    const host = req.headers.host;
    if (typeof host !== "string" || host.length === 0) return false;
    const path = req.url?.startsWith("/") ? req.url : "/";
    try {
      const headers = new Headers({ host });
      const funnel = req.headers[FUNNEL_HEADER];
      if (funnel !== undefined) {
        headers.set(FUNNEL_HEADER, Array.isArray(funnel) ? funnel.join(",") : funnel);
      }
      return guard.allowsHost(new Request(`http://${host}${path}`, { headers }));
    } catch {
      return false;
    }
  };

  return {
    name: "pelenloth-origin-guard",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (allowsNodeRequest(req)) return next();
        res.writeHead(403, UNTRUSTED_HOST_HEADERS).end(UNTRUSTED_HOST_MESSAGE);
      });
      server.httpServer?.prependListener("upgrade", (req, socket) => {
        if (allowsNodeRequest(req)) return;
        socket.end(UNTRUSTED_UPGRADE_RESPONSE);
        socket.destroy();
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  // Server-side only: expose .env values to the dev API server (server/dev.ts) via process.env.
  // Values stay server-side and are never inlined into browser output.
  // Re-runs when Vite restarts after a .env edit: added, rotated and removed keys apply; shell variables win.
  const root = import.meta.dirname;
  syncDotenv(process.env, () => loadEnv(mode, root, ""), { preloaded: () => readPreloadedDotenv(mode, root) });
  const originGuard = buildOriginGuardConfig(process.env, detectTailscaleHosts(process.env));
  const host = (process.env.DEMO_HOST?.trim() || "127.0.0.1").replace(/^\[|\]$/g, "");
  return {
    // @hono/vite-dev-server serves /api/* from server/dev.ts; everything else is the Vite app.
    plugins: [
      createOriginGuardPlugin(originGuard),
      solid(),
      tailwindcss(),
      devServer({ entry: "server/dev.ts", exclude: [/^(?!\/api\/).*/] }),
      prepaint,
    ],
    resolve: { dedupe: ["solid-js", "@kobalte/core"] },
    // Loopback by default. Vite's Host header check blocks DNS-rebinding requests in dev.
    server: {
      host,
      cors: false,
      ...(originGuard.viteAllowedHosts !== undefined ? { allowedHosts: originGuard.viteAllowedHosts } : {}),
    },
    build: {
      outDir: "dist",
      // Keep the kit's single JSX entry separate from its shared UI dependencies.
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              { name: "ui-runtime", test: /node_modules\/(solid-js|@kobalte|@floating-ui|tailwind-merge)\// },
              { name: "pelen-client", test: /node_modules\/(@trpc|@pelen\/kit\/dist\/(chat|eval|rpc))\// },
            ],
          },
        },
      },
    },
  };
});
