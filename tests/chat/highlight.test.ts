import { describe, expect, it } from "vitest";

import { normalizeLang } from "../../src/chat/highlight/languages.js";
import {
  MAX_HIGHLIGHT_CHARS,
  safeMediaUrl,
  tokenizeCode,
  type CodeToken,
  type SafeMediaUrlOptions,
  type SyntaxTokenType,
} from "../../src/chat/index.js";

const VALID_TOKEN_TYPES: ReadonlySet<SyntaxTokenType> = new Set([
  "plain",
  "comment",
  "keyword",
  "string",
  "number",
  "function",
  "type",
  "operator",
  "punctuation",
  "tag",
  "attr",
  "diff-add",
  "diff-del",
]);

function assertPreservesText(code: string, lang?: string): CodeToken[] {
  const tokens = tokenizeCode(code, lang);
  expect(tokens.map((token) => token.value).join("")).toBe(code);
  for (const token of tokens) {
    expect(VALID_TOKEN_TYPES.has(token.type), `unexpected token type ${token.type}`).toBe(true);
  }
  return tokens;
}

describe("tokenizeCode", () => {
  it("exports MAX_HIGHLIGHT_CHARS as 131_072 (128 KiB)", () => {
    expect(MAX_HIGHLIGHT_CHARS).toBe(131_072);
  });

  it("tokenizes TypeScript comments, keywords, numbers, strings, and preserves exact text", () => {
    const src = [
      "// greeting",
      "/* block comment */",
      'export const count: number = 42;',
      'const msg = "hi \\"there\\"";',
      "const tpl = `count=${count}`;",
      "export function greet(name: string): string { return name; }",
    ].join("\n");

    const tokens = assertPreservesText(src, "ts");
    expect(tokens.some((t) => t.type === "comment" && t.value.includes("greeting"))).toBe(true);
    expect(tokens.some((t) => t.type === "comment" && t.value.includes("block comment"))).toBe(true);
    expect(tokens.some((t) => t.type === "keyword" && t.value === "const")).toBe(true);
    expect(tokens.some((t) => t.type === "keyword" && t.value === "export")).toBe(true);
    expect(tokens.some((t) => t.type === "number" && t.value === "42")).toBe(true);
    expect(tokens.some((t) => t.type === "string" && t.value.includes("hi"))).toBe(true);
    expect(tokens.some((t) => t.type === "string" && t.value.includes("count="))).toBe(true);
  });

  it("tokenizes diff additions and deletions while preserving unchanged lines", () => {
    const diff = ["@@ -1,2 +1,2 @@", "+added line", "-removed line", " unchanged"].join("\n");
    const tokens = assertPreservesText(diff, "diff");
    expect(tokens.some((t) => t.type === "diff-add" && t.value.includes("+added line"))).toBe(true);
    expect(tokens.some((t) => t.type === "diff-del" && t.value.includes("-removed line"))).toBe(true);
  });

  it("tokenizes HTML/XML tags and JSON/Python/SQL/Bash/CSS/Go/Rust constructs", () => {
    const htmlTokens = assertPreservesText('<div class="card">Hello</div>', "html");
    expect(htmlTokens.some((t) => t.type === "tag" && t.value.includes("div"))).toBe(true);
    expect(htmlTokens.some((t) => t.type === "string" && t.value === '"card"')).toBe(true);

    const jsonTokens = assertPreservesText('{"ok": true, "count": 7}', "json");
    expect(jsonTokens.some((t) => t.type === "number" && t.value === "7")).toBe(true);
    expect(jsonTokens.some((t) => t.type === "keyword" && t.value === "true")).toBe(true);

    const pyTokens = assertPreservesText("# note\ndef add(a, b):\n    return a + b\n", "py");
    expect(pyTokens.some((t) => t.type === "comment" && t.value.includes("note"))).toBe(true);
    expect(pyTokens.some((t) => t.type === "keyword" && t.value === "def")).toBe(true);

    const sqlTokens = assertPreservesText("SELECT id FROM users WHERE active = 1;", "sql");
    expect(sqlTokens.some((t) => t.type === "keyword" && t.value.toUpperCase() === "SELECT")).toBe(true);
    expect(sqlTokens.some((t) => t.type === "number" && t.value === "1")).toBe(true);

    const bashTokens = assertPreservesText('#!/bin/bash\nexport FOO="bar"\n', "bash");
    expect(bashTokens.some((t) => t.type === "comment")).toBe(true);
    expect(bashTokens.some((t) => t.type === "string" && t.value === '"bar"')).toBe(true);
  });

  it("supports all documented languages, aliases, unknown languages, and empty strings without crashing", () => {
    const languages = [
      "ts",
      "js",
      "jsx",
      "tsx",
      "json",
      "bash",
      "sh",
      "shell",
      "zsh",
      "css",
      "html",
      "xml",
      "python",
      "py",
      "sql",
      "yaml",
      "yml",
      "markdown",
      "md",
      "diff",
      "go",
      "rust",
      "rs",
      "unknown-lang",
      undefined,
    ];
    const sample = 'key = "val" # 123\n/* c */ <tag attr="1" />\n+add\n-del\n';
    for (const lang of languages) {
      assertPreservesText(sample, lang);
      assertPreservesText("", lang);
    }
  });

  it("caps inputs above MAX_HIGHLIGHT_CHARS to a single plain token", () => {
    const huge = "const x = 1;\n".repeat(12_000);
    expect(huge.length).toBeGreaterThan(MAX_HIGHLIGHT_CHARS);
    const tokens = tokenizeCode(huge, "ts");
    expect(tokens).toEqual([{ type: "plain", value: huge }]);
  });

  it("runs in linear time without backtracking on adversarial input up to the cap", () => {
    const adversarial = `${'\\"'.repeat(15_000)} ${"/*".repeat(10_000)} ${"<a ".repeat(5_000)}`;
    expect(adversarial.length).toBeLessThanOrEqual(MAX_HIGHLIGHT_CHARS);
    const start = performance.now();
    const tokens = assertPreservesText(adversarial, "tsx");
    const elapsedMs = performance.now() - start;
    expect(tokens.length).toBeGreaterThan(0);
    expect(elapsedMs).toBeLessThan(1_000);
  });

  it("preserves text on YAML doc markers with comments, JSX return tags, Rust lifetimes, and CSS variables", () => {
    const yaml = "--- # header\nname: \"pelen\"\nenabled: true\ncount: 3\n";
    const yamlTokens = assertPreservesText(yaml, "yaml");
    expect(yamlTokens.some((t) => t.type === "comment" && t.value.includes("header"))).toBe(true);
    expect(yamlTokens.some((t) => t.type === "attr" && t.value === "name")).toBe(true);

    const tsx = "export function View() { return <Card title=\"hi\">ok</Card>; }";
    const tsxTokens = assertPreservesText(tsx, "tsx");
    expect(tsxTokens.some((t) => t.type === "tag" && t.value === "Card")).toBe(true);

    const rust = "fn head<'a>(s: &'a str) -> char { 'x' }";
    const rustTokens = assertPreservesText(rust, "rs");
    expect(rustTokens.some((t) => t.type === "keyword" && t.value === "fn")).toBe(true);
    expect(rustTokens.some((t) => t.type === "type" && t.value === "'a")).toBe(true);
    expect(rustTokens.some((t) => t.type === "string" && t.value === "'x'")).toBe(true);

    const css = ".card { --accent: #7aa2f7; padding: 12px; }";
    const cssTokens = assertPreservesText(css, "css");
    expect(cssTokens.some((t) => t.type === "attr" && t.value === "--accent")).toBe(true);
    expect(cssTokens.some((t) => t.type === "number" && t.value === "#7aa2f7")).toBe(true);
  });

  it("terminates HTML attribute strings and Go raw backtick strings ending with a backslash", () => {
    const html = '<input value="C:\\" type="text">';
    const htmlTokens = assertPreservesText(html, "html");
    expect(htmlTokens).toEqual([
      { type: "punctuation", value: "<" },
      { type: "tag", value: "input" },
      { type: "plain", value: " " },
      { type: "attr", value: "value" },
      { type: "operator", value: "=" },
      { type: "string", value: '"C:\\"' },
      { type: "plain", value: " " },
      { type: "attr", value: "type" },
      { type: "operator", value: "=" },
      { type: "string", value: '"text"' },
      { type: "punctuation", value: ">" },
    ]);

    const go = 'const p = `C:\\` + "bin"';
    const goTokens = assertPreservesText(go, "go");
    expect(goTokens).toContainEqual({ type: "string", value: "`C:\\`" });
    expect(goTokens).toContainEqual({ type: "operator", value: "+" });
    expect(goTokens).toContainEqual({ type: "string", value: '"bin"' });
  });

  it("emits attr tokens for JSX/TSX opening-tag props and punctuation for closing > and />", () => {
    const tsx =
      'export function View() { return <Card title="hi" count={1} disabled icon={<Icon size={16} />} data-id="a">ok</Card>; }';
    const tokens = assertPreservesText(tsx, "tsx");

    expect(tokens).toContainEqual({ type: "tag", value: "Card" });
    expect(tokens).toContainEqual({ type: "attr", value: "title" });
    expect(tokens).toContainEqual({ type: "attr", value: "count" });
    expect(tokens).toContainEqual({ type: "attr", value: "disabled" });
    expect(tokens).toContainEqual({ type: "attr", value: "icon" });
    expect(tokens).toContainEqual({ type: "tag", value: "Icon" });
    expect(tokens).toContainEqual({ type: "attr", value: "size" });
    expect(tokens).toContainEqual({ type: "attr", value: "data-id" });
    expect(tokens.some((t) => t.type === "punctuation" && t.value.includes("/>"))).toBe(true);
    expect(tokens.some((t) => t.type === "punctuation" && t.value === ">")).toBe(true);
    expect(tokens.some((t) => t.type === "punctuation" && t.value.startsWith(">"))).toBe(true);
    expect(tokens.some((t) => t.type === "operator" && t.value.includes(">"))).toBe(false);

    const selfClosing = assertPreservesText('<Badge label="new" />', "jsx");
    expect(selfClosing).toEqual([
      { type: "punctuation", value: "<" },
      { type: "tag", value: "Badge" },
      { type: "plain", value: " " },
      { type: "attr", value: "label" },
      { type: "operator", value: "=" },
      { type: "string", value: '"new"' },
      { type: "plain", value: " " },
      { type: "punctuation", value: "/>" },
    ]);
  });

  it("tokenizes YAML CRLF mapping keys identically to LF", () => {
    const lf = 'name:\n  nested: "ok"\nitems:\n  - one\n';
    const crlf = lf.replaceAll("\n", "\r\n");

    const lfTokens = assertPreservesText(lf, "yaml");
    const crlfTokens = assertPreservesText(crlf, "yaml");

    const lfKeys = lfTokens.filter((t) => t.type === "attr").map((t) => t.value);
    const crlfKeys = crlfTokens.filter((t) => t.type === "attr").map((t) => t.value);
    expect(crlfKeys).toEqual(["name", "nested", "items"]);
    expect(crlfKeys).toEqual(lfKeys);
  });

  it("runs in linear time on adversarial inputs across html, css, yaml, markdown, and json", () => {
    const cases: ReadonlyArray<{ lang: string; input: string }> = [
      { lang: "html", input: `${"<div a=".repeat(6_000)}${"<!--".repeat(4_000)}${'"\\'.repeat(4_000)}` },
      { lang: "css", input: `${"/* ".repeat(5_000)}${"--var:".repeat(5_000)}${"{a:1;}".repeat(4_000)}` },
      { lang: "yaml", input: `${"key: ".repeat(5_000)}\n${"  - item: \"val\"\r\n".repeat(2_000)}` },
      { lang: "markdown", input: `${"`".repeat(20_000)}\n${"###### ".repeat(5_000)}\n${"[(".repeat(5_000)}` },
      { lang: "json", input: `${'{"a":'.repeat(6_000)}${'"\\"'.repeat(6_000)}${"}".repeat(6_000)}` },
    ];

    for (const { lang, input } of cases) {
      expect(input.length, lang).toBeLessThanOrEqual(MAX_HIGHLIGHT_CHARS);
      const start = performance.now();
      const tokens = assertPreservesText(input, lang);
      const elapsedMs = performance.now() - start;
      expect(tokens.length, lang).toBeGreaterThan(0);
      expect(elapsedMs, `${lang} took ${elapsedMs}ms`).toBeLessThan(1_000);
    }
  });
});

describe("safeMediaUrl", () => {
  it("allows https, http, single-leading relative paths, and trims surrounding whitespace", () => {
    expect(safeMediaUrl("https://cdn.example.com/a.png")).toBe("https://cdn.example.com/a.png");
    expect(safeMediaUrl("  http://localhost:3000/clip.mp4  ")).toBe("http://localhost:3000/clip.mp4");
    expect(safeMediaUrl("/assets/demo.mp3")).toBe("/assets/demo.mp3");
    expect(safeMediaUrl("  /img/card.webp  ")).toBe("/img/card.webp");
  });

  it("allows blob URLs by default and blocks them when allowBlob is false", () => {
    const blobUrl = "blob:https://app.local/123e4567";
    expect(safeMediaUrl(blobUrl)).toBe(blobUrl);
    expect(safeMediaUrl(blobUrl, { allowBlob: true })).toBe(blobUrl);
    expect(safeMediaUrl(blobUrl, { allowBlob: false })).toBeNull();
  });

  it("allows safe raster base64 data URLs only when allowDataImage is true", () => {
    const samples = [
      "data:image/png;base64,iVBORw0KGgo=",
      "data:image/jpeg;base64,/9j/4AAQ=",
      "data:image/webp;base64,UklGRh4=",
      "data:image/gif;base64,R0lGODlh",
      "data:image/avif;base64,AAAAIGZ0eXA=",
    ];
    for (const url of samples) {
      expect(safeMediaUrl(url), `default should block ${url}`).toBeNull();
      const opts: SafeMediaUrlOptions = { allowDataImage: true };
      expect(safeMediaUrl(url, opts), `allowDataImage should permit ${url}`).toBe(url);
    }
  });

  it("strictly blocks dangerous schemes, protocol-relative URLs, control chars, html, and svg data URLs", () => {
    const dangerous = [
      "",
      "   ",
      "javascript:alert(1)",
      "  JaVaScRiPt:alert(1)",
      "vbscript:msgbox(1)",
      "file:///etc/passwd",
      "//evil.example/x.png",
      "data:text/html,<script>alert(1)</script>",
      "data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==",
      "data:image/svg+xml,<svg onload=alert(1)>",
      "data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+",
      "https://cdn.example.com/a.png\n",
      "https://cdn.example.com/a\x00.png",
      "https://cdn.example.com/\x1fimg.png",
      "https://cdn.example.com/\x7fimg.png",
      "java\tscript:alert(1)",
      "/assets/ok\r\n.png",
    ];
    for (const bad of dangerous) {
      expect(safeMediaUrl(bad), `default: ${JSON.stringify(bad)}`).toBeNull();
      expect(
        safeMediaUrl(bad, { allowBlob: true, allowDataImage: true }),
        `permissive opts: ${JSON.stringify(bad)}`,
      ).toBeNull();
    }
  });

  it("rejects scheme-relative/backslash http(s) URLs, /\\ paths, and malformed blob URLs", () => {
    const rejected = [
      "http:javascript:alert(1)",
      "https:evil.com/a.png",
      "https:\\evil.com/a.png",
      "https:\\\\evil.com/a.png",
      "https://\\evil.com/a.png",
      "https://evil.com\\a.png",
      "https:///a.png",
      "/\\evil",
      "/\\evil.example/a.png",
      "blob:https://app.local",
      "blob:https://app.local/",
      "blob:https://",
      "blob:http:evil.com/123",
      "blob:https://app.local/has space",
      "blob:https://app.local/has\\backslash",
      "blob:javascript:alert(1)",
      "blob:null/",
      "blob:null/has space",
      "blob:null/has\\backslash",
      "blob:data:image/png;base64,AAAA",
    ];

    for (const bad of rejected) {
      expect(safeMediaUrl(bad), `default: ${JSON.stringify(bad)}`).toBeNull();
      expect(
        safeMediaUrl(bad, { allowBlob: true, allowDataImage: true }),
        `permissive: ${JSON.stringify(bad)}`,
      ).toBeNull();
    }

    expect(safeMediaUrl("blob:null/123e4567-e89b")).toBe("blob:null/123e4567-e89b");
    expect(safeMediaUrl("blob:null/123e4567-e89b", { allowBlob: false })).toBeNull();
    expect(safeMediaUrl("blob:http://localhost:3000/abc-123")).toBe(
      "blob:http://localhost:3000/abc-123",
    );
  });

  it("returns plain for Object.prototype property names in normalizeLang and tokenizeCode", () => {
    for (const protoKey of ["constructor", "toString", "__proto__", "valueOf", "hasOwnProperty"]) {
      expect(normalizeLang(protoKey), `normalizeLang(${protoKey})`).toBe("plain");
      expect(tokenizeCode("const x = 1;", protoKey)).toEqual([
        { type: "plain", value: "const x = 1;" },
      ]);
    }
  });
});
