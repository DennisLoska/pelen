import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, extname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ignoredDirectories = new Set(["node_modules", "dist", "generated"]);
const sourceExtensions = new Set([".ts", ".tsx", ".js", ".mjs"]);

const collectSources = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory() && ignoredDirectories.has(entry.name)) return [];
    const path = resolve(directory, entry.name);
    return entry.isDirectory()
      ? collectSources(path)
      : sourceExtensions.has(extname(entry.name))
        ? [path]
        : [];
  });

const importsOf = (fileName: string): string[] => {
  const source = ts.createSourceFile(fileName, readFileSync(fileName, "utf8"), ts.ScriptTarget.Latest, true);
  const imports: string[] = [];
  const visit = (node: ts.Node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      imports.push(node.moduleSpecifier.text);
    }
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
      imports.push(node.argument.literal.text);
    }
    if (ts.isExternalModuleReference(node) && ts.isStringLiteral(node.expression)) {
      imports.push(node.expression.text);
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const argument = node.arguments[0];
      if (argument && (ts.isStringLiteral(argument) || ts.isNoSubstitutionTemplateLiteral(argument))) imports.push(argument.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return imports;
};

const sourceFiles = (directory: string): string[] => existsSync(directory) ? collectSources(directory) : [];

describe("site and demo public API dogfooding", () => {
  const siteDirectory = resolve(repoRoot, "site");
  const demoDirectory = resolve(repoRoot, "demo");
  const files = [
    ...sourceFiles(siteDirectory),
    ...(existsSync(demoDirectory) ? sourceFiles(demoDirectory) : []),
  ];

  it("contains site source files", () => {
    expect(existsSync(siteDirectory)).toBe(true);
    expect(sourceFiles(siteDirectory).length).toBeGreaterThan(0);
  });

  it("contains demo source files", () => {
    expect(existsSync(demoDirectory)).toBe(true);
    expect(sourceFiles(demoDirectory).length).toBeGreaterThan(0);
  });

  it("does not reach into src through relative imports", () => {
    for (const file of files) {
      for (const specifier of importsOf(file).filter((value) => value.startsWith("."))) {
        const target = resolve(dirname(file), specifier);
        const relativeTarget = relative(resolve(repoRoot, "src"), target);
        const resolvesInsideSrc = relativeTarget === "" || (!relativeTarget.startsWith("..") && !relativeTarget.startsWith("/"));
        expect(resolvesInsideSrc, `${relative(repoRoot, file)} -> ${specifier}`).toBe(false);
      }
    }
  });

  it("uses only public @pelen/kit subpath imports", () => {
    const packageJson = JSON.parse(readFileSync(resolve(repoRoot, "package.json"), "utf8")) as {
      exports: Record<string, unknown>;
    };
    const publicKeys = new Set(Object.keys(packageJson.exports));

    for (const file of files) {
      for (const specifier of importsOf(file)) {
        expect(
          specifier === "pelen" || specifier.startsWith("pelen/"),
          `${relative(repoRoot, file)} -> ${specifier} must use @pelen/kit`,
        ).toBe(false);
        if (specifier.startsWith("@pelen/kit/")) {
          expect(publicKeys, `${relative(repoRoot, file)} -> ${specifier}`).toContain(`./${specifier.slice("@pelen/kit/".length)}`);
        }
      }
    }
  });
});
