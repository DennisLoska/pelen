import { fireEvent, render } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { describe, expect, it } from "vitest";
import { axe } from "vitest-axe";
import { Markdown } from "../../src/ui/chat/markdown.js";
import { parseDocument, parseInline } from "../../src/ui/chat/markdown-parser.js";
import { MARKDOWN_FEATURES } from "./fixtures/markdown-features.js";

const md = (text: string) => render(() => <Markdown text={text} />).container;
const texts = (root: ParentNode, selector: string) =>
  [...root.querySelectorAll(selector)].map((el) => el.textContent);
const hrefs = (root: ParentNode) => [...root.querySelectorAll("a")].map((a) => a.getAttribute("href"));
/** `tag:text` of every paragraph child, to compare whole inline trees at once. */
const html = (text: string) => md(text).querySelector("p")!.innerHTML.replace(/ class="[^"]*"/g, "");

describe("Markdown emphasis", () => {
  it.each([
    ["__bold__", "<strong>bold</strong>"],
    ["_italic_", "<em>italic</em>"],
    ["___both___", "<em><strong>both</strong></em>"],
    ["**_both_**", "<strong><em>both</em></strong>"],
    ["_**both**_", "<em><strong>both</strong></em>"],
    ["(_a_)", "(<em>a</em>)"],
    ["~~a~~", "<del>a</del>"],
    ["~a~", "<del>a</del>"],
    ["a**b**c", "a<strong>b</strong>c"],
  ])("renders %s", (source, expected) => {
    expect(html(source)).toBe(expected);
  });

  // Chinese and Japanese set no space around emphasis, which T3 Code allows with `remark-cjk-friendly`.
  it.each([
    ["**注意：**これ", "<strong>注意：</strong>これ"],
    ["これは**「重要」**です", "これは<strong>「重要」</strong>です"],
    ["説明*（任意）*欄", "説明<em>（任意）</em>欄"],
    ["~~旧。~~新", "<del>旧。</del>新"],
  ])("renders %s", (source, expected) => {
    expect(html(source)).toBe(expected);
  });

  // Examples of the CommonMark spec.
  it.each([
    ["*foo**bar*", "<em>foo**bar</em>"],
    ["*foo**bar**baz*", "<em>foo<strong>bar</strong>baz</em>"],
    ["**foo*bar***", "<strong>foo<em>bar</em></strong>"],
    ["foo***bar***baz", "foo<em><strong>bar</strong></em>baz"],
    ["*foo**bar***", "<em>foo<strong>bar</strong></em>"],
    ["**foo*", "*<em>foo</em>"],
    ["*$*alpha.", "*$*alpha."],
    ['a**"foo"**', 'a**"foo"**'],
    ["_foo_bar_baz_", "<em>foo_bar_baz</em>"],
    ["__foo, __bar__, baz__", "<strong>foo, <strong>bar</strong>, baz</strong>"],
  ])("follows CommonMark for %s", (source, expected) => {
    expect(html(source)).toBe(expected);
  });

  it.each([
    "snake_case_name",
    "a_b_c",
    "__init__.py is not_ bold_",
    "~/a and ~/b",
    "(~/a and (~/b)",
    "~5 to ~10 minutes",
    "H~2~O",
    "2 * 3 * 4",
    "a _ b _ c",
    "~~~not closed",
  ])("keeps %s literal", (source) => {
    const root = md(source);
    if (source === "__init__.py is not_ bold_") {
      // CommonMark: `__init__.` is bold, because the closer is followed by punctuation.
      expect(texts(root, "strong")).toEqual(["init"]);
      expect(root.querySelector("em")).toBeNull();
      return;
    }
    if (source === "~~~not closed") {
      expect(root.querySelector("del")).toBeNull();
      return;
    }
    expect(root.querySelector("em, strong, del")).toBeNull();
    expect(root.textContent).toBe(source);
  });
});

describe("Markdown inline text", () => {
  it("closes a code span only with a run of the same length", () => {
    expect(texts(md("``a ` b`` and ` c `"), "code")).toEqual(["a ` b", "c"]);
    expect(md("``a`").querySelector("code")).toBeNull();
    expect(texts(md("`a\nb`"), "code")).toEqual(["a b"]);
  });

  it("decodes entities and escapes outside code only", () => {
    const root = md("&amp; &lt;b&gt; &#169; &#x41; &nbsp;x &bogus; \\$ \\{ `&amp; \\$`");
    expect(root.querySelector("p")!.firstChild!.textContent).toContain("& <b> © A \u00a0x &bogus; $ {");
    expect(texts(root, "code")).toEqual(["&amp; \\$"]);
  });

  it("treats a trailing backslash as a line break", () => {
    const root = md("one\\\ntwo");
    expect(root.querySelectorAll("br")).toHaveLength(1);
    expect(root.textContent).toBe("onetwo");
  });
});

describe("Markdown links", () => {
  it.each([
    ["https://example.com", "https://example.com"],
    ["see https://example.com.", "https://example.com"],
    ["see https://example.com/a?b=1&c=2#d, then", "https://example.com/a?b=1&c=2#d"],
    ["(https://example.com/a_(b))", "https://example.com/a_(b)"],
    ["(see https://example.com/a)", "https://example.com/a"],
    ["**https://example.com/x**", "https://example.com/x"],
    ["_https://example.com/a_b_", "https://example.com/a_b"],
    ["'https://example.com/q'!", "https://example.com/q"],
    ["http://[::1]:3000/x", "http://[::1]:3000/x"],
    ["HTTPS://EXAMPLE.COM", "HTTPS://EXAMPLE.COM"],
    ["<https://example.com/a.>", "https://example.com/a."],
    ["mailto:a@example.com.", "mailto:a@example.com"],
    ["<a@example.com>", "mailto:a@example.com"],
    ["https://example.com。", "https://example.com"],
    ["https://example.com&amp;", "https://example.com"],
    ["[a](https://example.com \"A title\")", "https://example.com"],
    ["[a](https://example.com 'A title')", "https://example.com"],
    ["[a](<https://example.com/x y>)", "https://example.com/x y"],
    ["[a][r]\n\n[r]: https://example.com/r", "https://example.com/r"],
    ["[r][]\n\n[R]: <https://example.com/r> 'T'", "https://example.com/r"],
    ["[r]\n\n[r]: https://example.com/r", "https://example.com/r"],
  ])("links %s", (source, href) => {
    expect(hrefs(md(source))).toEqual([href]);
  });

  it("keeps the title and the label of a link", () => {
    const a = md('[the **docs**](https://example.com "Read me")').querySelector("a")!;
    expect(a).toHaveAttribute("title", "Read me");
    expect(a).toHaveAttribute("target", "_blank");
    expect(a).toHaveAttribute("rel", "noopener noreferrer");
    expect(a.textContent).toBe("the docs");
  });

  it.each([
    "`https://example.com`",
    "```\nhttps://example.com\n```",
    "    https://example.com",
    "xhttps://example.com",
    "https://",
    "<ftp://example.com>",
    "<javascript:alert(1)>",
    "javascript:alert(1) data:text/html,x file:///etc/passwd ftp://x.dev www.example.com a@example.com",
    "[a](javascript:alert(1))",
    "[a](javascript&#58;alert(1))",
    "[a][r]\n\n[r]: javascript:alert(1)",
    "[a](relative/path.md)",
  ])("links nothing in %s", (source) => {
    expect(md(source).querySelector("a")).toBeNull();
  });

  it("never nests links", () => {
    const root = md("[https://a.dev and <https://b.dev>](https://c.dev) [x [y](https://d.dev) z](https://e.dev)");
    expect(root.querySelector("a a")).toBeNull();
    // As in CommonMark, the outer brackets stay text and the bare URL after them is a link of its own.
    expect(hrefs(root)).toEqual(["https://c.dev", "https://d.dev", "https://e.dev"]);
  });

  it("keeps a definition that it cannot use as text", () => {
    expect(md("[Error]: failed").textContent).toBe("[Error]: failed");
    expect(md("[a]: /relative/path.md").textContent).toBe("[a]: /relative/path.md");
    expect(md("![a][p]\n\n[p]: /files/cat.png").querySelector("img")).toHaveAttribute("src", "/files/cat.png");
  });
});

describe("Markdown blocks", () => {
  it("renders setext headings", () => {
    const root = md("One\n===\n\nTwo\n---\n\nThree\n\n---");
    expect(texts(root, "h3")).toEqual(["One"]);
    expect(texts(root, "h4")).toEqual(["Two"]);
    expect(root.querySelectorAll("hr")).toHaveLength(1);
  });

  it("nests lists", () => {
    const root = md("- a\n  - b\n    1. c\n- d\n\n1. e\n  - f");
    expect(root.querySelector("ul > li > ul > li > ol > li")!.textContent).toBe("c");
    expect(texts(root, "ol > li > ul > li")).toContain("f");
    expect(root.querySelector(":scope > div > ul")!.children).toHaveLength(2);
  });

  it("keeps code, quotes and paragraphs inside a list item", () => {
    const root = md("1. first\n\n   ```bash\n   echo hi\n     indented\n   ```\n\n   more\n\n2. > quoted");
    const items = root.querySelectorAll("ol > li");
    expect(items).toHaveLength(2);
    expect(items[0]!.querySelector("pre code")!.textContent).toBe("echo hi\n  indented");
    expect(texts(items[0]!, "p")).toEqual(["first", "more"]);
    expect(items[1]!.querySelector("blockquote")!.textContent).toBe("quoted");
  });

  it("wraps items in paragraphs only in loose lists", () => {
    expect(md("- a\n- b").querySelector("li p")).toBeNull();
    expect(md("- a\n\n- b").querySelectorAll("li p")).toHaveLength(2);
  });

  it("starts a new list when bullets turn into numbers", () => {
    const root = md("- a\n1. b");
    expect(texts(root, "ul > li")).toEqual(["a"]);
    expect(texts(root, "ol > li")).toEqual(["b"]);
  });

  it("renders task lists as read-only checkboxes", () => {
    const boxes = [...md("- [x] done\n- [ ] open\n- [X] also\n- [y] no").querySelectorAll("input")];
    expect(boxes.map((box) => box.checked)).toEqual([true, false, true]);
    expect(boxes.every((box) => box.disabled && box.type === "checkbox")).toBe(true);
  });

  it("continues a quote lazily and labels alerts", () => {
    expect(md("> a\nb").querySelector("blockquote")!.textContent).toBe("ab");
    const alert = md("> [!NOTE]\n> Body").querySelector("blockquote")!;
    expect(alert).toHaveAttribute("data-alert", "note");
    expect(texts(alert, "p")).toEqual(["Note", "Body"]);
    expect(md("> ```\n> x\n> ```\nafter").querySelector("blockquote")!.textContent).not.toContain("after");
  });

  it("renders indented code, and strips the indent of a fence", () => {
    expect(md("a\n\n    b\n    c\n\nd").querySelector("pre code")!.textContent).toBe("b\nc");
    expect(md("a\n    b").querySelector("pre")).toBeNull();
    expect(md("  ```\n  x\n    y\n  ```").querySelector("pre code")!.textContent).toBe("x\n  y");
  });

  it("numbers footnotes by first reference and links them both ways", () => {
    const root = md("b[^b] a[^a] b[^b] [^none]\n\n[^a]: A\n[^b]: B *two*\n    more");
    expect(texts(root, "sup")).toEqual(["1", "2", "1"]);
    const notes = root.querySelectorAll("section[data-footnotes] li");
    expect([...notes].map((li) => li.textContent)).toEqual(["B twomore↩", "A↩"]);
    expect(root.textContent).toContain("[^none]");
    const ref = root.querySelector("sup a")!;
    expect(ref.getAttribute("href")).toBe(`#${notes[0]!.id}`);
    expect(ref).not.toHaveAttribute("target");
    expect(fireEvent.click(ref)).toBe(false);
  });

  it("keeps footnote ids apart between two messages", () => {
    const root = md("a[^1]\n\n[^1]: one");
    const other = md("a[^1]\n\n[^1]: one");
    expect(root.querySelector("li")!.id).not.toBe(other.querySelector("li")!.id);
  });
});

describe("Markdown media", () => {
  it.each([
    "![clip](/files/clip.mp4)",
    "![clip](/api/file?path=/home/me/clip.webm)",
    "![clip](/files/clip.MOV?token=1#t=2)",
    "[clip](/files/clip.mp4)",
    "[clip](</files/my clip.m4v>)",
  ])("plays %s inline", (source) => {
    const root = md(source);
    expect(root.querySelector("video")).toBeInTheDocument();
    expect(root.querySelector("img, a")).toBeNull();
    // A paragraph cannot hold the player.
    expect(root.querySelector("p video")).toBeNull();
  });

  it.each([
    "![clip](https://other.example.com/clip.mp4)",
    "[clip](https://other.example.com/clip.mp4)",
    "![clip](//other.example.com/clip.mp4)",
    "![clip][v]\n\n[v]: https://other.example.com/clip.mp4",
  ])("never loads a video from another site: %s", (source) => {
    expect(md(source).querySelector("video, source, img, iframe")).toBeNull();
  });

  it("links a video on another site", () => {
    expect(hrefs(md("![clip](https://other.example.com/clip.mp4)"))).toEqual([
      "https://other.example.com/clip.mp4",
    ]);
  });

  it("never loads through a new image syntax from another site", () => {
    const root = md("![a][r] ![b](<https://other.example.com/b.png>)\n\n[r]: https://other.example.com/a.png");
    expect(root.querySelector("img")).toBeNull();
    expect(hrefs(root)).toEqual(["https://other.example.com/a.png", "https://other.example.com/b.png"]);
  });

  it("keeps the title of an image out of its address", () => {
    const img = md('![a](/cat.png "A cat")').querySelector("img")!;
    expect(img).toHaveAttribute("src", "/cat.png");
    expect(img).toHaveAttribute("title", "A cat");
  });

  it("takes a picture that links to a video as its poster, unless the picture is elsewhere", () => {
    expect(md("[![thumb](/t.png)](/clip.mp4)").querySelector("video")).toHaveAttribute("poster", "/t.png");
    const remote = md("[![thumb](https://other.example.com/t.png)](/clip.mp4)");
    expect(remote.querySelector("video")).not.toHaveAttribute("poster");
    expect(remote.querySelector("img")).toBeNull();
  });

  it("does not put a player into a heading", () => {
    const root = md("# [clip](/clip.mp4)");
    expect(root.querySelector("video")).toBeNull();
    expect(root.querySelector("h3")!.textContent).toBe("clip");
  });

  it("keeps a player that is already there while the reply grows", () => {
    const [text, setText] = createSignal("![v](/v.mp4)\n\nHel");
    const { container } = render(() => <Markdown text={text()} />);
    const video = container.querySelector("video");
    setText("![v](/v.mp4)\n\nHello\n\n- more");
    expect(container.querySelector("video")).toBe(video);
    expect(container.textContent).toContain("Hello");
  });
});

describe("Markdown feature fixture", () => {
  it("renders every feature", async () => {
    const root = md(MARKDOWN_FEATURES);
    expect(texts(root, "h3")).toEqual(["Heading 1"]);
    expect(texts(root, "h4")).toEqual(["Heading 2", "Setext heading"]);
    expect(texts(root, "del")).toEqual(["struck", "struck too"]);
    expect(root.textContent).toContain("snake_case_name stays, and so does ~/a and ~/b.");
    expect(root.textContent).toContain("an entity & ©, an escape $5.");
    expect(root.querySelectorAll('input[type="checkbox"]')).toHaveLength(2);
    expect(root.querySelector("li pre code")!.textContent).toBe("echo in a list");
    expect(root.querySelectorAll("th")).toHaveLength(3);
    expect(root.querySelector('blockquote[data-alert="warning"]')).toBeInTheDocument();
    expect(root.querySelectorAll("hr")).toHaveLength(2); // one authored, one above the footnotes
    expect(root.querySelector('code[data-lang="ts"]')).toBeInTheDocument();
    expect(hrefs(root).filter((href) => !href!.startsWith("#"))).toEqual([
      "https://example.com/a",
      "https://example.com/b",
      "https://example.com/ref",
      "https://example.com/ref",
      "https://example.com/bare",
      "https://example.com/angle",
      "mailto:dev@example.com",
      "mailto:ops@example.com",
      "https://videos.example.com/remote.mp4",
    ]);
    expect(root.querySelectorAll("img")).toHaveLength(1);
    expect(root.querySelectorAll("video")).toHaveLength(2);
    expect(root.querySelector("script")).toBeNull();
    expect(root.textContent).toContain("<script>alert(1)</script>");
    expect(await axe(root)).toHaveNoViolations();
  });

  it("renders every prefix of the message while it streams", () => {
    const [text, setText] = createSignal("");
    const { container } = render(() => <Markdown text={text()} />);
    for (let end = 1; end <= MARKDOWN_FEATURES.length; end += 7) setText(MARKDOWN_FEATURES.slice(0, end));
    setText(MARKDOWN_FEATURES);
    expect(container.querySelectorAll("video")).toHaveLength(2);
  });
});

describe("Markdown parsing time", () => {
  it.each([
    ["stars", "**a ".repeat(20_000)],
    ["underscores", "_a ".repeat(20_000)],
    ["mixed delimiters", "*a _b ~c ".repeat(10_000)],
    ["closers only", "a* b_ c~ ".repeat(10_000)],
    ["nested emphasis", `${"*a ".repeat(5_000)}x${" a*".repeat(5_000)}`],
    ["backticks", "` `` ".repeat(10_000)],
    ["backtick ladder", Array.from({ length: 600 }, (_, n) => "`".repeat(n + 1)).join(" ")],
    ["brackets", "[".repeat(40_000)],
    ["closing brackets", "]".repeat(40_000)],
    ["unmatched links", "[a](".repeat(20_000)],
    ["links", "[a](https://a.dev) ".repeat(3_000)],
    ["urls with parentheses", `https://a.dev/${")".repeat(40_000)}`],
    ["urls with punctuation", `https://a.dev/${".".repeat(40_000)}`],
    ["urls with entities", `https://a.dev/${"&a;".repeat(20_000)}`],
    ["angle brackets", "<https://".repeat(20_000)],
    ["footnote openers", "[^".repeat(20_000)],
    ["deep quotes", ">".repeat(20_000)],
    ["deep lists", "- ".repeat(5_000)],
    ["spaces before a title", `[a](${" ".repeat(40_000)}x)`],
    ["spaces before a line separator", `- ${" ".repeat(40_000)}\u2028\n\n# ${" ".repeat(40_000)}\u2028`],
    ["heading hashes", `# ${"# ".repeat(40_000)}x`],
    ["blank lines in a list", `- a${"\n".repeat(40_000)}b`],
    ["many footnotes", Array.from({ length: 800 }, (_, n) => `a[^${n}]\n\n[^${n}]: b`).join("\n\n")],
    ["dead brackets", `${"[".repeat(5_000)}[l](https://a.dev)${"](".repeat(5_000)}${")".repeat(5_000)}`],
  ])("stays fast for %s", (_name, text) => {
    const start = performance.now();
    render(() => <Markdown text={text} />);
    expect(performance.now() - start).toBeLessThan(1_500);
  });
});

describe("Markdown review findings", () => {
  it.each([
    ["rejected mailto", "mailto:".repeat(20_000)],
    ["rejected host", "http://^".repeat(20_000)],
    ["URL inside a word", "xhttps://".repeat(20_000)],
    ["unbalanced brackets", "https://a.dev]".repeat(10_000)],
    ["titles with open quotes", `${'[a](x "'.repeat(10_000)}`],
    ["quotes in a destination", `[a](${' "\\" '.repeat(10_000)}`],
  ])("parses %s fast", (_name, text) => {
    // Only the parser: the DOM work of thousands of links would hide a slow scan.
    const start = performance.now();
    parseInline(text);
    expect(performance.now() - start).toBeLessThan(1_500);
  });

  it.each([
    ["请见https://example.com/docs", "https://example.com/docs"],
    ["詳細はhttps://example.com/docs を参照", "https://example.com/docs"],
    ['<a href="https://example.com/docs">docs</a>', "https://example.com/docs"],
    ["a>https://example.com/x>b", "https://example.com/x"],
    ['[a](https://example.com/p "Intro :)") end', "https://example.com/p"],
    ['[a](https://example.com/p "1) Intro") end', "https://example.com/p"],
    ["[a](https://example.com/p 'a ) ( b') end", "https://example.com/p"],
  ])("links %s", (source, href) => {
    expect(hrefs(md(source))).toEqual([href]);
  });

  it("keeps a title with parentheses whole", () => {
    const root = md('[a](https://example.com "Intro :)") end ![b](/c.png "1) x")');
    expect(root.querySelector("a")).toHaveAttribute("title", "Intro :)");
    expect(root.querySelector("img")).toHaveAttribute("title", "1) x");
    expect(root.textContent).toBe("a end ");
  });

  it.each([
    "x[^1] y[^2]\n\n**Sources:**\n[^1]: One\n[^2]: Two",
    "Text[^1] and[^2]\n[^1]: One\n[^2]: Two",
    "- a[^1]\n- b[^2]\n[^1]: One\n[^2]: Two",
    "> a[^1] b[^2]\n[^1]: One\n[^2]: Two",
  ])("finds footnote definitions right under text: %s", (source) => {
    const root = md(source);
    expect(texts(root, "sup")).toEqual(["1", "2"]);
    expect(texts(root, "section[data-footnotes] li")).toEqual(["One↩", "Two↩"]);
  });

  it("loads an external image with a character reference in its address, as before", () => {
    const img = md("![a](https://example.com/a.png?x=1&amp;y=2)").querySelector("img")!;
    expect(img).toHaveAttribute("src", "https://example.com/a.png?x=1&y=2");
  });

  it.each([
    "![a](https://x&#46;other.example.com/a.png)",
    "![a](https&#58;//other.example.com/a.png)",
    "![a](https:\\/\\/other.example.com/a.png)",
  ])("does not let a character reference choose the site of an image: %s", (source) => {
    expect(md(source).querySelector("img")).toBeNull();
  });

  it.each([
    ["1. Step\n   ```bash\n   npm i\n```\n2. Next\n\nafter", "npm i"],
    ["- item\n  ```\n  a\n\nb\n  ```\n\nafter", "a\n\nb"],
    ["1. ```bash\n   npm i\n```\n\nafter", "npm i"],
    ["a[^1]\n\n[^1]: note\n\n  ```\n  npm i\n```\n\nafter", "npm i"],
  ])("closes a fence of a list item at any indent: %s", (source, code) => {
    const root = md(source);
    expect(texts(root, "pre code")).toEqual([code]);
    expect(texts(root, "p")).toContain("after");
  });

  it("keeps an image inside an unclosed fence of a list item as code while it is indented", () => {
    const root = md("1. Step\n   ```py\n   a = 1\n\n   ![x](https://other.example.com/a.png)");
    expect(root.querySelector("img")).toBeNull();
    expect(root.querySelector("pre code")!.textContent).toContain("![x]");
  });
});

describe("Markdown review findings, round 2", () => {
  it.each([
    "1. Install\n   - ```bash\n     npm i\n     ```\n2. Next step\n\n## Done\n\nAll done.",
    "1. Install\n   - [x] ```js\n     npm i\n     ```\n2. Next step\n\n## Done\n\nAll done.",
    "1. Install\n   1. ```bash\n      npm i\n      ```\n2. Next step\n\n## Done\n\nAll done.",
    "- Install\n  - ```bash\n    npm i\n    ```\n\n## Done\n\nAll done.\n\n- Next step",
    "1. Run: ```bash\n   npm i\n   ```\n2. Next step\n\n## Done\n\nAll done.",
    "a[^1]\n\n[^1]: - ```bash\n      npm i\n      ```\n\n## Done\n\nAll done.\n\nNext step",
  ])("ends a fence with its list item: %s", (source) => {
    const root = md(source);
    expect(texts(root, "h4")).toEqual(["Done"]);
    expect(root.querySelector("li h4")).toBeNull();
    expect(texts(root, "p")).toContain("All done.");
    expect(texts(root, "pre code").join()).not.toMatch(/Next step|Done/);
  });

  it("keeps unindented lines of a closed fence in its list item", () => {
    const root = md("1. Create:\n   ```bash\n   cat <<EOF > a\nline\nEOF\n   ```\n2. Next");
    expect(texts(root, "pre code")).toEqual(["cat <<EOF > a\nline\nEOF"]);
    expect(root.querySelectorAll("ol > li")).toHaveLength(2);
  });

  it.each([
    ["**注意：**API 密钥", "<strong>注意：</strong>API 密钥"],
    ["**价格：**100元", "<strong>价格：</strong>100元"],
    ["**步骤 1：**npm install", "<strong>步骤 1：</strong>npm install"],
    ["使用API**「重要」**です", "使用API<strong>「重要」</strong>です"],
    ["~~旧。~~new", "<del>旧。</del>new"],
    ["**Note:**this", "**Note:**this"],
  ])("renders %s", (source, expected) => {
    expect(html(source)).toBe(expected);
  });

  it.each([
    ["spaces before a line separator in a footnote", `[^a]:${" ".repeat(40_000)}\u2028x`],
    ["nested images", `${"![aaaa ".repeat(16_000)}${"](/a.png)".repeat(16_000)}`],
    ["long list markers", `- a\n  ${"- ".repeat(20_000)}\n  ${" ".repeat(20_000)}x`],
  ])("stays fast for %s", (_name, text) => {
    const start = performance.now();
    render(() => <Markdown text={text} />);
    expect(performance.now() - start).toBeLessThan(1_500);
  });

  // Only the parser: thousands of code blocks take the DOM longer than that.
  it.each([
    ["many unclosed fences in items", "- ```\nx\n".repeat(8_000)],
    ["stray fences in items", "- a\n  ```\nb\n".repeat(8_000)],
    ["a fence before many lines", `- \`\`\`\n${"x\n".repeat(80_000)}`],
    ["fences in nested items before many lines", `- \`\`\`\n  - \`\`\`\n${"x\n".repeat(80_000)}`],
  ])("parses %s fast", (_name, text) => {
    const start = performance.now();
    parseDocument(text);
    expect(performance.now() - start).toBeLessThan(1_500);
  });
});

describe("Markdown review findings, round 3", () => {
  it.each([
    ["请运行 **`npm install`**。", "请运行 <strong><code>npm install</code></strong>。"],
    ["增长了 **50%**，很好", "增长了 <strong>50%</strong>，很好"],
    ['注意：**"key"** 是必填', '注意：<strong>"key"</strong> 是必填'],
    ["（**`id`**）", "（<strong><code>id</code></strong>）"],
    ["使用**(可选)**的值", "使用<strong>(可选)</strong>的值"],
  ])("renders %s", (source, expected) => {
    expect(html(source)).toBe(expected);
  });

  it("renders a bold link before a full stop", () => {
    expect(md("参见 **[文档](https://a.dev)**。").querySelector("strong a")).toHaveTextContent("文档");
  });

  it.each([
    ["10. Create config:\n   ```yaml\n   items:\n   - one\n   - two\n   ```\n11. Next step", "items:\n- one\n- two"],
    ["1. Create config:\n  ```yaml\n  items:\n  - one\n  ```\n2. Next step", "items:\n- one"],
    ["1. Patch:\n  ```diff\n  - old\n  + new\n  ```\n2. Next step", "- old\n+ new"],
  ])("keeps list-like lines of a fence indented less than its item: %s", (source, code) => {
    const root = md(`${source}\n\n## Done\n\nAll done.`);
    expect(texts(root, "pre code")).toEqual([code]);
    expect(root.querySelectorAll("ol > li")).toHaveLength(2);
    expect(texts(root, "p")).toContain("All done.");
  });

  it.each([
    "1. Run: ```bash\n   npm i\n   ```\n\n## Done\n\nAll done.",
    "1. Run: ```bash\n   npm i\n   ```\n\nThen do:\n\n```js\nfoo\n```\n\n## Done\n\nAll done.",
    "- a\n  ```\n  forgotten\n\n## Done\n\nAll done.",
  ])("does not swallow the text after a fence that a list item never closes: %s", (source) => {
    const root = md(source);
    expect(texts(root, "h4")).toEqual(["Done"]);
    expect(texts(root, "p")).toContain("All done.");
    expect(texts(root, "pre code").join()).not.toMatch(/Done/);
  });

  it("stays fast for nested video labels", () => {
    const text = `${"[aaaa ".repeat(40_000)}${"](/a.mp4)".repeat(40_000)}`;
    const start = performance.now();
    parseInline(text);
    expect(performance.now() - start).toBeLessThan(1_500);
  });
});

describe("Markdown fences in list items and footnotes", () => {
  it.each([
    "10. Create config:\n   ```yaml\n   a:\n     b: 1\n   ```",
    "1. Create config:\n  ```yaml\n  a:\n    b: 1\n  ```",
    "[^n]: Config:\n\n  ```yaml\n  a:\n    b: 1\n  ```\n\nSee[^n]",
  ])("keeps the indentation inside a fence indented less than its container: %s", (source) => {
    expect(texts(md(source), "pre code")).toEqual(["a:\n  b: 1"]);
  });

  it.each(["  [^a]: ```\nx\n", "- ```\nx\n", "  - ```\nx\n"])(
    "stays fast for many fences that never close: %s",
    (unit) => {
      const start = performance.now();
      parseDocument(unit.repeat(20_000));
      expect(performance.now() - start).toBeLessThan(1_500);
    },
  );
});

describe("Markdown tab-indented fences", () => {
  it.each([
    "- a\n\t```yaml\n\tk:\n\t  v: 1\n\t```",
    "1. a\n\t```yaml\n\tk:\n\t  v: 1\n\t```",
    "[^n]: a\n\n\t```yaml\n\tk:\n\t  v: 1\n\t```\n\nSee[^n]",
  ])("keeps the indentation of the code: %j", (source) => {
    expect(texts(md(source), "pre code")).toEqual(["k:\n  v: 1"]);
  });
});

describe("Markdown fences indented less than their container, with unindented code", () => {
  it.each([
    ["1. Patch:\n  ```diff\n- old\n+ new\n  ```\n2. Next", "- old\n+ new"],
    ["10. Create config:\n   ```yaml\nitems:\n- one\n   ```\n11. Next", "items:\n- one"],
    ["1. Create config:\n  ```yaml\nitems:\n- one\n\nname: x\n  ```\n2. Next", "items:\n- one\n\nname: x"],
    ["1. Patch:\n\n  ```\n1. not an item\n[^a]: not a note\n  ```\n2. Next", "1. not an item\n[^a]: not a note"],
    ["[^n]: Config:\n\n  ```yaml\nitems:\n- one\n  ```\n\nSee[^n]", "items:\n- one"],
  ])("keeps the block whole: %j", (source, code) => {
    const root = md(`${source}\n\n## Done`);
    expect(texts(root, "pre code")).toEqual([code]);
    expect(texts(root, "h4")).toEqual(["Done"]);
  });

  it("keeps the numbers of the list around such a fence", () => {
    const root = md("1. a\n  ```\n- x\n  ```\n2. b");
    expect([...root.querySelectorAll("ol")].map((list) => list.getAttribute("start") ?? "1")).toEqual(["1", "2"]);
    expect(root.querySelector("ul")).toBeNull();
  });
});
