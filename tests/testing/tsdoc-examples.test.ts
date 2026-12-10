import { readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import * as testingKit from "../../src/testing/index.js";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const testingDir = resolve(repoRoot, "src/testing");
/** Plain constants need no usage example. */
const EXEMPT = new Set(["TEST_EPOCH_MS"]);

function collectExamples(): Map<string, string[]> {
  const examples = new Map<string, string[]>();
  for (const name of readdirSync(testingDir).filter((entry) => entry.endsWith(".ts"))) {
    const file = resolve(testingDir, name);
    const source = ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      { languageVersion: ts.ScriptTarget.Latest, jsDocParsingMode: ts.JSDocParsingMode.ParseAll },
      true,
    );
    for (const statement of source.statements) {
      const exported =
        ts.canHaveModifiers(statement) && (ts.getModifiers(statement) ?? []).some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);
      if (!exported) continue;
      let owner: string | undefined;
      let documented: ts.Node = statement;
      if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name) {
        owner = statement.name.text;
      } else if (ts.isVariableStatement(statement)) {
        const declaration = statement.declarationList.declarations[0];
        if (declaration && ts.isIdentifier(declaration.name)) {
          owner = declaration.name.text;
          documented = declaration;
        }
      }
      if (owner === undefined) continue;
      const codes = ts
        .getJSDocTags(documented)
        .filter((tag) => tag.tagName.text === "example")
        .map((tag) => /```ts\n([\s\S]*?)```/.exec(ts.getTextOfJSDocComment(tag.comment) ?? "")?.[1] ?? "")
        .filter((code) => code.trim().length > 0);
      examples.set(owner, [...(examples.get(owner) ?? []), ...codes]);
    }
  }
  return examples;
}

describe("@pelen/kit/testing TSDoc", () => {
  const examples = collectExamples();

  it("gives every runtime export of the Entry Point a ```ts @example", () => {
    const missing = Object.keys(testingKit).filter((name) => !EXEMPT.has(name) && (examples.get(name) ?? []).length === 0);
    expect(missing).toEqual([]);
  });

  it("imports only public @pelen/kit specifiers in every @example", () => {
    const relative = [...examples].flatMap(([owner, codes]) =>
      codes.filter((code) => /from\s+["'](?!@pelen\/kit(?:\/[a-z/]+)?["'])/.test(code)).map(() => owner),
    );
    expect(relative).toEqual([]);
  });

  it("compiles every @example against the public @pelen/kit specifiers", () => {
    const virtual = new Map<string, string>();
    for (const [owner, codes] of examples) {
      codes.forEach((code, index) => virtual.set(resolve(repoRoot, `__tsdoc_${owner}_${index}.ts`), `${code}\nexport {};\n`));
    }
    expect(virtual.size).toBeGreaterThanOrEqual(Object.keys(testingKit).length - EXEMPT.size);

    const options: ts.CompilerOptions = {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      lib: ["lib.es2022.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
      types: ["node"],
      strict: true,
      noUncheckedIndexedAccess: true,
      noEmit: true,
      skipLibCheck: true,
      paths: {
        "@pelen/kit": [resolve(repoRoot, "src/index.ts")],
        "@pelen/kit/testing": [resolve(repoRoot, "src/testing/index.ts")],
        "@pelen/kit/chat/server": [resolve(repoRoot, "src/chat/server/index.ts")],
        "@pelen/kit/system/server": [resolve(repoRoot, "src/system/server/index.ts")],
        "@pelen/kit/eval/server": [resolve(repoRoot, "src/eval/server/index.ts")],
      },
    };
    const host = ts.createCompilerHost(options);
    const getSourceFile = host.getSourceFile.bind(host);
    host.getSourceFile = (fileName, languageVersion, onError, shouldCreateNewSourceFile) => {
      const text = virtual.get(fileName);
      return text !== undefined
        ? ts.createSourceFile(fileName, text, languageVersion, true)
        : getSourceFile(fileName, languageVersion, onError, shouldCreateNewSourceFile);
    };
    const fileExists = host.fileExists.bind(host);
    host.fileExists = (fileName) => virtual.has(fileName) || fileExists(fileName);
    const readFile = host.readFile.bind(host);
    host.readFile = (fileName) => virtual.get(fileName) ?? readFile(fileName);

    const program = ts.createProgram([...virtual.keys()], options, host);
    const problems = [...virtual.keys()].flatMap((fileName) =>
      ts
        .getPreEmitDiagnostics(program, program.getSourceFile(fileName))
        .map((diagnostic) => `${fileName.slice(repoRoot.length + 1)}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n")}`),
    );
    expect(problems).toEqual([]);
  }, 120_000);
});
