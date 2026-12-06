import { render } from "@solidjs/testing-library";
import { describe, expect, it } from "vitest";
import { Markdown, safeHref } from "../../src/ui/chat/markdown.js";

describe("Markdown", () => {
  it("renders common markdown with shifted headings", () => {
    const { container } = render(() => <Markdown text={'# one\n\n## two\n\n### three\n\n**b** *i* `c`\n\n```ts\nconst x = 1\n```\n\n- a\n\n1. b\n\n> q\n\npara\n\nnext'} />);
    expect(container.querySelector("h3")).toHaveTextContent("one"); expect(container.querySelector("h4")).toHaveTextContent("two"); expect(container.querySelector("h5")).toHaveTextContent("three");
    expect(container.querySelector("strong")).toHaveTextContent("b"); expect(container.querySelector("em")).toHaveTextContent("i"); expect(container.querySelector("code")).toHaveTextContent("c");
    expect(container.querySelector('pre > code[data-lang="ts"]')).toBeInTheDocument(); expect(container.querySelector("ul li")).toHaveTextContent("a"); expect(container.querySelector("ol li")).toHaveTextContent("b"); expect(container.querySelector("blockquote")).toHaveTextContent("q"); expect([...container.querySelectorAll("p")].map((p) => p.textContent)).toEqual(["b i c", "q", "para", "next"]);
  });
  it("allows safe links and escapes unsafe links and raw HTML", () => {
    const { container } = render(() => <><Markdown text={'[docs](https://x.dev) [mail](mailto:a@b.dev)'} />{["javascript:alert(1)", "JaVaScRiPt:alert(1)", " javascript:alert(1)", "data:text/html,<script>", "vbscript:msgbox"].map((href) => <Markdown text={`[x](${href})`} />)}<Markdown text={'<script>alert(1)</script> <img src=x onerror=alert(1)>'} /></>);
    expect(container.querySelector('a[href="https://x.dev"]')).toHaveAttribute("target", "_blank"); expect(container.querySelector('a[href="https://x.dev"]')).toHaveAttribute("rel", "noopener noreferrer"); expect(container.querySelector('a[href^="mailto:"]')).toBeInTheDocument();
    expect(container.querySelectorAll('a[href^="javascript:"],a[href^="data:"],a[href^="vbscript:"]')).toHaveLength(0); expect(container.querySelector("script, img, [onerror]")).toBeNull(); expect(container.textContent).toContain("alert(1)"); expect([...container.querySelectorAll("*")].flatMap((el) => [...el.attributes].map((a) => a.name)).filter((name) => name.startsWith("on"))).toEqual([]); expect(container.textContent).toContain("<img src=x onerror=alert(1)>"); expect(container.textContent).toContain("[x](javascript:alert(1))");
    expect(safeHref("javascript:alert(1)")).toBeNull(); expect(safeHref("https://x.dev")).toBe("https://x.dev");
  });
});
