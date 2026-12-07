import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Marked, type Tokens } from "marked";
import { describe, expect, it } from "vitest";
import {
  buildLlmsFull,
  buildLlmsTxt,
  renderComponentMarkdown,
  siteRoutes,
} from "../../scripts/lib/site-docs.mjs";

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
const slugs = [
  "button", "icon-button", "badge", "card", "input", "textarea", "label", "field", "select",
  "switch", "checkbox", "tabs", "dialog", "sheet", "popover", "dropdown-menu", "tooltip",
  "toast", "alert", "empty-state", "skeleton", "spinner", "separator", "table", "kbd",
  "theme-switcher", "app-shell", "sidebar-nav", "mobile-topbar", "page-header", "markdown",
  "tool-call-pill", "attachment-strip", "chat-composer", "chat-message", "chat-thread",
  "chat-session-list", "chat-panel", "chat-launcher", "chat-sidebar", "ai-settings-panel",
  "model-picker", "provider-status-list",
  "code-block", "data-table", "sequence-card", "audio-player", "image-viewer", "media-card",
  "asset-grid", "chat-activity-indicator", "system-status-strip", "hardware-card", "cpu-card",
  "gpu-card", "ram-card", "disk-card",
];

describe("site docs", () => {
  it("describes all public UI components with importable usage examples", () => {
    expect(components.map((component) => component.slug)).toEqual(slugs);
    for (const component of components) {
      expect(component.slug).toBeTruthy();
      expect(component.name).toBeTruthy();
      expect(component.export).toBeTruthy();
      expect(["primitives", "media", "layout", "chat", "ai", "system"]).toContain(component.category);
      expect(component.description.trim()).not.toBe("");
      expect(component.usage.trim()).not.toBe("");
      expect(component.usage).toMatch(/from\s+["']pelen\/ui["']/);
      expect(component.propsInterface).toBeTruthy();
    }
  });

  it("generates fixed docs routes followed by every component route", () => {
    expect(siteRoutes(components as never)).toEqual([
      "/", "/getting-started", "/themes", "/icons", "/ai", "/agents", "/chat", "/system", "/rpc",
      "/components", "/skills",
      ...components.map((component) => `/components/${component.slug}`),
    ]);
  });

  it("builds an llms.txt index with docs, component, and skill links", () => {
    const docs = [{ slug: "getting-started", title: "Getting started", summary: "Install pelen", markdown: "# Start" }];
    const skills = [{ name: "pelen-ui", description: "Build with pelen UI", content: "# UI skill" }];
    const output = buildLlmsTxt({
      baseUrl: "https://dennisloska.github.io/pelen/",
      docs,
      components: components as never,
      skills,
    });

    expect(output).toMatch(/^# pelen\n\n> /);
    expect(output).toContain("## Docs");
    expect(output).toContain("https://dennisloska.github.io/pelen/docs/getting-started.md");
    expect(output).toContain("## Components");
    expect(output).toContain("https://dennisloska.github.io/pelen/docs/components/chat-sidebar.md");
    expect(output).toContain("## Skills");
    expect(output).toContain("https://dennisloska.github.io/pelen/skills/pelen-ui.md");
    expect(output).toContain("Build with pelen UI");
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

  it("provides preview theme context, portal scoping, and single-Toaster toast scoping in ThemeStrip and previews", () => {
    const stripSource = readFileSync(resolve(repoRoot, "site/src/docs/theme-strip.tsx"), "utf8");
    const previewsSource = readFileSync(resolve(repoRoot, "site/src/registry/previews.tsx"), "utf8");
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

  it("accurately describes Fetch-standard handlers and Node runtime requirements in chat docs", () => {
    const chatDoc = readFileSync(resolve(repoRoot, "site/content/chat.md"), "utf8");
    expect(chatDoc).toContain("Request");
    expect(chatDoc).toContain("Response");
    expect(chatDoc).toContain("ReadableStream");
    expect(chatDoc).toContain("Node 22+");
    expect(chatDoc).toContain("nodejs_compat");
    expect(chatDoc).toContain("CooldownStore");
    expect(chatDoc).toContain("fileCooldownStore");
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
});
