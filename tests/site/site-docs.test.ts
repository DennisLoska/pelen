import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Marked, type Tokens } from "marked";
import { describe, expect, it, vi } from "vitest";
import * as siteDocs from "../../scripts/lib/site-docs.mjs";
import {
  apiRoutes,
  buildLlmsFull,
  buildLlmsTxt,
  copyMarkdownTree,
  renderComponentMarkdown,
  routeHtmlFile,
  siteRoutes,
  writeRouteHtmlFiles,
} from "../../scripts/lib/site-docs.mjs";
import {
  DOC_PAGE_TITLES,
  HOME_TITLE,
  NOT_FOUND_TITLE,
  resolveRouteTitle,
} from "../../site/src/lib/route-titles.mjs";
import { PELEN_SKILLS } from "../../src/skills/index.js";
import { createEvalCopilotTools, createEvalEngine, memoryEvalStore } from "../../src/eval/server/index.js";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const components = JSON.parse(
  readFileSync(resolve(repoRoot, "site/content/components.json"), "utf8"),
) as Array<{
  slug: string;
  name: string;
  export: string;
  category: string;
  description: string;
  usage: string;
  propsInterface: string;
}>;
const previewsDir = resolve(repoRoot, "site/src/registry/previews");
/** Source of one preview module, or of all of them when `file` is omitted. */
const readPreviews = (file?: string) =>
  (file ? [file] : readdirSync(previewsDir)).map((name) => readFileSync(join(previewsDir, name), "utf8")).join("\n");
const slugs = [
  "button", "icon-button", "badge", "card", "input", "textarea", "label", "field", "select", "combobox", "language-picker",
  "switch", "checkbox", "radio-group", "radio-input", "slider", "range-input", "color-input", "file-input", "file-dropzone",
  "tabs", "collapsible", "scroll-area", "scroll-bar", "dialog", "sheet", "popover", "dropdown-menu", "tooltip",
  "toast", "alert", "empty-state", "skeleton", "spinner", "divider", "h-stack", "v-stack", "grid", "table", "kbd",
  "theme-switcher", "app-shell", "app-header", "top-nav", "sidebar", "sidebar-nav", "mobile-topbar", "mobile-bottom-nav", "page-header", "markdown",
  "tool-call-pill", "attachment-strip", "chat-composer", "chat-message", "chat-thread",
  "chat-session-list", "chat-panel", "chat-launcher", "chat-sidebar", "chat-preferences", "chat-settings-provider", "ai-settings-provider", "ai-settings-alert", "capability-label", "active-route", "voice-mode-select", "browser-speech-settings", "local-voice-models", "vad-settings", "floating-vad-button",
  "fallback-ladder-editor", "model-picker", "model-manager", "provider-status-list", "cost-badge", "usage-alert", "usage-range-select", "usage-summary", "usage-budget", "usage-breakdown",
  "code-block", "data-table", "sequence-card", "audio-player", "image-viewer", "media-card",
  "asset-grid", "chat-activity-indicator", "system-status-strip", "hardware-card", "cpu-card",
  "gpu-card", "ram-card", "disk-card",
  "metric-card", "progress-bar", "bar-chart", "video-player", "diff-view", "compare-bar",
  "eval-lab",
  "pelen-api-provider",
  "pelen-ui-provider",
];

describe("site docs", () => {
  it("wraps docs prose by word and keeps inline code breakable", () => {
    const stylesSource = readFileSync(resolve(repoRoot, "site/src/styles.css"), "utf8");
    expect(stylesSource).toMatch(/\.doc-prose\s*\{[^}]*overflow-wrap:\s*break-word/);
    expect(stylesSource).not.toMatch(/\.doc-prose\s*\{[^}]*overflow-wrap:\s*anywhere/);
    expect(stylesSource).toMatch(/\.doc-prose\s+:not\(pre\)\s*>\s*code\s*\{[^}]*overflow-wrap:\s*anywhere/);
    expect(stylesSource).toMatch(/\.doc-prose\s+th\s*\{[^}]*white-space:\s*nowrap/);
  });

  it("embeds EvalLab previews at headingLevel 2 and documents headingLevel and smart dataset selection", () => {
    const previews = readPreviews("eval.tsx");
    expect(previews).toMatch(/<EvalLab[^>]*headingLevel=\{2\}/);

    const docPage = readFileSync(resolve(repoRoot, "site/src/docs/doc-page.tsx"), "utf8");
    expect(docPage).toContain("InlineMarkdown");
    expect(docPage).not.toContain("plainInline(");

    for (const path of ["site/content/eval.md", "skills/pelen-eval/SKILL.md"]) {
      const source = readFileSync(resolve(repoRoot, path), "utf8");
      expect(source, path).toContain("headingLevel");
      expect(source, path).toMatch(/first dataset[^.]*has at least one run/i);
    }
  });

  it("describes all public UI components with importable usage examples", () => {
    expect(components.map((component) => component.slug)).toEqual(slugs);
    for (const component of components) {
      expect(component.slug).toBeTruthy();
      expect(component.name).toBeTruthy();
      expect(component.export).toBeTruthy();
      expect(["primitives", "media", "layout", "chat", "ai", "system", "eval", "api"]).toContain(component.category);
      expect(component.description.trim()).not.toBe("");
      expect(component.usage.trim()).not.toBe("");
      expect(component.usage).toMatch(/from\s+["']@pelen\/kit\/ui["']/);
      expect(component.propsInterface).toBeTruthy();
    }
  });

  it("documents the Pelen Server page with the runtime table and Origin Guard", () => {
    const doc = readFileSync(resolve(repoRoot, "site/content/server.md"), "utf8");
    for (const s of [
      "# Server",
      "createPelenServer",
      "chatFeature",
      "aiSettingsFeature",
      "systemFeature",
      "evalFeature",
      "chatRoute",
      "Origin Guard",
      "allowedOrigins",
      "Bun.serve",
      "Deno.serve",
      "@hono/node-server",
      "SolidStart",
      "PelenApiProvider",
      "retryable",
    ]) {
      expect(doc).toContain(s);
    }
  });

  it("generates fixed docs routes followed by every component route", () => {
    expect(siteRoutes(components as never)).toEqual([
      "/", "/getting-started", "/why-pelen", "/architecture", "/recipes", "/server", "/runtimes", "/themes", "/icons", "/ai", "/agents", "/chat", "/system", "/eval", "/rpc", "/testing",
      "/components", "/skills",
      ...components.map((component) => `/components/${component.slug}`),
    ]);
  });

  it("resolves shared route titles for the home, docs, component, and API Reference routes", () => {
    const apiPages = [
      { slug: "chat", specifier: "@pelen/kit/chat" },
      { slug: "chat-server", specifier: "@pelen/kit/chat/server" },
    ];
    const registry = { components, apiPages };

    expect(HOME_TITLE).toBe("pelen · Open-source TypeScript kit for AI apps");
    expect(NOT_FOUND_TITLE).toBe("Not found · pelen");

    const expectedTitles: Array<[string, string]> = [
      ["/", "pelen · Open-source TypeScript kit for AI apps"],
      ["/getting-started", "Getting started · pelen"],
      ["/ai", "AI router · pelen"],
      ["/agents", "Agents & tools · pelen"],
      ["/components/chat-sidebar", "ChatSidebar · pelen"],
      ["/api", "API reference · pelen"],
      ["/api/chat", "@pelen/kit/chat · API reference · pelen"],
      ["/api/chat-server", "@pelen/kit/chat/server · API reference · pelen"],
      ["/components/missing", "Not found · pelen"],
      ["/api/missing", "Not found · pelen"],
      ["/missing", "Not found · pelen"],
    ];

    for (const [path, title] of expectedTitles) {
      expect(resolveRouteTitle(path, registry), path).toBe(title);
    }
  });

  it("keeps DOC_PAGE_TITLES covering every fixed docs route plus /api", () => {
    expect(Object.keys(DOC_PAGE_TITLES).sort()).toEqual(
      [...siteRoutes([]).filter((path) => path !== "/"), "/api"].sort(),
    );
  });

  it("builds an llms.txt index with docs, component, and skill links", () => {
    const docs = [
      { slug: "getting-started", title: "Getting started", summary: "Install pelen", markdown: "# Start" },
      { slug: "eval", title: "Evaluation", summary: "Dataset-driven evaluation", markdown: "# Eval" },
    ];
    const skills = [
      { name: "pelen-ui", description: "Build with pelen UI", content: "# UI skill" },
      { name: "pelen-eval", description: "Build eval workflows", content: "# Eval skill" },
    ];
    const output = buildLlmsTxt({
      baseUrl: "https://pelen.dev/",
      docs,
      components: components as never,
      skills,
    });

    expect(output).toMatch(/^# pelen\n\n> /);
    expect(output).toContain("@pelen/kit/eval");
    expect(output).toContain("## Docs");
    expect(output).toContain("https://pelen.dev/docs/getting-started.md");
    expect(output).toContain("https://pelen.dev/docs/eval.md");
    expect(output).toContain("/eval");
    expect(output).toContain("## Components");
    expect(output).toContain("https://pelen.dev/docs/components/chat-sidebar.md");
    expect(output).toContain("## Skills");
    expect(output).toContain("https://pelen.dev/skills/pelen-ui.md");
    expect(output).toContain("https://pelen.dev/skills/pelen-eval.md");
    expect(output).toContain("pelen-eval");
    expect(output).toContain("Build with pelen UI");
  });

  it("includes eval in docs page slugs and generated llms.txt from repo content", async () => {
    const extractApiUrl = pathToFileURL(resolve(repoRoot, "scripts/extract-api.mjs")).href;
    const { readDocs } = (await import(extractApiUrl)) as {
      readDocs: () => Array<{ slug: string; title: string; summary: string; markdown: string }>;
    };
    const docs = readDocs();
    expect(docs.map((doc) => doc.slug)).toEqual([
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
      "rpc",
      "testing",
      "components",
      "skills",
    ]);

    const output = buildLlmsTxt({
      baseUrl: "https://pelen.dev/",
      docs,
      components: components as never,
      skills: PELEN_SKILLS.map((skill) => ({
        name: skill.name,
        description: skill.description,
        content: skill.content,
      })),
    });

    expect(output).toContain("@pelen/kit/eval");
    expect(output).toContain("@pelen/kit/eval/server");
    expect(output).toContain("https://pelen.dev/docs/eval.md");
    expect(output).toContain("https://pelen.dev/skills/pelen-eval.md");
    expect(output).toContain("pelen-eval");
  });

  it("assembles llms-full from each docs, component, and skill body", () => {
    const docs = [{ slug: "getting-started", title: "Getting started", summary: "Start", markdown: "# DOC BODY" }];
    const entry = components.find((component) => component.slug === "chat-sidebar")!;
    const skills = [{ name: "pelen-ui", description: "UI skill", content: "# SKILL BODY" }];
    const api = {
      ChatSidebarProps: {
        props: [{ name: "defaultWidth", type: "number", required: false, default: "420", description: "Initial width" }],
      },
    };
    const renderedComponent = renderComponentMarkdown(entry as never, api);
    const output = buildLlmsFull({ docs, components: [entry] as never, api, skills });

    expect(output).toContain("# DOC BODY");
    expect(output).toContain(renderedComponent);
    expect(output).toContain("# SKILL BODY");
    expect(output).toContain("\n\n---\n\n");
  });

  it("renders a component page with usage and extracted props", () => {
    const entry = components.find((component) => component.slug === "chat-sidebar")!;
    const output = renderComponentMarkdown(entry as never, {
      ChatSidebarProps: {
        props: [{ name: "defaultWidth", type: "number", required: false, default: "420", description: "Initial width" }],
      },
    });

    expect(output).toContain("# ChatSidebar");
    expect(output).toContain("```tsx");
    expect(output).toContain("| Prop | Type | Default | Description |");
  });

  it("uses verified caller principals in chat docs authorize examples", () => {
    const chatDoc = readFileSync(resolve(repoRoot, "site/content/chat.md"), "utf8");
    expect(chatDoc).not.toContain('userId: "u_123"');
    expect(chatDoc).not.toContain('userId: "admin"');
    expect(chatDoc).toContain("session.userId");
    expect(chatDoc).toContain("admin.userId");
  });

  it("registers the pre-paint Vite plugin in getting-started docs", () => {
    const startDoc = readFileSync(resolve(repoRoot, "site/content/getting-started.md"), "utf8");
    const prepaintSection = startDoc.slice(startDoc.indexOf("## Pre-paint script"));
    expect(prepaintSection).toMatch(/plugins:\s*\[[^\]]*pelenPrepaint\(\)[^\]]*\]/);
  });

  it("lists both client and server Entry Points for chat, system, eval, and rpc in the README features", () => {
    const readme = readFileSync(resolve(repoRoot, "README.md"), "utf8");
    const start = readme.indexOf("## Features");
    expect(start, "README.md must keep a ## Features section").toBeGreaterThanOrEqual(0);

    const nextHeading = readme.indexOf("\n## ", start + 1);
    const features = readme.slice(start, nextHeading === -1 ? undefined : nextHeading);

    for (const area of ["chat", "system", "eval", "rpc"]) {
      expect(features, `README Features must describe @pelen/kit/${area}`).toContain(`@pelen/kit/${area}`);
      expect(features, `README Features must describe @pelen/kit/${area}/server`).toContain(
        `@pelen/kit/${area}/server`,
      );
    }
  });

  it("describes the full 20-theme catalog in getting started instead of only the three core themes", () => {
    const startDoc = readFileSync(resolve(repoRoot, "site/content/getting-started.md"), "utf8");
    expect(startDoc).toContain("20 built-in themes");
    expect(startDoc).toContain("matte-black");
    expect(startDoc).not.toMatch(/data-theme="tokyo-night"[^.\n]*"rose-pine"[^.\n]*"light"/);
  });

  it("drops obsolete 0.1 to 0.2 migration references from README, runtimes, and the pelen skill", () => {
    for (const path of ["README.md", "site/content/runtimes.md", "skills/pelen/SKILL.md"]) {
      const source = readFileSync(resolve(repoRoot, path), "utf8");
      expect(source, `${path} must not instruct readers to migrate from 0.1`).not.toMatch(
        /upgrading from 0\.1|migrating from 0\.1|0\.1 migration table|moved (?:to Host Entry Points )?in 0\.2/i,
      );
    }
  });

  it("keeps the pre-paint script size claim and storage migration guidance while defaulting dark to matte-black in README", () => {
    const readme = readFileSync(resolve(repoRoot, "README.md"), "utf8");
    expect(readme).toContain("under 800 bytes");
    expect(readme).toContain("storageKey");
    expect(readme).toMatch(/legacyKeys:\s*\[/);
    expect(readme).toContain('data-theme="matte-black"');
    expect(readme).not.toContain('data-theme="tokyo-night"');
  });

  it("documents matte-black as the default dark theme and keeps legacy storage key guidance in the themes guide", () => {
    const themesDoc = readFileSync(resolve(repoRoot, "site/content/themes.md"), "utf8");
    const rows = themesDoc.split(/\r?\n/);
    const themeRow = (id: string) => rows.find((line) => line.startsWith("|") && line.includes(id));

    const matteBlack = themeRow("matte-black");
    expect(matteBlack, "themes.md must list matte-black in the theme catalog and mark it the default dark theme").toBeDefined();
    expect(matteBlack!).toMatch(/default/i);

    const tokyoNight = themeRow("tokyo-night");
    expect(tokyoNight, "themes.md must keep tokyo-night in the theme catalog").toBeDefined();
    expect(tokyoNight!, "tokyo-night must no longer claim the default dark theme").not.toMatch(/default/i);

    expect(themeRow("lothendil"), "themes.md must list lothendil in the theme catalog").toBeDefined();
    expect(themeRow("lothendil-light"), "themes.md must list lothendil-light in the theme catalog").toBeDefined();

    expect(themesDoc).toContain("localStorage");
    expect(themesDoc).toContain("legacyKeys");
  });

  it("provides preview theme context, portal scoping, and single-Toaster toast scoping in ThemeStrip and previews", () => {
    const stripSource = readFileSync(resolve(repoRoot, "site/src/docs/theme-strip.tsx"), "utf8");
    const previewsSource = readPreviews();
    const appSource = readFileSync(resolve(repoRoot, "site/src/app.tsx"), "utf8");
    expect(stripSource).toContain("export function usePreviewTheme");
    expect(stripSource).toContain("export function scopeNextToastTheme");
    expect(stripSource).toContain("PreviewThemeContext.Provider");
    expect(stripSource).not.toContain("<Toaster");
    expect(previewsSource).toContain("usePreviewTheme");
    expect(previewsSource).toContain("scopeNextToastTheme");
    expect(previewsSource).not.toContain("<Toaster");
    expect(appSource.match(/<Toaster\b/g)).toHaveLength(1);
  });

  it("groups docs navigation into collapsible top-level sections, renders a single-row desktop footer, and registers the collapsible preview", () => {
    const appSource = readFileSync(resolve(repoRoot, "site/src/app.tsx"), "utf8");
    const previewsSource = readPreviews("primitives.tsx");

    const navStart = appSource.indexOf("const nav");
    expect(navStart, "app.tsx must define the nav section list").toBeGreaterThanOrEqual(0);
    const navEnd = appSource.indexOf("\n];", navStart);
    expect(navEnd, "app.tsx nav list must close at top level").toBeGreaterThan(navStart);
    const navSource = appSource.slice(navStart, navEnd);

    const learnIndex = navSource.search(/\bid:\s*["']learn["']/);
    const referenceIndex = navSource.search(/\bid:\s*["']reference["']/);
    const componentsIndex = navSource.search(/\bid:\s*["']components["']/);
    const apiIndex = navSource.search(/\bid:\s*["']api["']/);
    expect(learnIndex, 'nav must define id: "learn"').toBeGreaterThanOrEqual(0);
    expect(referenceIndex, 'nav must define id: "reference" after learn').toBeGreaterThan(learnIndex);
    expect(componentsIndex, 'nav must define id: "components" after reference').toBeGreaterThan(referenceIndex);
    expect(apiIndex, 'nav must define id: "api" after components').toBeGreaterThan(componentsIndex);

    const learnSection = navSource.slice(learnIndex, referenceIndex);
    const referenceSection = navSource.slice(referenceIndex, componentsIndex);
    const componentsSection = navSource.slice(componentsIndex, apiIndex);
    const apiSection = navSource.slice(apiIndex);

    expect(learnSection).toMatch(/collapsible:\s*true/);
    expect(learnSection).toMatch(/defaultOpen:\s*true/);

    expect(referenceSection).toMatch(/collapsible:\s*true/);
    expect(referenceSection).toMatch(/defaultOpen:\s*true/);

    expect(componentsSection).toMatch(/collapsible:\s*true/);
    expect(componentsSection).toMatch(/CATEGORIES\.map\(/);
    expect(componentsSection).toMatch(
      /\bid:\s*["']category-["']\s*\+\s*category\.id[\s\S]*?defaultOpen:\s*false[\s\S]*?children:/,
    );

    expect(apiSection).toMatch(/collapsible:\s*true/);
    expect(apiSection).toMatch(/defaultOpen:\s*false/);

    const collapsiblePositions = [...navSource.matchAll(/collapsible:\s*true/g)].map((match) => match.index ?? -1);
    expect(collapsiblePositions).toHaveLength(4);
    expect(collapsiblePositions[0]).toBeGreaterThan(learnIndex);
    expect(collapsiblePositions[0]).toBeLessThan(referenceIndex);
    expect(collapsiblePositions[1]).toBeGreaterThan(referenceIndex);
    expect(collapsiblePositions[1]).toBeLessThan(componentsIndex);
    expect(collapsiblePositions[2]).toBeGreaterThan(componentsIndex);
    expect(collapsiblePositions[2]).toBeLessThan(apiIndex);
    expect(collapsiblePositions[3]).toBeGreaterThan(apiIndex);

    const classTokenLists = [...appSource.matchAll(/class="([^"]*)"/g)].map((match) =>
      match[1]!.split(/\s+/),
    );
    expect(
      classTokenLists.some((tokens) =>
        ["flex", "items-center", "justify-between"].every((token) => tokens.includes(token)),
      ),
      "footer must render a single-row layout",
    ).toBe(true);
    expect(appSource).toMatch(/<ThemeSwitcher\b[^>]*\balign="start"/);
    expect(appSource).toMatch(/<ThemeSwitcher\b[^>]*\bmode="popover"/);

    expect(previewsSource, 'previews must register "collapsible"').toMatch(/["']collapsible["']\s*:/);
  });

  it("escapes prop types containing backslashes before pipes without splitting GFM table columns", () => {
    const entry = components.find((component) => component.slug === "button")!;
    const testProps = [
      { name: "singleSlashPipe", type: "a\\|b", required: false, default: '"a\\|b"', description: "Literal a\\|b value" },
      { name: "quotedSlashPipe", type: '"a\\|b"', required: false, description: "Quoted slash pipe" },
      { name: "doubleSlashPipe", type: '"a\\\\|b"', required: false, description: "Even backslashes before pipe" },
      { name: "tripleSlashPipe", type: '"a\\\\\\|b"', required: false, description: "Odd backslashes before pipe" },
      { name: "backtickType", type: "`foo`", required: false, description: "Contains backticks" },
      { name: "unionType", type: "string | number", required: true, description: "A | B union" },
      { name: "urlSlashPipe", type: "https://example.com/a\\|b", required: false, description: "URL with slash pipe" },
    ];

    const markdown = renderComponentMarkdown(entry as never, {
      ButtonProps: { props: testProps },
    });

    const marked = new Marked({ gfm: true, async: false });
    const tokens = marked.lexer(markdown);
    const table = tokens.find((token): token is Tokens.Table => token.type === "table");
    expect(table).toBeDefined();
    expect(table!.header).toHaveLength(4);
    expect(table!.rows).toHaveLength(testProps.length);

    const html = marked.parse(markdown) as string;
    const decodeEntities = (value: string) =>
      value
        .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&amp;/g, "&");

    const rowMatches = Array.from(html.matchAll(/<tbody>([\s\S]*?)<\/tbody>/g))[0]?.[1] ?? "";
    const trList = Array.from(rowMatches.matchAll(/<tr>([\s\S]*?)<\/tr>/g), (m) => m[1] ?? "");
    expect(trList).toHaveLength(testProps.length);

    for (const [index, prop] of testProps.entries()) {
      expect(table!.rows[index]).toHaveLength(4);
      const cells = Array.from(trList[index]!.matchAll(/<td>([\s\S]*?)<\/td>/g), (m) => m[1] ?? "");
      expect(cells).toHaveLength(4);
      const typeCodeMatch = cells[1]!.match(/^<code>([\s\S]*)<\/code>$/);
      expect(typeCodeMatch, `row ${prop.name}: ${cells[1]}`).not.toBeNull();
      expect(decodeEntities(typeCodeMatch![1]!)).toBe(prop.type);
      expect(decodeEntities(cells[3]!)).toBe(prop.description);
    }
  });

  it("accurately describes Fetch-standard handlers and runtime support in chat docs", () => {
    const chatDoc = readFileSync(resolve(repoRoot, "site/content/chat.md"), "utf8");
    expect(chatDoc).toContain("Request");
    expect(chatDoc).toContain("Response");
    expect(chatDoc).toContain("ReadableStream");
    expect(chatDoc).toContain("Node.js 22.13+");
    expect(chatDoc).not.toContain("nodejs_compat");
    expect(chatDoc).toContain("CooldownStore");
    expect(chatDoc).toContain("@pelen/kit/ai/fs");
    expect(chatDoc).toContain("/runtimes");
    expect(chatDoc).toMatch(
      /`createChatHandler` and `createAiSettingsHandler` return Fetch-standard `\((?:req|request): Request\) => Promise<Response>`/,
    );
    expect(chatDoc).toMatch(/`createSSEResponse` returns a Fetch `Response` directly/);
    expect(chatDoc).not.toMatch(
      /`createChatHandler`, `createSSEResponse`, and `createAiSettingsHandler`.*=> Promise<Response>/,
    );
    expect(chatDoc).not.toMatch(/works in Bun, Deno, Cloudflare Workers, Node/);
  });

  it("prefixes DocProse heading IDs per skill preview on the Skills page", () => {
    const skillsRoute = readFileSync(resolve(repoRoot, "site/src/routes/skills.tsx"), "utf8");
    expect(skillsRoute).toContain("idPrefix={skill.name}");
  });

  it("matches real pelen/ai, pelen/ui icon, and pelen/rpc signatures across docs and live previews", () => {
    const rpcDoc = readFileSync(resolve(repoRoot, "site/content/rpc.md"), "utf8");
    expect(rpcDoc).not.toContain("router.structured");
    expect(rpcDoc).toContain("router.completeObject");
    expect(rpcDoc).toContain("trpcEvalClient(trpc.eval)");
    expect(rpcDoc).not.toContain("trpcEvalClient(trpc)");

    const iconsDoc = readFileSync(resolve(repoRoot, "site/content/icons.md"), "utf8");
    expect(iconsDoc).not.toMatch(/<Icon(?!Button\b)\w+[^>]*\blabel=/);
    expect(iconsDoc).not.toContain('role="img"');
    expect(iconsDoc).toContain('<IconButton label="Copy snippet">');
    expect(iconsDoc).toContain('<IconCopy size={18} />');
    expect(iconsDoc).toContain('aria-hidden="true"');

    const themesRoute = readFileSync(resolve(repoRoot, "site/src/routes/themes.tsx"), "utf8");
    expect(themesRoute).toContain('anthropic({ defaultModel: "claude-sonnet-5-5" })');
    expect(themesRoute).toContain("router.complete(");
    expect(themesRoute).not.toContain("router.chat(");
    expect(themesRoute).toContain("res.route.provider");
    expect(themesRoute).not.toContain("res.provider");

    const codeBlockDoc = components.find((component) => component.slug === "code-block")!;
    expect(codeBlockDoc.usage).toContain('anthropic({ defaultModel: "claude-sonnet-5-5" })');
    for (const component of components) {
      expect(component.usage, `${component.slug} must not call anthropic() without defaultModel`).not.toContain("anthropic()");
    }
  });

  it("renders geometric copy/check SVG icons with toggled aria-label in DocProse code copy buttons", () => {
    const docProseSource = readFileSync(resolve(repoRoot, "site/src/docs/doc-prose.tsx"), "utf8");
    const stylesSource = readFileSync(resolve(repoRoot, "site/src/styles.css"), "utf8");

    expect(docProseSource).toContain("http://www.w3.org/2000/svg");
    expect(docProseSource).toContain('copied ? "Copied" : "Copy code"');
    expect(docProseSource).not.toContain('button.textContent = "Copy"');
    expect(docProseSource).not.toContain('copied ? "Copied" : "Copy"');
    expect(stylesSource).toMatch(/\.doc-prose\s+\.doc-code-copy\s*\{[^}]*display:\s*inline-flex/);
  });

  it("matches pelen/eval untrusted tags, copilot tool names, and site build/tsconfig paths", () => {
    const evalDoc = readFileSync(resolve(repoRoot, "site/content/eval.md"), "utf8");
    expect(evalDoc).toContain("<untrusted_input>");
    expect(evalDoc).toContain("<untrusted_output>");
    expect(evalDoc).toContain("<untrusted_expected>");
    expect(evalDoc).not.toContain("<untrusted_artifact>");
    expect(evalDoc).not.toContain("eval_inspect_dataset");
    expect(evalDoc).toContain("trpcEvalClient(trpc.eval)");
    expect(evalDoc).not.toContain("trpcEvalClient(trpc)");

    const evalSkill = readFileSync(resolve(repoRoot, "skills/pelen-eval/SKILL.md"), "utf8");
    expect(evalSkill).toContain("trpcEvalClient(trpc.eval)");
    expect(evalSkill).not.toContain("trpcEvalClient(trpc)");
    expect(evalSkill).toContain("client={client}");

    const copilotTools = createEvalCopilotTools({
      engine: createEvalEngine({ store: memoryEvalStore() }),
    });
    expect(copilotTools).toHaveLength(8);
    for (const tool of copilotTools) {
      expect(evalDoc, `site/content/eval.md missing copilot tool ${tool.name}`).toContain(`\`${tool.name}\``);
    }

    const siteTsconfig = JSON.parse(readFileSync(resolve(repoRoot, "site/tsconfig.json"), "utf8")) as {
      compilerOptions: { paths: Record<string, string[]> };
    };
    expect(siteTsconfig.compilerOptions.paths["@pelen/kit/eval"]).toEqual(["../src/eval/index.ts"]);
    expect(siteTsconfig.compilerOptions.paths["@pelen/kit/eval/server"]).toEqual(["../src/eval/server/index.ts"]);

    const viteConfig = readFileSync(resolve(repoRoot, "site/vite.config.ts"), "utf8");
    expect(viteConfig).toMatch(/find:\s*\/\^@pelen\\\/kit\\\/\([^)]*\beval\b[^)]*\)\$\//);
    expect(viteConfig).toMatch(/find:\s*\/\^@pelen\\\/kit\\\/\([^)]*\beval\b[^)]*\)\\\/server\$\//);
  });

  it("configures https://pelen.dev/ as the default site URL, root base, and canonical metadata", async () => {
    const extractApiUrl = pathToFileURL(resolve(repoRoot, "scripts/extract-api.mjs")).href;
    const extractApi = (await import(extractApiUrl)) as { DEFAULT_SITE_URL?: string };
    expect(extractApi.DEFAULT_SITE_URL).toBe("https://pelen.dev/");

    const viteConfig = readFileSync(resolve(repoRoot, "site/vite.config.ts"), "utf8");
    expect(viteConfig).not.toContain("/pelen/");
    expect(viteConfig).toMatch(/PELEN_BASE\s*\?\?\s*["']\/["']/);
    expect(viteConfig).toContain('.replace(/\\/+$/, "")');

    const skillsDoc = readFileSync(resolve(repoRoot, "site/content/skills.md"), "utf8");
    expect(skillsDoc).toContain("https://pelen.dev/skills/pelen-ui.md");
    expect(skillsDoc).toContain("https://pelen.dev/skills/pelen-skills.md");
    expect(skillsDoc).not.toContain("dennisloska.github.io");

    const indexHtml = readFileSync(resolve(repoRoot, "site/index.html"), "utf8");
    expect(indexHtml).toContain('<link rel="canonical" href="https://pelen.dev/" />');
    expect(indexHtml).toContain('property="og:url" content="https://pelen.dev/"');
    expect(indexHtml).toContain('property="og:type"');
    expect(indexHtml).toContain('name="twitter:card"');

    const siteLibPath = resolve(repoRoot, "site/src/lib/site.ts");
    expect(existsSync(siteLibPath), "expected site/src/lib/site.ts to exist").toBe(true);
    const siteLib = readFileSync(siteLibPath, "utf8");
    expect(siteLib).toContain("SITE_URL");
    expect(siteLib).toContain("canonicalUrl");

    const appSource = readFileSync(resolve(repoRoot, "site/src/app.tsx"), "utf8");
    expect(appSource).toContain("canonicalUrl");
    expect(appSource).toContain("KNOWN_PATHS");
    expect(appSource).toContain("KNOWN_PATHS.has(path)");
    expect(appSource).toContain("/components/${entry.slug}");
    expect(appSource).toContain('meta[name="robots"]');
    expect(appSource).toContain("robotsMeta?.remove()");
    expect(appSource).toContain("canonicalLink?.remove()");
    expect(appSource).toContain("ogUrl?.remove()");
    expect(appSource).toContain('"noindex"');
  });

  it("computes canonicalUrl, stripBase, and assetUrl at root / and with /pelen/ base", async () => {
    vi.doMock("@pelen/kit/ui", () => ({ toast: () => undefined }));
    try {
      vi.resetModules();
      vi.stubEnv("BASE_URL", "/");
      vi.stubGlobal("__PELEN_SITE_URL__", "https://pelen.dev///");
      const rootSite = await import("../../site/src/lib/site.js");
      expect(rootSite.BASE_URL).toBe("/");
      expect(rootSite.ROUTER_BASE).toBe("");
      expect(rootSite.SITE_URL).toBe("https://pelen.dev");
      expect(rootSite.canonicalUrl("/")).toBe("https://pelen.dev/");
      expect(rootSite.canonicalUrl("/themes")).toBe("https://pelen.dev/themes");
      expect(rootSite.canonicalUrl("/themes/")).toBe("https://pelen.dev/themes");
      expect(rootSite.assetUrl("llms.txt")).toBe("/llms.txt");
      expect(rootSite.assetUrl("/docs/eval.md")).toBe("/docs/eval.md");
      expect(rootSite.stripBase("/")).toBe("/");
      expect(rootSite.stripBase("/themes/")).toBe("/themes");
      expect(rootSite.stripBase("/components/chat-sidebar/")).toBe("/components/chat-sidebar");

      vi.resetModules();
      vi.stubEnv("BASE_URL", "/pelen/");
      vi.stubGlobal("__PELEN_SITE_URL__", "https://pelen.dev/");
      const subpathSite = await import("../../site/src/lib/site.js");
      expect(subpathSite.BASE_URL).toBe("/pelen/");
      expect(subpathSite.ROUTER_BASE).toBe("/pelen");
      expect(subpathSite.canonicalUrl("/")).toBe("https://pelen.dev/");
      expect(subpathSite.canonicalUrl("/getting-started/")).toBe("https://pelen.dev/getting-started");
      expect(subpathSite.assetUrl("llms.txt")).toBe("/pelen/llms.txt");
      expect(subpathSite.assetUrl("/docs/eval.md")).toBe("/pelen/docs/eval.md");
      expect(subpathSite.stripBase("/pelen")).toBe("/");
      expect(subpathSite.stripBase("/pelen/")).toBe("/");
      expect(subpathSite.stripBase("/pelen/themes/")).toBe("/themes");
      expect(subpathSite.stripBase("/pelen-other")).toBe("/pelen-other");
    } finally {
      vi.doUnmock("@pelen/kit/ui");
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });

  it("builds Cloudflare Pages _headers, robots.txt, sitemap.xml, and route HTML metadata", () => {
    const helpers = siteDocs as typeof siteDocs & {
      buildCloudflareHeaders?: () => string;
      buildRobotsTxt?: (baseUrl: string) => string;
      buildSitemapXml?: (baseUrl: string, routes: string[]) => string;
      routeCanonicalUrl?: (baseUrl: string, route: string) => string;
      rewriteRouteHtml?: (
        html: string,
        options: { canonicalUrl?: string; noindex?: boolean },
      ) => string;
    };

    expect(typeof helpers.buildCloudflareHeaders).toBe("function");
    const headers = helpers.buildCloudflareHeaders!();
    const parseBlocks = (content: string) => {
      const blocks = new Map<string, string[]>();
      let current: string | null = null;
      for (const rawLine of content.split(/\r?\n/)) {
        const line = rawLine.trimEnd();
        if (!line.trim() || line.trimStart().startsWith("#")) continue;
        if (!/^\s/.test(line)) {
          current = line.trim();
          if (!blocks.has(current)) blocks.set(current, []);
        } else if (current) {
          blocks.get(current)!.push(line.trim());
        }
      }
      return blocks;
    };
    const blocks = parseBlocks(headers);

    const rootHeaders = blocks.get("/*") ?? [];
    expect(rootHeaders).toContain("X-Content-Type-Options: nosniff");
    expect(rootHeaders).toContain("X-Frame-Options: DENY");
    expect(rootHeaders).toContain("Referrer-Policy: strict-origin-when-cross-origin");
    expect(rootHeaders.some((h) => h.startsWith("Permissions-Policy:"))).toBe(true);
    expect(rootHeaders).toContain("Cache-Control: public, max-age=0, must-revalidate");

    expect(blocks.has("/*.html")).toBe(false);
    expect(blocks.has("/skills/*")).toBe(false);

    const expectDetachedCacheControl = (path: string, expectedCacheControl: string) => {
      const block = blocks.get(path) ?? [];
      const detachIdx = block.indexOf("! Cache-Control");
      const cacheIdx = block.indexOf(`Cache-Control: ${expectedCacheControl}`);
      expect(detachIdx, `${path} must detach Cache-Control`).toBeGreaterThanOrEqual(0);
      expect(
        cacheIdx,
        `${path} must set Cache-Control: ${expectedCacheControl} after ! Cache-Control`,
      ).toBeGreaterThan(detachIdx);
    };

    expectDetachedCacheControl("/assets/*", "public, max-age=31536000, immutable");
    expectDetachedCacheControl("/llms.txt", "public, max-age=3600");
    expectDetachedCacheControl("/llms-full.txt", "public, max-age=3600");
    expectDetachedCacheControl("/*.md", "public, max-age=3600");
    expectDetachedCacheControl("/robots.txt", "public, max-age=3600");
    expectDetachedCacheControl("/sitemap.xml", "public, max-age=3600");

    expect(blocks.get("/llms.txt")).toContain("Content-Type: text/plain; charset=utf-8");
    expect(blocks.get("/llms-full.txt")).toContain("Content-Type: text/plain; charset=utf-8");
    expect(blocks.get("/robots.txt")).toContain("Content-Type: text/plain; charset=utf-8");
    expect(blocks.get("/*.md")).toContain("Content-Type: text/markdown; charset=utf-8");
    expect(blocks.get("/sitemap.xml")).toContain("Content-Type: application/xml; charset=utf-8");

    expect(typeof helpers.routeCanonicalUrl).toBe("function");
    expect(helpers.routeCanonicalUrl!("https://pelen.dev///", "/")).toBe("https://pelen.dev/");
    expect(helpers.routeCanonicalUrl!("https://pelen.dev///", "/themes/")).toBe(
      "https://pelen.dev/themes",
    );

    const multiSlashLlms = buildLlmsTxt({
      baseUrl: "https://pelen.dev///",
      docs: [{ slug: "getting-started", title: "Start", summary: "Install", markdown: "# Start" }],
      components: [components[0]! as never],
      skills: [{ name: "pelen-ui", description: "UI", content: "# UI" }],
    });
    expect(multiSlashLlms).toContain("https://pelen.dev/llms-full.txt");
    expect(multiSlashLlms).toContain("https://pelen.dev/docs/getting-started.md");
    expect(multiSlashLlms).toContain("https://pelen.dev/skills/pelen-ui.md");
    expect(multiSlashLlms).not.toContain("https://pelen.dev//");

    expect(typeof helpers.buildRobotsTxt).toBe("function");
    const robots = helpers.buildRobotsTxt!("https://pelen.dev/");
    expect(robots).toContain("User-agent: *");
    expect(robots).toContain("Allow: /");
    expect(robots).toContain("Sitemap: https://pelen.dev/sitemap.xml");
    expect(helpers.buildRobotsTxt!("https://pelen.dev///")).toBe(robots);

    expect(typeof helpers.buildSitemapXml).toBe("function");
    const sitemap = helpers.buildSitemapXml!("https://pelen.dev/", [
      "/",
      "/getting-started",
      "/components/chat-sidebar",
    ]);
    expect(sitemap).toMatch(/^<\?xml version="1\.0" encoding="UTF-8"\?>/);
    expect(sitemap).toContain("<urlset");
    expect(sitemap).toContain("<loc>https://pelen.dev/</loc>");
    expect(sitemap).toContain("<loc>https://pelen.dev/getting-started</loc>");
    expect(sitemap).toContain("<loc>https://pelen.dev/components/chat-sidebar</loc>");
    expect(sitemap).toContain("</urlset>");
    expect(
      helpers.buildSitemapXml!("https://pelen.dev///", [
        "/",
        "/getting-started",
        "/components/chat-sidebar",
      ]),
    ).toBe(sitemap);

    expect(typeof helpers.rewriteRouteHtml).toBe("function");
    const sampleHtml = [
      "<!doctype html>",
      "<html><head>",
      '<link rel="canonical" href="https://pelen.dev/" />',
      '<meta property="og:url" content="https://pelen.dev/" />',
      "</head><body></body></html>",
    ].join("\n");

    const rewritten = helpers.rewriteRouteHtml!(sampleHtml, {
      canonicalUrl: "https://pelen.dev/themes",
    });
    expect(rewritten).toContain('<link rel="canonical" href="https://pelen.dev/themes" />');
    expect(rewritten).toContain('<meta property="og:url" content="https://pelen.dev/themes" />');
    expect(rewritten).not.toContain('href="https://pelen.dev/"');

    const noindexHtml = helpers.rewriteRouteHtml!(sampleHtml, { noindex: true });
    expect(noindexHtml).not.toContain('rel="canonical"');
    expect(noindexHtml).not.toContain('property="og:url"');
    expect(noindexHtml).toContain('<meta name="robots" content="noindex" />');

    const reversedRobotsHtml = [
      "<!doctype html>",
      "<html><head>",
      '<meta content="noindex, nofollow" name="robots" />',
      "</head><body></body></html>",
    ].join("\n");
    const reversedNoindex = helpers.rewriteRouteHtml!(reversedRobotsHtml, { noindex: true });
    expect(reversedNoindex.match(/name=["']robots["']/gi)).toHaveLength(1);

    const minimalHtml = "<!doctype html>\n<html>\n  <head>\n    <title>Test</title>\n  </head>\n  <body></body>\n</html>";
    const inserted = helpers.rewriteRouteHtml!(minimalHtml, {
      canonicalUrl: "https://pelen.dev/eval",
    });
    expect(inserted).toContain('<link rel="canonical" href="https://pelen.dev/eval" />');
    expect(inserted).toContain('<meta property="og:url" content="https://pelen.dev/eval" />');
    expect(inserted.indexOf('rel="canonical"')).toBeLessThan(inserted.indexOf("</head>"));
    expect(inserted.indexOf('property="og:url"')).toBeLessThan(inserted.indexOf("</head>"));

    const partialHtml =
      '<!doctype html>\n<html>\n  <head>\n    <link rel="canonical" href="https://pelen.dev/" />\n  </head>\n  <body></body>\n</html>';
    const partialRewritten = helpers.rewriteRouteHtml!(partialHtml, {
      canonicalUrl: "https://pelen.dev/rpc",
    });
    expect(partialRewritten.match(/rel="canonical"/g)).toHaveLength(1);
    expect(partialRewritten).toContain('<link rel="canonical" href="https://pelen.dev/rpc" />');
    expect(partialRewritten).toContain('<meta property="og:url" content="https://pelen.dev/rpc" />');

    const specialUrl = `https://pelen.dev/search?a=1&b="$&'$1"`;
    const escapedSpecialUrl = "https://pelen.dev/search?a=1&amp;b=&quot;$&amp;&#39;$1&quot;";
    const specialRewritten = helpers.rewriteRouteHtml!(sampleHtml, { canonicalUrl: specialUrl });
    expect(specialRewritten).toContain(`<link rel="canonical" href="${escapedSpecialUrl}" />`);
    expect(specialRewritten).toContain(`<meta property="og:url" content="${escapedSpecialUrl}" />`);
    const specialInserted = helpers.rewriteRouteHtml!(minimalHtml, { canonicalUrl: specialUrl });
    expect(specialInserted).toContain(`<link rel="canonical" href="${escapedSpecialUrl}" />`);
    expect(specialInserted).toContain(`<meta property="og:url" content="${escapedSpecialUrl}" />`);
  });

  const titledBaseHtml = [
    "<!doctype html>",
    "<html>",
    "  <head>",
    "    <title>Old</title>",
    '    <meta property="og:title" content="Old" />',
    '    <meta name="twitter:title" content="Old" />',
    '    <link rel="canonical" href="https://pelen.dev/" />',
    '    <meta property="og:url" content="https://pelen.dev/" />',
    "  </head>",
    '  <body><div id="root"></div></body>',
    "</html>",
  ].join("\n");

  it("rewrites title, og:title, and twitter:title with HTML-escaped titles and a literal $1", () => {
    const helpers = siteDocs as typeof siteDocs & {
      rewriteRouteHtml?: (
        html: string,
        options: { canonicalUrl?: string; noindex?: boolean; title?: string },
      ) => string;
    };

    const escapedTitle = "Agents &amp; &lt;tools&gt; &quot;$1&quot; · pelen";
    const rewritten = helpers.rewriteRouteHtml!(titledBaseHtml, {
      canonicalUrl: "https://pelen.dev/agents",
      title: 'Agents & <tools> "$1" · pelen',
    });

    expect(rewritten).toContain(`<title>${escapedTitle}</title>`);
    expect(rewritten).toContain(`<meta property="og:title" content="${escapedTitle}" />`);
    expect(rewritten).toContain(`<meta name="twitter:title" content="${escapedTitle}" />`);
    expect(rewritten).not.toContain("<title>Old</title>");
    expect(rewritten).not.toContain('content="Old"');
    // `$1` must survive literally, never expand as a String.prototype.replace backreference.
    expect(rewritten).toContain('&quot;$1&quot;');
    expect(rewritten).toContain('<link rel="canonical" href="https://pelen.dev/agents" />');
    expect(rewritten).toContain('<meta property="og:url" content="https://pelen.dev/agents" />');

    const twice = helpers.rewriteRouteHtml!(rewritten, {
      canonicalUrl: "https://pelen.dev/agents",
      title: 'Agents & <tools> "$1" · pelen',
    });
    expect(twice.match(/<title>/g)).toHaveLength(1);
    expect(twice.match(/property="og:title"/g)).toHaveLength(1);
    expect(twice.match(/name="twitter:title"/g)).toHaveLength(1);
    expect(twice).toContain(`<title>${escapedTitle}</title>`);
    expect(twice).toContain(`content="${escapedTitle}"`);
  });

  it("matches title meta tags independent of attribute order", () => {
    const helpers = siteDocs as typeof siteDocs & {
      rewriteRouteHtml?: (
        html: string,
        options: { canonicalUrl?: string; noindex?: boolean; title?: string },
      ) => string;
    };

    const reversedHtml = [
      "<!doctype html>",
      "<html>",
      "  <head>",
      "    <title>Old</title>",
      '    <meta content="Old" property="og:title" />',
      '    <meta content="Old" name="twitter:title" />',
      "  </head>",
      "  <body></body>",
      "</html>",
    ].join("\n");

    const rewritten = helpers.rewriteRouteHtml!(reversedHtml, { title: "RPC (tRPC + Zod) · pelen" });

    expect(rewritten.match(/property="og:title"/g)).toHaveLength(1);
    expect(rewritten.match(/name="twitter:title"/g)).toHaveLength(1);
    expect(rewritten).not.toContain('content="Old"');
    expect(rewritten).toContain("<title>RPC (tRPC + Zod) · pelen</title>");
    expect(rewritten).toContain('content="RPC (tRPC + Zod) · pelen"');
  });

  it("inserts missing title metadata before </head> and keeps untitled rewrites unchanged", () => {
    const helpers = siteDocs as typeof siteDocs & {
      rewriteRouteHtml?: (
        html: string,
        options: { canonicalUrl?: string; noindex?: boolean; title?: string },
      ) => string;
    };

    const bareHtml = "<!doctype html>\n<html>\n  <head>\n  </head>\n  <body></body>\n</html>";
    const titled = helpers.rewriteRouteHtml!(bareHtml, { title: "Themes · pelen" });

    expect(titled).toContain("<title>Themes · pelen</title>");
    expect(titled.match(/<title>/g)).toHaveLength(1);
    expect(titled.match(/property="og:title"/g)).toHaveLength(1);
    expect(titled.match(/name="twitter:title"/g)).toHaveLength(1);
    for (const fragment of ["<title>", 'property="og:title"', 'name="twitter:title"']) {
      expect(titled.indexOf(fragment), `${fragment} must be inserted before </head>`).toBeLessThan(
        titled.indexOf("</head>"),
      );
    }

    // Omitting the title option must preserve the previous metadata-only behavior.
    const untitled = helpers.rewriteRouteHtml!(bareHtml, { canonicalUrl: "https://pelen.dev/themes" });
    expect(untitled).not.toContain("<title>");
    expect(untitled).not.toContain('property="og:title"');
    expect(untitled).not.toContain('name="twitter:title"');
  });

  it("writes the not-found title into 404 metadata with one noindex and no canonical URL", () => {
    const helpers = siteDocs as typeof siteDocs & {
      rewriteRouteHtml?: (
        html: string,
        options: { canonicalUrl?: string; noindex?: boolean; title?: string },
      ) => string;
    };

    const notFound = helpers.rewriteRouteHtml!(titledBaseHtml, {
      noindex: true,
      title: NOT_FOUND_TITLE,
    });

    expect(notFound).toContain(`<title>${NOT_FOUND_TITLE}</title>`);
    expect(notFound).toContain(`<meta property="og:title" content="${NOT_FOUND_TITLE}" />`);
    expect(notFound).toContain(`<meta name="twitter:title" content="${NOT_FOUND_TITLE}" />`);
    expect(notFound.match(/<meta\b[^>]*\bname=["']robots["'][^>]*>/gi)).toHaveLength(1);
    expect(notFound).toContain('content="noindex"');
    expect(notFound).not.toContain('rel="canonical"');
    expect(notFound).not.toContain('property="og:url"');
  });

  const routeBaseHtml = [
    "<!doctype html>",
    "<html>",
    "  <head>",
    '    <link rel="canonical" href="https://pelen.dev/" />',
    '    <meta property="og:url" content="https://pelen.dev/" />',
    "  </head>",
    '  <body><div id="root"></div></body>',
    "</html>",
  ].join("\n");

  function withRouteDist(run: (distDir: string, written: string[]) => void, setup?: (distDir: string) => void) {
    const distDir = mkdtempSync(join(tmpdir(), "pelen-site-routes-"));
    try {
      setup?.(distDir);
      const written = writeRouteHtmlFiles({
        distDir,
        baseHtml: routeBaseHtml,
        siteUrl: "https://pelen.dev",
        routes: siteRoutes(components as never),
      });
      run(distDir, written);
    } finally {
      rmSync(distDir, { recursive: true, force: true });
    }
  }

  it("maps routes to flat Cloudflare Pages HTML files", () => {
    expect(routeHtmlFile("/")).toBe("index.html");
    expect(routeHtmlFile("/getting-started")).toBe("getting-started.html");
    expect(routeHtmlFile("/components/chat-sidebar")).toBe("components/chat-sidebar.html");
  });

  it("emits every route as a flat <route>.html file with no <route>/index.html copies", () => {
    withRouteDist((distDir, written) => {
      const routes = siteRoutes(components as never);
      expect(written).toEqual([...routes.map(routeHtmlFile), "404.html"]);

      for (const route of routes) {
        const flatFile = routeHtmlFile(route);
        expect(
          existsSync(resolve(distDir, flatFile)),
          `Cloudflare Pages serves ${route} only from <dist>/${flatFile}`,
        ).toBe(true);

        if (route !== "/") {
          expect(
            existsSync(resolve(distDir, `.${route}`, "index.html")),
            `<dist>${route}/index.html must not exist; Cloudflare Pages only serves <dist>${route}.html`,
          ).toBe(false);
        }
      }

      // Route copies must not survive as directories for any non-root route.
      const leftovers = readdirSync(distDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .filter((name) => existsSync(resolve(distDir, name, "index.html")));
      expect(leftovers, "route directories with index.html copies must not be written").toEqual([]);
    });
  });

  it("keeps per-route canonical metadata in the flat route files and noindex in 404.html", () => {
    withRouteDist((distDir) => {
      const rootHtml = readFileSync(resolve(distDir, "index.html"), "utf8");
      expect(rootHtml).toContain('<link rel="canonical" href="https://pelen.dev/" />');
      expect(rootHtml).toContain('<meta property="og:url" content="https://pelen.dev/" />');

      for (const [file, canonicalUrl] of [
        ["getting-started.html", "https://pelen.dev/getting-started"],
        ["components.html", "https://pelen.dev/components"],
        ["components/chat-sidebar.html", "https://pelen.dev/components/chat-sidebar"],
      ] as const) {
        expect(existsSync(resolve(distDir, file)), `<dist>/${file} is missing`).toBe(true);
        const html = readFileSync(resolve(distDir, file), "utf8");
        expect(html, `${file} canonical`).toContain(`<link rel="canonical" href="${canonicalUrl}" />`);
        expect(html, `${file} og:url`).toContain(`<meta property="og:url" content="${canonicalUrl}" />`);
        expect(html.match(/rel="canonical"/g), `${file} has one canonical`).toHaveLength(1);
      }

      const notFoundHtml = readFileSync(resolve(distDir, "404.html"), "utf8");
      expect(notFoundHtml).toContain("noindex");
      expect(notFoundHtml).not.toContain('rel="canonical"');
      expect(notFoundHtml).not.toContain('property="og:url"');
    });
  });

  it("writes route-specific titles into flat HTML files and the not-found title into 404.html", () => {
    const apiPages = [
      { slug: "chat", specifier: "@pelen/kit/chat" },
      { slug: "chat-server", specifier: "@pelen/kit/chat/server" },
    ];
    const routes = ["/", "/agents", "/components/chat-sidebar", "/api/chat-server"];
    const writeWithTitles = writeRouteHtmlFiles as unknown as (options: {
      distDir: string;
      baseHtml: string;
      siteUrl: string;
      routes: string[];
      titleForRoute?: (route: string) => string;
      notFoundTitle?: string;
    }) => string[];

    const distDir = mkdtempSync(join(tmpdir(), "pelen-site-titles-"));
    const plainDir = mkdtempSync(join(tmpdir(), "pelen-site-untitled-"));
    try {
      const written = writeWithTitles({
        distDir,
        baseHtml: titledBaseHtml,
        siteUrl: "https://pelen.dev",
        routes,
        titleForRoute: (route) => resolveRouteTitle(route, { components, apiPages }),
        notFoundTitle: NOT_FOUND_TITLE,
      });
      expect(written).toEqual([
        "index.html",
        "agents.html",
        "components/chat-sidebar.html",
        "api/chat-server.html",
        "404.html",
      ]);

      const expectedTitles: Array<[string, string]> = [
        ["index.html", HOME_TITLE],
        ["agents.html", "Agents &amp; tools · pelen"],
        ["components/chat-sidebar.html", "ChatSidebar · pelen"],
        ["api/chat-server.html", "@pelen/kit/chat/server · API reference · pelen"],
        ["404.html", NOT_FOUND_TITLE],
      ];
      for (const [file, title] of expectedTitles) {
        const html = readFileSync(resolve(distDir, file), "utf8");
        expect(html, `${file} <title>`).toContain(`<title>${title}</title>`);
        expect(html, `${file} og:title`).toContain(`property="og:title" content="${title}"`);
        expect(html, `${file} twitter:title`).toContain(`name="twitter:title" content="${title}"`);
      }

      const agentsHtml = readFileSync(resolve(distDir, "agents.html"), "utf8");
      expect(agentsHtml).toContain('<link rel="canonical" href="https://pelen.dev/agents" />');
      expect(agentsHtml).toContain('<meta property="og:url" content="https://pelen.dev/agents" />');

      const notFoundHtml = readFileSync(resolve(distDir, "404.html"), "utf8");
      expect(notFoundHtml.match(/<meta\b[^>]*\bname=["']robots["'][^>]*>/gi)).toHaveLength(1);
      expect(notFoundHtml).not.toContain('rel="canonical"');
      expect(notFoundHtml).not.toContain('property="og:url"');

      // Callers that omit the title options keep the previous metadata-only behavior.
      writeRouteHtmlFiles({
        distDir: plainDir,
        baseHtml: titledBaseHtml,
        siteUrl: "https://pelen.dev",
        routes: ["/agents"],
      });
      const untitledHtml = readFileSync(resolve(plainDir, "agents.html"), "utf8");
      expect(untitledHtml).toContain("<title>Old</title>");
      expect(untitledHtml).toContain('content="Old"');
      expect(untitledHtml).toContain('<link rel="canonical" href="https://pelen.dev/agents" />');
    } finally {
      rmSync(distDir, { recursive: true, force: true });
      rmSync(plainDir, { recursive: true, force: true });
    }
  });

  it("serves the /skills route from skills.html while keeping skill downloads under <dist>/skills/", () => {
    withRouteDist(
      (distDir) => {
        expect(existsSync(resolve(distDir, "skills.html")), "expected skills.html for the /skills route").toBe(true);
        expect(
          existsSync(resolve(distDir, "skills/index.html")),
          "skills/index.html route copy must not exist; the /skills directory holds skill downloads only",
        ).toBe(false);

        const downloads = readdirSync(resolve(distDir, "skills")).sort();
        expect(downloads).toEqual(["pelen-skills.md", "pelen-ui.md"]);
        expect(readFileSync(resolve(distDir, "skills/pelen-skills.md"), "utf8")).toBe("# bundle\n");
      },
      (distDir) => {
        mkdirSync(resolve(distDir, "skills"), { recursive: true });
        writeFileSync(resolve(distDir, "skills/pelen-skills.md"), "# bundle\n");
        writeFileSync(resolve(distDir, "skills/pelen-ui.md"), "# ui\n");
      },
    );
  });

  it("copies generated docs recursively and emits flat API route html files", () => {
    const from = mkdtempSync(join(tmpdir(), "pelen-gen-"));
    const to = mkdtempSync(join(tmpdir(), "pelen-dist-"));
    try {
      mkdirSync(join(from, "components"), { recursive: true });
      mkdirSync(join(from, "api"), { recursive: true });
      writeFileSync(join(from, "components/button.md"), "# Button\n");
      writeFileSync(join(from, "api/chat.md"), "# chat\n");
      writeFileSync(join(from, "api/index.md"), "# API reference\n");
      writeFileSync(join(from, "api/ignore.json"), "{}");
      expect(copyMarkdownTree(from, to).sort()).toEqual(["api/chat.md", "api/index.md", "components/button.md"]);
      expect(readFileSync(join(to, "api/chat.md"), "utf8")).toBe("# chat\n");
      const written = writeRouteHtmlFiles({
        distDir: to,
        baseHtml: '<html><head><link rel="canonical" href="https://pelen.dev/" /></head></html>',
        siteUrl: "https://pelen.dev",
        routes: apiRoutes([{ slug: "kit", aliasOf: "ai" }, { slug: "chat" }]),
      });
      expect(written).toEqual(["api.html", "api/chat.html", "404.html"]);
      expect(readFileSync(join(to, "api/chat.html"), "utf8")).toContain('href="https://pelen.dev/api/chat"');
    } finally {
      rmSync(from, { recursive: true, force: true });
      rmSync(to, { recursive: true, force: true });
    }
  });

  it("keeps KNOWN_PATHS and static <Route> declarations in site/src/app.tsx in parity with siteRoutes(components)", () => {
    const appSource = readFileSync(resolve(repoRoot, "site/src/app.tsx"), "utf8");

    const knownPathsBlock = appSource.match(/const\s+KNOWN_PATHS\s*=\s*new\s+Set(?:<[^>]+>)?\(\s*\[([\s\S]*?)\]\s*\)/);
    expect(knownPathsBlock, "expected KNOWN_PATHS Set declaration in site/src/app.tsx").not.toBeNull();

    const knownStaticPaths = Array.from(
      knownPathsBlock![1]!.matchAll(/["'](\/[^"']*)["']/g),
      (match) => match[1]!,
    );
    expect(knownPathsBlock![1]).toMatch(/\.\.\.components\.map\(\s*\(\s*\w+\s*\)\s*=>\s*`\/components\/\$\{\w+\.slug\}`\s*\)/);
    expect(knownPathsBlock![1]).toMatch(/\.\.\.API_PATHS/);
    const routeStaticPaths = Array.from(
      appSource.matchAll(/<Route\s+path=["'](\/[^"':*]*)["']/g),
      (match) => match[1]!,
    ).filter((path) => path !== "/api");
    expect(appSource).toMatch(/<Route\s+path=["']\/components\/:slug["']/);
    expect(appSource).toMatch(/<Route\s+path=["']\/api["']/);
    expect(appSource).toMatch(/<Route\s+path=["']\/api\/:slug["']/);

    const componentPaths = components.map((component) => `/components/${component.slug}`);
    const expectedRoutes = siteRoutes(components as never);

    expect([...knownStaticPaths, ...componentPaths]).toEqual(expectedRoutes);
    expect([...routeStaticPaths, ...componentPaths]).toEqual(expectedRoutes);
  });

  it("strips YAML frontmatter from SKILL.md previews without dropping ordinary horizontal rules", async () => {
    const { loadDocProseModule } = await import("./helpers/load-doc-prose.js");
    const { renderMarkdown } = loadDocProseModule();

    for (const skill of PELEN_SKILLS) {
      const html = renderMarkdown(skill.content, { idPrefix: skill.name });
      expect(html, `${skill.name} should not render frontmatter as an h2`).not.toMatch(
        /<h2\b[^>]*>[\s\S]*?name:\s*pelen/i,
      );
      expect(html, `${skill.name} should not start with a frontmatter <hr>`).not.toMatch(/^\s*<hr\s*\/?>/);
      expect(html, `${skill.name} should still render its primary heading`).toMatch(/<h1\b/);
    }

    const withRule = renderMarkdown("Before\n\n---\n\nAfter");
    expect(withRule).toContain("<hr>");
    expect(withRule).toContain("<p>Before</p>");
    expect(withRule).toContain("<p>After</p>");

    // Regression test for linear-time matching on unclosed frontmatter with indented lines.
    const unclosedIndented = `---\nnote: example\n${"    indented line\n".repeat(30)}\n# Heading\n`;
    const started = performance.now();
    const unclosedHtml = renderMarkdown(unclosedIndented);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(unclosedHtml).toContain("<h1");
  });

  it("constrains skill preview containers with min-w-0 and expands open cards on desktop", () => {
    const skillsRoute = readFileSync(resolve(repoRoot, "site/src/routes/skills.tsx"), "utf8");
    const stylesSource = readFileSync(resolve(repoRoot, "site/src/styles.css"), "utf8");

    expect(skillsRoute).not.toContain('CardContent class="mt-auto grid');
    expect(skillsRoute).toContain("min-w-0");
    expect(skillsRoute).toContain("md:col-span-2");
    expect(stylesSource).toMatch(/\.doc-prose\s+\.doc-code\s*\{[^}]*max-width:\s*100%/);
    expect(stylesSource).toMatch(/\.doc-prose\s+\.doc-table\s*\{[^}]*max-width:\s*100%/);
  });

  it("documents the single-line AGENTS.md pointer as default and per-project skill install use cases across docs, README, and llms.txt", () => {
    const pointerLine =
      "For `@pelen/kit` APIs and conventions, check `node_modules/@pelen/kit/skills/*/SKILL.md`.";
    const skillsDoc = readFileSync(resolve(repoRoot, "site/content/skills.md"), "utf8");
    const gettingStartedDoc = readFileSync(resolve(repoRoot, "site/content/getting-started.md"), "utf8");
    const readme = readFileSync(resolve(repoRoot, "README.md"), "utf8");
    const llmsTxt = buildLlmsTxt({
      baseUrl: "https://pelen.dev/",
      docs: [{ slug: "skills", title: "Skills", summary: "Agent skills", markdown: skillsDoc }],
      components: [components[0]! as never],
      skills: [{ name: "pelen-ui", description: "Build with pelen UI", content: "# UI skill" }],
    });

    for (const [label, text] of [
      ["site/content/skills.md", skillsDoc],
      ["README.md", readme],
      ["llms.txt", llmsTxt],
    ] as const) {
      expect(text, `${label} must include the single-line AGENTS.md pointer`).toContain(pointerLine);
      expect(text, `${label} must mention AGENTS.md`).toContain("AGENTS.md");
      expect(text, `${label} must mention per-project installation`).toMatch(/per-project/i);
      expect(text, `${label} must mention greenfield use case`).toMatch(/greenfield/i);
    }

    for (const [label, text] of [
      ["site/content/skills.md", skillsDoc],
      ["README.md", readme],
    ] as const) {
      expect(text, `${label} must mention zero version drift`).toMatch(/version drift/i);
      expect(text, `${label} must mention ~15 tokens`).toContain("~15 tokens");
      expect(text, `${label} must mention on-demand reading`).toMatch(/on demand|on-demand/i);
      expect(text, `${label} must warn against global install`).toMatch(/rather than global|not global/i);
      expect(text, `${label} must mention external teams or first-time setups`).toMatch(/first-time setups/i);
      expect(text, `${label} must not contain emdash`).not.toContain("\u2014");
    }

    expect(gettingStartedDoc).toContain("[Agent skills](skills.md)");
    expect(gettingStartedDoc).not.toContain("\u2014");
  });

  it("orders /skills prose and TOC with Existing projects and When to install before Included skills and reference sections", async () => {
    const { loadDocProseModule } = await import("./helpers/load-doc-prose.js");
    const { splitDoc, extractHeadings, collectHeadingSlugs, splitAfterH2Section, renderMarkdown } =
      loadDocProseModule();
    const skillsDoc = readFileSync(resolve(repoRoot, "site/content/skills.md"), "utf8");
    const skillsRoute = readFileSync(resolve(repoRoot, "site/src/routes/skills.tsx"), "utf8");
    const stylesSource = readFileSync(resolve(repoRoot, "site/src/styles.css"), "utf8");

    const { body } = splitDoc(skillsDoc);
    const headings = extractHeadings(body);
    expect(headings.map((h) => h.text)).toEqual([
      "Existing projects: use a single line in AGENTS.md (recommended)",
      "When to install the skills",
      "Included skills",
      "Download directly",
      "Programmatic access",
      "For LLMs",
    ]);

    const { before, after } = splitAfterH2Section(body, "Included skills");
    expect(before).toContain("## Existing projects: use a single line in `AGENTS.md` (recommended)");
    expect(before).toContain("## When to install the skills");
    expect(before).toContain("## Included skills");
    expect(before).not.toContain("## Download directly");
    expect(after).toMatch(/^## Download directly\b/);
    expect(after).toContain("## Programmatic access");
    expect(after).toContain("## For LLMs");

    // CommonMark edge cases: fenced blocks, ATX closing hashes, 1-3 leading spaces, 4-space indented code,
    // CRLF, inline Markdown in headings, and missing/last-section fallbacks.
    const fenced = [
      "## Included skills",
      "",
      "```md",
      "## Not a section",
      "```",
      "",
      "## Download directly",
      "",
      "Tail.",
    ].join("\n");
    const fencedSplit = splitAfterH2Section(fenced, "Included skills");
    expect(fencedSplit.before).toContain("## Not a section");
    expect(fencedSplit.after).toBe("## Download directly\n\nTail.");

    expect(splitAfterH2Section("## C#\n\nIntro.\n\n## Next\n\nRest.", "C#")).toEqual({
      before: "## C#\n\nIntro.",
      after: "## Next\n\nRest.",
    });
    expect(splitAfterH2Section("## Foo##\n\nIntro.\n\n## Next\n\nRest.", "Foo##")).toEqual({
      before: "## Foo##\n\nIntro.",
      after: "## Next\n\nRest.",
    });
    expect(
      splitAfterH2Section(
        "  ## `Included` skills\r\n\r\n    ```md\r\n    ## Indented code\r\n\r\n  ## Next\r\n\r\nTail.",
        "`Included` skills",
      ),
    ).toEqual({
      before: "  ## `Included` skills\n\n    ```md\n    ## Indented code",
      after: "  ## Next\n\nTail.",
    });
    expect(splitAfterH2Section("## Only section\n\nBody.", "Missing")).toEqual({
      before: "## Only section\n\nBody.",
      after: "",
    });
    expect(splitAfterH2Section("## Included skills\n\nLast section.", "Included skills")).toEqual({
      before: "## Included skills\n\nLast section.",
      after: "",
    });

    // Repeated headings across a split stay deduplicated consistently with single-pass extractHeadings.
    const repeatedDoc = [
      "## Included skills",
      "### Notes",
      "#### Setup",
      "## Download directly",
      "### Notes",
      "## Setup",
    ].join("\n\n");
    const repeatedSplit = splitAfterH2Section(repeatedDoc, "Included skills");
    const usedIds = collectHeadingSlugs(repeatedSplit.before);
    const beforeHtml = renderMarkdown(repeatedSplit.before);
    const afterHtml = renderMarkdown(repeatedSplit.after, { usedIds });
    const renderedIds = Array.from(`${beforeHtml}${afterHtml}`.matchAll(/<h[23] id="([^"]+)">/g), (m) => m[1]);
    expect(renderedIds).toEqual(extractHeadings(repeatedDoc).map((h) => h.id));
    expect(renderedIds).toEqual(["included-skills", "notes", "download-directly", "notes-2", "setup-2"]);

    // Unlayered .doc-prose > :last-child resets bottom margin cleanly for split prose blocks.
    expect(stylesSource).toMatch(/\.doc-prose\s*>\s*:last-child\s*\{[^}]*margin-bottom:\s*0/);

    // The route splits the body via renderBody so the cards sit after Included skills and before Download directly.
    expect(skillsRoute).toContain("renderBody=");
    expect(skillsRoute).toContain('splitAfterH2Section(body(), "Included skills")');
    expect(skillsRoute).toContain("collectHeadingSlugs(");
  });
});
