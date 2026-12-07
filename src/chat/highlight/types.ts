export const MAX_HIGHLIGHT_CHARS = 131_072;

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

export interface CodeToken {
  type: SyntaxTokenType;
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
