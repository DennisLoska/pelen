// @ts-check
// Post-processes `vite build site` output for Cloudflare Pages (pelen.dev):
//   - publishes llms.txt / llms-full.txt, raw docs Markdown (incl. generated component and API Reference pages),
//     and downloadable skills
//   - writes flat `<route>.html` copies with route-specific canonical metadata and noindex for 404.html
//   - emits Cloudflare Pages _headers, robots.txt, and sitemap.xml
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { NOT_FOUND_TITLE, resolveRouteTitle } from "../site/src/lib/route-titles.mjs";
import { DEFAULT_SITE_URL } from "./extract-api.mjs";
import {
  apiRoutes,
  buildCloudflareHeaders,
  buildRobotsTxt,
  buildSitemapXml,
  copyMarkdownTree,
  siteRoutes,
  writeRouteHtmlFiles,
} from "./lib/site-docs.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const contentDir = resolve(repoRoot, "site/content");
const generatedDir = resolve(repoRoot, "site/generated");
const distDir = resolve(repoRoot, "site/dist");
const siteUrl = process.env.PELEN_SITE_URL || DEFAULT_SITE_URL;

/**
 * @param {string} from
 * @param {string} to
 */
function copy(from, to) {
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
}

/**
 * @param {string} directory
 * @returns {string[]}
 */
function markdownFiles(directory) {
  return existsSync(directory) ? readdirSync(directory).filter((name) => name.endsWith(".md")) : [];
}

const indexHtml = resolve(distDir, "index.html");
if (!existsSync(indexHtml)) {
  console.error("site-postbuild: site/dist/index.html is missing. Run `vite build site` first.");
  process.exit(1);
}
if (!existsSync(resolve(generatedDir, "llms.txt"))) {
  console.error("site-postbuild: site/generated/ is missing. Run `node scripts/extract-api.mjs` first.");
  process.exit(1);
}
const apiIndexFile = resolve(generatedDir, "api-reference.json");
if (!existsSync(apiIndexFile)) {
  console.error("site-postbuild: site/generated/api-reference.json is missing. Run `node scripts/extract-api.mjs` first.");
  process.exit(1);
}

// LLM-friendly files.
for (const name of ["llms.txt", "llms-full.txt"]) {
  copy(resolve(generatedDir, name), resolve(distDir, name));
}

// Raw docs Markdown for "Copy Markdown" / "LLM view".
for (const name of markdownFiles(contentDir)) {
  copy(resolve(contentDir, name), resolve(distDir, "docs", name));
}
copyMarkdownTree(resolve(generatedDir, "docs"), resolve(distDir, "docs"));

// Downloadable skills plus a combined bundle.
const { PELEN_SKILLS } = await import("@pelen/kit/skills");
const skillsDir = resolve(distDir, "skills");
mkdirSync(skillsDir, { recursive: true });
for (const skill of PELEN_SKILLS) {
  writeFileSync(resolve(skillsDir, `${skill.name}.md`), skill.content);
}
const bundle = [
  "# pelen agent skills",
  "",
  `All ${PELEN_SKILLS.length} pelen agent skills in one file. Split on the \`---\` separators, or copy \`node_modules/@pelen/kit/skills/*\` into your agent's skills directory instead.`,
  "",
  ...PELEN_SKILLS.flatMap((skill) => ["---", "", `<!-- skills/${skill.name}/SKILL.md -->`, "", skill.content.trim(), ""]),
].join("\n");
writeFileSync(resolve(skillsDir, "pelen-skills.md"), bundle);

// Static route copies with route-specific canonical metadata so deep links work without server rewrites.
// Every non-root route is emitted flat as `site/dist/<route>.html` (see `writeRouteHtmlFiles`).
const components = JSON.parse(readFileSync(resolve(contentDir, "components.json"), "utf8"));
/** @type {Array<{ slug: string; specifier: string; aliasOf?: string }>} */
const apiIndex = JSON.parse(readFileSync(apiIndexFile, "utf8"));
const apiPages = apiIndex.filter((page) => !page.aliasOf);
const allRoutes = [...siteRoutes(components), ...apiRoutes(apiIndex)];
const routeFiles = writeRouteHtmlFiles({
  distDir,
  baseHtml: readFileSync(indexHtml, "utf8"),
  siteUrl,
  routes: allRoutes,
  titleForRoute: (route) => resolveRouteTitle(route, { components, apiPages }),
  notFoundTitle: NOT_FOUND_TITLE,
});
const flatRouteCount = routeFiles.filter((file) => file !== "index.html" && file !== "404.html").length;

// Cloudflare Pages headers and crawl metadata.
writeFileSync(resolve(distDir, "_headers"), buildCloudflareHeaders());
writeFileSync(resolve(distDir, "robots.txt"), buildRobotsTxt(siteUrl));
writeFileSync(resolve(distDir, "sitemap.xml"), buildSitemapXml(siteUrl, allRoutes));

console.log(
  `site-postbuild: ${flatRouteCount} flat <route>.html copies, ${PELEN_SKILLS.length} skills, _headers, robots.txt, sitemap.xml, llms.txt + llms-full.txt -> site/dist/`,
);
