import { render } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { describe, expect, it } from "vitest";
import { axe } from "vitest-axe";
import { Markdown } from "../../src/ui/chat/markdown.js";
import { stripThinking } from "../../src/ui/chat/strip-thinking.js";

const FENCE = "`".repeat(3);
const HEADINGS = [1, 2, 3, 4, 5, 6].map((level) => `${"#".repeat(level)} level ${level}`).join("\n\n");
const SCALE = {
  sm: [
    "text-lg font-semibold tracking-tight leading-tight",
    "text-base font-semibold tracking-tight leading-tight",
    "text-sm font-semibold leading-tight",
    "text-sm font-medium leading-tight",
    "text-xs font-semibold leading-tight",
    "text-xs font-medium leading-tight",
  ],
  base: [
    "text-2xl font-semibold tracking-tight leading-tight",
    "text-xl font-semibold tracking-tight leading-tight",
    "text-lg font-semibold leading-tight",
    "text-base font-semibold leading-tight",
    "text-sm font-semibold leading-tight",
    "text-xs font-semibold leading-tight",
  ],
} as const;

const headings = (container: HTMLElement) => [...container.querySelectorAll("h1,h2,h3,h4,h5,h6")];

describe("Markdown size and heading scale", () => {
  it.each(["sm", "base"] as const)("styles six distinct authored levels at size %s", (size) => {
    const { container } = render(() => <Markdown text={HEADINGS} size={size} />);
    expect(headings(container).map((h) => h.className)).toEqual(SCALE[size]);
    expect(new Set(SCALE[size]).size).toBe(6);
  });

  it("lets headingOffset change the tag, but not the style", () => {
    const { container } = render(() => <Markdown text={HEADINGS} headingOffset={0} />);
    expect(headings(container).map((h) => h.tagName)).toEqual(["H1", "H2", "H3", "H4", "H5", "H6"]);
    expect(headings(container).map((h) => h.className)).toEqual(SCALE.sm);
  });

  it("scales the root and tables, and defaults to sm", () => {
    const table = "| a |\n| --- |\n| 1 |";
    const { container } = render(() => (
      <>
        <Markdown text={table} />
        <Markdown text={table} size="base" />
      </>
    ));
    const [sm, base] = [...container.children];
    expect(sm).toHaveClass("space-y-2", "text-sm");
    expect(sm!.querySelector("table")).toHaveClass("text-xs");
    expect(base).toHaveClass("space-y-3", "text-base");
    expect(base!.querySelector("table")).toHaveClass("text-sm");
  });
});

describe("stripThinking", () => {
  it.each([
    ["closed pair", "<think>plan</think>Answer", "Answer"],
    ["case and whitespace", "<THINK >plan</Think >Answer", "Answer"],
    ["multiline thinking", "<thinking>\na\nb\n</thinking>\n\nAnswer", "\n\nAnswer"],
    ["pair inside text", "a <think>x</think>b", "a b"],
    ["first matching closer", "<think>a<think>b</think>c</think>d", "cd"],
    ["leading unclosed opener", "  <think>still going", "  "],
    ["mid-text unclosed opener", "Answer <think>more", "Answer more"],
    ["stray closer", "a</think>b</thinking>c", "abc"],
    ["partial opener", "<t", ""],
    ["partial thinking opener", "  <thinkin", "  "],
    ["partial opener after a pair", "<think>a</think><thi", ""],
    ["CRLF", "<think>a\r\nb</think>\r\nAnswer", "\nAnswer"],
    ["escaped backticks", "\\`<think>x</think>\\`", "\\`\\`"],
    ["unmatched backtick", "a ` b <think>x</think>c", "a ` b c"],
    ["text after a fence", `${FENCE}\nx\n${FENCE}\na <think>y</think>b`, `${FENCE}\nx\n${FENCE}\na b`],
    [
      "fence right after a closer",
      `<think>x</think>${FENCE}js\n<think>keep</think>\n${FENCE}`,
      `${FENCE}js\n<think>keep</think>\n${FENCE}`,
    ],
  ])("strips: %s", (_name, input, expected) => {
    expect(stripThinking(input)).toBe(expected);
  });

  it.each([
    ["plain text", "a < b and c > d"],
    ["a lone bracket", "<"],
    ["a partial opener after text", "a <thi"],
    ["another tag name", "<thinker>x</thinker>"],
    ["a tag with attributes", '<think id="1">x'],
    ["a backtick fence", `${FENCE}html\n<think>x</think>\n${FENCE}`],
    ["a tilde fence", "~~~\n<think>x</think>\n~~~"],
    ["an unclosed fence", `${FENCE}\n<think>x</think>`],
    ["inline code", "use `<think>` and ``a ` <think>`` now"],
  ])("preserves %s", (_name, input) => {
    expect(stripThinking(input)).toBe(input);
  });

  it.each([
    ["unclosed openers", `x ${"<think>".repeat(20_000)}`, "x "],
    ["alternating openers", `x ${"<think><thinking>".repeat(20_000)}`, "x "],
    ["closed pairs", "<think>a</think>".repeat(20_000), ""],
    ["indented pairs", " <think></think>".repeat(20_000), " ".repeat(20_000)],
    ["unfinished closers", `x <think>${"</think ".repeat(20_000)}`, `x ${"</think ".repeat(20_000)}`],
    ["unmatched backticks", `<think></think>${"` `` ".repeat(20_000)}`, "` `` ".repeat(20_000)],
  ])("stays linear for %s", (_name, input, expected) => {
    const start = performance.now();
    const output = stripThinking(input);
    const elapsed = performance.now() - start;
    expect(output === expected).toBe(true);
    expect(elapsed).toBeLessThan(500);
  });
});

describe("Markdown stripThinking", () => {
  it("is off by default", () => {
    const { container } = render(() => <Markdown text="<think>plan</think>Answer" />);
    expect(container).toHaveTextContent("<think>plan</think>Answer");
  });

  it("hides reasoning while it streams", () => {
    const [text, setText] = createSignal("<thi");
    const { container } = render(() => <Markdown text={text()} stripThinking />);
    expect(container).toHaveTextContent(/^$/);
    setText("<think>plan");
    expect(container).toHaveTextContent(/^$/);
    setText("<think>plan</think>\n\n# Answer");
    expect(container.querySelector("h3")).toHaveTextContent("Answer");
    expect(container).not.toHaveTextContent("plan");
  });

  it("validates URLs after stripping", () => {
    const { container } = render(() => (
      <Markdown
        stripThinking
        text={"[x](java<think></think>script:alert(1)) ![y](java<think></think>script:alert(1))"}
      />
    ));
    expect(container.querySelector("a, img")).toBeNull();
    expect(container).toHaveTextContent("[x](javascript:alert(1))");
  });

  it("has no axe violations", async () => {
    const { container } = render(() => (
      <main>
        <Markdown text={"<think>plan</think># Title\n\nBody"} headingOffset={0} size="base" stripThinking />
      </main>
    ));
    expect(await axe(container)).toHaveNoViolations();
  });
});
