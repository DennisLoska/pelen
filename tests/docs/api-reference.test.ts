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
    expect(markdown).toContain("**Runtimes:** Browser (SolidJS)");
    expect(markdown).not.toContain("**Edge bundle:**");

    // The UI Entry Point is browser-only: the page carries a caveat (not an Edge bundle claim) whose
    // Runtime guide link explains keeping SolidJS and UI dependencies out of server-only bundles.
    const start = markdown.indexOf("**Runtimes:**");
    const contents = markdown.indexOf("## Contents");
    const caveat = markdown.slice(start, contents === -1 ? undefined : contents);
    expect(caveat).toContain("https://pelen.dev/runtimes");
    expect(caveat).toMatch(/browser/i);
    expect(caveat).toMatch(/server-only bundles?/i);
    expect(caveat).toMatch(/solidjs|ui dependencies/i);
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

// ---------------------------------------------------------------------------------------------------------------------
// Doc prose inside members tables (#135)
// ---------------------------------------------------------------------------------------------------------------------

const r1PackageRoot = fileURLToPath(new URL("../fixtures/api-model/r1-model/", import.meta.url));

function loadR1Model() {
  return loadApiModel({ packageRoot: r1PackageRoot });
}

/** Renders the `kit` page of a fresh `r1-model` clone with `Pair.a`'s `@doc` patched. */
function renderPairMember(patch: { remarks?: string; default?: string }) {
  const model = structuredClone(loadR1Model());
  const symbol = model.symbols["kit#Pair"];
  const member = symbol?.members.find((candidate) => candidate.path === "a");
  if (!symbol || !member) throw new Error("r1-model fixture has no documented Pair.a member to mutate");
  Object.assign(member.doc, patch);
  return renderApiReferenceMarkdown(model, "kit");
}

/** Renders the `kit` page of a fresh `r1-model` clone with `Pair`'s own `@doc` patched. */
function renderPairSymbol(patch: { body?: string }) {
  const model = structuredClone(loadR1Model());
  const symbol = model.symbols["kit#Pair"];
  if (!symbol) throw new Error("r1-model fixture has no Pair symbol to mutate");
  Object.assign(symbol.doc, patch);
  return renderApiReferenceMarkdown(model, "kit");
}

/** Cells of the members table row of `path` (cell 0 is the member, cell 3 the description). */
function memberCells(markdown: string, path: string) {
  const row = markdown.split("\n").find((line) => line.startsWith(`| \`${path}\``));
  if (!row) throw new Error(`api reference has no members table row for ${path}`);
  return row.slice(1, -1).split(" | ").map((cell) => cell.trim());
}

describe("member remarks keep their Markdown structure", () => {
  const structural = [
    "- first\n- second",
    "* first\n* second",
    "+ first\n+ second",
    "1. first\n2. second",
    "| A | B |\n| --- | --- |\n| x | y |",
    "> quoted text",
  ];

  for (const remarks of structural) {
    it(`renders ${JSON.stringify(remarks)} as a separate remarks block`, () => {
      const markdown = renderPairMember({ remarks });
      const blocks = markdown.split("\n\n");
      const label = "**Remarks · `a`**";
      const index = blocks.indexOf(label);
      expect(index, `missing separate remarks block for ${JSON.stringify(remarks)}`).toBeGreaterThan(-1);
      // The block after the label preserves every line of the doc comment verbatim.
      expect(blocks[index + 1]?.trim()).toBe(remarks.trim());
      // Nothing is flattened into the description cell of the members table.
      expect(memberCells(markdown, "a")[3]).toBe("First value.");
    });
  }

  it("keeps a single-line ordinary remark inside the table cell", () => {
    const markdown = renderPairMember({ remarks: "Just an ordinary remark." });
    expect(markdown).not.toContain("**Remarks · `a`**");
    expect(memberCells(markdown, "a")[3]).toBe("First value. **Remarks** \u2014 Just an ordinary remark.");
  });
});

describe("@default values keep code and links distinct", () => {
  const cases: [input: string, expected: string][] = [
    ["[API](/api/chat)", "[API](/api/chat)"],
    ["[Guide](https://pelen.dev/runtimes)", "[Guide](https://pelen.dev/runtimes)"],
    ["[Local](http://localhost/docs)", "[Local](http://localhost/docs)"],
    ["`[a](b)`", "`[a](b)`"],
    ["handlers[0](req)", "`handlers[0](req)`"],
    ["`[API](/api/chat)`", "`[API](/api/chat)`"],
    // U+2014 is the renderer's value/prose separator and must reach the page as written.
    ["42 \u2014 retry count", "`42` \u2014 retry count"],
  ];

  for (const [input, expected] of cases) {
    it(`renders @default ${JSON.stringify(input)} as ${JSON.stringify(expected)}`, () => {
      const markdown = renderPairMember({ default: input });
      expect(memberCells(markdown, "a")[2]).toBe(expected);
    });
  }
});

describe("nested headings in doc prose", () => {
  const prose = [
    "> ## Quoted heading",
    "> Quoted title",
    "> ===",
    "",
    "- ### List heading",
    "- List title",
    "  ---",
    "",
    "1. ## Ordered heading",
    "",
    "> - ### Nested heading",
  ].join("\n");
  const body = `${prose}\n\n\`\`\`md\n## heading\n---\n> ## heading\n\`\`\``;

  it("escapes heading markers behind blockquote and list prefixes but keeps the prefixes", () => {
    const markdown = renderPairSymbol({ body });
    expect(markdown).toContain("> \\## Quoted heading");
    expect(markdown).toContain("> \\===");
    expect(markdown).toContain("- \\### List heading");
    expect(markdown).toContain("  \\---");
    expect(markdown).toContain("1. \\## Ordered heading");
    expect(markdown).toContain("> - \\### Nested heading");
  });

  it("leaves escaped-looking prose inside fenced code untouched", () => {
    const markdown = renderPairSymbol({ body });
    expect(markdown).toContain("```md\n## heading\n---\n> ## heading\n```");
  });

  it("keeps generated export headings and anchors intact", () => {
    const markdown = renderPairSymbol({ body });
    expect(markdown).toContain("### `Pair`");
    expect(markdown).toContain("- [Interfaces](#interfaces) (3)");
    expect(markdown).toContain("| `a` (required) | `number` | \u2014 | First value. |");
  });

  it("leaves code inside blockquoted fenced code blocks untouched and escapes headings after", () => {
    const nested = [
      "> ```sh",
      "> # install",
      "> ---",
      "> > ```",
      "> # still in fence",
      "> ```",
      "> ## After quoted fence",
      "> After title",
      "> ---",
      "",
      "> ~~~sh",
      "> # tilde install",
      "> ~~~",
      "> ## After tilde fence",
    ].join("\n");
    const markdown = renderPairSymbol({ body: nested });
    expect(markdown).toContain("> ```sh\n> # install\n> ---\n> > ```\n> # still in fence\n> ```");
    expect(markdown).toContain("> \\## After quoted fence");
    expect(markdown).toContain("> \\---");
    expect(markdown).toContain("> ~~~sh\n> # tilde install\n> ~~~");
    expect(markdown).toContain("> \\## After tilde fence");
  });

  it("closes a blockquoted fence when lines exit the blockquote", () => {
    const nested = [
      "> ```sh",
      "> # install",
      "",
      "## Outside heading",
      "",
      "> > ```sh",
      "> > # inner",
      "> ## Outer quoted heading",
    ].join("\n");
    const markdown = renderPairSymbol({ body: nested });
    expect(markdown).toContain("> ```sh\n> # install\n\n\\## Outside heading");
    expect(markdown).toContain("> > ```sh\n> > # inner\n> \\## Outer quoted heading");
  });

  it("leaves code inside list-nested and 4+-space indented fenced code blocks untouched and escapes headings after", () => {
    const nested = [
      "- ```md",
      "  ## list code",
      "  ---",
      "  ```",
      "- ## After list fence",
      "",
      "  - ```md",
      "    ## indented list code",
      "    ---",
      "    ```",
      "  - ## After indented list fence",
      "",
      "- outer",
      "  - inner",
      "    ```md",
      "    ## deep list code",
      "    ---",
      "    ```",
      "  - ## After deep list fence",
    ].join("\n");
    const markdown = renderPairSymbol({ body: nested });
    expect(markdown).toContain("- ```md\n  ## list code\n  ---\n  ```");
    expect(markdown).toContain("- \\## After list fence");
    expect(markdown).toContain("  - ```md\n    ## indented list code\n    ---\n    ```");
    expect(markdown).toContain("  - \\## After indented list fence");
    expect(markdown).toContain("    ```md\n    ## deep list code\n    ---\n    ```");
    expect(markdown).toContain("  - \\## After deep list fence");
  });

  it("does not let 4-space indented backticks close a top-level fence", () => {
    const nested = [
      "```md",
      "    ```",
      "## Still inside top-level fence",
      "```",
      "## After top-level fence",
    ].join("\n");
    const markdown = renderPairSymbol({ body: nested });
    expect(markdown).toContain("```md\n    ```\n## Still inside top-level fence\n```");
    expect(markdown).toContain("\n\\## After top-level fence");
  });
});
