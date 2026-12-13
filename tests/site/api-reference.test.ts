import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadApiModel, typesEntries } from "../../scripts/lib/api-model.mjs";
import {
  apiReferencePages,
  renderApiIndexMarkdown,
  renderApiReferenceMarkdown,
} from "../../scripts/lib/api-reference.mjs";
import { apiRoutes, buildLlmsFull, buildLlmsTxt } from "../../scripts/lib/site-docs.mjs";
import { loadDocProseModule } from "./helpers/load-doc-prose.js";
import { readFileSync } from "node:fs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const fixture = loadApiModel({ packageRoot: resolve(repoRoot, "tests/fixtures/api-model") });
const core = renderApiReferenceMarkdown(fixture, "core");
const extra = renderApiReferenceMarkdown(fixture, "extra");

describe("renderApiReferenceMarkdown", () => {
  it("starts with title, entry summary, and the generated notice", () => {
    expect(core.startsWith(
      "# `@fixture/kit/core` API reference\n\nCore utilities of the fixture kit.\n\n" +
        "> Generated from the published type declarations of `@fixture/kit` v1.2.3. Do not edit.\n\n## Contents\n",
    )).toBe(true);
    expect(core).toContain("- [Functions](#functions) (20)");
  });

  it("orders kind groups and renders bold labels, never sub-headings", () => {
    const order = ["## Functions", "## Classes", "## Constants", "## Interfaces", "## Types", "## Enums"].map((h) => core.indexOf(h));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(core).not.toMatch(/^#### /m);
  });

  it("renders a function section with signature, parameters, returns, throws and raw example", () => {
    const start = core.indexOf("### `createWidget`");
    const section = core.slice(start, core.indexOf("\n### ", start + 1));
    expect(section).toContain("```ts\nfunction createWidget(options: WidgetOptions): Widget;\n```");
    expect(section).toContain("Creates a widget.\n\nWidgets render once per call.");
    expect(section).toContain("**Parameters**\n\n| Name | Type | Description |\n| --- | --- | --- |\n| `options` | `WidgetOptions` | Widget options. |");
    expect(section).toContain("**Returns** `Widget` — The new widget.");
    expect(section).toContain("**Throws**\n\n- [`KitError`](/api/core#kiterror) when `options.name` is empty.");
    expect(section).toContain("**Example** — Basic usage\n\n```ts\nimport { createWidget }");
    expect(section).toContain("if (widget) {\n    widget.render();\n}");
  });

  it("renders all overloads and member tables with defaults", () => {
    expect(core).toContain("```ts\nfunction format(value: number): string;\nfunction format(value: number, digits: number): string;\n```");
    expect(core).toContain("| Member | Type | Default | Description |");
    expect(core).toContain("| `name` (required) | `string` | — | Widget name. |");
    expect(core).toContain("| `retries` | `number` | `3` | Render retries. |");
    expect(core).toContain("| `retry` | `{ … }` | `undefined` — retries are disabled. | Nested retry policy. |");
    expect(core).toContain('| `[type="close"].reason` (required) | `string` | — | — |');
  });

  it("lists re-exports with links to the Canonical Home and external packages", () => {
    expect(extra).toContain("## Re-exports");
    expect(extra).toContain("| `ClassValue` | re-exported from `clsx` |");
    expect(extra).toContain("| `createWidget` | [`@fixture/kit/core`](/api/core#createwidget) |");
    expect(extra).toContain("| `formatValue` | [`@fixture/kit/core` → `format`](/api/core#format) |");
  });

  it("renders icons as one table and refuses alias entries", () => {
    const ui = renderApiReferenceMarkdown(fixture, "ui");
    expect(ui).toContain("## Icons\n\n| Icon | Summary |\n| --- | --- |\n| `IconDot` | Geometric dot icon. |");
    expect(() => renderApiReferenceMarkdown(fixture, "kit")).toThrow(/alias of core/);
  });
});

describe("member tables", () => {
  const review = loadApiModel({ packageRoot: resolve(repoRoot, "tests/fixtures/api-model/review") });
  const markdown = renderApiReferenceMarkdown(review, "kit");

  it("keeps a linked @default clickable in the default cell", () => {
    expect(markdown).toContain("| [`DEFAULT_MODE`](/api/kit#defaultmode) | Handler mode. |");
  });

  it("renders both MixedRunner overloads in one member row", () => {
    const section = markdown.split("### `MixedRunner`")[1]?.split("\n### ")[0];
    expect(section).toMatch(/\| `run` \| `run\(\): void`.*`run\(a: number\): number` \|/);
  });
});

describe("pages, index, routes and llms", () => {
  const pages = apiReferencePages(fixture);

  it("returns one page per entry with alias pages left empty", () => {
    expect(pages.map((p) => [p.slug, p.aliasOf ?? null, p.markdown === ""])).toEqual([
      ["kit", "core", true], ["core", null, false], ["extra", null, false], ["ui", null, false],
    ]);
    expect(pages[1]).toMatchObject({ specifier: "@fixture/kit/core", title: "@fixture/kit/core", summary: "Core utilities of the fixture kit." });
  });

  it("renders the index with every entry and aliases pointing at their target", () => {
    const index = renderApiIndexMarkdown(fixture);
    expect(index).toContain("# API reference");
    expect(index).toContain("| [`@fixture/kit`](/api/core) | Alias of `@fixture/kit/core`. |");
    expect(index).toContain("| [`@fixture/kit/extra`](/api/extra) | — |");
  });

  it("emits /api plus one route per non-alias page", () => {
    expect(apiRoutes(pages)).toEqual(["/api", "/api/core", "/api/extra", "/api/ui"]);
  });

  it("covers every real types entry and adds the API reference to llms.txt and llms-full.txt", () => {
    const real = loadApiModel({ packageRoot: repoRoot });
    const realPages = apiReferencePages(real);
    const pkg = JSON.parse(readFileSync(resolve(repoRoot, "package.json"), "utf8"));
    const nonAlias = typesEntries(pkg, repoRoot).map((e) => e.slug).filter((s) => !realPages.find((p) => p.slug === s)?.aliasOf);
    expect(apiRoutes(realPages)).toEqual(["/api", ...nonAlias.map((s) => `/api/${s}`)]);

    const skills = [{ name: "pelen-ui", description: "UI", content: "# SKILL BODY" }];
    const component = { slug: "button", name: "Button", export: "Button", category: "primitives" as const, description: "B", usage: 'import { Button } from "@pelen/kit/ui";', propsInterface: "ButtonProps" };
    const txt = buildLlmsTxt({ baseUrl: "https://pelen.dev/", docs: [], components: [component], skills, apiReference: realPages });
    expect(txt).toContain("## API reference");
    for (const slug of nonAlias) expect(txt).toContain(`https://pelen.dev/docs/api/${slug}.md`);
    expect(txt).not.toContain("https://pelen.dev/docs/api/kit.md");

    const full = buildLlmsFull({ docs: [], components: [component], api: {}, skills, apiReference: realPages });
    const chat = realPages.find((p) => p.slug === "chat")!.markdown.trim();
    expect(full.indexOf("# Button")).toBeLessThan(full.indexOf(chat));
    expect(full.indexOf(chat)).toBeLessThan(full.indexOf("# SKILL BODY"));
  }, 30_000);
});

describe("rendered through the site's DocProse", () => {
  const { renderMarkdown, resolveDocHref, splitDoc } = loadDocProseModule();

  it("resolves /route#hash links as SPA links", () => {
    expect(resolveDocHref("/api/chat#reducechat")).toEqual({ href: "/api/chat#reducechat", external: false, newTab: false });
  });

  it("produces unique heading ids and every generated cross-link targets an existing anchor", () => {
    const real = loadApiModel({ packageRoot: repoRoot });
    const ids = new Map<string, Set<string>>();
    const pages = apiReferencePages(real).filter((p) => !p.aliasOf);
    for (const page of pages) {
      const html = renderMarkdown(splitDoc(page.markdown).body);
      const found = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]!);
      expect(new Set(found).size, page.slug).toBe(found.length);
      ids.set(page.slug, new Set(found));
    }
    for (const symbol of Object.values(real.symbols)) {
      if (symbol.external || !ids.has(symbol.home)) continue;
      expect(ids.get(symbol.home)!.has(symbol.anchor), symbol.id).toBe(true);
    }
    for (const page of pages) {
      for (const [, slug, anchor] of page.markdown.matchAll(/\]\(\/api\/([\w-]+)#([\w-]+)\)/g)) {
        expect(ids.get(slug!)?.has(anchor!), `${page.slug} → /api/${slug}#${anchor}`).toBe(true);
      }
    }
  }, 60_000);
});

describe("doc Markdown hardening", () => {
  const { renderMarkdown, splitDoc } = loadDocProseModule();
  type Model = typeof fixture;
  type Doc = Model["symbols"][string]["doc"];

  const withDocs = (mutate: (model: Model) => void): string => {
    const model = structuredClone(fixture);
    mutate(model);
    return renderApiReferenceMarkdown(model, "core");
  };
  const memberDoc = (model: Model, path: string, doc: Partial<Doc>): void => {
    const member = model.symbols["core#WidgetOptions"]!.members.find((m) => m.path === path)!;
    Object.assign(member.doc, doc);
  };
  const sectionOf = (markdown: string, name: string): string => {
    const start = markdown.indexOf(`### \`${name}\``);
    const next = markdown.indexOf("\n### ", start + 1);
    return markdown.slice(start, next === -1 ? undefined : next);
  };
  const rowOf = (markdown: string, path: string): string =>
    sectionOf(markdown, "WidgetOptions").split("\n").find((line) => line.startsWith(`| \`${path}\``)) ?? "";
  const headingIdsOf = (markdown: string): string[] =>
    [...renderMarkdown(splitDoc(markdown).body).matchAll(/<h[1-6] id="([^"]+)"/g)].map((m) => m[1]!);
  const headingLines = (markdown: string): string[] => markdown.split("\n").filter((line) => /^#{1,6} /.test(line));

  it("renders member returns docs verbatim after a Returns label", () => {
    const md = withDocs((model) => memberDoc(model, "onRender", { returnsDoc: "Resolves to the rendered node." }));
    const row = rowOf(md, "onRender");
    expect(row).toContain("**Returns** — Resolves to the rendered node.");
    expect(row).not.toMatch(/Returns resolves/i);
  });

  it("renders member deprecated, experimental, throws, short remarks and see inline", () => {
    const md = withDocs((model) =>
      memberDoc(model, "retries", {
        deprecated: "Use `retry` instead.",
        experimental: true,
        throws: [{ text: "`RangeError` when negative." }],
        remarks: "Counted per render.",
        see: ["`WidgetOptions.retry`"],
      }),
    );
    const row = rowOf(md, "retries");
    expect(row).toContain("**Deprecated** — Use `retry` instead.");
    expect(row).toContain("**Experimental**.");
    expect(row).toContain("Render retries.");
    expect(row).toContain("**Throws** — `RangeError` when negative.");
    expect(row).toContain("**Remarks** — Counted per render.");
    expect(row).toContain("**See also** — `WidgetOptions.retry`");
  });

  it("renders member examples and multi-paragraph remarks below the table without adding headings", () => {
    const baseline = renderApiReferenceMarkdown(fixture, "core");
    const md = withDocs((model) =>
      memberDoc(model, "retry.backoff", {
        remarks: "First paragraph.\n\n## Not a heading\n\nSecond paragraph.",
        examples: [
          { title: "Linear", blocks: [{ lang: "ts", code: "backoff: (n) => n * 100", line: 1 }], line: 1, problems: [] },
          { blocks: [{ lang: "ts", code: "backoff: () => 0", line: 2 }], line: 2, problems: [] },
        ],
      }),
    );
    const section = sectionOf(md, "WidgetOptions");
    const tableEnd = section.indexOf("\n\n", section.indexOf("| Member |"));
    const after = section.slice(tableEnd);
    expect(after).toContain("**Remarks · `retry.backoff`**\n\nFirst paragraph.\n\n\\## Not a heading\n\nSecond paragraph.");
    expect(after).toContain("**Example 1 · `retry.backoff`** — Linear\n\n```ts\nbackoff: (n) => n * 100\n```");
    expect(after).toContain("**Example 2 · `retry.backoff`**\n\n```ts\nbackoff: () => 0\n```");
    expect(rowOf(md, "retry.backoff")).not.toContain("First paragraph");
    expect(headingLines(md)).toEqual(headingLines(baseline));
    expect(headingIdsOf(md)).toEqual(headingIdsOf(baseline));
  });

  it("escapes pipes and newlines in doc Markdown cells but keeps code-span backslashes", () => {
    const md = withDocs((model) => memberDoc(model, "name", { summary: "Matches `\\d+` or `a|b`\nacross lines, \\| stays." }));
    const row = rowOf(md, "name");
    expect(row).toContain("Matches `\\d+` or `a\\|b` across lines, \\| stays.");
    const html = renderMarkdown(row.replace(/^/, "| A | B | C | D |\n| --- | --- | --- | --- |\n"));
    expect(html).toContain("<code>\\d+</code>");
    expect(html).toContain("<code>a|b</code>");
  });

  it("keeps later headings when doc prose starts a line with raw HTML block openers", () => {
    const baseline = renderApiReferenceMarkdown(fixture, "core");
    const md = withDocs((model) => {
      model.symbols["core#createWidget"]!.doc.remarks =
        "Before.\n<script>\nalert(1)\n\n<!-- open comment\n\n<style>\n<pre>\n<textarea>\nAfter <https://pelen.dev>.\n\n<https://pelen.dev>";
    });
    expect(md).toContain("&lt;script>");
    expect(md).toContain("&lt;!-- open comment");
    expect(md).toContain("&lt;style>\n&lt;pre>\n&lt;textarea>");
    expect(md).toContain("\n<https://pelen.dev>");
    expect(headingIdsOf(md)).toEqual(headingIdsOf(baseline));
  });

  it("leaves raw HTML openers inside fenced examples untouched", () => {
    const md = withDocs((model) => {
      model.symbols["core#createWidget"]!.doc.remarks = "```html\n<script>ok()</script>\n```";
    });
    expect(md).toContain("```html\n<script>ok()</script>\n```");
  });
});
