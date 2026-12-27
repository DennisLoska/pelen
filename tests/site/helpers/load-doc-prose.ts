import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as markedModule from "marked";
import ts from "typescript";
import * as pelenChat from "../../../src/chat/index.js";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const siteSrcDir = resolve(repoRoot, "site/src");

export interface DocProseModule {
  renderMarkdown(markdown: string, options?: { idPrefix?: string; usedIds?: ReadonlySet<string> }): string;
  resolveDocHref(raw: string, idPrefix?: string): { href: string; external: boolean; newTab: boolean } | null;
  splitDoc(markdown: string): { title: string; summary: string; body: string };
  extractHeadings(markdown: string, options?: { idPrefix?: string }): Array<{ id: string; text: string; depth: 2 | 3 }>;
  collectHeadingSlugs(markdown: string): Set<string>;
  splitAfterH2Section(body: string, heading: string): { before: string; after: string };
  slugify(text: string): string;
}

let cached: DocProseModule | undefined;

export function loadDocProseModule(): DocProseModule {
  if (cached) return cached;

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
  cached = mod as unknown as DocProseModule;
  return cached;
}
