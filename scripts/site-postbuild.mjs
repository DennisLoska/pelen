// @ts-check
// Post-processes `vite build site` output for GitHub Pages:
//   - publishes llms.txt / llms-full.txt, raw docs Markdown, and downloadable skills
//   - copies index.html to every SPA route (clean deep links) and to 404.html (fallback)
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { siteRoutes } from "./lib/site-docs.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const contentDir = resolve(repoRoot, "site/content");
const generatedDir = resolve(repoRoot, "site/generated");
const distDir = resolve(repoRoot, "site/dist");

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

// LLM-friendly files.
for (const name of ["llms.txt", "llms-full.txt"]) {
  copy(resolve(generatedDir, name), resolve(distDir, name));
}

// Raw docs Markdown for "Copy Markdown" / "LLM view".
for (const name of markdownFiles(contentDir)) {
  copy(resolve(contentDir, name), resolve(distDir, "docs", name));
}
const componentDocsDir = resolve(generatedDir, "docs/components");
for (const name of markdownFiles(componentDocsDir)) {
  copy(resolve(componentDocsDir, name), resolve(distDir, "docs/components", name));
}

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

// Static route copies so deep links work without server rewrites.
const components = JSON.parse(readFileSync(resolve(contentDir, "components.json"), "utf8"));
const routes = siteRoutes(components).filter((route) => route !== "/");
for (const route of routes) {
  copy(indexHtml, resolve(distDir, `.${route}`, "index.html"));
}
copy(indexHtml, resolve(distDir, "404.html"));
// Serve files as-is on GitHub Pages (no Jekyll processing).
writeFileSync(resolve(distDir, ".nojekyll"), "");

console.log(
  `site-postbuild: ${routes.length} route copies, ${PELEN_SKILLS.length} skills, llms.txt + llms-full.txt -> site/dist/`,
);
