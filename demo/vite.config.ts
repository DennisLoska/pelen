import devServer from "@hono/vite-dev-server";
import tailwindcss from "@tailwindcss/vite";
import { THEME_INLINE_SCRIPT } from "@pelen/kit/themes";
import { defineConfig, type Plugin } from "vite";
import solid from "vite-plugin-solid";

const prepaint: Plugin = {
  name: "pelen-prepaint",
  transformIndexHtml: html => html.replace("<!--pelen-prepaint-->", `<script>${THEME_INLINE_SCRIPT}</script>`),
};

export function resolveDemoServerConfig(env: Record<string, string | undefined>): {
  host: string;
  cors: false;
  allowedHosts?: string[];
} {
  const host = env.DEMO_HOST?.trim() || "127.0.0.1";
  const allowedHosts = env.DEMO_ALLOWED_HOSTS
    ?.split(",")
    .map(entry => entry.trim())
    .filter(Boolean);

  return allowedHosts && allowedHosts.length > 0
    ? { host, cors: false, allowedHosts }
    : { host, cors: false };
}

export default defineConfig({
  plugins: [solid(), tailwindcss(), devServer({ entry: "server/index.ts", exclude: [/^(?!\/api\/).*/] }), prepaint],
  resolve: { dedupe: ["solid-js", "@kobalte/core"] },
  server: resolveDemoServerConfig(process.env),
  build: { outDir: "dist" },
});
