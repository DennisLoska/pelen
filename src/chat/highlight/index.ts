import { tokenizeGeneric } from "./code.js";
import { GENERIC_PROFILES, normalizeLang } from "./languages.js";
import { tokenizeDiff, tokenizeJson, tokenizeMarkdown, tokenizeYaml } from "./line-formats.js";
import { tokenizeCss, tokenizeHtml } from "./markup.js";
import { MAX_HIGHLIGHT_CHARS, type CodeToken, type SyntaxTokenType } from "./types.js";

export { MAX_HIGHLIGHT_CHARS, type CodeToken, type SyntaxTokenType };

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
