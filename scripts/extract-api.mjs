// @ts-check
// Generates the docs site data from the built package and repo content:
//   site/generated/api.json                      props tables for every `@pelen/kit/ui` *Props interface
//   site/generated/docs/components/<slug>.md     raw Markdown per component page
//   site/generated/docs/api/<slug>.md, index.md  API Reference pages from the API Model (#83)
//   site/generated/api-reference.json            API Reference page index (no Markdown) for the SPA
//   site/generated/llms.txt, llms-full.txt       LLM-friendly index and full dump
// Run after `npm run build` (skills come from the built `@pelen/kit/skills` Entry Point).
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadApiModel } from "./lib/api-model.mjs";
import { apiReferencePages, renderApiIndexMarkdown } from "./lib/api-reference.mjs";
import {
  buildLlmsFull,
  buildLlmsTxt,
  extractApi,
  renderComponentMarkdown,
} from "./lib/site-docs.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const contentDir = resolve(repoRoot, "site/content");
const generatedDir = resolve(repoRoot, "site/generated");
export const DEFAULT_SITE_URL = "https://pelen.dev/";

/** Fixed docs page order for llms.txt; any other `*.md` file follows alphabetically. */
const DOC_ORDER = [
  "index",
  "getting-started",
  "why-pelen",
  "architecture",
  "recipes",
  "server",
  "runtimes",
  "themes",
  "icons",
  "ai",
  "agents",
  "chat",
  "system",
  "eval",
  "media",
  "rpc",
  "testing",
  "components",
  "skills",
];

/**
 * @param {string} markdown
 * @param {string} slug
 * @returns {import("./lib/site-docs.d.mts").DocPage}
 */
function toDocPage(markdown, slug) {
  const lines = markdown.split(/\r?\n/);
  const titleLine = lines.find((line) => line.startsWith("# "));
  const title = titleLine ? titleLine.slice(2).trim() : slug;
  const afterTitle = titleLine ? lines.slice(lines.indexOf(titleLine) + 1) : lines;
  /** @type {string[]} */
  const paragraph = [];
  for (const line of afterTitle) {
    const trimmed = line.trim();
    if (trimmed === "") {
      if (paragraph.length > 0) break;
      continue;
    }
    if (/^(#|```|\||[-*] |>)/.test(trimmed)) {
      if (paragraph.length > 0) break;
      continue;
    }
    paragraph.push(trimmed);
  }
  return { slug, title, summary: paragraph.join(" "), markdown };
}

/** @returns {import("./lib/site-docs.d.mts").DocPage[]} */
export function readDocs() {
  const slugs = readdirSync(contentDir)
    .filter((name) => name.endsWith(".md"))
    .map((name) => name.slice(0, -3))
    .sort((a, b) => {
      const ia = DOC_ORDER.indexOf(a);
      const ib = DOC_ORDER.indexOf(b);
      if (ia !== -1 || ib !== -1) return (ia === -1 ? Infinity : ia) - (ib === -1 ? Infinity : ib);
      return a.localeCompare(b);
    });
  return slugs.map((slug) => toDocPage(readFileSync(resolve(contentDir, `${slug}.md`), "utf8"), slug));
}

/** @returns {import("./lib/site-docs.d.mts").ComponentEntry[]} */
export function readComponents() {
  return JSON.parse(readFileSync(resolve(contentDir, "components.json"), "utf8"));
}

/** @returns {Promise<import("./lib/site-docs.d.mts").SkillDoc[]>} */
export async function readSkills() {
  // Self-reference (`@pelen/kit/skills`) resolves through package.json `exports` to dist/.
  const { PELEN_SKILLS } = await import("@pelen/kit/skills");
  return PELEN_SKILLS.map((skill) => ({
    name: skill.name,
    description: skill.description,
    content: skill.content,
  }));
}

/**
 * Builds every site/generated artifact in memory, without touching the filesystem.
 * @param {{ baseUrl?: string, loadSkills?: () => Promise<readonly { name: string; description: string; content: string }[]> }} [options]
 * @returns {Promise<Map<string, string>>} relative path (under site/generated/) → file content
 */
export async function generateSiteArtifacts({ baseUrl = DEFAULT_SITE_URL, loadSkills } = {}) {
  const components = readComponents();
  const docs = readDocs();
  const skills = loadSkills
    ? (await loadSkills()).map((skill) => ({ name: skill.name, description: skill.description, content: skill.content }))
    : await readSkills();
  const api = extractApi(resolve(repoRoot, "src/ui/index.ts"));
  const missing = components.filter((component) => !api[component.propsInterface]);
  if (missing.length > 0) {
    throw new Error(`props interfaces not exported from src/ui/index.ts: ${missing.map((c) => c.propsInterface).join(", ")}`);
  }
  /** @type {Map<string, string>} */
  const files = new Map();
  files.set("api.json", `${JSON.stringify(api, null, 2)}\n`);
  for (const component of components) files.set(`docs/components/${component.slug}.md`, renderComponentMarkdown(component, api));
  const model = loadApiModel({ packageRoot: repoRoot });
  const apiPages = apiReferencePages(model);
  for (const page of apiPages) if (!page.aliasOf) files.set(`docs/api/${page.slug}.md`, page.markdown);
  files.set("docs/api/index.md", renderApiIndexMarkdown(model));
  files.set(
    "api-reference.json",
    `${JSON.stringify(
      apiPages.map(({ slug, specifier, title, summary, aliasOf }) => ({ slug, specifier, title, summary, aliasOf })),
      null,
      2,
    )}\n`,
  );
  files.set("llms.txt", buildLlmsTxt({ baseUrl, docs, components, skills, apiReference: apiPages }));
  files.set("llms-full.txt", buildLlmsFull({ docs, components, api, skills, apiReference: apiPages }));
  return files;
}

export async function main() {
  if (!existsSync(resolve(repoRoot, "dist/ui/index.jsx")) || !existsSync(resolve(repoRoot, "dist/skills/index.js"))) {
    console.error("extract-api: dist/ is missing. Run `npm run build` first.");
    process.exit(1);
  }

  const baseUrl = process.env.PELEN_SITE_URL || DEFAULT_SITE_URL;
  let files;
  try {
    files = await generateSiteArtifacts({ baseUrl });
  } catch (error) {
    console.error(`extract-api: ${/** @type {Error} */ (error).message}`);
    process.exit(1);
  }

  rmSync(generatedDir, { recursive: true, force: true });
  mkdirSync(resolve(generatedDir, "docs/components"), { recursive: true });
  for (const [rel, content] of files) {
    mkdirSync(dirname(resolve(generatedDir, rel)), { recursive: true });
    writeFileSync(resolve(generatedDir, rel), content);
  }

  const propsCount = Object.keys(JSON.parse(/** @type {string} */ (files.get("api.json")))).length;
  const componentPages = [...files.keys()].filter((key) => key.startsWith("docs/components/")).length;
  const apiPages = [...files.keys()].filter((key) => key.startsWith("docs/api/") && key !== "docs/api/index.md").length;
  console.log(
    `extract-api: ${propsCount} props interfaces, ${componentPages} component pages, ${readDocs().length} docs, ${(await readSkills()).length} skills, ${apiPages} API reference pages -> site/generated/`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
