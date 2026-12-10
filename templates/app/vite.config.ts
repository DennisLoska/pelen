import devServer from "@hono/vite-dev-server";
import tailwindcss from "@tailwindcss/vite";
import { THEME_INLINE_SCRIPT } from "@pelen/kit/themes";
import { defineConfig, loadEnv, type Plugin } from "vite";
import solid from "vite-plugin-solid";

const prepaint: Plugin = {
  name: "pelen-prepaint",
  transformIndexHtml: (html) => html.replace("<!--pelen-prepaint-->", `<script>${THEME_INLINE_SCRIPT}</script>`),
};

export default defineConfig(({ mode }) => {
  // Server-side only: expose .env values to the dev API server (server/dev.ts) via process.env.
  // Never inline them into the client bundle and never prefix secrets with VITE_ (that ships them to the browser).
  for (const [key, value] of Object.entries(loadEnv(mode, process.cwd(), ""))) {
    if (process.env[key] === undefined) process.env[key] = value;
  }
  return {
    // @hono/vite-dev-server serves /api/* from server/dev.ts; everything else is the Vite app.
    plugins: [solid(), tailwindcss(), devServer({ entry: "server/dev.ts", exclude: [/^(?!\/api\/).*/] }), prepaint],
    resolve: { dedupe: ["solid-js", "@kobalte/core"] },
    // Loopback only. Vite's Host header check also blocks DNS-rebinding requests in dev.
    server: { host: "127.0.0.1" },
    build: { outDir: "dist" },
  };
});
