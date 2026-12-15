import devServer from "@hono/vite-dev-server";
import tailwindcss from "@tailwindcss/vite";
import { THEME_INLINE_SCRIPT } from "@pelen/kit/themes";
import { defineConfig, loadEnv, type Plugin } from "vite";
import solid from "vite-plugin-solid";
import { readPreloadedDotenv, syncDotenv } from "./server/dev-env.ts";
import { buildOriginGuardConfig } from "./server/security/origin-guard.ts";

const prepaint: Plugin = {
  name: "pelen-prepaint",
  transformIndexHtml: (html) => html.replace("<!--pelen-prepaint-->", `<script>${THEME_INLINE_SCRIPT}</script>`),
};

export default defineConfig(({ mode }) => {
  // Server-side only: expose .env values to the dev API server (server/dev.ts) via process.env.
  // Values stay server-side and are never inlined into browser output.
  // Re-runs when Vite restarts after a .env edit: added, rotated and removed keys apply; shell variables win.
  const root = import.meta.dirname;
  syncDotenv(process.env, () => loadEnv(mode, root, ""), { preloaded: () => readPreloadedDotenv(mode, root) });
  const { viteAllowedHosts } = buildOriginGuardConfig(process.env);
  const host = process.env.DEMO_HOST?.trim() || "127.0.0.1";
  return {
    // @hono/vite-dev-server serves /api/* from server/dev.ts; everything else is the Vite app.
    plugins: [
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
