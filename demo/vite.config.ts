import devServer from "@hono/vite-dev-server";
import tailwindcss from "@tailwindcss/vite";
import { THEME_INLINE_SCRIPT } from "@pelen/kit/themes";
import { defineConfig, loadEnv, type Plugin } from "vite";
import solid from "vite-plugin-solid";
import { readPreloadedDotenv, syncDotenv } from "./server/dev-env.ts";
import {
  buildOriginGuardConfig,
  FUNNEL_HEADER,
  UNTRUSTED_HOST_HEADERS,
  UNTRUSTED_HOST_MESSAGE,
} from "./server/security/origin-guard.ts";
import { detectTailscaleHosts } from "./server/security/tailscale.ts";

const prepaint: Plugin = {
  name: "pelen-prepaint",
  transformIndexHtml: (html) => html.replace("<!--pelen-prepaint-->", `<script>${THEME_INLINE_SCRIPT}</script>`),
};

/** Funnel requests carry the trusted name of this machine, so Vite's Host check alone would let them in. */
const rejectFunnel: Plugin = {
  name: "pelenloth-reject-funnel",
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      if (req.headers[FUNNEL_HEADER] === undefined) return next();
      res.writeHead(403, UNTRUSTED_HOST_HEADERS).end(UNTRUSTED_HOST_MESSAGE);
    });
  },
};

export default defineConfig(({ mode }) => {
  // Server-side only: expose .env values to the dev API server (server/dev.ts) via process.env.
  // Values stay server-side and are never inlined into browser output.
  // Re-runs when Vite restarts after a .env edit: added, rotated and removed keys apply; shell variables win.
  const root = import.meta.dirname;
  syncDotenv(process.env, () => loadEnv(mode, root, ""), { preloaded: () => readPreloadedDotenv(mode, root) });
  const { viteAllowedHosts } = buildOriginGuardConfig(process.env, detectTailscaleHosts(process.env));
  const host = (process.env.DEMO_HOST?.trim() || "127.0.0.1").replace(/^\[|\]$/g, "");
  return {
    // @hono/vite-dev-server serves /api/* from server/dev.ts; everything else is the Vite app.
    plugins: [
      rejectFunnel,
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
      ...(viteAllowedHosts !== undefined ? { allowedHosts: viteAllowedHosts } : {}),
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
