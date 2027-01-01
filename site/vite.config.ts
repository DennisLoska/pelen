import { existsSync, readFileSync } from "node:fs";
import { extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { themeInlineScript } from "@pelen/kit/themes";
import { defineConfig, type Plugin } from "vite";
import solid from "vite-plugin-solid";
import { SITE_THEME_OPTIONS } from "./src/lib/site-theme.js";

const siteDir = fileURLToPath(new URL("./", import.meta.url));
const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  version: string;
};

/** Injects the FOUC-free theme script into `<head>` before first paint. */
const prepaint: Plugin = {
  name: "pelen-prepaint",
  transformIndexHtml: (html) =>
    html.replace("<!--pelen-prepaint-->", `<script>${themeInlineScript(SITE_THEME_OPTIONS)}</script>`),
};

/**
 * Dev-only: serves the raw Markdown / llms files that `scripts/site-postbuild.mjs`
 * publishes in production, so "Copy Markdown", "LLM view", and skill downloads work in `site:dev`.
 */
const rawDocsDevServer: Plugin = {
  name: "pelen-raw-docs-dev",
  apply: "serve",
  configureServer(server) {
    const base = server.config.base;
    server.middlewares.use(async (req, res, next) => {
      const url = req.url?.split("?")[0] ?? "";
      if (!url.startsWith(base)) return next();
      const path = url.slice(base.length);
      let body: string | undefined;
      const apiDoc = /^docs\/api\/([\w-]+)\.md$/.exec(path);
      const component = /^docs\/components\/([\w-]+)\.md$/.exec(path);
      const doc = /^docs\/([\w-]+)\.md$/.exec(path);
      const skill = /^skills\/([\w-]+)\.md$/.exec(path);
      const read = (file: string) => (existsSync(file) ? readFileSync(file, "utf8") : undefined);
      if (apiDoc) body = read(resolve(siteDir, "generated/docs/api", `${apiDoc[1]}.md`));
      else if (component) body = read(resolve(siteDir, "generated/docs/components", `${component[1]}.md`));
      else if (doc) body = read(resolve(siteDir, "content", `${doc[1]}.md`));
      else if (path === "llms.txt" || path === "llms-full.txt") body = read(resolve(siteDir, "generated", path));
      else if (skill) {
        const { PELEN_SKILLS } = await import("@pelen/kit/skills");
        body =
          skill[1] === "pelen-skills"
            ? PELEN_SKILLS.map((s) => s.content.trim()).join("\n\n---\n\n")
            : PELEN_SKILLS.find((s) => s.name === skill[1])?.content;
      }
      if (body === undefined) return next();
      res.setHeader("Content-Type", `${extname(path) === ".md" ? "text/markdown" : "text/plain"}; charset=utf-8`);
      res.end(body);
    });
  },
};

const base = (process.env.PELEN_BASE ?? "/") || "/";
const siteUrl = (process.env.PELEN_SITE_URL || "https://pelen.dev/").replace(/\/+$/, "") + "/";

export default defineConfig({
  root: siteDir,
  base,
  define: {
    __PELEN_VERSION__: JSON.stringify(pkg.version),
    __PELEN_SITE_URL__: JSON.stringify(siteUrl),
  },
  plugins: [solid(), tailwindcss(), prepaint, rawDocsDevServer],
  resolve: {
    // Public `@pelen/kit/*` specifiers resolve to the built package, never to ../src.
    alias: [
      { find: /^@pelen\/kit\/ui$/, replacement: `${dist}ui/index.jsx` },
      { find: /^@pelen\/kit\/ui\/tailwind\.css$/, replacement: `${dist}ui/tailwind.css` },
      { find: /^@pelen\/kit\/themes\/(themes|tailwind)\.css$/, replacement: `${dist}themes/$1.css` },
      { find: /^@pelen\/kit\/(ai|themes|chat|system|eval|media|rpc|skills|testing)$/, replacement: `${dist}$1/index.js` },
      { find: /^@pelen\/kit\/ai\/fs$/, replacement: `${dist}ai/fs/index.js` },
      { find: /^@pelen\/kit\/eval\/fs$/, replacement: `${dist}eval/fs/index.js` },
      { find: /^@pelen\/kit\/system\/native$/, replacement: `${dist}system/native/index.js` },
      { find: /^@pelen\/kit\/(chat|system|eval|rpc)\/server$/, replacement: `${dist}$1/server/index.js` },
    ],
    dedupe: ["solid-js", "@kobalte/core"],
  },
  build: { outDir: "dist", emptyOutDir: true, chunkSizeWarningLimit: 1200 },
});
