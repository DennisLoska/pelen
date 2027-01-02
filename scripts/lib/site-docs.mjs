// @ts-check
// Pure helpers behind the docs site build:
//   - extractApi: reads public `@pelen/kit/ui` props interfaces via the TypeScript compiler API.
//   - siteRoutes: lists every SPA route that needs a static HTML copy (`index.html` for `/`, `<route>.html` otherwise).
//   - buildLlmsTxt / buildLlmsFull / renderComponentMarkdown: LLM-friendly Markdown output.
//   - buildCloudflareHeaders / buildRobotsTxt / buildSitemapXml / rewriteRouteHtml: Cloudflare Pages & SEO output.
//   - routeHtmlFile / writeRouteHtmlFiles: flat `<route>.html` emission for Cloudflare Pages.
//   - apiRoutes / copyMarkdownTree: API Reference routes and recursive raw Markdown publishing.
import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import ts from "typescript";

/**
 * Site prop tables render plain text with code spans, so `{@link X}` becomes `X` and `{@link X | text}` its text.
 * @param {string} text
 */
const plainLinks = (text) =>
  text.replace(/\{@link(?:code|plain)?\s+([^\s|}]+)(?:\s*\|\s*|\s+)?([^}]*)\}/g, (_, target, label) =>
    label.trim() || `\`${target}\``,
  );

/** @typedef {import("./site-docs.d.mts").ApiProp} ApiProp */
/** @typedef {import("./site-docs.d.mts").ApiJson} ApiJson */
/** @typedef {import("./site-docs.d.mts").ComponentEntry} ComponentEntry */
/** @typedef {import("./site-docs.d.mts").DocPage} DocPage */
/** @typedef {import("./site-docs.d.mts").SkillDoc} SkillDoc */
/** @typedef {import("./api-reference.d.mts").ApiReferencePage} ApiReferencePage */

export const LLMS_SEPARATOR = "\n\n---\n\n";

/**
 * Returns `true` when `fileName` lives inside `directory` (or is the directory itself).
 * @param {string} directory
 * @param {string} fileName
 */
function isInside(directory, fileName) {
  const rel = relative(directory, resolve(fileName));
  return rel === "" || (!rel.startsWith("..") && !rel.startsWith(sep) && !/^[A-Za-z]:/.test(rel));
}

/**
 * Text of the first `@default` JSDoc tag on a property symbol, if any.
 * @param {ts.Symbol} symbol
 * @param {ts.TypeChecker} checker
 * @returns {string | undefined}
 */
function defaultTagOf(symbol, checker) {
  for (const tag of symbol.getJsDocTags(checker)) {
    if (tag.name !== "default") continue;
    const text = ts.displayPartsToString(tag.text).trim();
    if (text !== "") return text;
  }
  return undefined;
}

/**
 * Extracts every exported `*Props` interface (or type alias) of a `@pelen/kit/ui` entry file,
 * keeping only properties declared under `src/ui/` (inherited DOM/JSX attributes are dropped).
 * @param {string} entryFile
 * @returns {ApiJson}
 */
export function extractApi(entryFile) {
  const entry = resolve(entryFile);
  const program = ts.createProgram([entry], {
    jsx: ts.JsxEmit.Preserve,
    jsxImportSource: "solid-js",
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    target: ts.ScriptTarget.ES2022,
    strict: true,
    skipLibCheck: true,
    noEmit: true,
  });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(entry);
  if (!source) throw new Error(`extractApi: cannot read ${entryFile}`);
  const moduleSymbol = checker.getSymbolAtLocation(source);
  if (!moduleSymbol) throw new Error(`extractApi: ${entryFile} is not a module`);

  // `<repo>/src/ui/` relative to `<repo>/src/ui/index.ts`.
  const uiDirectory = resolve(entry, "..");

  /** @type {ApiJson} */
  const api = {};
  const exported = checker
    .getExportsOfModule(moduleSymbol)
    .filter((symbol) => symbol.getName().endsWith("Props"))
    .sort((a, b) => a.getName().localeCompare(b.getName()));

  for (const exportSymbol of exported) {
    const symbol =
      exportSymbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exportSymbol) : exportSymbol;
    if (!(symbol.flags & (ts.SymbolFlags.Interface | ts.SymbolFlags.TypeAlias))) continue;

    const type = checker.getDeclaredTypeOfSymbol(symbol);
    /** @type {ApiProp[]} */
    const props = [];
    for (const property of checker.getPropertiesOfType(type)) {
      const declarations = property.getDeclarations() ?? [];
      if (declarations.length === 0) continue;
      if (!declarations.every((decl) => isInside(uiDirectory, decl.getSourceFile().fileName))) continue;
      const declaration = /** @type {ts.Declaration} */ (declarations[0]);
      /** @type {ApiProp} */
      const prop = {
        name: property.getName(),
        type: checker.typeToString(
          checker.getTypeOfSymbolAtLocation(property, declaration),
          undefined,
          ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope,
        ),
        required: !(property.flags & ts.SymbolFlags.Optional),
        description: plainLinks(ts.displayPartsToString(property.getDocumentationComment(checker))).trim(),
      };
      const defaultValue = defaultTagOf(property, checker);
      if (defaultValue !== undefined) prop.default = plainLinks(defaultValue);
      props.push(prop);
    }
    api[exportSymbol.getName()] = { props };
  }
  return api;
}

/**
 * Every SPA route, fixed docs pages first, then one route per component.
 * @param {ComponentEntry[]} components
 * @returns {string[]}
 */
export function siteRoutes(components) {
  return [
    "/",
    "/getting-started",
    "/why-pelen",
    "/architecture",
    "/recipes",
    "/server",
    "/runtimes",
    "/themes",
    "/icons",
    "/ai",
    "/agents",
    "/chat",
    "/system",
    "/eval",
    "/rpc",
    "/testing",
    "/components",
    "/skills",
    ...components.map((component) => `/components/${component.slug}`),
  ];
}

/**
 * Normalizes a base URL so joining with a relative path never yields double slashes.
 * @param {string} baseUrl
 */
function withTrailingSlash(baseUrl) {
  return `${baseUrl.replace(/\/+$/, "")}/`;
}

/**
 * Resolves the canonical URL for a site route against `baseUrl`.
 * @param {string} baseUrl
 * @param {string} route
 * @returns {string}
 */
export function routeCanonicalUrl(baseUrl, route) {
  const origin = withTrailingSlash(baseUrl);
  const clean = route.replace(/^\/+|\/+$/g, "");
  return clean === "" ? origin : `${origin}${clean}`;
}

/**
 * @param {string} baseUrl
 * @param {string} path
 */
function joinUrl(baseUrl, path) {
  return `${withTrailingSlash(baseUrl)}${path.replace(/^\/+/, "")}`;
}

/**
 * Collapses whitespace so one-line link descriptions stay on one line.
 * @param {string} text
 */
function oneLine(text) {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * Builds the concise `/llms.txt` index (https://llmstxt.org).
 * @param {{ baseUrl: string; docs: DocPage[]; components: ComponentEntry[]; skills: SkillDoc[]; apiReference?: ApiReferencePage[] }} options
 * @returns {string}
 */
export function buildLlmsTxt({ baseUrl, docs, components, skills, apiReference }) {
  const apiPages = (apiReference ?? []).filter((page) => !page.aliasOf);
  const lines = [
    "# pelen",
    "",
    "> Opinionated full-stack TypeScript + SolidJS kit for AI-enabled web apps: quota-aware LLM router & agents (`@pelen/kit/ai`), 20 themes (`@pelen/kit/themes`), Pelen Server (`@pelen/kit/server`), streaming chat protocol & server handler (`@pelen/kit/chat`, `@pelen/kit/chat/server`), hardware telemetry (`@pelen/kit/system`, `@pelen/kit/system/server`), multimodal AI evaluation (`@pelen/kit/eval`, `@pelen/kit/eval/server`), optional tRPC + Zod v4 bridge (`@pelen/kit/rpc`, `@pelen/kit/rpc/server`), SolidJS UI kit & icons (`@pelen/kit/ui`), host Entry Points for Node, Bun and Deno (`@pelen/kit/ai/fs`, `@pelen/kit/chat/fs`, `@pelen/kit/eval/fs`, `@pelen/kit/system/native`), agent skills (`@pelen/kit/skills`), and a framework-free test kit (`@pelen/kit/testing`).",
    "",
    `Every page below is plain Markdown. The complete documentation in one file lives at ${joinUrl(baseUrl, "llms-full.txt")}.`,
    "",
    "## Docs",
    "",
    ...docs.map((doc) => {
      const summary = oneLine(doc.summary);
      return `- [${oneLine(doc.title)}](${joinUrl(baseUrl, `docs/${doc.slug}.md`)})${summary ? `: ${summary}` : ""}`;
    }),
    "",
    "## Components",
    "",
    ...components.map(
      (component) =>
        `- [${component.name}](${joinUrl(baseUrl, `docs/components/${component.slug}.md`)}): ${oneLine(component.description)}`,
    ),
    "",
    ...(apiPages.length > 0
      ? [
          "## API reference",
          "",
          `- [Overview](${joinUrl(baseUrl, "docs/api/index.md")}): every Entry Point with its summary`,
          ...apiPages.map((page) => {
            const summary = oneLine(page.summary);
            return `- [${page.specifier}](${joinUrl(baseUrl, `docs/api/${page.slug}.md`)})${summary ? `: ${summary}` : ""}`;
          }),
          "",
        ]
      : []),
    "## Skills",
    "",
    'For most existing projects, add one line to `AGENTS.md` instead of copying all 7 skills: "For `@pelen/kit` APIs and conventions, check `node_modules/@pelen/kit/skills/*/SKILL.md`." (zero version drift, ~15 tokens, read on demand). Install skills per-project (not globally) only for greenfield apps or first-time setups that want proactive skill discovery.',
    "",
    ...skills.map(
      (skill) => `- [${skill.name}](${joinUrl(baseUrl, `skills/${skill.name}.md`)}): ${oneLine(skill.description)}`,
    ),
    "",
    "## Optional",
    "",
    `- [All skills bundle](${joinUrl(baseUrl, "skills/pelen-skills.md")}): every pelen agent skill in one Markdown file`,
    `- [Full documentation](${joinUrl(baseUrl, "llms-full.txt")}): every docs page, component page, API reference page, and skill`,
    "",
  ];
  return lines.join("\n");
}

/**
 * Builds the single-file `/llms-full.txt` dump.
 * @param {{ docs: DocPage[]; components: ComponentEntry[]; api: ApiJson; skills: SkillDoc[]; apiReference?: ApiReferencePage[] }} options
 * @returns {string}
 */
export function buildLlmsFull({ docs, components, api, skills, apiReference }) {
  const sections = [
    ...docs.map((doc) => doc.markdown.trim()),
    ...components.map((component) => renderComponentMarkdown(component, api).trim()),
    ...(apiReference ?? []).filter((page) => !page.aliasOf).map((page) => page.markdown.trim()),
    ...skills.map((skill) => skill.content.trim()),
  ];
  return `${sections.join(LLMS_SEPARATOR)}\n`;
}

/**
 * Escapes text for a single Markdown table cell: pipes, newlines, and backticks
 * (the cell content is wrapped in a code span by the caller when needed).
 * @param {string} text
 */
export function escapeTableCell(text) {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\|")
    .replace(/\r?\n+/g, " ")
    .trim();
}

/** @type {Record<string, string>} */
const HTML_CODE_ENTITIES = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  "|": "&#124;",
  "\\": "&#92;",
  "`": "&#96;",
  "*": "&#42;",
  "_": "&#95;",
  "~": "&#126;",
  "[": "&#91;",
  "]": "&#93;",
  "!": "&#33;",
  ":": "&#58;",
  ".": "&#46;",
  "@": "&#64;",
};

/**
 * Wraps `text` in a code span that is safe inside a GFM table cell even when it contains
 * backticks, pipes, or backslashes immediately before pipes.
 * @param {string} text
 */
export function codeCell(text) {
  const clean = text.replace(/\r?\n+/g, " ").trim();
  if (clean === "") return "";
  // GFM table cell splitting unescapes `\|` before code-span parsing, so a backtick span
  // cannot represent an odd number of literal backslashes immediately before `|` without
  // splitting the cell or altering the backslash count. Use an entity-escaped `<code>` span.
  if (/(?:^|[^\\])(?:\\\\)*\\\|/.test(clean)) {
    return `<code>${clean.replace(/[&<>|\\`*_~[\]!:.@]/g, (ch) => HTML_CODE_ENTITIES[ch] ?? ch)}</code>`;
  }
  const escaped = clean.replace(/\|/g, "\\|");
  const longestRun = Math.max(0, ...Array.from(escaped.matchAll(/`+/g), (m) => m[0].length));
  const fence = "`".repeat(longestRun + 1);
  const pad = escaped.startsWith("`") || escaped.endsWith("`") ? " " : "";
  return `${fence}${pad}${escaped}${pad}${fence}`;
}

/**
 * Renders one component docs page as Markdown (used for `/docs/components/<slug>.md`).
 * @param {ComponentEntry} entry
 * @param {ApiJson} api
 * @returns {string}
 */
export function renderComponentMarkdown(entry, api) {
  const props = api[entry.propsInterface]?.props ?? [];
  const lines = [
    `# ${entry.name}`,
    "",
    entry.description.trim(),
    "",
    `- Import: \`import { ${entry.export} } from "@pelen/kit/ui";\``,
    `- Category: ${entry.category}`,
    `- Props interface: \`${entry.propsInterface}\``,
    "",
    "## Usage",
    "",
    "```tsx",
    entry.usage.trim(),
    "```",
    "",
    "## Props",
    "",
  ];
  if (props.length === 0) {
    lines.push(`\`${entry.propsInterface}\` declares no component-specific props.`);
  } else {
    lines.push("| Prop | Type | Default | Description |", "| --- | --- | --- | --- |");
    for (const prop of props) {
      const name = `${codeCell(prop.name)}${prop.required ? " (required)" : ""}`;
      const defaultValue = prop.default === undefined ? "—" : codeCell(prop.default);
      lines.push(
        `| ${name} | ${codeCell(prop.type)} | ${defaultValue} | ${escapeTableCell(prop.description) || "—"} |`,
      );
    }
  }
  lines.push("");
  return lines.join("\n");
}

/**
 * Escapes XML special characters for sitemap `<loc>` text nodes.
 * @param {string} value
 */
function escapeXml(value) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Escapes HTML special characters for double-quoted attribute values.
 * @param {string} value
 */
function escapeHtmlAttr(value) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Builds Cloudflare Pages `_headers` rules for security headers, caching, and content types.
 * @returns {string}
 */
export function buildCloudflareHeaders() {
  return [
    "/*",
    "  X-Content-Type-Options: nosniff",
    "  X-Frame-Options: DENY",
    "  Referrer-Policy: strict-origin-when-cross-origin",
    "  Permissions-Policy: camera=(), geolocation=(), microphone=()",
    "  Cache-Control: public, max-age=0, must-revalidate",
    "",
    "/assets/*",
    "  ! Cache-Control",
    "  Cache-Control: public, max-age=31536000, immutable",
    "",
    "/llms.txt",
    "  Content-Type: text/plain; charset=utf-8",
    "  ! Cache-Control",
    "  Cache-Control: public, max-age=3600",
    "",
    "/llms-full.txt",
    "  Content-Type: text/plain; charset=utf-8",
    "  ! Cache-Control",
    "  Cache-Control: public, max-age=3600",
    "",
    "/*.md",
    "  Content-Type: text/markdown; charset=utf-8",
    "  ! Cache-Control",
    "  Cache-Control: public, max-age=3600",
    "",
    "/robots.txt",
    "  Content-Type: text/plain; charset=utf-8",
    "  ! Cache-Control",
    "  Cache-Control: public, max-age=3600",
    "",
    "/sitemap.xml",
    "  Content-Type: application/xml; charset=utf-8",
    "  ! Cache-Control",
    "  Cache-Control: public, max-age=3600",
    "",
  ].join("\n");
}

/**
 * Builds `robots.txt` pointing crawlers to the site's `sitemap.xml`.
 * @param {string} baseUrl
 * @returns {string}
 */
export function buildRobotsTxt(baseUrl) {
  return `User-agent: *\nAllow: /\n\nSitemap: ${joinUrl(baseUrl, "sitemap.xml")}\n`;
}

/**
 * Builds a UTF-8 XML sitemap for all static SPA routes.
 * @param {string} baseUrl
 * @param {string[]} routes
 * @returns {string}
 */
export function buildSitemapXml(baseUrl, routes) {
  const entries = routes.map(
    (route) => `  <url><loc>${escapeXml(routeCanonicalUrl(baseUrl, route))}</loc></url>`,
  );
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...entries,
    "</urlset>",
    "",
  ].join("\n");
}

const TITLE_TAG_RE = /<title\b[^>]*>[\s\S]*?<\/title>/gi;
const OG_TITLE_META_RE = /<meta\b[^>]*\bproperty=["']og:title["'][^>]*>/gi;
const TWITTER_TITLE_META_RE = /<meta\b[^>]*\bname=["']twitter:title["'][^>]*>/gi;
const META_CONTENT_ATTR_RE = /\bcontent=(?:"[^"]*"|'[^']*')/i;
const CANONICAL_LINK_RE = /<link\b[^>]*\brel=["']canonical["'][^>]*>/gi;
const OG_URL_META_RE = /<meta\b[^>]*\bproperty=["']og:url["'][^>]*>/gi;
const ROBOTS_META_RE = /<meta\b[^>]*\bname=["']robots["'][^>]*>/i;
const ROBOTS_NOINDEX_RE =
  /<meta\b(?=[^>]*\bname=["']robots["'])(?=[^>]*\bcontent=["'][^"']*\bnoindex\b[^"']*["'])[^>]*>/i;

/**
 * Rewrites title, canonical / Open Graph URL metadata, or marks a route `noindex` in built HTML.
 * @param {string} html
 * @param {{ canonicalUrl?: string; noindex?: boolean; title?: string }} [options]
 * @returns {string}
 */
export function rewriteRouteHtml(html, options = {}) {
  let result = html;
  if (options.title !== undefined) {
    const escaped = escapeHtmlAttr(options.title);
    let hasTitle = false;
    result = result.replace(TITLE_TAG_RE, () => {
      hasTitle = true;
      return `<title>${escaped}</title>`;
    });

    let hasOgTitle = false;
    result = result.replace(OG_TITLE_META_RE, (tag) => {
      hasOgTitle = true;
      return META_CONTENT_ATTR_RE.test(tag)
        ? tag.replace(META_CONTENT_ATTR_RE, () => `content="${escaped}"`)
        : tag.replace(/\/?>$/, (end) => ` content="${escaped}"${end.startsWith("/") ? " />" : ">"}`);
    });

    let hasTwitterTitle = false;
    result = result.replace(TWITTER_TITLE_META_RE, (tag) => {
      hasTwitterTitle = true;
      return META_CONTENT_ATTR_RE.test(tag)
        ? tag.replace(META_CONTENT_ATTR_RE, () => `content="${escaped}"`)
        : tag.replace(/\/?>$/, (end) => ` content="${escaped}"${end.startsWith("/") ? " />" : ">"}`);
    });

    /** @type {string[]} */
    const missingTitleTags = [];
    if (!hasTitle) missingTitleTags.push(`    <title>${escaped}</title>`);
    if (!hasOgTitle) missingTitleTags.push(`    <meta property="og:title" content="${escaped}" />`);
    if (!hasTwitterTitle) missingTitleTags.push(`    <meta name="twitter:title" content="${escaped}" />`);
    if (missingTitleTags.length > 0) {
      result = result.replace(
        /([ \t]*)<\/head>/i,
        (_match, indent) => `${missingTitleTags.join("\n")}\n${indent}</head>`,
      );
    }
  }

  if (options.noindex) {
    result = result
      .replace(/[ \t]*<link\b[^>]*\brel=["']canonical["'][^>]*>[ \t]*\r?\n?/gi, "")
      .replace(/[ \t]*<meta\b[^>]*\bproperty=["']og:url["'][^>]*>[ \t]*\r?\n?/gi, "");
    if (!ROBOTS_NOINDEX_RE.test(result)) {
      if (ROBOTS_META_RE.test(result)) {
        result = result.replace(ROBOTS_META_RE, () => '<meta name="robots" content="noindex" />');
      } else {
        result = result.replace(
          /([ \t]*)<\/head>/i,
          (_match, indent) => `    <meta name="robots" content="noindex" />\n${indent}</head>`,
        );
      }
    }
    return result;
  }

  if (options.canonicalUrl) {
    const escaped = escapeHtmlAttr(options.canonicalUrl);
    let hasCanonical = false;
    result = result.replace(CANONICAL_LINK_RE, (tag) => {
      hasCanonical = true;
      return /\bhref=["'][^"']*["']/i.test(tag)
        ? tag.replace(/\bhref=["'][^"']*["']/i, () => `href="${escaped}"`)
        : tag.replace(/\/?>$/, (end) => ` href="${escaped}"${end.startsWith("/") ? " />" : ">"}`);
    });

    let hasOgUrl = false;
    result = result.replace(OG_URL_META_RE, (tag) => {
      hasOgUrl = true;
      return /\bcontent=["'][^"']*["']/i.test(tag)
        ? tag.replace(/\bcontent=["'][^"']*["']/i, () => `content="${escaped}"`)
        : tag.replace(
            /\/?>$/,
            (end) => ` content="${escaped}"${end.startsWith("/") ? " />" : ">"}`,
          );
    });

    /** @type {string[]} */
    const missingTags = [];
    if (!hasCanonical) missingTags.push(`    <link rel="canonical" href="${escaped}" />`);
    if (!hasOgUrl) missingTags.push(`    <meta property="og:url" content="${escaped}" />`);
    if (missingTags.length > 0) {
      result = result.replace(
        /([ \t]*)<\/head>/i,
        (_match, indent) => `${missingTags.join("\n")}\n${indent}</head>`,
      );
    }
  }
  return result;
}

/**
 * Maps a site route to its flat Cloudflare Pages HTML file, relative to the dist directory.
 * Cloudflare Pages serves `<route>.html` at the slashless `/<route>` (matching canonical, og:url, and
 * sitemap URLs), whereas `<route>/index.html` is only served at `/<route>/` behind a 308 redirect.
 * @param {string} route
 * @returns {string}
 */
export function routeHtmlFile(route) {
  const trimmed = route.replace(/^\/+|\/+$/g, "");
  return trimmed === "" ? "index.html" : `${trimmed}.html`;
}

/**
 * Writes `index.html` (root canonical), one flat `<route>.html` copy per non-root route with
 * route-specific canonical metadata, and a `noindex` `404.html`, all derived from `baseHtml`.
 * @param {{ distDir: string; baseHtml: string; siteUrl: string; routes: string[]; titleForRoute?: (route: string) => string; notFoundTitle?: string }} options
 * @returns {string[]} written files relative to `distDir`, in route order followed by `404.html`
 */
export function writeRouteHtmlFiles({ distDir, baseHtml, siteUrl, routes, titleForRoute, notFoundTitle }) {
  /** @type {string[]} */
  const written = [];
  /**
   * @param {string} file
   * @param {string} html
   */
  const write = (file, html) => {
    const target = resolve(distDir, file);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, html);
    written.push(file);
  };
  for (const route of routes) {
    const title = titleForRoute?.(route);
    write(
      routeHtmlFile(route),
      rewriteRouteHtml(baseHtml, {
        canonicalUrl: routeCanonicalUrl(siteUrl, route),
        ...(title !== undefined ? { title } : {}),
      }),
    );
  }
  write(
    "404.html",
    rewriteRouteHtml(baseHtml, {
      noindex: true,
      ...(notFoundTitle !== undefined ? { title: notFoundTitle } : {}),
    }),
  );
  return written;
}

/**
 * Site routes of the API Reference: the `/api` overview plus one route per non-alias page.
 * @param {{ slug: string; aliasOf?: string }[]} pages
 * @returns {string[]}
 */
export function apiRoutes(pages) {
  return ["/api", ...pages.filter((page) => !page.aliasOf).map((page) => `/api/${page.slug}`)];
}

/**
 * Recursively copies every `*.md` file under `fromDir` into `toDir`, creating directories as needed.
 * @param {string} fromDir
 * @param {string} toDir
 * @returns {string[]} copied files relative to `toDir` (POSIX separators); `[]` when `fromDir` is missing
 */
export function copyMarkdownTree(fromDir, toDir) {
  if (!existsSync(fromDir)) return [];
  /** @type {string[]} */
  const copied = [];
  /** @param {string} rel */
  const walk = (rel) => {
    for (const dirent of readdirSync(resolve(fromDir, rel), { withFileTypes: true })) {
      const childRel = rel ? `${rel}/${dirent.name}` : dirent.name;
      if (dirent.isDirectory()) {
        walk(childRel);
      } else if (dirent.isFile() && dirent.name.endsWith(".md")) {
        const target = resolve(toDir, childRel);
        mkdirSync(dirname(target), { recursive: true });
        copyFileSync(resolve(fromDir, childRel), target);
        copied.push(childRel);
      }
    }
  };
  walk("");
  return copied;
}
