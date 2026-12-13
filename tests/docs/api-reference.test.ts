import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadApiModel } from "../../scripts/lib/api-model.mjs";
import { renderApiReferenceMarkdown } from "../../scripts/lib/api-reference.mjs";

it("renders only the narrowed hidden-base method and keeps genuine overloads", { timeout: 30_000 }, () => {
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
  it("keeps the built chat server summary consistent with the runtime guide", { timeout: 30_000 }, () => {
    const root = new URL("../../", import.meta.url);
    const model = loadApiModel({
      packageRoot: fileURLToPath(root),
      entries: [{
        key: "./chat/server",
        slug: "chat-server",
        specifier: "@pelen/kit/chat/server",
        typesFile: fileURLToPath(new URL("dist/chat/server/index.d.ts", root)),
      }],
    });
    const markdown = renderApiReferenceMarkdown(model, "chat-server");
    const summary = markdown.split("**Runtimes:**")[0]!;
    expect(summary).toContain("createChatHandler");
    expect(markdown).not.toMatch(/Node 18|edge runtimes/i);
  });

  it("labels the SolidJS UI for browsers without server or edge claims", () => {
    const markdown = renderEntry("@pelen/kit", "ui");
    expect(markdown).toContain("**Runtimes:** Browser (SolidJS)\n\n> Generated");
    expect(markdown).not.toContain("**Edge bundle:**");
  });

  it("labels web entries with supported hosts and edge bundle coverage", () => {
    const markdown = renderEntry("@pelen/kit", "ai");
    expect(markdown).toContain("**Runtimes:** Node, Bun, Deno\n\n**Edge bundle:**");
    expect(markdown).toMatch(/\*\*Edge bundle:\*\*[^\n]*https:\/\/pelen\.dev\/runtimes[^\n]*\n\n> Generated/);
  });

  it.each(["ai-fs", "eval-fs", "system-native"])("labels %s with host runtimes only", (slug) => {
    const markdown = renderEntry("@pelen/kit", slug);
    expect(markdown).toContain("**Runtimes:** Node, Bun, Deno\n\n> Generated");
    expect(markdown).not.toContain("**Edge bundle:**");
  });

  it("omits runtime claims for entries outside the manifest", () => {
    expect(renderEntry("@fixture/kit", "ai")).not.toContain("**Runtimes:**");
    expect(renderEntry("@pelen/kit", "unknown")).not.toContain("**Runtimes:**");
  });
});
