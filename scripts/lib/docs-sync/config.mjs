// @ts-check
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { componentsJson, generatedApiReference, markdown, source } from "./corpus.mjs";
import { DocsConfigError } from "./errors.mjs";
import { countArrayLiteral, entryPointsFromExports } from "./values.mjs";

/** @typedef {import("./index.d.mts").DocsSyncContext} Ctx */
/** @typedef {Record<string, readonly string[] | undefined>} ThemeModule */

/** @param {Ctx} ctx @returns {Promise<ThemeModule>} */
const themes = async (ctx) => /** @type {ThemeModule} */ (/** @type {unknown} */ (await ctx.importDist("themes")));

/**
 * A non-empty token list exported by `@pelen/kit/themes`; a missing or empty list is a configuration
 * failure, not "nothing to cover".
 * @param {Ctx} ctx
 * @param {string} key
 * @returns {Promise<readonly string[]>}
 */
const tokenList = async (ctx, key) => {
  const list = (await themes(ctx))[key];
  if (!Array.isArray(list) || list.length === 0) {
    throw new DocsConfigError(`docs-sync: @pelen/kit/themes exports no ${key} (missing or empty). Run \`npm run build\` first.`);
  }
  return list;
};

const THEME_TARGETS = [{ file: "skills/pelen-themes/SKILL.md" }, { file: "site/content/themes.md" }];

/** Default Docs Drift Gate configuration: data plus lazy value functions. @type {import("./index.d.mts").DocsSyncConfig} */
export const DOCS_SYNC_CONFIG = Object.freeze({
  corpus: [
    markdown({ id: "site", globs: ["site/content/*.md"], snippets: true, documents: true, published: "site" }),
    componentsJson({ path: "site/content/components.json" }),
    markdown({ id: "skills", globs: ["skills/*/SKILL.md"], snippets: true, documents: true, published: "npm+site" }),
    markdown({ id: "readme", globs: ["README.md"], snippets: true, documents: true, published: "npm" }),
    markdown({ id: "glossary", globs: ["GLOSSARY.md"], snippets: false, documents: true, published: false }),
    markdown({ id: "agents", globs: ["AGENTS.md"], snippets: false, documents: false, published: false }),
    source({ id: "code-strings", globs: ["src/ui/**/*.tsx", "demo/**/*.{ts,tsx}", "site/src/**/*.{ts,tsx}"] }),
    generatedApiReference({ id: "api-reference" }),
  ],
  baselinePath: "scripts/lib/docs-sync/baseline.json",
  modelIds: {
    exclude: ["src/ai/models.ts", "src/ai/transcription-models.ts", "src/ai/embedding-models.ts", "src/ai/image-models.ts", "src/ai/usage/pricing.ts", "docs/adr/**", "tests/**"],
    tablePath: "src/ai/models.ts",
    async registry(ctx) {
      const ai = /** @type {any} */ (await ctx.importDist("ai"));
      /** @type {Record<string, readonly { provider: string; id: string }[]>} */
      const sttTable = ai.KNOWN_TRANSCRIPTION_MODELS ?? {};
      /** @type {Map<string, { provider: string; id: string; lifecycle: "current" }[]>} */
      const capabilityById = new Map();
      for (const table of [sttTable, ai.KNOWN_EMBEDDING_MODELS ?? {}, ai.KNOWN_IMAGE_MODELS ?? {}]) {
        for (const [provider, entries] of Object.entries(table)) {
          for (const entry of entries) {
            const list = capabilityById.get(entry.id) ?? [];
            list.push({ provider, id: entry.id, lifecycle: "current" });
            capabilityById.set(entry.id, list);
          }
        }
      }
      return {
        patterns: [
          ...Object.values(/** @type {Record<string, RegExp[]>} */ (ai.KNOWN_MODEL_PATTERNS)).flat(),
          // Embedding and image families that KNOWN_MODEL_PATTERNS (chat models) does not cover.
          /\btext-embedding-(?:\d|ada)(?:[\w.-]*\w)?/,
          /\bgpt-image-\d(?:[\w.-]*\w)?/,
          /\bgemini-(?:embedding|nano-banana)-\d(?:[\w.-]*\w)?/,
        ],
        find: (id) => {
          const known = ai.findKnownModels(id);
          return known.length > 0 ? known : (capabilityById.get(id) ?? []);
        },
        list: () => ai.listKnownModels(),
      };
    },
  },
  entryPointSites: [
    { file: "README.md", heading: "## Entry Points", require: ["ts", "css"] },
    { file: "site/content/index.md", heading: "## Entry Points", require: ["ts"] },
    { file: "skills/pelen/SKILL.md", heading: "## Core API", require: ["ts"] },
    { file: "skills/pelen/SKILL.md", heading: "## Composition rules", require: ["ts"] },
    { file: "GLOSSARY.md", heading: "### Entry Point", require: ["ts"] },
    { file: "AGENTS.md", heading: "## Core Architectural Rules", require: ["ts"] },
  ],
  claims: [
    {
      id: "ts-entry-points",
      pattern: /\b(\d+) (?:TypeScript\/ESM )?Entry Points\b/g,
      mode: "exact",
      required: true,
      describe: "the number of TypeScript Entry Points in package.json#exports (keys with a `types` condition)",
      value: async (ctx) => entryPointsFromExports(ctx.packageJson.exports).ts.length,
    },
    {
      id: "css-subpaths",
      pattern: /\bplus (\d+) CSS subpaths\b/g,
      mode: "exact",
      required: true,
      describe: "the number of CSS subpaths in package.json#exports",
      value: async (ctx) => entryPointsFromExports(ctx.packageJson.exports).css.length,
    },
    {
      id: "themes",
      pattern: /\b(\d+) (?:built-in )?(?:themes|palettes)\b/gi,
      mode: "exact",
      required: true,
      describe: "THEME_IDS.length in @pelen/kit/themes",
      value: async (ctx) => (await tokenList(ctx, "THEME_IDS")).length,
    },
    {
      id: "icons",
      pattern: /\b(\d+) (?:built-in |geometric )?icons\b/gi,
      mode: "exact",
      required: true,
      describe: "the number of ICON_CATALOG entries in src/ui/icons/catalog.tsx",
      value: async (ctx) => countArrayLiteral(ctx.fs.read("src/ui/icons/catalog.tsx"), "src/ui/icons/catalog.tsx", "ICON_CATALOG"),
    },
    {
      id: "chat-events",
      pattern: /\b(\d+) (?:typed )?Chat Events\b/g,
      mode: "exact",
      required: false,
      describe: "the number of ChatEvent union members in @pelen/kit/chat",
      value: async (ctx) => (await (await ctx.api()).unionLiterals("@pelen/kit/chat", "ChatEvent", "type")).length,
    },
    {
      id: "ui-components",
      pattern: /\b(\d+)\+ (?:UI |accessible )?(?:SolidJS )?components\b/gi,
      mode: "atLeast",
      required: true,
      describe: "the number of site/content/components.json entries",
      value: async (ctx) => /** @type {unknown[]} */ (JSON.parse(ctx.fs.read("site/content/components.json"))).length,
    },
  ],
  // Published text outside the Docs Corpus: the pelen.dev home page cards, the site's meta
  // description, and the llms.txt header that site-docs.mjs writes.
  claimFiles: ["site/src/routes/home.tsx", "site/index.html", "scripts/lib/site-docs.mjs"],
  exports: { enforceTypes: true },
  coverage: [
    {
      id: "chat-events",
      label: "Chat Event",
      match: "quoted",
      items: async (ctx) => (await ctx.api()).unionLiterals("@pelen/kit/chat", "ChatEvent", "type"),
      targets: [{ file: "skills/pelen-chat/SKILL.md" }, { file: "site/content/chat.md" }, { file: "GLOSSARY.md", section: "### Chat Event" }],
    },
    {
      id: "theme-ids",
      label: "Theme",
      match: "quoted",
      items: async (ctx) => tokenList(ctx, "THEME_IDS"),
      targets: [...THEME_TARGETS, { file: "README.md" }, { file: "GLOSSARY.md" }],
    },
    {
      id: "semantic-tokens",
      label: "Semantic Token",
      match: "token",
      items: async (ctx) => (await tokenList(ctx, "SEMANTIC_TOKENS")).map((t) => `--${t}`),
      targets: THEME_TARGETS,
    },
    {
      id: "syntax-tokens",
      label: "Syntax Token",
      match: "token",
      items: async (ctx) => (await tokenList(ctx, "SYNTAX_TOKENS")).map((t) => `--syn-${t}`),
      targets: THEME_TARGETS,
    },
    {
      id: "chart-tokens",
      label: "Chart token",
      match: "token",
      range: true,
      items: async (ctx) => (await tokenList(ctx, "CHART_TOKENS")).map((t) => `--${t}`),
      targets: THEME_TARGETS,
    },
  ],
  uiComponents: { specifier: "@pelen/kit/ui", componentsJson: "site/content/components.json", skill: "skills/pelen-ui/SKILL.md" },
  generators: [
    {
      id: "skills-bundle",
      kind: "exec",
      command: ["node", "scripts/build-skills.mjs", "--check"],
      file: "src/skills/data.ts",
      fix: "run `npm run skills:write` and commit src/skills/data.ts",
    },
    {
      id: "scorer-sources",
      kind: "exec",
      command: ["node", "scripts/build-scorer-sources.mjs", "--check"],
      file: "src/eval/server/scorers/builtin-sources.ts",
      fix: "run `npm run scorers:write` and commit src/eval/server/scorers/builtin-sources.ts",
    },
    {
      id: "themes-css",
      kind: "exec",
      command: ["node", "scripts/build-themes.mjs", "--check"],
      file: "dist/themes/themes.css",
      fix: "run `npm run build` (theme CSS is rendered from src/themes)",
    },
    {
      id: "site-artifacts",
      kind: "deterministic",
      outDir: "site/generated",
      async generate(ctx) {
        const mod = await import(pathToFileURL(resolve(ctx.repoRoot, "scripts/extract-api.mjs")).href);
        const skills = /** @type {any} */ (await ctx.importDist("skills")).PELEN_SKILLS;
        return mod.generateSiteArtifacts({ baseUrl: mod.DEFAULT_SITE_URL, loadSkills: async () => skills });
      },
    },
  ],
  siteLive: { baseUrl: "https://pelen.dev/", files: ["llms.txt", "llms-full.txt"], retryDelayMs: 30_000, generator: "site-artifacts" },
});
