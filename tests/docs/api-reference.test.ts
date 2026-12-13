import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadApiModel } from "../../scripts/lib/api-model.mjs";
import { renderApiReferenceMarkdown } from "../../scripts/lib/api-reference.mjs";

it("renders only the narrowed hidden-base method and keeps genuine overloads", () => {
  const render = (fixture: string) => {
    const packageRoot = fileURLToPath(new URL(`../fixtures/api-model/${fixture}/`, import.meta.url));
    return renderApiReferenceMarkdown(loadApiModel({ packageRoot }), "kit");
  };
  const child = render("r1-model");
  expect(child).toContain("| `read` | `read(): string` |");
  expect(child).not.toContain("read(): string \\| number");
  expect(child).toContain("`fetch(): string`; `fetch(index: number): number`");
  expect(render("review")).toContain("`run(): void`; `run(a: number): number`");
});

function renderEntry(packageName: string, slug: string) {
  const key = "./" + slug.replace("-", "/");
  const typesFile = `dist/${slug}/index.d.ts`;
  return renderApiReferenceMarkdown({
    packageRoot: ".",
    packageName,
    version: "1.0.0",
    entries: [{
      key, slug, specifier: packageName + key.slice(1), typesFile,
      summaryLocation: { dts: typesFile, line: 1 }, links: [], exports: [],
    }],
    symbols: {},
  }, slug);
}

describe("API reference runtime support", () => {
  it.each([
    ["ai", "Node, Bun, Deno, Cloudflare Workers, Vercel Edge"],
    ["ai-fs", "Node, Bun, Deno"],
    ["eval-fs", "Node, Bun, Deno"],
    ["system-native", "Node, Bun, Deno"],
  ])("labels %s before the generated notice", (slug, runtimes) => {
    expect(renderEntry("@pelen/kit", slug)).toContain(`**Runtimes:** ${runtimes}\n\n> Generated`);
  });

  it("omits runtime claims for entries outside the manifest", () => {
    expect(renderEntry("@fixture/kit", "ai")).not.toContain("**Runtimes:**");
    expect(renderEntry("@pelen/kit", "unknown")).not.toContain("**Runtimes:**");
  });
});
