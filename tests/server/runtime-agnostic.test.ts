import { readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const dist = resolve(dirname(fileURLToPath(import.meta.url)), "../../dist");
function specifiers(file: string): string[] {
  const src = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const out: string[] = [];
  const visit = (n: ts.Node) => {
    if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) out.push(n.moduleSpecifier.text);
    if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword && n.arguments[0] && ts.isStringLiteral(n.arguments[0])) out.push(n.arguments[0].text);
    ts.forEachChild(n, visit);
  };
  visit(src);
  return out;
}
function closure(entry: string): { files: string[]; bare: string[] } {
  const seen = new Set<string>(); const bare = new Set<string>(); const queue = [resolve(dist, entry)];
  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const s of specifiers(file)) {
      if (s.startsWith(".")) queue.push(resolve(dirname(file), s));
      else bare.add(s);
    }
  }
  return { files: [...seen].map((f) => relative(dist, f).replaceAll("\\", "/")).sort(), bare: [...bare].sort() };
}
const HOST_SPECIFIC = /^(?:system\/server\/(?:probe|linux|macos|gpu|os-utils)|eval\/server\/stores\/file|eval\/server\/engine|ai\/cooldowns\/file|ai\/providers\/credentials|ai\/prompts\/loaders)\.js$/;

describe("@pelen/kit/server dist closure", () => {
  it("is runtime-agnostic: no node:, no host-specific modules, no barrels, no rpc/ui", () => {
    const { files, bare } = closure("server/index.js");
    expect(bare.filter((s) => s.startsWith("node:"))).toEqual([]);
    expect(bare).toEqual([]); // the composer has zero bare imports (openai only via ai barrel, which must not be reached)
    expect(files.filter((f) => HOST_SPECIFIC.test(f))).toEqual([]);
    expect(files.filter((f) => /(?:^|\/)(?:chat|system|eval|rpc)\/server\/index\.js$/.test(f) || f === "ai/index.js")).toEqual([]);
    expect(files.filter((f) => f.startsWith("rpc/") || f.startsWith("ui/"))).toEqual([]);
  });

  it.each([
    ["server/create-pelen-server.js", /^(?:chat\/server|system|eval)\//],
    ["server/features/chat.js", /^(?:system|eval)\//],
    ["server/features/settings.js", /^(?:system|eval)\/|^chat\/server\/(?:handler|sessions-handler)\.js$/],
    ["server/features/system.js", /^(?:chat|eval|ai)\//],
    ["server/features/eval.js", /^(?:chat|system)\//],
  ])("%s closure excludes other features (graph-level tree-shake proof)", (entry, forbidden) => {
    expect(closure(entry).files.filter((f) => forbidden.test(f))).toEqual([]);
  });
});
