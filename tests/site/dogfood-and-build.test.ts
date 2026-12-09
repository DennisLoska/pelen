import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, extname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as markedModule from "marked";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { siteRoutes } from "../../scripts/lib/site-docs.mjs";
import * as pelenChat from "../../src/chat/index.js";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const siteDir = resolve(repoRoot, "site");
const siteSrcDir = resolve(siteDir, "src");
const siteContentDir = resolve(siteDir, "content");

const NEW_COMPONENTS = [
  { name: "CodeBlock", defaultSlug: "code-block" },
  { name: "AudioPlayer", defaultSlug: "audio-player" },
  { name: "ImageViewer", defaultSlug: "image-viewer" },
  { name: "MediaCard", defaultSlug: "media-card" },
  { name: "AssetGrid", defaultSlug: "asset-grid" },
  { name: "DataTable", defaultSlug: "data-table" },
  { name: "SequenceCard", defaultSlug: "sequence-card" },
  { name: "ChatActivityIndicator", defaultSlug: "chat-activity-indicator" },
  { name: "SystemStatusStrip", defaultSlug: "system-status-strip" },
  { name: "HardwareCard", defaultSlug: "hardware-card" },
  { name: "CpuCard", defaultSlug: "cpu-card" },
  { name: "GpuCard", defaultSlug: "gpu-card" },
  { name: "RamCard", defaultSlug: "ram-card" },
  { name: "DiskCard", defaultSlug: "disk-card" },
] as const;

const NEW_ROUTES = ["/icons", "/system", "/rpc", "/agents"] as const;
const NEW_DOC_SLUGS = ["system", "rpc", "agents"] as const;

interface ComponentDocEntry {
  slug: string;
  name: string;
  export: string;
  category: string;
  description: string;
  usage: string;
  propsInterface: string;
}

const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".mjs"]);
const TEXT_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".mjs", ".css"]);

function collectFiles(directory: string, extensions: ReadonlySet<string>): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory() && (entry.name === "node_modules" || entry.name === "dist" || entry.name === "generated")) {
      return [];
    }
    const fullPath = resolve(directory, entry.name);
    if (entry.isDirectory()) return collectFiles(fullPath, extensions);
    return extensions.has(extname(entry.name)) ? [fullPath] : [];
  });
}

function parseSource(filePath: string): ts.SourceFile {
  const kind = filePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  return ts.createSourceFile(filePath, readFileSync(filePath, "utf8"), ts.ScriptTarget.Latest, true, kind);
}

function importsOf(filePath: string): Array<{ specifier: string; named: string[] }> {
  const source = parseSource(filePath);
  const results: Array<{ specifier: string; named: string[] }> = [];
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const named: string[] = [];
      const bindings = node.importClause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) {
          named.push((element.propertyName ?? element.name).text);
        }
      }
      results.push({ specifier: node.moduleSpecifier.text, named });
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      results.push({ specifier: node.moduleSpecifier.text, named: [] });
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
      results.push({ specifier: node.argument.literal.text, named: [] });
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const arg = node.arguments[0];
      if (arg && (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg))) {
        results.push({ specifier: arg.text, named: [] });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return results;
}

function extractPreviewKeys(filePath: string): Set<string> {
  const source = parseSource(filePath);
  const keys = new Set<string>();
  const visit = (node: ts.Node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === "previews" &&
      node.initializer &&
      ts.isObjectLiteralExpression(node.initializer)
    ) {
      for (const prop of node.initializer.properties) {
        if (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop) || ts.isMethodDeclaration(prop)) {
          if (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name) || ts.isNumericLiteral(prop.name)) {
            keys.add(prop.name.text);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return keys;
}

function extractRoutePaths(filePath: string): Set<string> {
  const source = parseSource(filePath);
  const paths = new Set<string>();
  const visit = (node: ts.Node) => {
    if (
      (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) &&
      node.tagName.getText(source) === "Route"
    ) {
      for (const attr of node.attributes.properties) {
        if (ts.isJsxAttribute(attr) && attr.name.getText(source) === "path" && attr.initializer) {
          if (ts.isStringLiteral(attr.initializer)) {
            paths.add(attr.initializer.text);
          } else if (
            ts.isJsxExpression(attr.initializer) &&
            attr.initializer.expression &&
            ts.isStringLiteral(attr.initializer.expression)
          ) {
            paths.add(attr.initializer.expression.text);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return paths;
}

function containsJsxTag(node: ts.Node, source: ts.SourceFile, tagName: string): boolean {
  let found = false;
  const visit = (child: ts.Node) => {
    if (found) return;
    if (
      (ts.isJsxSelfClosingElement(child) || ts.isJsxOpeningElement(child)) &&
      child.tagName.getText(source) === tagName
    ) {
      found = true;
      return;
    }
    ts.forEachChild(child, visit);
  };
  visit(node);
  return found;
}

function loadDocProseRenderMarkdown(): (markdown: string, options?: { idPrefix?: string }) => string {
  const cache = new Map<string, Record<string, unknown>>();
  const siteLibStub = {
    BASE_URL: "/",
    ROUTER_BASE: "",
    assetUrl: (path: string) => `/${path.replace(/^\/+/, "")}`,
    createCopyFeedback: () => ({ copied: () => false, copy: async () => false, trigger: () => {} }),
  };
  const uiStub = new Proxy(
    { cn: (...values: unknown[]) => values.filter(Boolean).join(" ") },
    { get: (target, prop) => (prop in target ? target[prop as keyof typeof target] : () => null) },
  );
  const solidStub = {
    createEffect: () => {},
    createMemo: <T>(fn: () => T) => fn,
    createSignal: <T>(v: T) => [() => v, () => {}],
  };

  const resolveLocalModule = (fromFile: string, specifier: string): string => {
    const base = resolve(dirname(fromFile), specifier.replace(/\.js$/, ""));
    for (const candidate of [`${base}.ts`, `${base}.tsx`, `${base}.js`, base]) {
      if (existsSync(candidate)) return candidate;
    }
    throw new Error(`Cannot resolve ${specifier} from ${fromFile}`);
  };

  const loadTsModule = (filePath: string): Record<string, unknown> => {
    const existing = cache.get(filePath);
    if (existing) return existing;

    const transpiled = ts.transpileModule(readFileSync(filePath, "utf8"), {
      fileName: filePath,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.React,
        esModuleInterop: true,
      },
    });
    const moduleObj: { exports: Record<string, unknown> } = { exports: {} };
    cache.set(filePath, moduleObj.exports);

    const localRequire = (specifier: string): unknown => {
      if (specifier === "marked") return markedModule;
      if (specifier === "@pelen/kit/chat") return pelenChat;
      if (specifier === "@pelen/kit/ui") return uiStub;
      if (specifier === "solid-js") return solidStub;
      if (specifier === "../lib/site.js" || specifier === "../lib/site") return siteLibStub;
      if (specifier.startsWith(".")) return loadTsModule(resolveLocalModule(filePath, specifier));
      throw new Error(`Unexpected dependency in doc-prose module graph: ${specifier}`);
    };

    const run = new Function("require", "exports", "module", transpiled.outputText) as (
      req: (id: string) => unknown,
      exp: Record<string, unknown>,
      mod: { exports: Record<string, unknown> },
    ) => void;
    run(localRequire, moduleObj.exports, moduleObj);
    cache.set(filePath, moduleObj.exports);
    return moduleObj.exports;
  };

  const mod = loadTsModule(resolve(siteSrcDir, "docs/doc-prose.tsx"));
  if (typeof mod.renderMarkdown !== "function") {
    throw new Error("site/src/docs/doc-prose.tsx does not export renderMarkdown");
  }
  return mod.renderMarkdown as (markdown: string, options?: { idPrefix?: string }) => string;
}

describe("site/ docs overhaul, coverage, and public-specifier dogfooding", () => {
  it("lists all 14 new first-class UI components in site/content/components.json with interactive previews in site/src/registry/previews.tsx", () => {
    const components = JSON.parse(
      readFileSync(resolve(siteContentDir, "components.json"), "utf8"),
    ) as ComponentDocEntry[];
    const byName = new Map(components.map((entry) => [entry.name, entry]));
    const previewKeys = extractPreviewKeys(resolve(siteSrcDir, "registry/previews.tsx"));

    for (const { name, defaultSlug } of NEW_COMPONENTS) {
      const entry = byName.get(name);
      expect(entry, `missing ${name} in site/content/components.json`).toBeDefined();
      const slug = entry?.slug ?? defaultSlug;
      expect(
        previewKeys.has(slug),
        `missing interactive preview entry "${slug}" for ${name} in site/src/registry/previews.tsx`,
      ).toBe(true);
    }
  });

  it("registers /icons, /system, /rpc, and /agents in site/src/app.tsx and emits them from siteRoutes()", () => {
    const appPath = resolve(siteSrcDir, "app.tsx");
    const registeredRoutes = extractRoutePaths(appPath);
    const components = JSON.parse(
      readFileSync(resolve(siteContentDir, "components.json"), "utf8"),
    ) as ComponentDocEntry[];
    const emittedRoutes = siteRoutes(components as never);

    for (const route of NEW_ROUTES) {
      expect(registeredRoutes.has(route), `site/src/app.tsx missing <Route path="${route}" />`).toBe(true);
      expect(emittedRoutes, `siteRoutes() missing "${route}"`).toContain(route);
    }
  });

  it("includes system.md, rpc.md, and agents.md under site/content/ with zero kerf references", () => {
    for (const slug of NEW_DOC_SLUGS) {
      const docPath = resolve(siteContentDir, `${slug}.md`);
      expect(existsSync(docPath), `missing site/content/${slug}.md`).toBe(true);
      const content = readFileSync(docPath, "utf8");
      expect(content.trim(), `site/content/${slug}.md should not be empty`).not.toBe("");
      expect(content, `site/content/${slug}.md must not reference kerf`).not.toMatch(/kerf/i);
    }
  });

  it("uses tokenizeCode from @pelen/kit/chat in doc-prose.tsx and code-block.tsx with --syn-* / token styling", () => {
    for (const relPath of ["docs/doc-prose.tsx", "docs/code-block.tsx"]) {
      const filePath = resolve(siteSrcDir, relPath);
      const source = readFileSync(filePath, "utf8");
      const chatImports = importsOf(filePath).filter((imp) => imp.specifier === "@pelen/kit/chat");
      const importsTokenizeCode = chatImports.some((imp) => imp.named.includes("tokenizeCode"));
      expect(importsTokenizeCode, `site/src/${relPath} must import tokenizeCode from "@pelen/kit/chat"`).toBe(true);
      expect(
        source,
        `site/src/${relPath} must style syntax tokens using --syn-* or token classes`,
      ).toMatch(/--syn-|data-token|syn-/);
    }
  });

  it("renderMarkdown produces syntax-highlighted token spans and safely escapes untrusted characters", () => {
    const renderMarkdown = loadDocProseRenderMarkdown();
    const markdown = [
      "```ts",
      'const payload = "<script>alert(\'x\' & \\"y\\")</script>";',
      "```",
    ].join("\n");

    const html = renderMarkdown(markdown);
    expect(html).toMatch(/<code\b[^>]*class="language-ts"[^>]*>[\s\S]*<span\b[^>]*>[\s\S]*<\/span>[\s\S]*<\/code>/);
    expect(html).toMatch(/<span\b[^>]*(?:--syn-|data-token=|class="[^"]*(?:syn-|tok-))/);
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("</script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("&amp;");
    expect(html).toContain("&quot;");
    expect(html).toContain("&#39;");
  });

  it("supports All, Core, Omarchy, and Editorial theme group filtering and a <CodeBlock> preview in site/src/routes/themes.tsx", () => {
    const themesPath = resolve(siteSrcDir, "routes/themes.tsx");
    const sourceText = readFileSync(themesPath, "utf8");
    const sourceAst = parseSource(themesPath);

    for (const groupLabel of ["All", "Core", "Omarchy", "Editorial"]) {
      expect(sourceText, `site/src/routes/themes.tsx missing "${groupLabel}" group filter`).toContain(groupLabel);
    }
    expect(sourceText, "site/src/routes/themes.tsx must filter themes by group").toMatch(/\.group\b/);
    expect(
      containsJsxTag(sourceAst, sourceAst, "CodeBlock"),
      "site/src/routes/themes.tsx must render a <CodeBlock> preview",
    ).toBe(true);
  });

  it("enforces public-specifier dogfooding across site/src/ with zero relative ../src/ imports and zero kerf references", () => {
    const packageJson = JSON.parse(readFileSync(resolve(repoRoot, "package.json"), "utf8")) as {
      exports: Record<string, unknown>;
    };
    const publicExports = new Set(Object.keys(packageJson.exports));

    for (const filePath of collectFiles(siteSrcDir, SOURCE_EXTENSIONS)) {
      const rel = relative(repoRoot, filePath);
      for (const { specifier } of importsOf(filePath)) {
        if (specifier.startsWith(".")) {
          const resolved = resolve(dirname(filePath), specifier);
          const relToSrc = relative(resolve(repoRoot, "src"), resolved);
          const reachesIntoRepoSrc = relToSrc === "" || (!relToSrc.startsWith("..") && !relToSrc.startsWith("/"));
          expect(reachesIntoRepoSrc, `${rel} must not import from repo src (${specifier})`).toBe(false);
        }
        expect(
          specifier === "pelen" || specifier.startsWith("pelen/"),
          `${rel} must use scoped @pelen/kit specifier (${specifier})`,
        ).toBe(false);
        if (specifier.startsWith("@pelen/kit/")) {
          expect(publicExports, `${rel} uses non-public @pelen/kit specifier ${specifier}`).toContain(
            `./${specifier.slice("@pelen/kit/".length)}`,
          );
        }
      }
    }

    for (const filePath of collectFiles(siteSrcDir, TEXT_EXTENSIONS)) {
      const rel = relative(repoRoot, filePath);
      expect(readFileSync(filePath, "utf8"), `${rel} must not reference kerf`).not.toMatch(/kerf/i);
    }
  });

  it("does not duplicate <ThemeSwitcher /> in both topbarActions and footer in site/src/app.tsx", () => {
    const appPath = resolve(siteSrcDir, "app.tsx");
    const source = parseSource(appPath);

    let topbarHasThemeSwitcher = false;
    let footerHasThemeSwitcher = false;
    let totalThemeSwitchers = 0;

    const visit = (node: ts.Node) => {
      if (
        (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) &&
        node.tagName.getText(source) === "ThemeSwitcher"
      ) {
        totalThemeSwitchers += 1;
      }
      if (
        (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) &&
        node.tagName.getText(source) === "AppShell"
      ) {
        for (const attr of node.attributes.properties) {
          if (!ts.isJsxAttribute(attr) || !attr.initializer) continue;
          const attrName = attr.name.getText(source);
          if (attrName === "topbarActions" && containsJsxTag(attr.initializer, source, "ThemeSwitcher")) {
            topbarHasThemeSwitcher = true;
          }
          if (attrName === "footer" && containsJsxTag(attr.initializer, source, "ThemeSwitcher")) {
            footerHasThemeSwitcher = true;
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);

    expect(
      topbarHasThemeSwitcher && footerHasThemeSwitcher,
      "site/src/app.tsx must not render <ThemeSwitcher /> in both topbarActions and footer",
    ).toBe(false);
    expect(totalThemeSwitchers).toBeLessThanOrEqual(1);
  });
});
