/**
 * Largest input, in characters, that {@link tokenizeCode} highlights; longer code is returned as one plain token.
 */
export const MAX_HIGHLIGHT_CHARS = 131_072;

/**
 * Category of a highlighted code token.
 *
 * @remarks
 * Each value except `"plain"` maps to the Syntax Token CSS custom property `--syn-<type>`;
 * `"plain"` uses `--syn-fg`.
 */
export type SyntaxTokenType =
  | "plain"
  | "comment"
  | "keyword"
  | "string"
  | "number"
  | "function"
  | "type"
  | "operator"
  | "punctuation"
  | "tag"
  | "attr"
  | "diff-add"
  | "diff-del";

/** One highlighted slice of source code. */
export interface CodeToken {
  /** Syntax category of the slice. */
  type: SyntaxTokenType;
  /** Source text of the slice. */
  value: string;
}

export type CanonicalLang =
  | "ts"
  | "tsx"
  | "js"
  | "jsx"
  | "json"
  | "bash"
  | "css"
  | "html"
  | "python"
  | "sql"
  | "yaml"
  | "markdown"
  | "diff"
  | "go"
  | "rust"
  | "plain";

export interface LangProfile {
  lineComment?: "//" | "#" | "--";
  blockComment?: boolean;
  backtickString?: boolean;
  backtickSupportsEscape?: boolean;
  singleQuoteString?: boolean;
  tripleQuotes?: boolean;
  rustLifetimes?: boolean;
  jsx?: boolean;
  caseInsensitiveKeywords?: boolean;
  allowDollarIdent?: boolean;
  pascalAsType?: boolean;
  keywords: ReadonlySet<string>;
  types: ReadonlySet<string>;
}
