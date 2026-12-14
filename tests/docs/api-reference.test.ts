import { fileURLToPath } from "node:url";
import { marked, type Token } from "marked";
import { describe, expect, it } from "vitest";
import { loadApiModel } from "../../scripts/lib/api-model.mjs";
import { markdownHeadings, renderApiReferenceMarkdown } from "../../scripts/lib/api-reference.mjs";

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
let cachedR1Model: ReturnType<typeof loadApiModel> | undefined;

function loadR1Model() {
  cachedR1Model ??= loadApiModel({ packageRoot: r1PackageRoot });
  return structuredClone(cachedR1Model);
}

/** Renders the `kit` page of a fresh `r1-model` clone with `Pair.a`'s `@doc` patched. */
function renderPairMember(patch: { remarks?: string; default?: string }) {
  const model = loadR1Model();
  const symbol = model.symbols["kit#Pair"];
  const member = symbol?.members.find((candidate) => candidate.path === "a");
  if (!symbol || !member) throw new Error("r1-model fixture has no documented Pair.a member to mutate");
  Object.assign(member.doc, patch);
  return renderApiReferenceMarkdown(model, "kit");
}

/** Renders the `kit` page of a fresh `r1-model` clone with one symbol's `@doc` patched. */
function renderPatchedSymbol(
  symbolId: string,
  patch: Partial<ReturnType<typeof loadR1Model>["symbols"][string]["doc"]>,
) {
  const model = loadR1Model();
  const symbol = model.symbols[symbolId];
  if (!symbol) throw new Error(`r1-model fixture has no ${symbolId} symbol to mutate`);
  Object.assign(symbol.doc, patch);
  return renderApiReferenceMarkdown(model, "kit");
}

/** Renders the `kit` page of a fresh `r1-model` clone with `Pair`'s own `@doc` patched. */
function renderPairSymbol(patch: Partial<ReturnType<typeof loadR1Model>["symbols"][string]["doc"]>) {
  return renderPatchedSymbol("kit#Pair", patch);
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

  function collectHeadings(markdown: string): string[] {
    const found: string[] = [];
    const walk = (tokens: readonly Token[] | undefined) => {
      for (const token of tokens ?? []) {
        if (token.type === "heading") found.push(token.raw);
        if ("tokens" in token && Array.isArray(token.tokens)) walk(token.tokens);
        if (token.type === "list") {
          for (const item of token.items) walk(item.tokens);
        }
      }
    };
    walk(marked.lexer(markdown));
    return found;
  }

  function pairBodySlice(markdown: string): string {
    const start = markdown.indexOf("### `Pair`");
    const end = markdown.indexOf("**Members**", start);
    if (start === -1 || end === -1) throw new Error("missing Pair section");
    const afterSig = markdown.indexOf("```\n\n", start);
    return markdown.slice(afterSig + 5, end);
  }

  it("does not let a 4-space literal fence prematurely close a 1-3 space indented fence (F1)", () => {
    const tilde = "Intro\n\n ~~~md\n    ~~~\n# literal\n ~~~\n## After";
    const renderedTilde = renderPairSymbol({ body: tilde });
    expect(renderedTilde).toContain(" ~~~md\n    ~~~\n# literal\n ~~~\n\\## After");
    expect(collectHeadings(pairBodySlice(renderedTilde))).toEqual([]);

    const backtick = "Example:\n\n  ```md\n    ```\n  ## still code\n  ```\n## After fence";
    const renderedBacktick = renderPairSymbol({ body: backtick });
    expect(renderedBacktick).toContain("  ```md\n    ```\n  ## still code\n  ```\n\\## After fence");
    expect(collectHeadings(pairBodySlice(renderedBacktick))).toEqual([]);
  });

  it("does not open a fence from a top-level 4-space indented code block (F2)", () => {
    const indented = "Example:\n\n    ```ts\n\n ## Real heading";
    const markdown = renderPairSymbol({ body: indented });
    expect(markdown).toContain("    ```ts\n\n \\## Real heading");
    expect(collectHeadings(pairBodySlice(markdown))).toEqual([]);
  });

  it("closes fences when exiting list continuation lines or list-wrapped blockquotes (F3)", () => {
    const continuation = "- item\n  ~~~md\n  code\n- ## Next";
    const renderedContinuation = renderPairSymbol({ body: continuation });
    expect(renderedContinuation).toContain("- item\n  ~~~md\n  code\n- \\## Next");
    expect(collectHeadings(pairBodySlice(renderedContinuation))).toEqual([]);

    const listBlockquote = "- > ```ts\n  > const x = 1;\n> ## Outside heading";
    const renderedListBlockquote = renderPairSymbol({ body: listBlockquote });
    expect(renderedListBlockquote).toContain("- > ```ts\n  > const x = 1;\n> \\## Outside heading");
    expect(collectHeadings(pairBodySlice(renderedListBlockquote))).toEqual([]);
  });

  it(
    "tracks CommonMark fences accurately across loose, empty-first-line, ordered, nested, and lazy containers",
    { timeout: 30_000 },
    () => {
    const cases: { name: string; body: string; expected: string[] }[] = [
      {
        name: "loose list with blank lines before fence",
        body: "- para 1\n\n  ~~~md\n  # code\n  ~~~\n\n- ## Next",
        expected: ["  ~~~md\n  # code\n  ~~~", "- \\## Next"],
      },
      {
        name: "empty-first-line list item followed directly by fence",
        body: "-\n  ~~~md\n  # code\n  ~~~\n- ## Next",
        expected: ["-\n  ~~~md\n  # code\n  ~~~\n- \\## Next"],
      },
      {
        name: "empty-first-line list item separated by blank line from fence",
        body: "-\n\n  ~~~md\n  # code\n  ~~~\n- ## Next",
        expected: ["-\n\n  ~~~md\n  # code\n  ~~~\n- \\## Next"],
      },
      {
        name: "nested lists with continuation-line fence",
        body: "- outer\n  - inner\n    ~~~md\n    # code\n    ~~~\n  - ## Next inner\n- ## Next outer",
        expected: ["    ~~~md\n    # code\n    ~~~", "  - \\## Next inner", "- \\## Next outer"],
      },
      {
        name: "blockquote containing list containing fence",
        body: "> - ```ts\n>   # code\n>   ```\n> - ## Next\n## Outside",
        expected: ["> - ```ts\n>   # code\n>   ```", "> - \\## Next", "\n\\## Outside"],
      },
      {
        name: "2-digit ordered list fence",
        body: "10. ~~~md\n    # code\n    ~~~\n11. ## Next",
        expected: ["10. ~~~md\n    # code\n    ~~~\n11. \\## Next"],
      },
      {
        name: "unclosed fence inside blockquote",
        body: "> ```ts\n> # code\n## Outside heading",
        expected: ["> ```ts\n> # code\n\\## Outside heading"],
      },
      {
        name: "blockquote with lazy list continuation, blank quote line, and fence",
        body: "> - item 1\nlazy line\n>\n>   ```ts\n>   # code\n>   ```\n> - ## After",
        expected: [">   ```ts\n>   # code\n>   ```", "> - \\## After"],
      },
      {
        name: "nested blockquote lazy continuation before outer fence",
        body: "> > ```ts\n> > # c1\n> > ```\n> > para\nlazy\n>\n> ```ts\n> # c2\n> ```\n> ## After",
        expected: ["> > ```ts\n> > # c1\n> > ```", "> ```ts\n> # c2\n> ```", "> \\## After"],
      },
      {
        name: "raw HTML and setext headings inside vs outside fence",
        body: "```html\n<script>alert(1)</script>\n```\n<script>bad</script>\n> Title\n> ===\n- Title\n  ---",
        expected: [
          "```html\n<script>alert(1)</script>\n```",
          "&lt;script>bad</script>",
          "> Title\n> \\===",
          "- Title\n  \\---",
        ],
      },
    ];

    for (const testCase of cases) {
      const markdown = renderPairSymbol({ body: testCase.body });
      for (const snippet of testCase.expected) {
        expect(markdown, testCase.name).toContain(snippet);
      }
      expect(collectHeadings(pairBodySlice(markdown)), testCase.name).toEqual([]);
    }
  });

  it("neutralizes raw HTML openers before fence lexing without mutating fenced or indented code (F1)", () => {
    const topLevel = "<script> tags are forbidden.\n\n~~~html\n<script>bad()</script>\n~~~\n\n> ## Runner";
    const renderedTopLevel = renderPairSymbol({ body: topLevel });
    expect(renderedTopLevel).toContain("&lt;script> tags are forbidden.");
    expect(renderedTopLevel).toContain("~~~html\n<script>bad()</script>\n~~~");
    expect(renderedTopLevel).toContain("> \\## Runner");
    expect(renderedTopLevel).toContain("### `Runner`");
    expect(collectHeadings(pairBodySlice(renderedTopLevel))).toEqual([]);

    const blockquoted = [
      "> <script> tags are forbidden.",
      ">",
      "> ~~~html",
      "> <script>bad()</script>",
      "> ~~~",
      ">",
      "> ## Runner",
    ].join("\n");
    const renderedBlockquoted = renderPairSymbol({ body: blockquoted });
    expect(renderedBlockquoted).toContain("> &lt;script> tags are forbidden.");
    expect(renderedBlockquoted).toContain("> ~~~html\n> <script>bad()</script>\n> ~~~");
    expect(renderedBlockquoted).toContain("> \\## Runner");
    expect(collectHeadings(pairBodySlice(renderedBlockquoted))).toEqual([]);

    const comment = "<!-- unclosed comment\n\n```ts\n<!-- inside -->\n```\n\n## After";
    const renderedComment = renderPairSymbol({ body: comment });
    expect(renderedComment).toContain("&lt;!-- unclosed comment");
    expect(renderedComment).toContain("```ts\n<!-- inside -->\n```");
    expect(renderedComment).toContain("\n\\## After");
    expect(collectHeadings(pairBodySlice(renderedComment))).toEqual([]);

    const indented = "Intro\n\n    <script>indented()</script>\n\n## After";
    const renderedIndented = renderPairSymbol({ body: indented });
    expect(renderedIndented).toContain("    <script>indented()</script>");
    expect(renderedIndented).not.toContain("    &lt;script>indented()</script>");
    expect(renderedIndented).toContain("\n\\## After");
    expect(collectHeadings(pairBodySlice(renderedIndented))).toEqual([]);

    const quotedIndented = "> Intro\n>\n>     <script>indented()</script>\n>\n> ## After";
    const renderedQuotedIndented = renderPairSymbol({ body: quotedIndented });
    expect(renderedQuotedIndented).toContain(">     <script>indented()</script>");
    expect(renderedQuotedIndented).not.toContain(">     &lt;script>indented()</script>");
    expect(renderedQuotedIndented).toContain("> \\## After");
    expect(collectHeadings(pairBodySlice(renderedQuotedIndented))).toEqual([]);

    const orderedList = [
      "10. item",
      "",
      "    <script> tags are forbidden.",
      "",
      "    ~~~html",
      "    <script>bad()</script>",
      "    ~~~",
      "",
      "    ## Runner",
    ].join("\n");
    const renderedOrderedList = renderPairSymbol({ body: orderedList });
    expect(renderedOrderedList).toContain("    &lt;script> tags are forbidden.");
    expect(renderedOrderedList).toContain("    ~~~html\n    <script>bad()</script>\n    ~~~");
    expect(renderedOrderedList).toContain("    \\## Runner");
    expect(collectHeadings(pairBodySlice(renderedOrderedList))).toEqual([]);
  });

  it("preserves 4-space continuation lines inside multiline inline code spans and escapes ATX+setext chains", () => {
    const inlineCodeSpan = "Use `<head>\n    <script>example()</script></head>` here.";
    const renderedInline = renderPairSymbol({ body: inlineCodeSpan });
    expect(renderedInline).toContain(inlineCodeSpan);
    expect(renderedInline).not.toContain("&lt;script>");
    expect(collectHeadings(pairBodySlice(renderedInline))).toEqual([]);

    const quotedInlineCodeSpan = "> Use `<head>\n>     <script>example()</script></head>` here.";
    const renderedQuoted = renderPairSymbol({ body: quotedInlineCodeSpan });
    expect(renderedQuoted).toContain(quotedInlineCodeSpan);
    expect(renderedQuoted).not.toContain("&lt;script>");
    expect(collectHeadings(pairBodySlice(renderedQuoted))).toEqual([]);

    const listInlineCodeSpan = "- Use `<head>\n      <script>example()</script></head>` here.";
    const renderedList = renderPairSymbol({ body: listInlineCodeSpan });
    expect(renderedList).toContain(listInlineCodeSpan);
    expect(renderedList).not.toContain("&lt;script>");
    expect(collectHeadings(pairBodySlice(renderedList))).toEqual([]);

    const atxAboveBreak = "## Foo\n---";
    const renderedAtxBreak = renderPairSymbol({ body: atxAboveBreak });
    expect(renderedAtxBreak).toContain("\\## Foo\n\\---");
    expect(collectHeadings(pairBodySlice(renderedAtxBreak))).toEqual([]);
  });

  it("re-lexes immediately after neutralizing an HTML opener so recovered fences stay intact (F1)", () => {
    const body = "<script> forbidden\n\n~~~html\n</script>\n## literal\n~~~";
    const markdown = renderPairSymbol({ body });
    expect(markdown).toContain("&lt;script> forbidden");
    expect(markdown).toContain("~~~html\n</script>\n## literal\n~~~");
    expect(markdown).not.toContain("\\## literal");
    expect(markdown).toContain("### `Runner`");
    expect(collectHeadings(pairBodySlice(markdown))).toEqual([]);
  });

  it("neutralizes bare EOF CommonMark type 1 HTML openers so subsequent sections are not swallowed (F2)", () => {
    for (const [body, expected] of [
      ["<script", "&lt;script"],
      ["<pre   ", "&lt;pre"],
    ] as const) {
      const markdown = renderPairSymbol({ body });
      expect(markdown, body).toContain(expected);
      expect(markdown, body).toContain("**Members**");
      expect(markdown, body).toContain("### `Runner`");
      expect(collectHeadings(pairBodySlice(markdown)), body).toEqual([]);
      const headings = markdownHeadings(markdown);
      expect(headings.some((h) => h.depth === 3 && h.text === "`Runner`"), body).toBe(true);
    }
  });

  it("ignores heading-like lines inside type 6 HTML blocks and multiline link definitions (F3)", () => {
    const baselineHeadings = markdownHeadings(renderApiReferenceMarkdown(loadR1Model(), "kit")).map(
      ({ depth, text, topLevel }) => ({ depth, text, topLevel }),
    );
    const cases = [
      "<div>\n## Contents\n</div>",
      "<div>\n## Interfaces\n</div>",
      '[a]: https://example.com "x\n## Interfaces\ny"',
    ];
    for (const body of cases) {
      const markdown = renderPairSymbol({ body });
      expect(markdown, body).toContain(body);
      expect(
        markdownHeadings(markdown).map(({ depth, text, topLevel }) => ({ depth, text, topLevel })),
        body,
      ).toEqual(baselineHeadings);
    }
  });

  it("escapes prefixed and bulleted prose in its final Markdown context so setext headings cannot form (F4)", () => {
    const baselineHeadings = markdownHeadings(renderApiReferenceMarkdown(loadR1Model(), "kit")).map(
      ({ depth, text, topLevel }) => ({ depth, text, topLevel }),
    );
    const htmlWithSetext = "<div>\n---\n</div>";

    const deprecatedMd = renderPairSymbol({ deprecated: htmlWithSetext });
    expect(deprecatedMd).toContain("**Deprecated** \u2014 <div>\n\\---\n</div>");
    expect(
      markdownHeadings(deprecatedMd).map(({ depth, text, topLevel }) => ({ depth, text, topLevel })),
    ).toEqual(baselineHeadings);
    expect(collectHeadings(deprecatedMd)).toHaveLength(baselineHeadings.length);

    const returnsMd = renderPatchedSymbol("kit#choose", { returnsDoc: htmlWithSetext });
    expect(returnsMd).toContain("**Returns** `(() => string) | number` \u2014 <div>\n\\---\n</div>");
    expect(
      markdownHeadings(returnsMd).map(({ depth, text, topLevel }) => ({ depth, text, topLevel })),
    ).toEqual(baselineHeadings);
    expect(collectHeadings(returnsMd)).toHaveLength(baselineHeadings.length);

    const throwsMd = renderPairSymbol({
      throws: [{ text: htmlWithSetext }, { text: "`Error` \u2014 <div>\n---\n</div>" }],
    });
    expect(throwsMd).toContain("- `Error` \u2014 <div>\n  \\---\n  </div>");
    expect(
      markdownHeadings(throwsMd).map(({ depth, text, topLevel }) => ({ depth, text, topLevel })),
    ).toEqual(baselineHeadings);
    expect(collectHeadings(throwsMd)).toHaveLength(baselineHeadings.length);
  });
});
