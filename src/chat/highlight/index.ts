import { tokenizeGeneric } from "./code.js";
import { GENERIC_PROFILES, normalizeLang } from "./languages.js";
import { tokenizeDiff, tokenizeJson, tokenizeMarkdown, tokenizeYaml } from "./line-formats.js";
import { tokenizeCss, tokenizeHtml } from "./markup.js";
import { MAX_HIGHLIGHT_CHARS, type CodeToken, type SyntaxTokenType } from "./types.js";

export { MAX_HIGHLIGHT_CHARS, type CodeToken, type SyntaxTokenType };

/**
 * Splits source code into {@link CodeToken} values for lightweight syntax highlighting.
 *
 * Supports TypeScript, TSX, JavaScript, JSX, JSON, Bash, CSS, HTML, Python, SQL, YAML, Markdown,
 * diff, Go and Rust plus common aliases (`typescript`, `sh`, `yml`, `md`, `patch`, …).
 *
 * @param code - Source code to tokenize.
 * @param lang - Fence language or alias, case-insensitive; unknown or missing languages yield one plain token.
 * @returns Tokens whose `value`s concatenate back to `code`; `[]` for empty input.
 * @remarks
 * Pure, isomorphic and dependency-free. Inputs longer than {@link MAX_HIGHLIGHT_CHARS} are
 * returned as a single plain token.
 * @example
 * ```ts
 * import { tokenizeCode } from "@pelen/kit/chat";
 *
 * for (const token of tokenizeCode("const answer = 42;", "ts")) {
 *   const color = token.type === "plain" ? "var(--syn-fg)" : `var(--syn-${token.type})`;
 *   console.log(JSON.stringify(token.value), color);
 * }
 * ```
 */
export function tokenizeCode(code: string, lang?: string): CodeToken[] {
  if (code.length === 0) {
    return [];
  }
  if (code.length > MAX_HIGHLIGHT_CHARS) {
    return [{ type: "plain", value: code }];
  }

  const canonical = normalizeLang(lang);
  switch (canonical) {
    case "plain":
      return [{ type: "plain", value: code }];
    case "diff":
      return tokenizeDiff(code);
    case "html":
      return tokenizeHtml(code);
    case "json":
      return tokenizeJson(code);
    case "css":
      return tokenizeCss(code);
    case "yaml":
      return tokenizeYaml(code);
    case "markdown":
      return tokenizeMarkdown(code);
    default: {
      const profile = GENERIC_PROFILES[canonical];
      return profile ? tokenizeGeneric(code, profile) : [{ type: "plain", value: code }];
    }
  }
}
