import { readFileSync, readdirSync } from "node:fs";
import { dirname, extname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const collect = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const path = resolve(dir, entry.name);
  return entry.isDirectory() ? collect(path) : /\.tsx?$/.test(entry.name) ? [path] : [];
});
const files = collect(resolve(root, "src"));
type Area = "ai" | "themes" | "chat" | "chat/server" | "ui" | "skills" | "root";
const areaOf = (path: string): Area => {
  const rel = relative(resolve(root, "src"), path).replaceAll("\\", "/");
  if (rel === "index.ts") return "root";
  if (rel.startsWith("chat/server/")) return "chat/server";
  return rel.split("/")[0] as Area;
};
const importsOf = (path: string): string[] => {
  const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
  const imports: string[] = [];
  const visit = (node: ts.Node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) imports.push(node.moduleSpecifier.text);
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments[0] && ts.isStringLiteral(node.arguments[0])) imports.push(node.arguments[0].text);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return imports;
};
const resolveInternal = (from: string, specifier: string): Area | undefined => {
  if (!specifier.startsWith(".")) return undefined;
  const target = resolve(dirname(from), specifier.replace(/\.js$/, ".ts").replace(/\.jsx$/, ".tsx"));
  return areaOf(target);
};
const bareAllowed: Record<Area, (name: string) => boolean> = {
  ai: (name) => name === "openai" || name.startsWith("openai/") || name.startsWith("node:"),
  themes: () => false,
  chat: () => false,
  "chat/server": (name) => name.startsWith("node:"),
  ui: (name) => ["solid-js", "solid-js/web", "solid-js/store", "@kobalte/core", "clsx", "tailwind-merge", "class-variance-authority"].some((allowed) => name === allowed || (allowed === "@kobalte/core" && name.startsWith(`${allowed}/`))),
  skills: (name) => name.startsWith("node:"),
  root: () => false,
};
const internalAllowed: Record<Area, Area[]> = {
  ai: ["ai"], themes: ["themes"], chat: ["chat"], "chat/server": ["chat", "chat/server", "ai"], ui: ["ui", "themes", "chat"], skills: ["skills"], root: ["ai"],
};

describe("module boundaries", () => {
  it("keeps source imports within the allowed dependency matrix", () => {
    for (const file of files) {
      const area = areaOf(file);
      for (const specifier of importsOf(file)) {
        const target = resolveInternal(file, specifier);
        if (target) {
          expect(internalAllowed[area], `${relative(root, file)} -> ${specifier}`).toContain(target);
          if (area === "ui" && (target === "themes" || target === "chat")) expect(specifier).toMatch(/\/(?:themes|chat)\/index\.js$/);
          if (area === "root") expect(specifier).toBe("./ai/index.js");
        } else {
          expect(bareAllowed[area](specifier), `${relative(root, file)} -> ${specifier}`).toBe(true);
        }
      }
    }
  });

  it("keeps server and skills bundles free of UI peer imports", () => {
    const distFiles = collect(resolve(root, "dist")).filter((file) => [".js", ".ts"].includes(extname(file)) || file.endsWith(".d.ts"));
    const uiPeers = /(?:from\s*["']|import\s*\(\s*["'])((?:solid-js(?:\/[^"']*)?|@kobalte\/[^"']+))/;
    for (const file of distFiles.filter((path) => !relative(resolve(root, "dist"), path).startsWith(`ui${process.platform === "win32" ? "\\" : "/"}`))) {
      const contents = readFileSync(file, "utf8");
      if (!relative(resolve(root, "dist"), file).startsWith("skills/")) expect(contents).not.toMatch(/solid-js|@kobalte/);
      else expect(contents).not.toMatch(uiPeers);
    }
  });

  it("keeps UI entrypoint imports externalized", () => {
    const ui = readFileSync(resolve(root, "dist/ui/index.js"), "utf8");
    expect(ui).toMatch(/from\s*["']pelen\/themes["']/);
    expect(ui).toMatch(/from\s*["']pelen\/chat["']/);
    expect(ui).not.toContain('localStorage.getItem("pelen-theme")');
  });
});
